<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class OrderItem extends Model
{
    use HasUlids;

    protected $fillable = ['order_id', 'product_id', 'sku_snapshot', 'barcode_snapshot', 'name_ar', 'stock_tracked', 'unit', 'position', 'category_id_snapshot', 'category_name_snapshot', 'name', 'unit_price', 'unit_cost_snapshot', 'cost_basis_cents', 'cost_basis_units', 'quantity', 'line_total', 'line_discount', 'order_discount_share', 'discount_share', 'discount_type', 'discount_value', 'discount_reason_code', 'discount_reason_note', 'refund_of_order_item_id', 'return_disposition'];

    protected function casts(): array
    {
        return ['stock_tracked' => 'boolean', 'unit_price' => 'float', 'unit_cost_snapshot' => 'float', 'quantity' => 'float', 'line_total' => 'float', 'line_discount' => 'float', 'order_discount_share' => 'float', 'discount_share' => 'float', 'discount_value' => 'float'];
    }

    public function order(): BelongsTo
    {
        return $this->belongsTo(Order::class);
    }

    public function modifiers(): HasMany
    {
        return $this->hasMany(OrderItemModifier::class);
    }
}
