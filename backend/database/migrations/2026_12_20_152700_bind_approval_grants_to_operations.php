<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('approval_grants', fn (Blueprint $table) => $table->char('operation_hash', 64)->nullable());
    }

    public function down(): void
    {
        Schema::table('approval_grants', fn (Blueprint $table) => $table->dropColumn('operation_hash'));
    }
};
