<?php

namespace App\Support;

use App\Models\BusinessAuditLog;
use App\Models\CustomerDebtMovement;
use App\Models\Store;
use App\Models\User;
use Illuminate\Contracts\Encryption\DecryptException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/** Short-lived review between two live sessions. Neither device receives an approval token. */
final class OwnerSettlement
{
    public const REFERENCE = ['required', 'string', 'regex:/^[0-9]{8}$/D'];

    public static function start(Request $request, Store $store, BusinessAuditLog $original, array $summary): array
    {
        // The default cache can be process-local. Both devices must use the same short-lived record.
        $review = [
            'storeId' => $store->id, 'originalId' => $original->id,
            'drawer' => $original->target_id, 'command' => $request->input('operation.idempotencyKey'),
            'cashierId' => $request->user()->id, 'cashierSession' => $request->user()->currentAccessToken()->id,
            'registerId' => $request->user()->currentAccessToken()->register_id, 'summary' => $summary,
            'until' => now()->addMinutes(10)->timestamp,
        ];
        for ($i = 0; $i < 3; $i++) {
            $review['reviewId'] = strtolower((string) Str::ulid());
            $reference = $summary['kind'] === 'sale'
                ? self::saleReference($store, $review['reviewId'])
                : (string) random_int(10000000, 99999999);
            $key = self::key($store, $reference);
            if (Cache::store('database')->add($key, self::seal($review), 600)) {
                self::index($store, $review);

                return ['reference' => $reference, 'reviewId' => $review['reviewId']];
            }
        }
        self::reject();
    }

    // Recover the same eight digits from the existing short-lived index without saving
    // another copy of the reference. Neither a ticket key nor a review ID authorizes a sale.
    private static function saleReference(Store $store, string $id): string
    {
        $digest = hash_hmac('sha256', 'sale-review/'.$store->id.'/'.$id, config('app.key'));

        return (string) (10000000 + hexdec(substr($digest, 0, 12)) % 90000000);
    }

    public static function resumeSale(Request $request, Store $store, BusinessAuditLog $original, string $key): array
    {
        $ticket = TicketRecovery::key('sale', $request->user()->id, $key);
        $waiting = null;
        foreach (array_reverse(self::entries($store, $original->target_id), true) as $id => $entry) {
            if ($entry['ticket'] !== $ticket || $entry['order'] !== $key) {
                continue;
            }
            $reference = self::saleReference($store, $id);
            try {
                $review = self::load($store, $reference, $id);
                self::checkSession($request, $original, $review);
                self::pendingCashier($store, $review);
                $identity = ['reference' => $reference, 'reviewId' => $id];
                if (isset($review['ownerId'])) {
                    self::verifiedOwner($store, $review);

                    return ['state' => 'approved', 'review' => $identity];
                }
                $waiting ??= ['state' => 'waiting', 'review' => $identity];
            } catch (ValidationException) {
                // A spent, expired or superseded entry cannot mask a live decision for this session.
                continue;
            }
        }

        return $waiting ?? ['state' => 'unavailable'];
    }

    public static function load(Store $store, string $reference, ?string $id = null): array
    {
        try {
            $review = json_decode(Crypt::decryptString(Cache::store('database')->get(self::key($store, $reference)) ?? ''), true);
        } catch (DecryptException) {
            self::reject();
        }
        if (($review['storeId'] ?? null) !== $store->id || $review['until'] <= now()->timestamp
            || ($id !== null && ! hash_equals($review['reviewId'], $id))) {
            self::reject();
        }

        return $review;
    }

    // Keep discovery separate from approval. The existing drawer read returns only a boolean.
    // Review writes already run under the branch lock. Each reference retains its own deadline.
    private static function index(Store $store, array $review): void
    {
        $drawer = $review['drawer'];
        $entries = self::entries($store, $drawer);
        $kind = $review['summary']['kind'];
        $entries[$review['reviewId']] = [
            'until' => $review['until'], 'ticket' => TicketRecovery::key($kind, $review['cashierId'], $review['command']),
            'order' => $kind === 'sale' ? $review['command'] : null,
        ];
        if (! Cache::store('database')->put('drawer-reviews:'.$store->id.':'.$drawer, $entries, 600)) {
            self::reject();
        }
    }

    private static function entries(Store $store, string $drawer): array
    {
        $entries = Cache::store('database')->get('drawer-reviews:'.$store->id.':'.$drawer, []);

        $now = now()->timestamp;

        return array_filter($entries, fn ($entry) => $entry['until'] > $now);
    }

    public static function pending(Store $store, string $drawer): bool
    {
        $entries = self::entries($store, $drawer);
        // PIN setup invalidates owner credentials, but cannot resolve money already received.
        if (! $entries) {
            return false;
        }
        $resolved = BusinessAuditLog::where('store_id', $store->id)->whereIn('reconciled_ticket', array_column($entries, 'ticket'))
            ->pluck('reconciled_ticket');
        $sales = array_filter(array_column($entries, 'order'));
        $posted = $sales ? $store->orders()->whereIn('idempotency_key', $sales)->pluck('idempotency_key') : collect();

        return collect($entries)->contains(fn ($entry) => ! $resolved->containsStrict($entry['ticket']) && ! $posted->containsStrict($entry['order']));
    }

