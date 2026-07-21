<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class CustomerDebtMovement extends Model
{
    use HasUlids;

    protected $fillable = ['store_id', 'customer_id', 'order_id', 'created_by_user_id', 'idempotency_key', 'request_hash', 'type', 'amount', 'balance_after', 'note'];

    protected function casts(): array
    {
        return ['amount' => 'float', 'balance_after' => 'float'];
    }

    public function customer(): BelongsTo
    {
        return $this->belongsTo(Customer::class);
    }
}
