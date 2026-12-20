<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;

class HeldOrder extends Model
{
    use HasUlids;

    protected $fillable = [
        'store_id', 'idempotency_key', 'request_hash', 'register_id', 'held_by_user_id', 'customer_id', 'consumed_by_user_id',
        'ticket_label', 'payment_method', 'subtotal', 'discount', 'discount_type',
        'discount_value', 'discount_reason_code', 'discount_reason_note', 'total',
        'discount_approved_by_user_id',
        'status', 'note', 'consumed_at', 'cancelled_at',
    ];

    protected function casts(): array
    {
        return [
            'subtotal' => 'float', 'discount' => 'float', 'discount_value' => 'float', 'total' => 'float',
            'consumed_at' => 'datetime', 'cancelled_at' => 'datetime',
        ];
    }

    public function activeClaim(): HasOne
    {
        return $this->hasOne(HeldOrderClaim::class)->where('active', true);
    }

    public function items(): HasMany
    {
        return $this->hasMany(HeldOrderItem::class)->orderBy('position')->orderBy('id');
    }
}
