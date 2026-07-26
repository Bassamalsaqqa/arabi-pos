<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;

class IntegrationIncident extends Model
{
    use HasUlids;

    protected $fillable = [
        'store_id', 'integration', 'operation', 'error_code', 'message',
        'context', 'occurred_at', 'resolved_at',
    ];

    protected function casts(): array
    {
        return ['context' => 'array', 'occurred_at' => 'datetime', 'resolved_at' => 'datetime'];
    }
}
