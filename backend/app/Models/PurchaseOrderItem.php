<?php

namespace App\Models;

use App\Support\StockQuantity;
use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class PurchaseOrderItem extends Model
{
    use HasUlids;

    protected $fillable = ['product_name_ar', 'purchase_order_id', 'product_id', 'product_name', 'sku', 'barcode', 'unit', 'ordered_quantity', 'accepted_quantity', 'damaged_quantity', 'rejected_quantity', 'returned_quantity', 'estimated_unit_cost'];

    protected function casts(): array
    {
        return ['ordered_quantity' => 'float', 'accepted_quantity' => 'float', 'damaged_quantity' => 'float', 'rejected_quantity' => 'float', 'returned_quantity' => 'float', 'estimated_unit_cost' => 'float'];
    }

    public function purchaseOrder(): BelongsTo
    {
        return $this->belongsTo(PurchaseOrder::class);
    }

    public function outstanding(): int
    {
        return StockQuantity::units($this->ordered_quantity) - StockQuantity::units($this->accepted_quantity)
            - StockQuantity::units($this->damaged_quantity) - StockQuantity::units($this->rejected_quantity);
    }
}
