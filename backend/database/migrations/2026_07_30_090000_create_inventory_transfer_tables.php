<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('inventory_transfers', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('tenant_id')->constrained()->cascadeOnDelete();
            $table->foreignUlid('source_store_id')->constrained('stores')->restrictOnDelete();
            $table->foreignUlid('destination_store_id')->constrained('stores')->restrictOnDelete();
            $table->foreignUlid('created_by_user_id')->constrained('users')->restrictOnDelete();
            $table->string('transfer_number', 20);
            $table->string('status', 30)->default('draft');
            $table->text('note')->nullable();
            $table->timestamp('sent_at')->nullable();
            $table->timestamp('received_at')->nullable();
            $table->timestamp('cancelled_at')->nullable();
            $table->timestamps();
            $table->unique(['source_store_id', 'transfer_number']);
            $table->index(['tenant_id', 'status', 'created_at']);
            $table->index(['source_store_id', 'status']);
            $table->index(['destination_store_id', 'status']);
        });

        Schema::create('inventory_transfer_items', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('inventory_transfer_id')->constrained()->cascadeOnDelete();
            $table->foreignUlid('source_product_id')->constrained('products')->restrictOnDelete();
            $table->foreignUlid('destination_product_id')->nullable()->constrained('products')->restrictOnDelete();
            $table->string('product_name', 160);
            $table->string('sku', 100)->nullable();
            $table->string('barcode', 100)->nullable();
            $table->string('unit', 30);
            $table->decimal('unit_cost_snapshot', 12, 2)->default(0);
            $table->decimal('requested_quantity', 14, 3);
            $table->decimal('sent_quantity', 14, 3)->default(0);
            $table->decimal('received_quantity', 14, 3)->default(0);
            $table->timestamps();
            $table->unique(['inventory_transfer_id', 'source_product_id'], 'transfer_source_product_unique');
        });

        Schema::create('inventory_transfer_receipts', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('inventory_transfer_id')->constrained()->cascadeOnDelete();
            $table->foreignUlid('destination_store_id')->constrained('stores')->restrictOnDelete();
            $table->foreignUlid('received_by_user_id')->constrained('users')->restrictOnDelete();
            $table->string('idempotency_key', 100);
            $table->char('request_hash', 64);
            $table->text('note')->nullable();
            $table->timestamp('received_at');
            $table->timestamps();
            $table->unique(['inventory_transfer_id', 'idempotency_key'], 'transfer_receipt_key_unique');
        });

        Schema::create('inventory_transfer_receipt_items', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->ulid('inventory_transfer_receipt_id');
            $table->ulid('inventory_transfer_item_id');
            $table->ulid('destination_product_id');
            $table->decimal('quantity', 14, 3);
            $table->timestamps();
            $table->unique(['inventory_transfer_receipt_id', 'inventory_transfer_item_id'], 'transfer_receipt_item_unique');
            $table->foreign('inventory_transfer_receipt_id', 'transfer_receipt_fk')
                ->references('id')->on('inventory_transfer_receipts')->cascadeOnDelete();
            $table->foreign('inventory_transfer_item_id', 'transfer_receipt_line_fk')
                ->references('id')->on('inventory_transfer_items')->restrictOnDelete();
            $table->foreign('destination_product_id', 'transfer_receipt_product_fk')
                ->references('id')->on('products')->restrictOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('inventory_transfer_receipt_items');
        Schema::dropIfExists('inventory_transfer_receipts');
        Schema::dropIfExists('inventory_transfer_items');
        Schema::dropIfExists('inventory_transfers');
    }
};
