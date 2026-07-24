<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('cash_drawer_events', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->ulid('store_id')->index();
            $table->ulid('cash_session_id')->index();
            $table->ulid('register_id')->nullable()->index();
            $table->ulid('created_by_user_id')->nullable()->index();
            $table->ulid('approved_by_user_id')->nullable()->index();
            $table->string('type', 32);
            $table->decimal('amount', 14, 2);
            $table->string('reason_code', 80)->nullable();
            $table->string('reason_note', 500)->nullable();
            $table->string('source_type', 50);
            $table->ulid('source_id');
            $table->string('idempotency_key', 100)->nullable();
            $table->char('request_hash', 64)->nullable();
            $table->timestamp('created_at')->useCurrent();

            $table->foreign('store_id')->references('id')->on('stores');
            $table->foreign('cash_session_id')->references('id')->on('cash_sessions');
            $table->foreign('register_id')->references('id')->on('registers');
            $table->foreign('created_by_user_id')->references('id')->on('users');
            $table->foreign('approved_by_user_id')->references('id')->on('users');
            $table->unique(['cash_session_id', 'source_type', 'source_id'], 'cash_drawer_source_unique');
            $table->unique(['store_id', 'idempotency_key'], 'cash_drawer_idempotency_unique');
        });

        Schema::table('cash_sessions', function (Blueprint $table): void {
            $table->json('denomination_counts')->nullable();
            $table->string('closing_method', 20)->nullable();
            $table->string('variance_reason', 500)->nullable();
            $table->ulid('close_approved_by_user_id')->nullable()->index();
            $table->foreign('close_approved_by_user_id')->references('id')->on('users');
        });
    }

    public function down(): void
    {
        Schema::table('cash_sessions', function (Blueprint $table): void {
            $table->dropForeign(['close_approved_by_user_id']);
            $table->dropIndex(['close_approved_by_user_id']);
            $table->dropColumn(['denomination_counts', 'closing_method', 'variance_reason', 'close_approved_by_user_id']);
        });
        Schema::dropIfExists('cash_drawer_events');
    }
};
