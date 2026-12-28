<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    private const TABLES = ['products', 'stock_movements', 'order_items', 'inventory_transfer_items'];

    public function up(): void
    {
        // Old unit prices are authoritative. A historical discount cannot be inferred from today's catalog.
        foreach (self::TABLES as $name) {
            // MySQL commits each ALTER independently. A retry can resume after an interrupted migration.
            foreach (['cost_basis_cents', 'cost_basis_units'] as $column) {
                if (! Schema::hasColumn($name, $column)) {
                    Schema::table($name, fn (Blueprint $table) => $table->unsignedBigInteger($column)->nullable());
                }
            }
        }
    }

    public function down(): void
    {
        foreach (self::TABLES as $name) {
            if (DB::table($name)->whereNotNull('cost_basis_cents')->orWhereNotNull('cost_basis_units')->exists()) {
                throw new RuntimeException('Preserve discounted costs. Restore a matching backup to downgrade.');
            }
        }
        foreach (self::TABLES as $name) {
            Schema::table($name, fn (Blueprint $table) => $table->dropColumn(['cost_basis_cents', 'cost_basis_units']));
        }
    }
};
