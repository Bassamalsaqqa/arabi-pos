<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('inventory_transfers', fn (Blueprint $table) => $table->unsignedInteger('revision')->default(1));
        Schema::table('inventory_transfer_items', fn (Blueprint $table) => $table->string('product_name_ar', 160)->nullable());
        Schema::create('inventory_transfer_resolutions', function (Blueprint $table) {
            $table->ulid('id')->primary();
            $table->foreignUlid('inventory_transfer_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('inventory_transfer_item_id')->constrained(indexName: 'transfer_resolution_line_fk')->restrictOnDelete();
            $table->foreignUlid('store_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('created_by_user_id')->constrained('users')->restrictOnDelete();
            $table->string('action', 20);
            $table->boolean('from_rejected')->default(false);
            $table->decimal('quantity', 12, 3);
            $table->string('reason', 300);
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('inventory_transfer_resolutions');
        Schema::table('inventory_transfer_items', fn (Blueprint $table) => $table->dropColumn('product_name_ar'));
        Schema::table('inventory_transfers', fn (Blueprint $table) => $table->dropColumn('revision'));
    }
};
