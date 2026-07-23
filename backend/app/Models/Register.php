<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;

class Register extends Model
{
    use HasUlids;

    protected $fillable = ['store_id', 'name', 'code', 'active', 'last_seen_at'];

    protected function casts(): array
    {
        return ['active' => 'boolean', 'last_seen_at' => 'datetime'];
    }
}
