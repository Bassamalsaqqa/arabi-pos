<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('purchase_orders', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->cascadeOnDelete();
            $table->foreignUlid('supplier_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('created_by_user_id')->constrained('users')->restrictOnDelete();
            $table->string('order_number', 40);
            $table->string('supplier_name', 160);
            $table->string('status', 30)->default('draft');
            $table->date('expected_date')->nullable();
            $table->decimal('estimated_total', 12, 2)->default(0);
            $table->text('note')->nullable();
            $table->timestamp('sent_at')->nullable();
            $table->timestamp('received_at')->nullable();
            $table->timestamp('cancelled_at')->nullable();
            $table->timestamps();
            $table->unique(['store_id', 'order_number']);
            $table->index(['store_id', 'status']);
        });

        Schema::create('purchase_order_items', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('purchase_order_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('product_id')->constrained()->restrictOnDelete();
            $table->string('product_name', 160);
            $table->string('sku', 80)->nullable();
            $table->string('unit', 20);
            $table->decimal('ordered_quantity', 12, 3);
            $table->decimal('accepted_quantity', 12, 3)->default(0);
            $table->decimal('damaged_quantity', 12, 3)->default(0);
            $table->decimal('rejected_quantity', 12, 3)->default(0);
            $table->decimal('returned_quantity', 12, 3)->default(0);
            $table->decimal('estimated_unit_cost', 12, 2);
            $table->timestamps();
            $table->unique(['purchase_order_id', 'product_id']);
        });

        Schema::create('purchase_receipts', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->cascadeOnDelete();
            $table->foreignUlid('purchase_order_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('received_by_user_id')->constrained('users')->restrictOnDelete();
            $table->string('idempotency_key', 100);
            $table->string('request_hash', 64);
            $table->string('supplier_invoice_number', 120)->nullable();
            $table->text('note')->nullable();
            $table->timestamp('received_at');
            $table->timestamps();
            $table->unique(['purchase_order_id', 'idempotency_key']);
        });

        Schema::create('purchase_receipt_items', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('purchase_receipt_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('purchase_order_item_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('product_id')->constrained()->restrictOnDelete();
            $table->decimal('accepted_quantity', 12, 3)->default(0);
            $table->decimal('damaged_quantity', 12, 3)->default(0);
            $table->decimal('rejected_quantity', 12, 3)->default(0);
            $table->decimal('backordered_quantity', 12, 3)->default(0);
            $table->decimal('unit_cost', 12, 2);
            $table->timestamps();
        });

        Schema::create('supplier_returns', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->cascadeOnDelete();
            $table->foreignUlid('purchase_order_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('created_by_user_id')->constrained('users')->restrictOnDelete();
            $table->string('idempotency_key', 100);
            $table->string('request_hash', 64);
            $table->string('status', 20)->default('completed');
            $table->string('reason', 300);
            $table->timestamp('returned_at');
            $table->timestamps();
            $table->unique(['purchase_order_id', 'idempotency_key']);
        });

        Schema::create('supplier_return_items', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('supplier_return_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('purchase_order_item_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('product_id')->constrained()->restrictOnDelete();
            $table->decimal('quantity', 12, 3);
            $table->decimal('unit_cost', 12, 2);
            $table->timestamps();
        });

        Schema::table('supplier_bills', function (Blueprint $table): void {
            $table->foreignUlid('purchase_order_id')->nullable()->after('supplier_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('purchase_receipt_id')->nullable()->after('purchase_order_id')->constrained()->restrictOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('supplier_bills', function (Blueprint $table): void {
            $table->dropConstrainedForeignId('purchase_receipt_id');
            $table->dropConstrainedForeignId('purchase_order_id');
        });
        Schema::dropIfExists('supplier_return_items');
        Schema::dropIfExists('supplier_returns');
        Schema::dropIfExists('purchase_receipt_items');
        Schema::dropIfExists('purchase_receipts');
        Schema::dropIfExists('purchase_order_items');
        Schema::dropIfExists('purchase_orders');
    }
};
