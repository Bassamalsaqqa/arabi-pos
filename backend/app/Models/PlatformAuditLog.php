<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;

class PlatformAuditLog extends Model
{
    use HasUlids;

    public const UPDATED_AT = null;

    protected $fillable = [
        'platform_admin_id', 'action', 'target_type', 'target_id',
        'before_json', 'after_json', 'ip_address', 'user_agent',
    ];

    protected function casts(): array
    {
        return ['before_json' => 'array', 'after_json' => 'array'];
    }
}
