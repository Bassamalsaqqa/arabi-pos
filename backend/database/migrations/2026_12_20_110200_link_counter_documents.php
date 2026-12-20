<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('payments', fn (Blueprint $table) => $table->index(['order_id', 'method', 'amount'], 'order_tenders'));
        Schema::table('cash_sessions', function (Blueprint $table): void {
            $table->string('opened_by_name', 160)->nullable();
            $table->string('closed_by_name', 160)->nullable();
            $table->string('approved_by_name', 160)->nullable();
            $table->string('opening_key', 100)->nullable();
            $table->char('opening_hash', 64)->nullable();
            $table->char('closing_hash', 64)->nullable();
            $table->json('closing_snapshot')->nullable();
            $table->unique(['store_id', 'opening_key']);
        });
        Schema::table('customer_debt_movements', function (Blueprint $table): void {
            $table->string('source', 32)->nullable();
            $table->string('method', 20)->nullable();
            $table->ulid('cash_session_id')->nullable()->index();
            $table->ulid('reversal_of_id')->nullable()->unique();
            $table->date('effective_date')->nullable();
            $table->string('terminal_reference', 100)->nullable();
            $table->index(['store_id', 'source', 'created_at'], 'customer_collections');
        });
        Schema::table('expenses', function (Blueprint $table): void {
            $table->string('reference', 120)->nullable();
            $table->string('reversal_reason', 500)->nullable();
            $table->ulid('reversed_by_user_id')->nullable();
        });
        Schema::table('supplier_bills', function (Blueprint $table): void {
            $table->decimal('credited_amount', 12, 2)->default(0);
        });
        foreach (['expenses', 'supplier_bills'] as $name) {
            Schema::table($name, function (Blueprint $table): void {
                $table->string('idempotency_key', 100)->nullable();
                $table->char('request_hash', 64)->nullable();
                $table->unique(['store_id', 'idempotency_key']);
            });
        }
    }

    public function down(): void
    {
        Schema::table('payments', fn (Blueprint $table) => $table->dropIndex('order_tenders'));
        foreach (['expenses', 'supplier_bills'] as $name) {
            Schema::table($name, function (Blueprint $table): void {
                $table->dropUnique(['store_id', 'idempotency_key']);
                $table->dropColumn(['idempotency_key', 'request_hash']);
            });
        }
        Schema::table('supplier_bills', fn (Blueprint $table) => $table->dropColumn('credited_amount'));
        Schema::table('expenses', fn (Blueprint $table) => $table->dropColumn(['reference', 'reversal_reason', 'reversed_by_user_id']));
        Schema::table('customer_debt_movements', function (Blueprint $table): void {
            $table->dropIndex('customer_collections');
            $table->dropIndex(['cash_session_id']);
            $table->dropUnique(['reversal_of_id']);
            $table->dropColumn(['source', 'method', 'cash_session_id', 'reversal_of_id', 'effective_date', 'terminal_reference']);
        });
        Schema::table('cash_sessions', function (Blueprint $table): void {
            $table->dropUnique(['store_id', 'opening_key']);
            $table->dropColumn(['opened_by_name', 'closed_by_name', 'approved_by_name', 'opening_key', 'opening_hash', 'closing_hash', 'closing_snapshot']);
        });
    }
};
