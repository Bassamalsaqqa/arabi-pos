<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class CustomerDebtMovement extends Model
{
    use HasUlids;

    protected $fillable = ['currency', 'receipt_snapshot', 'source', 'method', 'cash_session_id', 'reversal_of_id', 'effective_date', 'terminal_reference',
        'store_id', 'customer_id', 'order_id', 'created_by_user_id',
        'idempotency_key', 'request_hash', 'reference_number', 'type',
        'amount', 'balance_after', 'due_at', 'note',
    ];

    protected function casts(): array
    {
        return ['receipt_snapshot' => 'array', 'amount' => 'float', 'balance_after' => 'float', 'due_at' => 'datetime'];
    }

    public function order(): BelongsTo
    {
        return $this->belongsTo(Order::class);
    }

    public function customer(): BelongsTo
    {
        return $this->belongsTo(Customer::class);
    }
}
