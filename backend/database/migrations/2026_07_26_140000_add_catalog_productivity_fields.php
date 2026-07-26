<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('products', function (Blueprint $table): void {
            $table->boolean('sold_out')->default(false)->after('active')->index();
        });
        Schema::create('catalog_import_batches', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->cascadeOnDelete();
            $table->foreignUlid('created_by_user_id')->constrained('users');
            $table->string('idempotency_key', 120);
            $table->char('request_hash', 64);
            $table->json('result');
            $table->timestamp('created_at');
            $table->unique(['store_id', 'idempotency_key']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('catalog_import_batches');
        Schema::table('products', function (Blueprint $table): void {
            $table->dropIndex(['sold_out']);
            $table->dropColumn('sold_out');
        });
    }
};
