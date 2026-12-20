<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class CashSession extends Model
{
    use HasUlids;

    protected $fillable = ['opened_by_name', 'closed_by_name', 'approved_by_name', 'opening_key', 'opening_hash', 'closing_hash', 'closing_snapshot', 'store_id', 'opened_by_user_id', 'closed_by_user_id', 'opened_at', 'closed_at', 'opening_float', 'closing_amount', 'expected_cash', 'difference', 'status', 'open_key', 'notes', 'denomination_counts', 'closing_method', 'variance_reason', 'close_approved_by_user_id'];

    protected function casts(): array
    {
        return ['closing_snapshot' => 'array', 'opened_at' => 'datetime', 'closed_at' => 'datetime', 'opening_float' => 'float', 'closing_amount' => 'float', 'expected_cash' => 'float', 'difference' => 'float', 'denomination_counts' => 'array'];
    }

    public function store(): BelongsTo
    {
        return $this->belongsTo(Store::class);
    }

    public function orders(): HasMany
    {
        return $this->hasMany(Order::class);
    }

    public function drawerEvents(): HasMany
    {
        return $this->hasMany(CashDrawerEvent::class);
    }
}
