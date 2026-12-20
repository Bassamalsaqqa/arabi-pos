<?php

use App\Support\PlatformBillingService;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('platform_audit_logs', function (Blueprint $table): void {
            $table->ulid('tenant_id')->nullable();
            $table->index(['tenant_id', 'created_at'], 'platform_history');
            $table->string('reason', 500)->nullable();
            $table->string('idempotency_key', 100)->nullable();
            $table->char('request_hash', 64)->nullable();
            $table->unique(['platform_admin_id', 'idempotency_key'], 'platform_retry');
        });

        if (! DB::table('platform_plans')->exists()) {
            app(PlatformBillingService::class)->ensurePlans();
        }

        // Link historical events without rewriting the original snapshots.
        DB::table('platform_audit_logs')->where('target_type', 'tenant')
            ->update(['tenant_id' => DB::raw('target_id')]);
        foreach (['store' => 'stores', 'invoice' => 'platform_invoices', 'subscription' => 'platform_subscriptions'] as $type => $source) {
            DB::table('platform_audit_logs')->where('target_type', $type)->update([
                'tenant_id' => DB::raw("(select tenant_id from {$source} where id = platform_audit_logs.target_id)"),
            ]);
        }
    }

    public function down(): void
    {
        Schema::table('platform_audit_logs', function (Blueprint $table): void {
            $table->dropUnique('platform_retry');
            $table->dropIndex('platform_history');
            $table->dropColumn(['tenant_id', 'reason', 'idempotency_key', 'request_hash']);
        });
    }
};
