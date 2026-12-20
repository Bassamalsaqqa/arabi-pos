<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;

class PlatformInvoiceEvent extends Model
{
    use HasUlids;

    public $timestamps = false;

    protected $fillable = [
        'invoice_id', 'revision', 'platform_admin_id', 'kind', 'amount', 'currency', 'effective_date',
        'recorded_at', 'payment_method', 'reference', 'reason', 'related_payment_id',
    ];

    protected function casts(): array
    {
        return ['amount' => 'decimal:2', 'effective_date' => 'immutable_date', 'recorded_at' => 'immutable_datetime'];
    }
}
