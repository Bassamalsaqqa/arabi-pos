<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class PlatformSubscription extends Model
{
    use HasUlids;

    protected $fillable = ['tenant_id', 'plan_id', 'status', 'starts_at', 'trial_ends_at', 'current_period_starts_at', 'current_period_ends_at', 'renews_at', 'cancelled_at', 'grace_ends_at', 'billing_status', 'manual_note',
        'billing_interval', 'anchor_date', 'rate', 'currency', 'revision', 'paused_from'];

    public function tenant(): BelongsTo
    {
        return $this->belongsTo(Tenant::class);
    }

    public function plan(): BelongsTo
    {
        return $this->belongsTo(PlatformPlan::class);
    }

    /** A suspended import can lack a recorded prior state. Old paid conversions retained trial dates. */
    public function unpausedStatus(): ?string
    {
        if ($this->status !== 'suspended') {
            return $this->status;
        }

        return $this->paused_from['status'] ?? null;
    }

    public function collectionStatus(): string
    {
        $status = $this->billing_status === 'paused' ? ($this->paused_from['billing_status'] ?? 'ok') : $this->billing_status;
        if (in_array($status, ['due', 'overdue'], true)) {
            return $status;
        }

        return $this->unpausedStatus() === 'past_due' ? 'overdue' : 'ok';
    }

    protected function casts(): array
    {
        return ['legacy_manual_access' => 'boolean', 'paused_from' => 'array', 'rate' => 'decimal:2', 'revision' => 'integer', 'starts_at' => 'datetime', 'trial_ends_at' => 'datetime', 'current_period_starts_at' => 'datetime', 'current_period_ends_at' => 'datetime', 'renews_at' => 'datetime', 'cancelled_at' => 'datetime', 'grace_ends_at' => 'datetime'];
    }
}
