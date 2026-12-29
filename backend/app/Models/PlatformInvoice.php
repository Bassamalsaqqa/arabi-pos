<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class PlatformInvoice extends Model
{
    use HasUlids;

    protected $fillable = ['tenant_id', 'subscription_id', 'invoice_number', 'amount', 'currency', 'period_start', 'period_end', 'issued_at', 'due_date', 'status', 'paid_at', 'payment_method', 'note',
        'service_from', 'service_until', 'due_on', 'plan_id', 'plan_name', 'plan_name_ar', 'billing_interval', 'rate', 'terms_version', 'override_reason',
        'replaces_invoice_id', 'payment_reference', 'revision'];

    public function tenant(): BelongsTo
    {
        // An archived practice shop's invoices still belong outside revenue summaries.
        return $this->belongsTo(Tenant::class)->withTrashed();
    }

    public function events(): HasMany
    {
        return $this->hasMany(PlatformInvoiceEvent::class, 'invoice_id')->orderBy('revision');
    }

    protected function casts(): array
    {
        return ['amount' => 'decimal:2', 'rate' => 'decimal:2', 'revision' => 'integer', 'period_start' => 'datetime', 'period_end' => 'datetime', 'issued_at' => 'datetime', 'due_date' => 'datetime', 'paid_at' => 'datetime'];
    }
}
