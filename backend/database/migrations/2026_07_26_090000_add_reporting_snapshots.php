<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('orders', function (Blueprint $table): void {
            $table->string('cashier_name', 160)->nullable()->after('cashier_id');
        });
        Schema::table('order_items', function (Blueprint $table): void {
            $table->ulid('category_id_snapshot')->nullable()->after('product_id');
            $table->string('category_name_snapshot', 160)->nullable()->after('category_id_snapshot');
            $table->index('category_id_snapshot');
        });
    }

    public function down(): void
    {
        Schema::table('order_items', function (Blueprint $table): void {
            $table->dropIndex(['category_id_snapshot']);
            $table->dropColumn(['category_id_snapshot', 'category_name_snapshot']);
        });
        Schema::table('orders', function (Blueprint $table): void {
            $table->dropColumn('cashier_name');
        });
    }
};
