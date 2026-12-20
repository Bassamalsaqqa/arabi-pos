<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('collection_return_claims', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('customer_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('movement_id')->constrained('customer_debt_movements')->restrictOnDelete();
            $table->foreignUlid('user_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('register_id')->nullable()->constrained()->restrictOnDelete();
            $table->foreignUlid('cash_session_id')->nullable()->constrained()->restrictOnDelete();
            $table->string('command_key', 100);
            $table->string('reason', 500);
            $table->json('snapshot');
            // A missing response or end of shift cannot release a payout. Retain completed attempts.
            $table->boolean('active')->nullable()->default(true);
            $table->foreignUlid('resolved_by_user_id')->nullable()->constrained('users')->restrictOnDelete();
            $table->foreignUlid('reversal_id')->nullable()->constrained('customer_debt_movements')->restrictOnDelete();
            $table->timestamps();
            $table->unique(['store_id', 'command_key']);
            $table->unique(['customer_id', 'active']);
            $table->index(['store_id', 'active', 'cash_session_id'], 'pending_drawer_returns');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('collection_return_claims');
    }
};
