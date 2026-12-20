<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class StockCount extends Model
{
    use HasUlids;

    protected $fillable = ['store_id', 'type', 'status', 'name', 'notes', 'created_by_user_id', 'submitted_by_user_id', 'approved_by_user_id', 'started_at', 'submitted_at', 'approved_at', 'cancelled_at', 'review_version'];

    protected function casts(): array
    {
        return ['review_version' => 'integer', 'started_at' => 'datetime', 'submitted_at' => 'datetime', 'approved_at' => 'datetime', 'cancelled_at' => 'datetime'];
    }

    public function store(): BelongsTo
    {
        return $this->belongsTo(Store::class);
    }

    public function items(): HasMany
    {
        return $this->hasMany(StockCountItem::class);
    }
}
