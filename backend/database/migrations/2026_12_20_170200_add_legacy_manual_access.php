<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Run before the terms import. Already-managed installations get the column
        // without retrospectively classifying any of their rows as pre-upgrade.
        Schema::table('platform_subscriptions', fn (Blueprint $table) => $table->boolean('legacy_manual_access')->default(false));
    }

    public function down(): void
    {
        Schema::table('platform_subscriptions', fn (Blueprint $table) => $table->dropColumn('legacy_manual_access'));
    }
};
