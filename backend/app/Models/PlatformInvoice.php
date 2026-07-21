<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;

class PlatformInvoice extends Model
{
    use HasUlids;

    protected $fillable = ['tenant_id', 'subscription_id', 'invoice_number', 'amount', 'currency', 'period_start', 'period_end', 'issued_at', 'due_date', 'status', 'paid_at', 'payment_method', 'note'];

    protected function casts(): array
    {
        return ['amount' => 'float', 'period_start' => 'datetime', 'period_end' => 'datetime', 'issued_at' => 'datetime', 'due_date' => 'datetime', 'paid_at' => 'datetime'];
    }
}
