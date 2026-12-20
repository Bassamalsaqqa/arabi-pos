<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Order extends Model
{
    use HasUlids;

    protected $fillable = ['seller_snapshot', 'register_id', 'refund_sources', 'held_order_id', 'store_id', 'receipt_number', 'idempotency_key', 'request_hash', 'cash_session_id', 'cashier_id', 'cashier_name', 'customer_id', 'subtotal', 'discount', 'discount_type', 'discount_value', 'discount_reason_code', 'discount_reason_note', 'discount_approved_by_user_id', 'total', 'status', 'refund_of_order_id', 'refunded_amount', 'void_reason', 'voided_at', 'voided_by_user_id', 'refund_reason', 'return_reason_code', 'return_mode', 'exchange_order_id', 'note'];

    protected function casts(): array
    {
        return ['seller_snapshot' => 'array', 'refund_sources' => 'array', 'subtotal' => 'float', 'discount' => 'float', 'discount_value' => 'float', 'total' => 'float', 'refunded_amount' => 'float', 'voided_at' => 'datetime'];
    }

    public function items(): HasMany
    {
        return $this->hasMany(OrderItem::class)->orderBy('position')->orderBy('id');
    }

    public function payments(): HasMany
    {
        return $this->hasMany(Payment::class);
    }

    public function cashSession(): BelongsTo
    {
        return $this->belongsTo(CashSession::class);
    }
}
