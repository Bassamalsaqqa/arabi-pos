<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class CashDrawerEvent extends Model
{
    use HasUlids;

    public const UPDATED_AT = null;

    protected $fillable = ['currency',
        'store_id', 'cash_session_id', 'register_id', 'created_by_user_id',
        'approved_by_user_id', 'type', 'amount', 'reason_code', 'reason_note',
        'source_type', 'source_id', 'idempotency_key',
        'request_hash',
    ];

    protected function casts(): array
    {
        return ['amount' => 'float'];
    }

    public function session(): BelongsTo
    {
        return $this->belongsTo(CashSession::class, 'cash_session_id');
    }
}
