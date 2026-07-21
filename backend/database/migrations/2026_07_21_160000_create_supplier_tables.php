<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('suppliers', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->cascadeOnDelete();
            $table->string('name', 160);
            $table->string('phone', 40)->nullable();
            $table->text('note')->nullable();
            $table->timestamps();
            $table->softDeletes();
            $table->index(['store_id', 'name']);
        });

        Schema::create('supplier_bills', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->cascadeOnDelete();
            $table->foreignUlid('supplier_id')->constrained()->restrictOnDelete();
            $table->string('supplier_name', 160);
            $table->string('invoice_number', 120)->nullable();
            $table->decimal('total_amount', 12, 2);
            $table->decimal('paid_amount', 12, 2)->default(0);
            $table->decimal('remaining_amount', 12, 2);
            $table->date('due_date')->nullable();
            $table->string('status', 20)->default('unpaid');
            $table->text('note')->nullable();
            $table->timestamps();
            $table->index(['store_id', 'status']);
            $table->unique(['store_id', 'supplier_id', 'invoice_number']);
        });

        Schema::create('supplier_bill_payments', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('supplier_bill_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('cash_session_id')->nullable()->constrained()->restrictOnDelete();
            $table->foreignUlid('created_by_user_id')->constrained('users')->restrictOnDelete();
            $table->string('idempotency_key', 100);
            $table->string('request_hash', 64);
            $table->decimal('amount', 12, 2);
            $table->string('method', 20);
            $table->text('note')->nullable();
            $table->timestamp('paid_at');
            $table->timestamps();
            $table->unique(['supplier_bill_id', 'idempotency_key']);
            $table->index('cash_session_id');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('supplier_bill_payments');
        Schema::dropIfExists('supplier_bills');
        Schema::dropIfExists('suppliers');
    }
};
