<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class StockMovement extends Model
{
    use HasUlids;

    protected $fillable = [
        'store_id', 'product_id', 'created_by_user_id', 'delta', 'balance_after',
        'unit_cost_snapshot', 'cost_basis_cents', 'cost_basis_units', 'reason', 'note', 'reference_type', 'reference_id',
    ];

    protected function casts(): array
    {
        return ['delta' => 'float', 'balance_after' => 'float', 'unit_cost_snapshot' => 'float'];
    }

    public function product(): BelongsTo
    {
        return $this->belongsTo(Product::class);
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by_user_id');
    }
}
