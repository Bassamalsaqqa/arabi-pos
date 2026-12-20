<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;

class PurchaseReceipt extends Model
{
    use HasUlids;

    protected $fillable = ['currency', 'discount_amount', 'store_id', 'purchase_order_id', 'received_by_user_id', 'idempotency_key', 'request_hash', 'supplier_invoice_number', 'note', 'received_at'];

    protected function casts(): array
    {
        return ['discount_amount' => 'float', 'received_at' => 'datetime'];
    }

    public function items(): HasMany
    {
        return $this->hasMany(PurchaseReceiptItem::class);
    }

    public function bill(): HasOne
    {
        return $this->hasOne(SupplierBill::class);
    }
}
