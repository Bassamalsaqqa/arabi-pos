<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Validation\ValidationException;

final class CollectionReturnClaim extends Model
{
    use HasUlids;

    protected $fillable = [
        'store_id', 'customer_id', 'movement_id', 'user_id', 'register_id', 'cash_session_id',
        'command_key', 'reason', 'snapshot', 'active', 'resolved_by_user_id', 'reversal_id',
    ];

    protected $hidden = ['command_key'];

    protected function casts(): array
    {
        return ['snapshot' => 'array', 'active' => 'boolean'];
    }

    public static function pending(Store $store, string $customerId): bool
    {
        return self::where('store_id', $store->id)->where('customer_id', $customerId)->where('active', true)->exists();
    }

    public static function ensureClear(Store $store, string $customerId): void
    {
        if (self::pending($store, $customerId)) {
            self::conflict();
        }
    }

    public static function conflict(): never
    {
        throw ValidationException::withMessages(['returnClaim' => ['Check the pending collection return before continuing.']]);
    }

    public function verify(string $actor, ?string $register, string $customer, string $movement, string $key, string $reason): void
    {
        if (! $this->active || $this->user_id !== $actor || $this->register_id !== $register
            || $this->customer_id !== $customer || $this->movement_id !== $movement
            || ! hash_equals($this->command_key, $key) || $this->reason !== $reason) {
            self::conflict();
        }
    }

    public function payload(): array
    {
        return [
            'id' => $this->id, 'customerId' => $this->customer_id, 'movementId' => $this->movement_id,
            'cashSessionId' => $this->cash_session_id, 'reason' => $this->reason,
            'reservedAt' => $this->created_at->toISOString(), ...$this->snapshot,
        ];
    }
}
