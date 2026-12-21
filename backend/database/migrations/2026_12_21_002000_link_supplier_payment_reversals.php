<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('supplier_bill_payments', function (Blueprint $table): void {
            $table->foreignUlid('reversal_of_id')->nullable()->unique()->constrained('supplier_bill_payments')->restrictOnDelete();
            $table->unsignedInteger('closed_sessions_at_posting')->nullable();
        });
    }

    public function down(): void
    {
        if (DB::table('supplier_bill_payments')->whereNotNull('reversal_of_id')->exists()) {
            throw new RuntimeException('Keep the links to posted supplier payment corrections.');
        }
        Schema::table('supplier_bill_payments', function (Blueprint $table): void {
            $table->dropForeign(['reversal_of_id']);
            $table->dropUnique(['reversal_of_id']);
            $table->dropColumn(['reversal_of_id', 'closed_sessions_at_posting']);
        });
    }
};
