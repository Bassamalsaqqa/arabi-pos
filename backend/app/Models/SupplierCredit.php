<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class SupplierCredit extends Model
{
    use HasUlids;

    protected $fillable = ['store_id', 'supplier_id', 'supplier_return_id', 'source_bill_id', 'amount', 'currency'];

    public function sourceBill(): BelongsTo
    {
        return $this->belongsTo(SupplierBill::class);
    }

    public function applications(): HasMany
    {
        return $this->hasMany(SupplierCreditApplication::class);
    }
}
