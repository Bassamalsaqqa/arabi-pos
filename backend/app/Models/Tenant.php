<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasManyThrough;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\SoftDeletes;

class Tenant extends Model
{
    use HasUlids, SoftDeletes;

    protected $fillable = ['company_code', 'name', 'name_ar', 'owner_name', 'owner_email', 'city', 'plan', 'status', 'is_practice', 'practice_source_id'];

    protected function casts(): array
    {
        return ['is_practice' => 'boolean'];
    }

    public function realTenant(): HasOne
    {
        return $this->hasOne(self::class, 'practice_source_id')->withTrashed();
    }

    public function stores(): HasMany
    {
        return $this->hasMany(Store::class);
    }

    public function subscription(): HasOne
    {
        return $this->hasOne(PlatformSubscription::class);
    }

    public function openShifts(): HasManyThrough
    {
        return $this->hasManyThrough(CashSession::class, Store::class)->where('cash_sessions.status', 'open');
    }

    public function products(): HasManyThrough
    {
        return $this->hasManyThrough(Product::class, Store::class);
    }

    public function users(): HasMany
    {
        return $this->hasMany(User::class);
    }
}
