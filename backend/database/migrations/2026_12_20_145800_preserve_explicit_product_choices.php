<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('held_order_items', fn (Blueprint $table) => $table->json('chosen_codes')->nullable());
        Schema::table('purchase_order_items', fn (Blueprint $table) => $table->string('barcode', 120)->nullable());
    }

    public function down(): void
    {
        Schema::table('purchase_order_items', fn (Blueprint $table) => $table->dropColumn('barcode'));
        Schema::table('held_order_items', fn (Blueprint $table) => $table->dropColumn('chosen_codes'));
    }
};
