<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('purchase_orders', function (Blueprint $table) {
            $table->unsignedInteger('revision')->default(1);
            $table->string('close_reason', 300)->nullable();
            $table->index(['store_id', 'created_at', 'id']);
        });
        Schema::table('purchase_order_items', fn (Blueprint $table) => $table->string('product_name_ar', 160)->nullable());
        Schema::table('purchase_receipts', function (Blueprint $table) {
            $table->decimal('discount_amount', 12, 2)->default(0);
            $table->char('currency', 3)->nullable();
        });
        Schema::table('purchase_receipt_items', function (Blueprint $table) {
            $table->decimal('discount_amount', 12, 2)->default(0);
            $table->decimal('net_amount', 12, 2)->nullable();
        });
        Schema::table('supplier_return_items', function (Blueprint $table) {
            $table->foreignUlid('purchase_receipt_item_id')->nullable()->constrained()->restrictOnDelete();
            $table->decimal('amount', 12, 2)->nullable();
        });
        Schema::create('supplier_credits', function (Blueprint $table) {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('supplier_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('supplier_return_id')->unique()->constrained()->restrictOnDelete();
            $table->foreignUlid('source_bill_id')->constrained('supplier_bills')->restrictOnDelete();
            $table->decimal('amount', 12, 2);
            $table->char('currency', 3);
            $table->timestamps();
            $table->index(['store_id', 'supplier_id']);
        });
        Schema::create('supplier_credit_applications', function (Blueprint $table) {
            $table->ulid('id')->primary();
            $table->foreignUlid('supplier_credit_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('supplier_bill_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('created_by_user_id')->constrained('users')->restrictOnDelete();
            $table->decimal('amount', 12, 2);
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('supplier_credit_applications');
        Schema::dropIfExists('supplier_credits');
        Schema::table('supplier_return_items', function (Blueprint $table) {
            $table->dropConstrainedForeignId('purchase_receipt_item_id');
            $table->dropColumn('amount');
        });
        Schema::table('purchase_receipt_items', fn (Blueprint $table) => $table->dropColumn(['discount_amount', 'net_amount']));
        Schema::table('purchase_receipts', fn (Blueprint $table) => $table->dropColumn(['discount_amount', 'currency']));
        Schema::table('purchase_order_items', fn (Blueprint $table) => $table->dropColumn('product_name_ar'));
        Schema::table('purchase_orders', function (Blueprint $table) {
            $table->dropIndex(['store_id', 'created_at', 'id']);
            $table->dropColumn(['revision', 'close_reason']);
        });
    }
};
