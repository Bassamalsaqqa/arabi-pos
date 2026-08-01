<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('platform_plans', function (Blueprint $table): void {
            $table->json('capabilities')->nullable()->after('features');
        });
        DB::table('platform_plans')->where('code', 'trial')->update(['capabilities' => json_encode(['onlineMenu' => true])]);
        DB::table('platform_plans')->where('code', 'basic')->update(['capabilities' => json_encode(['onlineMenu' => false])]);
        DB::table('platform_plans')->where('code', 'pro')->update(['capabilities' => json_encode(['onlineMenu' => true])]);
    }

    public function down(): void
    {
        Schema::table('platform_plans', fn (Blueprint $table) => $table->dropColumn('capabilities'));
    }
};
