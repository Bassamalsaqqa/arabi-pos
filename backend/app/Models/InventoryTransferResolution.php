<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;

class InventoryTransferResolution extends Model
{
    use HasUlids;

    protected $fillable = ['inventory_transfer_id', 'inventory_transfer_item_id', 'store_id', 'created_by_user_id',
        'action', 'from_rejected', 'quantity', 'reason'];

    protected function casts(): array
    {
        return ['quantity' => 'float', 'from_rejected' => 'boolean'];
    }
}
