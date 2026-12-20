<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('card_return_claims', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('order_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('exchange_order_id')->nullable()->constrained('orders')->restrictOnDelete();
            $table->foreignUlid('customer_id')->nullable()->constrained()->restrictOnDelete();
            $table->foreignUlid('user_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('register_id')->nullable()->constrained()->restrictOnDelete();
            $table->foreignUlid('cash_session_id')->constrained()->restrictOnDelete();
            $table->string('kind', 10);
            $table->string('command_key', 100);
            // Preserve validated line order for replay, including on MySQL.
            $table->longText('body');
            $table->json('snapshot');
            $table->boolean('active')->nullable()->default(true);
            $table->foreignUlid('resolved_by_user_id')->nullable()->constrained('users')->restrictOnDelete();
            $table->foreignUlid('document_id')->nullable()->constrained('orders')->restrictOnDelete();
            $table->timestamps();
            $table->unique(['store_id', 'command_key']);
            $table->unique(['order_id', 'active']);
            $table->index(['store_id', 'active', 'cash_session_id'], 'pending_card_returns');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('card_return_claims');
    }
};
