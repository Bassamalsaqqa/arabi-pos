<?php

use Carbon\CarbonImmutable;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('tenants', fn (Blueprint $table) => $table->boolean('billing_managed')->default(false));
        DB::table('tenants')->whereIn('id', DB::table('platform_subscriptions')->select('tenant_id'))->update(['billing_managed' => true]);
        Schema::table('platform_plans', function (Blueprint $table): void {
            $table->unsignedInteger('revision')->default(1);
        });
        Schema::table('platform_subscriptions', function (Blueprint $table): void {
            // A legacy plan code alone cannot prove the original price or cadence.
            $table->string('billing_interval', 12)->nullable();
            $table->date('anchor_date')->nullable();
            $table->dateTime('original_trial_end')->nullable();
            $table->decimal('rate', 12, 2)->nullable();
            $table->string('currency', 3)->nullable();
            $table->unsignedInteger('revision')->default(1);
        });
        Schema::table('platform_invoices', function (Blueprint $table): void {
            $table->date('service_from')->nullable();
            $table->date('service_until')->nullable();
            $table->date('due_on')->nullable();
            $table->string('plan_id', 40)->nullable();
            $table->string('plan_name', 80)->nullable();
            $table->string('plan_name_ar', 80)->nullable();
            $table->string('billing_interval', 12)->nullable();
            $table->decimal('rate', 12, 2)->nullable();
            $table->unsignedInteger('terms_version')->nullable();
            $table->string('override_reason', 500)->nullable();
            $table->ulid('replaces_invoice_id')->nullable()->unique();
            $table->string('payment_reference', 120)->nullable();
            $table->unsignedInteger('revision')->default(1);
            $table->index(['tenant_id', 'service_from', 'service_until'], 'platform_invoice_period');
            $table->index(['status', 'due_on'], 'platform_outstanding');
        });
        Schema::create('platform_invoice_events', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('invoice_id')->constrained('platform_invoices')->restrictOnDelete();
            $table->foreignUlid('platform_admin_id')->nullable()->constrained()->restrictOnDelete();
            $table->unsignedInteger('revision');
            $table->string('kind', 24);
            $table->decimal('amount', 12, 2);
            $table->string('currency', 3);
            $table->date('effective_date');
            $table->dateTime('recorded_at');
            $table->string('payment_method', 80)->nullable();
            $table->string('reference', 120)->nullable();
            $table->string('reason', 500)->nullable();
            $table->ulid('related_payment_id')->nullable()->unique();
            $table->unique(['invoice_id', 'revision']);
            $table->index(['effective_date', 'kind'], 'platform_collections');
        });

        // Preserve the original instants. Compare old and new service periods by the same local dates.
        DB::table('platform_invoices')->chunkById(250, function ($batch): void {
            $day = fn ($date) => CarbonImmutable::parse($date, 'UTC')->setTimezone('Asia/Hebron')->toDateString();
            foreach ($batch as $row) {
                DB::table('platform_invoices')->where('id', $row->id)->update([
                    'service_from' => $day($row->period_start), 'service_until' => $day($row->period_end), 'due_on' => $day($row->due_date),
                ]);
            }
        });
        $this->markManualAccess();
        $this->reconcileTrials();
        $this->importCollections();
    }

    // Snapshot eligibility once. Old admin reads created periods without agreeing a rate or cadence.
    // Keep billing_managed true so losing this row still closes access.
    public function markManualAccess(): void
    {
        DB::table('platform_subscriptions')
            ->where('status', 'active')->where('billing_status', 'ok')
            ->whereNull(['cancelled_at', 'grace_ends_at', 'billing_interval', 'rate', 'currency', 'anchor_date'])
            ->where('revision', 1)
            ->whereColumn('starts_at', 'current_period_starts_at')
            ->whereColumn('renews_at', 'current_period_ends_at')
            // Converting an old trial to active left its original trial end behind.
            ->where(fn ($q) => $q->whereNull('trial_ends_at')
                ->orWhere(fn ($trial) => $trial->where('trial_ends_at', '<', now())
                    ->whereColumn('trial_ends_at', '>=', 'starts_at')
                    ->whereColumn('trial_ends_at', '<', 'current_period_ends_at')))
            ->whereExists(fn ($q) => $q->selectRaw('1')->from('tenants')
                ->join('platform_plans', 'platform_plans.code', '=', 'tenants.plan')
                ->whereColumn('tenants.id', 'platform_subscriptions.tenant_id')
                ->whereColumn('platform_plans.id', 'platform_subscriptions.plan_id')
                ->where('tenants.billing_managed', true)->whereNull('tenants.deleted_at')
                ->where('tenants.status', 'active')->whereIn('tenants.plan', ['basic', 'pro'])
                ->where('platform_plans.active', true))
            ->whereNotExists(fn ($q) => $q->selectRaw('1')->from('platform_audit_logs')
                ->where('target_type', 'subscription')->where('action', 'subscription.extended')
                ->whereColumn('target_id', 'platform_subscriptions.id'))
            ->select('id', 'starts_at', 'current_period_ends_at')
            ->chunkById(250, function ($rows): void {
                // Only the fixed 30-day window created automatically by initialSubscription.
                $ids = $rows->filter(fn ($row) => CarbonImmutable::parse($row->starts_at, 'UTC')
                    ->addDays(30)->toDateTimeString() === $row->current_period_ends_at)->pluck('id');
                DB::table('platform_subscriptions')->whereIn('id', $ids)->update(['legacy_manual_access' => true]);
            });
    }

    public function reconcileTrials(): void
    {
        // The old client extended only the period and renewal, leaving the original trial expiry behind.
        // An unaudited 30-day billing period is not evidence of an extension.
        DB::table('platform_subscriptions')->where('status', 'trialing')->whereNull('billing_interval')
            ->whereColumn('current_period_ends_at', '>', 'trial_ends_at')->whereColumn('renews_at', 'current_period_ends_at')
            ->whereIn('id', DB::table('platform_audit_logs')->select('target_id')
                ->where('action', 'subscription.extended')->where('target_type', 'subscription'))
            ->update(['original_trial_end' => DB::raw('trial_ends_at'), 'trial_ends_at' => DB::raw('current_period_ends_at')]);
    }

    public function importCollections(): void
    {
        $today = CarbonImmutable::now('Asia/Hebron')->toDateString();
        $day = fn ($date) => CarbonImmutable::parse($date, 'UTC')->setTimezone('Asia/Hebron')->toDateString();
        DB::table('platform_invoices')->whereNull('terms_version')->where('revision', 1)
            ->where('status', 'paid')->whereNotNull('paid_at')
            ->chunkById(250, function ($batch) use ($today, $day): void {
                $prior = DB::table('platform_invoice_events')->whereIn('invoice_id', $batch->pluck('id'))
                    ->where('revision', 1)->get()->keyBy('invoice_id');
                $events = [];
                foreach ($batch as $row) {
                    $paid = $day($row->paid_at);
                    $valid = $paid >= $day($row->issued_at) && $paid <= $today
                        && (! $row->updated_at || $paid <= $day($row->updated_at));

                    $kind = $valid ? 'payment' : 'payment_review';
                    if ($existing = $prior->get($row->id)) {
                        if ($existing->kind !== $kind || $existing->currency !== $row->currency
                            || $existing->amount !== $row->amount || $existing->effective_date !== $paid
                            || $existing->payment_method !== $row->payment_method || $existing->platform_admin_id !== null) {
                            throw new RuntimeException('An imported collection does not match the original invoice. Reconcile before retrying.');
                        }

                        continue;
                    }
                    $events[] = [
                        'id' => (string) Str::ulid(), 'invoice_id' => $row->id, 'revision' => 1,
                        'kind' => $kind, 'amount' => $row->amount,
                        'currency' => $row->currency, 'effective_date' => $paid,
                        'recorded_at' => $row->updated_at ?? $row->paid_at, 'payment_method' => $row->payment_method,
                    ];
                }
                if ($events) {
                    DB::table('platform_invoice_events')->insert($events);
                }
            });
    }

    public function down(): void
    {
        // Retain posted history when reverting application code after a release.
        if (DB::table('platform_invoice_events')->whereNotNull('platform_admin_id')->exists()
            || DB::table('platform_subscriptions')->whereNotNull('billing_interval')->exists()) {
            throw new RuntimeException('Retain financial history. Roll back code or restore a matching database archive.');
        }
        DB::table('platform_subscriptions')->whereNotNull('original_trial_end')
            ->update(['trial_ends_at' => DB::raw('original_trial_end')]);
        Schema::table('tenants', fn (Blueprint $table) => $table->dropColumn('billing_managed'));
        Schema::dropIfExists('platform_invoice_events');
        Schema::table('platform_invoices', function (Blueprint $table): void {
            $table->dropUnique(['replaces_invoice_id']);
            $table->dropIndex('platform_invoice_period');
            $table->dropIndex('platform_outstanding');
            $table->dropColumn(['service_from', 'service_until', 'due_on', 'plan_id', 'plan_name', 'plan_name_ar', 'billing_interval', 'rate', 'terms_version',
                'override_reason', 'replaces_invoice_id', 'payment_reference', 'revision']);
        });
        Schema::table('platform_subscriptions', function (Blueprint $table): void {
            $table->dropColumn(['billing_interval', 'anchor_date', 'original_trial_end', 'rate', 'currency', 'revision']);
        });
        Schema::table('platform_plans', fn (Blueprint $table) => $table->dropColumn('revision'));
    }
};
