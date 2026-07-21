<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('customer_debt_movements', function (Blueprint $table): void {
            $table->string('idempotency_key', 100)->nullable()->after('created_by_user_id');
            $table->string('request_hash', 64)->nullable()->after('idempotency_key');
            $table->unique(['store_id', 'idempotency_key']);
        });
    }

    public function down(): void
    {
        Schema::table('customer_debt_movements', function (Blueprint $table): void {
            $table->dropUnique(['store_id', 'idempotency_key']);
            $table->dropColumn(['idempotency_key', 'request_hash']);
        });
    }
};
