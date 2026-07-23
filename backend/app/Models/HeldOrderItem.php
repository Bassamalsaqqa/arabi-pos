<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class HeldOrderItem extends Model
{
    use HasUlids;

    protected $fillable = [
        'held_order_id', 'product_id', 'name', 'unit_price',
        'unit_cost_snapshot', 'quantity', 'line_total',
    ];

    protected function casts(): array
    {
        return [
            'unit_price' => 'float', 'unit_cost_snapshot' => 'float',
            'quantity' => 'float', 'line_total' => 'float',
        ];
    }

    public function modifiers(): HasMany
    {
        return $this->hasMany(HeldOrderItemModifier::class);
    }
}
