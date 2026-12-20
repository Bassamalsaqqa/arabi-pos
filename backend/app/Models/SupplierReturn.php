<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;

class SupplierReturn extends Model
{
    use HasUlids;

    protected $fillable = ['store_id', 'purchase_order_id', 'created_by_user_id', 'idempotency_key', 'request_hash', 'status', 'reason', 'returned_at'];

    protected function casts(): array
    {
        return ['returned_at' => 'datetime'];
    }

    public function items(): HasMany
    {
        return $this->hasMany(SupplierReturnItem::class);
    }

    public function credit(): HasOne
    {
        return $this->hasOne(SupplierCredit::class);
    }
}
