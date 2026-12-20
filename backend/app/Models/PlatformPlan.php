<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class PlatformPlan extends Model
{
    public $incrementing = false;

    protected $keyType = 'string';

    protected $fillable = ['id', 'code', 'name', 'name_ar', 'description', 'description_ar', 'monthly_price', 'yearly_price', 'currency', 'max_branches', 'max_users', 'max_products', 'features', 'features_ar', 'capabilities', 'active', 'sort_order', 'revision'];

    protected function casts(): array
    {
        return ['revision' => 'integer', 'monthly_price' => 'float', 'yearly_price' => 'float', 'features' => 'array', 'features_ar' => 'array', 'capabilities' => 'array', 'active' => 'boolean'];
    }
}
