<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class Product extends Model
{
    use HasUlids, SoftDeletes;

    protected $fillable = [
        'store_id', 'category_id', 'name', 'name_ar', 'description', 'description_ar', 'price', 'cost', 'sku', 'barcode', 'image_url',
        'active', 'menu_visible', 'menu_sort_order', 'sold_out', 'track_stock', 'stock_qty', 'low_stock_threshold', 'unit', 'product_type', 'recipe',
    ];

    // Catalog edits that echo the displayed cost must preserve a more precise receipt basis.
    public function setCostAttribute(?float $cost): void
    {
        if ($cost !== $this->cost) {
            $this->attributes['cost_basis_cents'] = $this->attributes['cost_basis_units'] = null;
        }
        $this->attributes['cost'] = $cost;
    }

    protected function casts(): array
    {
        return [
            'price' => 'float', 'cost' => 'float', 'active' => 'boolean', 'menu_visible' => 'boolean', 'menu_sort_order' => 'integer', 'sold_out' => 'boolean', 'track_stock' => 'boolean',
            'stock_version' => 'integer', 'stock_qty' => 'float', 'low_stock_threshold' => 'float', 'recipe' => 'array',
        ];
    }

    public function scopeLowStock(Builder $query): void
    {
        $query->where('track_stock', true)->whereColumn('stock_qty', '<=', 'low_stock_threshold');
    }

    public function store(): BelongsTo
    {
        return $this->belongsTo(Store::class);
    }

    public function category(): BelongsTo
    {
        return $this->belongsTo(Category::class);
    }

    public function modifierGroups(): BelongsToMany
    {
        return $this->belongsToMany(ModifierGroup::class, 'product_modifier_group');
    }

    public function stockMovements(): HasMany
    {
        return $this->hasMany(StockMovement::class);
    }
}
