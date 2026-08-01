<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasColumn('customers', 'store_credit_balance')) {
            Schema::table('customers', function (Blueprint $table): void {
                $table->decimal('store_credit_balance', 14, 2)->default(0)->after('total_debt');
            });
        }

        if (! Schema::hasTable('customer_store_credit_movements')) {
            Schema::create('customer_store_credit_movements', function (Blueprint $table): void {
                $table->ulid('id')->primary();
                $table->foreignUlid('store_id')->constrained()->cascadeOnDelete();
                $table->foreignUlid('customer_id')->constrained()->restrictOnDelete();
                $table->foreignUlid('order_id')->constrained()->restrictOnDelete();
                $table->foreignUlid('created_by_user_id')->constrained('users')->restrictOnDelete();
                $table->string('type', 30);
                $table->decimal('amount', 14, 2);
                $table->decimal('balance_after', 14, 2);
                $table->string('note', 500)->nullable();
                $table->timestamps();
                $table->unique(['order_id', 'type']);
                $table->index(['store_id', 'customer_id', 'created_at'], 'store_credit_customer_created_idx');
            });

            return;
        }

        // MySQL can commit DDL before a later statement fails. Complete the
        // known partial state safely when resuming this migration.
        Schema::table('customer_store_credit_movements', function (Blueprint $table): void {
            $table->index(['store_id', 'customer_id', 'created_at'], 'store_credit_customer_created_idx');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('customer_store_credit_movements');
        if (Schema::hasColumn('customers', 'store_credit_balance')) {
            Schema::table('customers', fn (Blueprint $table) => $table->dropColumn('store_credit_balance'));
        }
    }
};
