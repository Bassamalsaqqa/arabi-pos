<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class PlatformAuditLog extends Model
{
    use HasUlids;

    public const UPDATED_AT = null;

    protected $fillable = [
        'platform_admin_id', 'action', 'target_type', 'target_id',
        'tenant_id', 'reason', 'idempotency_key', 'request_hash',
        'before_json', 'after_json', 'ip_address', 'user_agent',
    ];

    protected $hidden = ['idempotency_key', 'request_hash', 'ip_address', 'user_agent'];

    public function admin(): BelongsTo
    {
        return $this->belongsTo(PlatformAdmin::class, 'platform_admin_id');
    }

    protected function casts(): array
    {
        return ['before_json' => 'array', 'after_json' => 'array'];
    }
}
