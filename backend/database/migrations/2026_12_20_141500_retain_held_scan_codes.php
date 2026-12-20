<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('held_order_items', fn (Blueprint $table) => $table->json('scanned_codes')->nullable());
    }

    public function down(): void
    {
        Schema::table('held_order_items', fn (Blueprint $table) => $table->dropColumn('scanned_codes'));
    }
};
