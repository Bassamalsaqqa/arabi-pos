<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class SupplierBill extends Model
{
    use HasUlids;

    protected $fillable = ['credited_amount', 'idempotency_key', 'request_hash', 'store_id', 'supplier_id', 'purchase_order_id', 'purchase_receipt_id', 'supplier_name', 'invoice_number', 'total_amount', 'paid_amount', 'remaining_amount', 'due_date', 'status', 'note'];

    protected function casts(): array
    {
        return ['credited_amount' => 'float', 'total_amount' => 'float', 'paid_amount' => 'float', 'remaining_amount' => 'float', 'due_date' => 'date'];
    }

    public function supplier(): BelongsTo
    {
        return $this->belongsTo(Supplier::class)->withTrashed();
    }

    public function unverifiedReturns(): HasMany
    {
        return $this->hasMany(SupplierReturn::class, 'purchase_order_id', 'purchase_order_id')
            ->whereHas('items', fn ($items) => $items->whereNull('purchase_receipt_item_id')->orWhereNull('amount'));
    }

    public function payments(): HasMany
    {
        return $this->hasMany(SupplierBillPayment::class);
    }

    public function credits(): HasMany
    {
        return $this->hasMany(SupplierCreditApplication::class);
    }
}
