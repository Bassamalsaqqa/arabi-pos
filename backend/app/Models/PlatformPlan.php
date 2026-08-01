<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class PlatformPlan extends Model
{
    public $incrementing = false;

    protected $keyType = 'string';

    protected $fillable = ['id', 'code', 'name', 'name_ar', 'monthly_price', 'yearly_price', 'currency', 'max_branches', 'max_users', 'max_products', 'features', 'capabilities', 'active', 'sort_order'];

    protected function casts(): array
    {
        return ['monthly_price' => 'float', 'yearly_price' => 'float', 'features' => 'array', 'capabilities' => 'array', 'active' => 'boolean'];
    }
}
