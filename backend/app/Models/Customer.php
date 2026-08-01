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

    protected $fillable = [
        'store_id', 'name', 'phone', 'email', 'address', 'note', 'total_debt', 'store_credit_balance',
        'credit_limit', 'payment_terms_days', 'active',
    ];

    protected function casts(): array
    {
        return [
            'total_debt' => 'float',
            'store_credit_balance' => 'float',
            'credit_limit' => 'float',
            'payment_terms_days' => 'integer',
            'active' => 'boolean',
        ];
    }

    public function store(): BelongsTo
    {
        return $this->belongsTo(Store::class);
    }

    public function debtMovements(): HasMany
    {
        return $this->hasMany(CustomerDebtMovement::class);
    }

    public function storeCreditMovements(): HasMany
    {
        return $this->hasMany(CustomerStoreCreditMovement::class);
    }

    public function orders(): HasMany
    {
        return $this->hasMany(Order::class);
    }
}
