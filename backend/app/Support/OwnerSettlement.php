<?php

namespace App\Support;

use App\Models\BusinessAuditLog;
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
            'reviewId' => strtolower((string) Str::ulid()), 'storeId' => $store->id, 'originalId' => $original->id,
            'cashierId' => $request->user()->id, 'cashierSession' => $request->user()->currentAccessToken()->id,
            'registerId' => $request->user()->currentAccessToken()->register_id, 'summary' => $summary,
            'until' => now()->addMinutes(10)->timestamp,
        ];
        for ($i = 0; $i < 3; $i++) {
            $reference = (string) random_int(10000000, 99999999);
            $key = self::key($store, $reference);
            if (Cache::store('database')->add($key, self::seal($review), 600)) {
                return ['reference' => $reference, 'reviewId' => $review['reviewId']];
            }
        }
        self::reject();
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

    public static function approve(Store $store, string $reference, array $review, User $owner, string $reason): void
    {
        if (isset($review['ownerId'])) {
            self::reject();
        }
        $review['ownerId'] = $owner->id;
        $review['ownerSession'] = $owner->currentAccessToken()->id;
        $review['reason'] = $reason;
        $review['until'] = now()->addMinutes(2)->timestamp;
        if (! Cache::store('database')->put(self::key($store, $reference), self::seal($review), 120)) {
            self::reject();
        }
    }

    /** Both the original fingerprint and the one settlement audit are under the branch write lock. */
    public static function decision(Request $request, Store $store, array $data): array
    {
        $original = InterruptedPayment::match($request, $store, $data['operation']);
        $review = self::load($store, $data['review']['reference'], $data['review']['reviewId']);
        if ($review['originalId'] !== $original->id || $review['cashierId'] !== $request->user()->id
            || $review['cashierSession'] !== $request->user()->currentAccessToken()->id
            || $review['registerId'] !== $request->user()->currentAccessToken()->register_id) {
            self::reject();
        }
        if (! isset($review['ownerId'])) {
            throw ValidationException::withMessages(['pending' => ['Wait for the owner to confirm.']]);
        }
        self::cashier($store, $review);
        $owner = self::member($store, $review['ownerId'], $review['ownerSession'], 'owner');
        if (! $owner || $owner->pivot->pin !== null || ! InterruptedPayment::needsOwner($store)) {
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

        return $member->withAccessToken($token);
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
