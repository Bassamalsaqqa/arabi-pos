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
        // Import only evidenced collections. Unknown payment dates stay unknown for review.
        DB::table('platform_invoices')->where('status', 'paid')->whereNotNull('paid_at')
            ->chunkById(250, function ($batch): void {
                DB::table('platform_invoice_events')->insert($batch->map(fn ($row) => [
                    'id' => (string) Str::ulid(), 'invoice_id' => $row->id, 'revision' => 1, 'kind' => 'payment',
                    'amount' => $row->amount, 'currency' => $row->currency,
                    'effective_date' => CarbonImmutable::parse($row->paid_at, 'UTC')->setTimezone('Asia/Hebron')->toDateString(),
                    'recorded_at' => $row->updated_at ?? $row->paid_at,
                    'payment_method' => $row->payment_method,
                ])->all());
            });
    }

    public function down(): void
    {
        // Retain posted history when reverting application code after a release.
        if (DB::table('platform_invoice_events')->whereNotNull('platform_admin_id')->exists()
            || DB::table('platform_subscriptions')->whereNotNull('billing_interval')->exists()) {
            throw new RuntimeException('Retain financial history. Roll back code or restore a matching database archive.');
        }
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
            $table->dropColumn(['billing_interval', 'anchor_date', 'rate', 'currency', 'revision']);
        });
        Schema::table('platform_plans', fn (Blueprint $table) => $table->dropColumn('revision'));
    }
};
