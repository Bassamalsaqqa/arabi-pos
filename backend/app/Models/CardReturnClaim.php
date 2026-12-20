<?php

namespace App\Models;

use App\Support\CardReturns;
use App\Support\Money;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Validation\ValidationException;

final class CardReturnClaim extends Model
{
    use HasUlids;

    protected $fillable = [
        'store_id', 'order_id', 'exchange_order_id', 'customer_id', 'user_id', 'register_id',
        'cash_session_id', 'kind', 'command_key', 'body', 'snapshot', 'active', 'resolved_by_user_id', 'document_id',
    ];

    protected $hidden = ['command_key', 'body'];

    protected function casts(): array
    {
        return ['body' => 'array', 'snapshot' => 'array', 'active' => 'boolean'];
    }

    public static function pending(Store $store): Builder
    {
        return self::where('store_id', $store->id)->where('active', true);
    }

    public static function byKey(Store $store, string $key): ?self
    {
        return self::where('store_id', $store->id)->where('command_key', $key)->lockForUpdate()->first();
    }

    public static function conflict(): never
    {
        throw ValidationException::withMessages(['cardReturn' => ['Check the pending card return before continuing.']]);
    }

    public static function ensureCustomerClear(Store $store, string $customerId): void
    {
        if (self::pending($store)->where('customer_id', $customerId)->exists()) {
            self::conflict();
        }
    }

    // The caller holds the branch lock. An exchange must keep both receipts eligible.
    public static function ensureClear(Store $store, string $orderId, ?string $exchangeId, ?string $customerId): void
    {
        $ids = array_filter([$orderId, $exchangeId]);
        if (self::pending($store)->where(function ($query) use ($ids, $customerId) {
            $query->whereIn('order_id', $ids)->orWhereIn('exchange_order_id', $ids);
            if ($customerId) {
                $query->orWhere('customer_id', $customerId);
            }
        })->exists()) {
            self::conflict();
        }
    }

    public function verify(string $kind, string $orderId, string $key, array $body, User $actor, ?self $recovery = null): void
    {
        unset($body['terminalConfirmed'], $body['terminalReference'], $body['terminalReturns']);
        if (! $this->active || $this->kind !== $kind || $this->order_id !== $orderId
            || ! hash_equals($this->command_key, $key) || json_encode($this->body, JSON_THROW_ON_ERROR) !== json_encode($body, JSON_THROW_ON_ERROR)
            || ($recovery ? ! $this->is($recovery) : ($this->user_id !== $actor->id
                || $this->register_id !== $actor->currentAccessToken()?->register_id))) {
            self::conflict();
        }
    }

    public static function voidPayments(Order $order): array
    {
        return $order->payments->map(fn ($part) => [
            'method' => $part->method, 'amountCents' => Money::cents($part->amount),
        ])->all();
    }

    public static function amounts(array $payments): array
    {
        $parts = collect($payments)->groupBy('method');

        return [
            'cardCents' => $parts->get('card', collect())->sum('amountCents'),
            'cashCents' => $parts->get('cash', collect())->sum('amountCents'),
        ];
    }

    /** Only called after the original document replay check, in the posting transaction. */
    public static function forPosting(
        Store $store,
        Order $sale,
        User $actor,
        string $kind,
        ?string $key,
        array $input,
        array $payments,
        ?self $recovery,
        ?array $destinations,
    ): ?self {
        $claim = $key !== null ? self::byKey($store, $key) : null;
        if (! $claim) {
            if ($recovery || in_array('card', array_column($payments, 'method'), true)) {
                self::conflict();
            }
            self::ensureClear($store, $sale->id, $input['exchangeOrderId'] ?? null, $sale->customer_id ?? $input['customerId'] ?? null);

            return null;
        }
        $claim->verify($kind, $sale->id, $key, $input, $actor, $recovery);
        $amounts = self::amounts($payments);
        if ($claim->snapshot['cardCents'] !== $amounts['cardCents'] || $claim->snapshot['cashCents'] !== $amounts['cashCents']
            || CardReturns::orderedFields($claim->snapshot['cardDestinations'] ?? null) !== CardReturns::orderedFields($destinations)) {
            self::conflict();
        }

        return $claim;
    }

    public function finish(User $actor, ?string $documentId): void
    {
        $this->update(['active' => null, 'resolved_by_user_id' => $actor->id, 'document_id' => $documentId]);
    }

    public function payload(): array
    {
        return [
            'id' => $this->id, 'kind' => $this->kind, 'orderId' => $this->order_id,
            'cashSessionId' => $this->cash_session_id, 'registerId' => $this->register_id,
            'reservedAt' => $this->created_at->toISOString(), ...$this->snapshot,
        ];
    }
}
