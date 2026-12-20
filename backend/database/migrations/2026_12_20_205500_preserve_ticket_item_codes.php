<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Current catalog codes cannot establish the identity printed on an older ticket.
        foreach (['order_items', 'held_order_items'] as $name) {
            foreach (['sku_snapshot', 'barcode_snapshot'] as $key) {
                if (! Schema::hasColumn($name, $key)) {
                    Schema::table($name, fn (Blueprint $table) => $table->string($key)->nullable());
                }
            }
        }
    }

    public function down(): void
    {
        foreach (['order_items', 'held_order_items'] as $name) {
            Schema::table($name, fn (Blueprint $table) => $table->dropColumn(['sku_snapshot', 'barcode_snapshot']));
        }
    }
};
