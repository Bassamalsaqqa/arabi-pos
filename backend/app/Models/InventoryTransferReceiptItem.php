<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class InventoryTransferReceiptItem extends Model
{
    use HasUlids;

    protected $fillable = [
        'inventory_transfer_receipt_id', 'inventory_transfer_item_id',
        'destination_product_id', 'quantity',
    ];

    protected function casts(): array
    {
        return ['quantity' => 'float'];
    }

    public function receipt(): BelongsTo
    {
        return $this->belongsTo(InventoryTransferReceipt::class, 'inventory_transfer_receipt_id');
    }
}
