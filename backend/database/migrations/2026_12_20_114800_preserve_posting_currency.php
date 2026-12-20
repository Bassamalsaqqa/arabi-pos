<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    private const TABLES = ['expenses', 'supplier_bill_payments', 'cash_drawer_events', 'customer_debt_movements'];

    public function up(): void
    {
        foreach (self::TABLES as $name) {
            Schema::table($name, fn (Blueprint $table) => $table->char('currency', 3)->nullable());
        }
        Schema::table('orders', fn (Blueprint $table) => $table->index(['store_id', 'voided_at'], 'void_posted'));
    }

    public function down(): void
    {
        Schema::table('orders', fn (Blueprint $table) => $table->dropIndex('void_posted'));
        foreach (self::TABLES as $name) {
            Schema::table($name, fn (Blueprint $table) => $table->dropColumn('currency'));
        }
    }
};
