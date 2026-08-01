<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('categories', fn (Blueprint $table) => $table->string('name_ar', 120)->nullable()->after('name'));
        Schema::table('modifier_groups', fn (Blueprint $table) => $table->string('name_ar', 120)->nullable()->after('name'));
        Schema::table('modifier_options', fn (Blueprint $table) => $table->string('name_ar', 120)->nullable()->after('name'));
        Schema::table('products', function (Blueprint $table): void {
            $table->string('name_ar', 160)->nullable()->after('name');
            $table->text('description')->nullable()->after('name_ar');
            $table->text('description_ar')->nullable()->after('description');
        });
    }

    public function down(): void
    {
        Schema::table('products', fn (Blueprint $table) => $table->dropColumn(['name_ar', 'description', 'description_ar']));
        Schema::table('modifier_options', fn (Blueprint $table) => $table->dropColumn('name_ar'));
        Schema::table('modifier_groups', fn (Blueprint $table) => $table->dropColumn('name_ar'));
        Schema::table('categories', fn (Blueprint $table) => $table->dropColumn('name_ar'));
    }
};
