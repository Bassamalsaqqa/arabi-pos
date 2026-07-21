<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class Customer extends Model
{
    use HasUlids, SoftDeletes;

    protected $fillable = ['store_id', 'name', 'phone', 'note', 'total_debt'];

    protected function casts(): array
    {
        return ['total_debt' => 'float'];
    }

    public function store(): BelongsTo
    {
        return $this->belongsTo(Store::class);
    }

    public function debtMovements(): HasMany
    {
        return $this->hasMany(CustomerDebtMovement::class);
    }
}
