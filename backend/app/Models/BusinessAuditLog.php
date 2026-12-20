<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;

class BusinessAuditLog extends Model
{
    use HasUlids;

    protected $fillable = ['store_id', 'user_id', 'action', 'target_type', 'target_id', 'metadata', 'ip_address', 'user_agent', 'idempotency_key', 'request_hash', 'reconciled_ticket'];

    protected function casts(): array
    {
        return ['metadata' => 'array'];
    }
}
