<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class InventoryTransfer extends Model
{
    use HasUlids;

    protected $fillable = [
        'tenant_id', 'source_store_id', 'destination_store_id', 'created_by_user_id',
        'revision', 'transfer_number', 'status', 'note', 'sent_at', 'received_at', 'cancelled_at',
    ];

    protected function casts(): array
    {
        return ['revision' => 'integer', 'sent_at' => 'datetime', 'received_at' => 'datetime', 'cancelled_at' => 'datetime'];
    }

    public function sourceStore(): BelongsTo
    {
        return $this->belongsTo(Store::class, 'source_store_id');
    }

    public function destinationStore(): BelongsTo
    {
        return $this->belongsTo(Store::class, 'destination_store_id');
    }

    public function items(): HasMany
    {
        return $this->hasMany(InventoryTransferItem::class);
    }

    public function resolutions(): HasMany
    {
        return $this->hasMany(InventoryTransferResolution::class);
    }

    public function receipts(): HasMany
    {
        return $this->hasMany(InventoryTransferReceipt::class);
    }
}
