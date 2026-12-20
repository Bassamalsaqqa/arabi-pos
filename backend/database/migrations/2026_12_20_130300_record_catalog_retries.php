<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('business_audit_logs', function (Blueprint $table): void {
            $table->string('idempotency_key', 100)->nullable();
            $table->char('request_hash', 64)->nullable();
            $table->unique(['store_id', 'idempotency_key'], 'business_actions_once');
        });
    }

    public function down(): void
    {
        Schema::table('business_audit_logs', function (Blueprint $table): void {
            $table->dropUnique('business_actions_once');
            $table->dropColumn(['idempotency_key', 'request_hash']);
        });
    }
};
