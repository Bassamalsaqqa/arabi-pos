<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class InventoryTransferItem extends Model
{
    use HasUlids;

    protected $fillable = [
        'inventory_transfer_id', 'source_product_id', 'destination_product_id',
        'product_name', 'product_name_ar', 'sku', 'barcode', 'unit', 'unit_cost_snapshot', 'cost_basis_cents', 'cost_basis_units', 'unit_cost_known', 'requested_quantity',
        'sent_quantity', 'received_quantity',
    ];

    protected function casts(): array
    {
        return [
            'unit_cost_snapshot' => 'float', 'unit_cost_known' => 'boolean', 'requested_quantity' => 'float',
            'sent_quantity' => 'float', 'received_quantity' => 'float',
        ];
    }

    public function transfer(): BelongsTo
    {
        return $this->belongsTo(InventoryTransfer::class, 'inventory_transfer_id');
    }
}
