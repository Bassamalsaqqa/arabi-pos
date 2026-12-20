<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Validation\ValidationException;

class HeldOrderClaim extends Model
{
    use HasUlids;

    protected $fillable = [
        'store_id', 'held_order_id', 'user_id', 'register_id', 'operator_name', 'register_name',
        'key_hash', 'active', 'released_at', 'released_by_user_id', 'reason', 'consumed_at',
    ];

    public function verify(User $user, ?string $registerId, ?string $key): void
    {
        if (! $key || $this->user_id !== $user->id || $this->register_id !== $registerId
            || ! hash_equals($this->key_hash, hash('sha256', $key))) {
            throw ValidationException::withMessages(['heldOrderId' => ['This ticket is in use at another counter.']]);
        }
    }
}
