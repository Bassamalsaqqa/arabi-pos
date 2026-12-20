<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;

class PurchaseReceiptItem extends Model
{
    use HasUlids;

    protected $fillable = ['net_amount', 'discount_amount', 'purchase_receipt_id', 'purchase_order_item_id', 'product_id', 'accepted_quantity', 'damaged_quantity', 'rejected_quantity', 'backordered_quantity', 'unit_cost'];

    protected function casts(): array
    {
        return ['net_amount' => 'float', 'discount_amount' => 'float', 'accepted_quantity' => 'float', 'damaged_quantity' => 'float', 'rejected_quantity' => 'float', 'backordered_quantity' => 'float', 'unit_cost' => 'float'];
    }
}
