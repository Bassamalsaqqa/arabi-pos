<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class StockCountItem extends Model
{
    use HasUlids;

    protected $fillable = ['stock_count_id', 'product_id', 'product_name', 'sku', 'barcode', 'unit', 'expected_quantity', 'counted_quantity', 'variance'];

    protected function casts(): array
    {
        return ['expected_quantity' => 'float', 'counted_quantity' => 'float', 'variance' => 'float'];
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
