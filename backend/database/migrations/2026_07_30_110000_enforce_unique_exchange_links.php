<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('orders', function (Blueprint $table): void {
            $table->dropIndex(['store_id', 'exchange_order_id']);
            $table->unique(['store_id', 'exchange_order_id']);
        });
    }

    public function down(): void
    {
        Schema::table('orders', function (Blueprint $table): void {
            $table->dropUnique(['store_id', 'exchange_order_id']);
            $table->index(['store_id', 'exchange_order_id']);
        });
    }
};
