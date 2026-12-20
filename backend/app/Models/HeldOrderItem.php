<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class HeldOrderItem extends Model
{
    use HasUlids;

    protected $fillable = [
        'held_order_id', 'product_id', 'sku_snapshot', 'barcode_snapshot', 'scanned_codes', 'chosen_codes', 'name_ar', 'stock_tracked', 'unit', 'position', 'name', 'unit_price',
        'unit_cost_snapshot', 'quantity', 'line_total', 'line_discount',
        'order_discount_share', 'discount_type', 'discount_value',
        'discount_reason_code', 'discount_reason_note',
    ];

    protected function casts(): array
    {
        return [
            'scanned_codes' => 'array', 'chosen_codes' => 'array', 'stock_tracked' => 'boolean', 'unit_price' => 'float', 'unit_cost_snapshot' => 'float',
            'quantity' => 'float', 'line_total' => 'float', 'line_discount' => 'float',
            'order_discount_share' => 'float', 'discount_value' => 'float',
        ];
    }

    public function modifiers(): HasMany
    {
        return $this->hasMany(HeldOrderItemModifier::class);
    }
}
