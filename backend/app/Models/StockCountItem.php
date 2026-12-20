<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class StockCountItem extends Model
{
    use HasUlids;

    protected $fillable = ['stock_count_id', 'product_id', 'product_name', 'product_name_ar', 'revision', 'stock_at_count', 'counted_version', 'counted_at', 'counted_by_user_id', 'sku', 'barcode', 'unit', 'expected_quantity', 'counted_quantity', 'variance'];

    protected function casts(): array
    {
        return ['revision' => 'integer', 'counted_version' => 'integer', 'stock_at_count' => 'float', 'counted_at' => 'datetime', 'expected_quantity' => 'float', 'counted_quantity' => 'float', 'variance' => 'float'];
    }

    public function count(): BelongsTo
    {
        return $this->belongsTo(StockCount::class, 'stock_count_id');
    }

    public function product(): BelongsTo
    {
        return $this->belongsTo(Product::class);
    }
}
