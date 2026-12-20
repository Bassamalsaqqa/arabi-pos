<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('held_orders', function (Blueprint $table): void {
            $table->string('idempotency_key', 100)->nullable();
            $table->string('request_hash', 64)->nullable();
            $table->ulid('register_id')->nullable();
            $table->unique(['store_id', 'idempotency_key']);
        });
    }

    public function down(): void
    {
        Schema::table('held_orders', function (Blueprint $table): void {
            $table->dropUnique(['store_id', 'idempotency_key']);
            $table->dropColumn(['idempotency_key', 'request_hash', 'register_id']);
        });
    }
};
