<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Null identifies a legacy snapshot. A historical zero alone cannot establish a free item.
        Schema::table('inventory_transfer_items', fn (Blueprint $table) => $table->boolean('unit_cost_known')->nullable());
    }

    public function down(): void
    {
        if (DB::table('inventory_transfer_items')->whereNotNull('unit_cost_known')->exists()) {
            throw new RuntimeException('Keep the distinction between unknown and verified transfer costs. Restore a matching backup to downgrade.');
        }
        Schema::table('inventory_transfer_items', fn (Blueprint $table) => $table->dropColumn('unit_cost_known'));
    }
};
