<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('cash_sessions', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->cascadeOnDelete();
            $table->foreignUlid('opened_by_user_id')->constrained('users')->restrictOnDelete();
            $table->foreignUlid('closed_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('opened_at');
            $table->timestamp('closed_at')->nullable();
            $table->decimal('opening_float', 12, 2);
            $table->decimal('closing_amount', 12, 2)->nullable();
            $table->decimal('expected_cash', 12, 2)->nullable();
            $table->decimal('difference', 12, 2)->nullable();
            $table->string('status', 20)->default('open');
            $table->string('open_key', 26)->nullable()->unique();
            $table->text('notes')->nullable();
            $table->timestamps();
            $table->index(['store_id', 'status']);
        });

        Schema::create('customers', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->cascadeOnDelete();
            $table->string('name', 160);
            $table->string('phone', 40)->nullable();
            $table->text('note')->nullable();
            $table->decimal('total_debt', 12, 2)->default(0);
            $table->timestamps();
            $table->softDeletes();
            $table->index(['store_id', 'name']);
        });

        Schema::create('store_receipt_sequences', function (Blueprint $table): void {
            $table->foreignUlid('store_id')->primary()->constrained()->cascadeOnDelete();
            $table->unsignedBigInteger('next_number')->default(1);
            $table->timestamps();
        });

        Schema::create('orders', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->cascadeOnDelete();
            $table->string('receipt_number', 40);
            $table->string('idempotency_key', 100);
            $table->string('request_hash', 64);
            $table->foreignUlid('cash_session_id')->nullable()->constrained()->restrictOnDelete();
            $table->foreignUlid('cashier_id')->constrained('users')->restrictOnDelete();
            $table->foreignUlid('customer_id')->nullable()->constrained()->nullOnDelete();
            $table->decimal('subtotal', 12, 2);
            $table->decimal('discount', 12, 2)->default(0);
            $table->decimal('total', 12, 2);
            $table->string('status', 30);
            $table->foreignUlid('refund_of_order_id')->nullable()->constrained('orders')->restrictOnDelete();
            $table->decimal('refunded_amount', 12, 2)->default(0);
            $table->string('void_reason', 500)->nullable();
            $table->timestamp('voided_at')->nullable();
            $table->foreignUlid('voided_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->string('refund_reason', 500)->nullable();
            $table->text('note')->nullable();
            $table->timestamps();
            $table->unique(['store_id', 'receipt_number']);
            $table->unique(['store_id', 'idempotency_key']);
            $table->index(['store_id', 'created_at']);
            $table->index(['store_id', 'status']);
            $table->index('cash_session_id');
        });

        Schema::create('order_items', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('order_id')->constrained()->cascadeOnDelete();
            $table->foreignUlid('product_id')->nullable()->constrained()->nullOnDelete();
            $table->string('name', 160);
            $table->decimal('unit_price', 12, 2);
            $table->decimal('unit_cost_snapshot', 12, 2)->nullable();
            $table->decimal('quantity', 12, 3);
            $table->decimal('line_total', 12, 2);
            $table->foreignUlid('refund_of_order_item_id')->nullable()->constrained('order_items')->restrictOnDelete();
            $table->timestamps();
            $table->index('order_id');
        });

        Schema::create('order_item_modifiers', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('order_item_id')->constrained()->cascadeOnDelete();
            $table->ulid('group_id')->nullable();
            $table->ulid('option_id')->nullable();
            $table->string('name', 120);
            $table->decimal('price_delta', 12, 2);
            $table->timestamps();
            $table->index('order_item_id');
        });

        Schema::create('payments', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('order_id')->constrained()->cascadeOnDelete();
            $table->string('method', 20);
            $table->decimal('amount', 12, 2);
            $table->decimal('tendered_amount', 12, 2)->nullable();
            $table->decimal('change_amount', 12, 2)->nullable();
            $table->foreignUlid('customer_id')->nullable()->constrained()->nullOnDelete();
            $table->timestamps();
            $table->index(['customer_id', 'method']);
        });

        Schema::create('customer_debt_movements', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->cascadeOnDelete();
            $table->foreignUlid('customer_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('order_id')->nullable()->constrained()->restrictOnDelete();
            $table->foreignUlid('created_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->string('type', 20);
            $table->decimal('amount', 12, 2);
            $table->decimal('balance_after', 12, 2);
            $table->text('note')->nullable();
            $table->timestamps();
            $table->index(['store_id', 'customer_id', 'created_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('customer_debt_movements');
        Schema::dropIfExists('payments');
        Schema::dropIfExists('order_item_modifiers');
        Schema::dropIfExists('order_items');
        Schema::dropIfExists('orders');
        Schema::dropIfExists('store_receipt_sequences');
        Schema::dropIfExists('customers');
        Schema::dropIfExists('cash_sessions');
    }
};
