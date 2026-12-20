<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class SupplierCreditApplication extends Model
{
    use HasUlids;

    protected $fillable = ['supplier_credit_id', 'supplier_bill_id', 'created_by_user_id', 'amount'];

    public function credit(): BelongsTo
    {
        return $this->belongsTo(SupplierCredit::class, 'supplier_credit_id');
    }
}
