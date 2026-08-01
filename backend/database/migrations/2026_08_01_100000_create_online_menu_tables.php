<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('store_online_menus', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->unique()->constrained()->cascadeOnDelete();
            $table->string('slug', 60)->unique();
            $table->boolean('enabled')->default(false);
            $table->string('whatsapp_number', 20)->nullable();
            $table->string('default_locale', 2)->default('ar');
            $table->string('timezone', 64)->default('Asia/Hebron');
            $table->json('service_modes')->nullable();
            $table->string('menu_note', 500)->nullable();
            $table->string('menu_note_ar', 500)->nullable();
            $table->string('ordering_note', 500)->nullable();
            $table->string('ordering_note_ar', 500)->nullable();
            $table->json('schedule')->nullable();
            $table->string('availability_override', 20)->default('schedule');
            $table->timestamp('published_at')->nullable();
            $table->timestamps();
        });

        Schema::table('categories', function (Blueprint $table): void {
            $table->boolean('menu_visible')->default(true)->after('active');
            $table->integer('menu_sort_order')->default(0)->after('menu_visible');
        });
        Schema::table('products', function (Blueprint $table): void {
            $table->boolean('menu_visible')->default(true)->after('active');
            $table->integer('menu_sort_order')->default(0)->after('menu_visible');
        });
    }

    public function down(): void
    {
        Schema::table('products', fn (Blueprint $table) => $table->dropColumn(['menu_visible', 'menu_sort_order']));
        Schema::table('categories', fn (Blueprint $table) => $table->dropColumn(['menu_visible', 'menu_sort_order']));
        Schema::dropIfExists('store_online_menus');
    }
};
