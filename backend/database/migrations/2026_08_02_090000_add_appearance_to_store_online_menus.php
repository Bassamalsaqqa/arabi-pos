<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('store_online_menus', function (Blueprint $table): void {
            $table->json('appearance')->nullable()->after('ordering_note_ar');
        });
    }

    public function down(): void
    {
        Schema::table('store_online_menus', function (Blueprint $table): void {
            $table->dropColumn('appearance');
        });
    }
};
