<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class SupplierBillPayment extends Model
{
    use HasUlids;

    protected $fillable = ['reversal_of_id', 'closed_sessions_at_posting', 'currency', 'supplier_bill_id', 'cash_session_id', 'created_by_user_id', 'idempotency_key', 'request_hash', 'amount', 'method', 'note', 'paid_at'];

    protected function casts(): array
    {
        return ['closed_sessions_at_posting' => 'integer', 'amount' => 'float', 'paid_at' => 'datetime'];
    }

    public function drawerEntries(): HasMany
    {
        return $this->hasMany(CashDrawerEvent::class, 'source_id')->whereIn('source_type', ['supplier_bill_payment', 'supplier_bill_reversal']);
    }
}
