<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('business_audit_logs', function (Blueprint $table): void {
            $table->char('reconciled_ticket', 64)->nullable();
            $table->unique(['store_id', 'reconciled_ticket'], 'one_resolution_per_ticket');
        });
    }

    public function down(): void
    {
        Schema::table('business_audit_logs', function (Blueprint $table): void {
            $table->dropUnique('one_resolution_per_ticket');
            $table->dropColumn('reconciled_ticket');
        });
    }
};
