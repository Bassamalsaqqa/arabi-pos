<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('platform_subscriptions', fn (Blueprint $table) => $table->json('paused_from')->nullable());
    }

    public function down(): void
    {
        Schema::table('platform_subscriptions', fn (Blueprint $table) => $table->dropColumn('paused_from'));
    }
};