    /** Owner lookup and confirmation cannot attest to a resolved or superseded payment. */
    public static function pendingCashier(Store $store, array $review): void
    {
        self::cashier($store, $review);
        $kind = $review['summary']['kind'];
        $key = $review['command'] ?? null;
        if ($key === null || ! InterruptedPayment::needsOwner($store)
            || ! $store->cashSessions()->whereKey($review['drawer'])->where('status', 'open')->exists()
            || TicketRecovery::resolution($store, $kind, $review['cashierId'], $key)
            || ($kind === 'sale' ? $store->orders() : CustomerDebtMovement::where('store_id', $store->id))
                ->where('idempotency_key', $key)->exists()) {
            self::reject();
        }
    }

    public static function approve(Store $store, string $reference, array $review, User $owner, string $reason): void
    {
        if ($review['until'] <= now()->timestamp) {
            self::reject();
        }
        if (isset($review['ownerId'])) {
            if ($review['ownerId'] !== $owner->id || $review['ownerSession'] !== $owner->currentAccessToken()->id
                || $review['ownerRegister'] !== $owner->currentAccessToken()->register_id || $review['reason'] !== $reason) {
                self::reject();
            }

            // A lost reply can be read again, never refreshed or replaced.
            return;
        }
        $review['ownerId'] = $owner->id;
        $review['ownerSession'] = $owner->currentAccessToken()->id;
        $review['ownerRegister'] = $owner->currentAccessToken()->register_id;
        $review['reason'] = $reason;
        $review['until'] = now()->addMinutes(2)->timestamp;
        if (! Cache::store('database')->put(self::key($store, $reference), self::seal($review), 120)) {
            self::reject();
        }
        self::index($store, $review);
    }

    /** Both the original fingerprint and the one settlement audit are under the branch write lock. */
    public static function decision(Request $request, Store $store, array $data): array
    {
        $original = InterruptedPayment::match($request, $store, $data['operation']);
        $review = self::load($store, $data['review']['reference'], $data['review']['reviewId']);
        self::checkSession($request, $original, $review);
        if (! isset($review['ownerId'])) {
            throw ValidationException::withMessages(['pending' => ['Wait for the owner to confirm.']]);
        }
        self::cashier($store, $review);

        return self::verifiedOwner($store, $review);
    }

    private static function checkSession(Request $request, BusinessAuditLog $original, array $review): void
    {
        if ($review['originalId'] !== $original->id || $review['cashierId'] !== $request->user()->id
            || $review['cashierSession'] !== $request->user()->currentAccessToken()->id
            || $review['registerId'] !== $request->user()->currentAccessToken()->register_id) {
            self::reject();
        }
    }

    private static function verifiedOwner(Store $store, array $review): array
    {
        $owner = self::member($store, $review['ownerId'], $review['ownerSession'], 'owner');
        if (! $owner || $owner->pivot->pin !== null || ! InterruptedPayment::needsOwner($store)
            || ! array_key_exists('ownerRegister', $review) || $review['ownerRegister'] !== $owner->currentAccessToken()->register_id) {
            self::reject();
        }

        return [$owner->id, $review['reason']];
    }

    public static function consume(Store $store, array $review): void
    {
        Cache::store('database')->forget(self::key($store, $review['reference']));
    }

    public static function receipt(array $review): string
    {
        return hash('sha256', $review['reviewId'].'/'.$review['reference']);
    }

    public static function cashier(Store $store, array $review): User
    {
        $cashier = self::member($store, $review['cashierId'], $review['cashierSession'], 'cashier');
        if (! $cashier || $cashier->currentAccessToken()->register_id !== $review['registerId']) {
            self::reject();
        }
        RegisterContext::forUser($cashier, $store, true);

        return $cashier;
    }

    public static function member(Store $store, string $id, int $sessionId, string $role): ?User
    {
        $member = $store->users()->whereKey($id)->where('users.tenant_id', $store->tenant_id)
            ->where('users.active', true)->wherePivot('role', $role)->lockForUpdate()->first();
        $token = $member?->tokens()->whereKey($sessionId)->lockForUpdate()->first();
        $minutes = config('sanctum.expiration');
        if (! $token || $token->expires_at?->isPast() || ($minutes && $token->created_at->lte(now()->subMinutes($minutes)))
            || ! $token->can('store:'.$store->id) || ! $token->can($role === 'owner' ? 'users.manage' : 'pos.sell')) {
            return null;
        }

        $member->withAccessToken($token);
        if ($role === 'owner' && $token->register_id !== null) {
            RegisterContext::forUser($member, $store, true);
        }

        return $member;
    }

    private static function key(Store $store, string $reference): string
    {
        return 'payment-review:'.$store->id.':'.$reference;
    }

    private static function seal(array $review): string
    {
        return Crypt::encryptString(json_encode($review, JSON_THROW_ON_ERROR));
    }

    public static function reject(): never
    {
        throw ValidationException::withMessages(['review' => ['Check the payment or request a new reference.']]);
    }
}
