<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('customers', function (Blueprint $table): void {
            $table->string('email', 190)->nullable()->after('phone');
            $table->string('address', 500)->nullable()->after('email');
            $table->decimal('credit_limit', 12, 2)->nullable()->after('total_debt');
            $table->unsignedSmallInteger('payment_terms_days')->default(0)->after('credit_limit');
            $table->boolean('active')->default(true)->after('payment_terms_days');
            $table->index(['store_id', 'active'], 'customers_store_active_idx');
        });

        Schema::table('customer_debt_movements', function (Blueprint $table): void {
            $table->string('reference_number', 40)->nullable()->after('request_hash');
            $table->dateTime('due_at')->nullable()->after('balance_after');
            $table->unique(['store_id', 'reference_number'], 'customer_debt_reference_unique');
            $table->index(['customer_id', 'due_at'], 'customer_debt_due_idx');
        });

        Schema::create('customer_payment_sequences', function (Blueprint $table): void {
            $table->foreignUlid('store_id')->primary()->constrained()->cascadeOnDelete();
            $table->unsignedBigInteger('next_number')->default(1);
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('customer_payment_sequences');
        Schema::table('customer_debt_movements', function (Blueprint $table): void {
            $table->dropUnique('customer_debt_reference_unique');
            $table->dropIndex('customer_debt_due_idx');
            $table->dropColumn(['reference_number', 'due_at']);
        });
        Schema::table('customers', function (Blueprint $table): void {
            $table->dropIndex('customers_store_active_idx');
            $table->dropColumn(['email', 'address', 'credit_limit', 'payment_terms_days', 'active']);
        });
    }
};
