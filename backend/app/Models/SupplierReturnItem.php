<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;

class SupplierReturnItem extends Model
{
    use HasUlids;

    protected $fillable = ['purchase_receipt_item_id', 'amount', 'supplier_return_id', 'purchase_order_item_id', 'product_id', 'quantity', 'unit_cost'];

    protected function casts(): array
    {
        return ['amount' => 'float', 'quantity' => 'float', 'unit_cost' => 'float'];
    }
}
