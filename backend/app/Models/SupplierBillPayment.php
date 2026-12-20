<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;

class SupplierBillPayment extends Model
{
    use HasUlids;

    protected $fillable = ['currency', 'supplier_bill_id', 'cash_session_id', 'created_by_user_id', 'idempotency_key', 'request_hash', 'amount', 'method', 'note', 'paid_at'];

    protected function casts(): array
    {
        return ['amount' => 'float', 'paid_at' => 'datetime'];
    }
}
