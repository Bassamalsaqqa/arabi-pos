<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Laravel\Sanctum\HasApiTokens;

class PlatformAdmin extends Authenticatable
{
    use HasApiTokens, HasUlids;

    protected $fillable = ['name', 'email', 'password', 'active'];

    protected $hidden = ['password'];

    protected function casts(): array
    {
        return ['active' => 'boolean', 'password' => 'hashed'];
    }
}
