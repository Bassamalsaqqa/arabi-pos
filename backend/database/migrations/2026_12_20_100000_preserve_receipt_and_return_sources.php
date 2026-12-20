<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('orders', function (Blueprint $table): void {
            $table->json('seller_snapshot')->nullable();
            $table->json('refund_sources')->nullable();
            $table->ulid('register_id')->nullable();
            $table->ulid('held_order_id')->nullable()->unique();
            $table->index(['store_id', 'created_at', 'id']);
        });
        foreach (['order_items', 'held_order_items'] as $name) {
            Schema::table($name, function (Blueprint $table): void {
                $table->string('name_ar')->nullable();
                $table->string('unit', 32)->nullable();
                $table->boolean('stock_tracked')->nullable();
                $table->unsignedSmallInteger('position')->nullable();
            });
        }
        foreach (['order_item_modifiers', 'held_order_item_modifiers'] as $name) {
            Schema::table($name, fn (Blueprint $table) => $table->string('name_ar')->nullable());
        }
        Schema::table('payments', fn (Blueprint $table) => $table->string('terminal_reference', 80)->nullable());
    }

    public function down(): void
    {
        Schema::table('payments', fn (Blueprint $table) => $table->dropColumn('terminal_reference'));
        foreach (['order_item_modifiers', 'held_order_item_modifiers'] as $name) {
            Schema::table($name, fn (Blueprint $table) => $table->dropColumn('name_ar'));
        }
        foreach (['order_items', 'held_order_items'] as $name) {
            Schema::table($name, fn (Blueprint $table) => $table->dropColumn(['name_ar', 'unit', 'stock_tracked', 'position']));
        }
        Schema::table('orders', function (Blueprint $table): void {
            $table->dropIndex(['store_id', 'created_at', 'id']);
            $table->dropUnique(['held_order_id']);
            $table->dropColumn(['seller_snapshot', 'refund_sources', 'register_id', 'held_order_id']);
        });
    }
};
