<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;

class ApprovalGrant extends Model
{
    use HasUlids;

    protected $fillable = [
        'store_id', 'register_id', 'requested_by_user_id',
        'approved_by_user_id', 'action', 'operation_hash', 'token_hash', 'expires_at', 'used_at',
    ];

    protected $hidden = ['token_hash', 'operation_hash'];

    protected function casts(): array
    {
        return ['expires_at' => 'datetime', 'used_at' => 'datetime'];
    }
}
