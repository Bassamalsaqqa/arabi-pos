<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('categories', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->cascadeOnDelete();
            $table->string('name', 120);
            $table->string('color', 40)->nullable();
            $table->integer('sort_order')->default(0);
            $table->boolean('active')->default(true);
            $table->timestamps();
            $table->softDeletes();
            $table->index(['store_id', 'active', 'sort_order']);
        });

        Schema::create('modifier_groups', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->cascadeOnDelete();
            $table->string('name', 120);
            $table->string('selection_type', 20);
            $table->boolean('required')->default(false);
            $table->unsignedInteger('min_select')->nullable();
            $table->unsignedInteger('max_select')->nullable();
            $table->timestamps();
            $table->softDeletes();
            $table->index(['store_id', 'deleted_at']);
        });

        Schema::create('modifier_options', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('modifier_group_id')->constrained()->cascadeOnDelete();
            $table->string('name', 120);
            $table->decimal('price_delta', 12, 2)->default(0);
            $table->timestamps();
            $table->softDeletes();
            $table->index(['modifier_group_id', 'deleted_at']);
        });

        Schema::create('products', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->cascadeOnDelete();
            $table->foreignUlid('category_id')->nullable()->constrained()->nullOnDelete();
            $table->string('name', 160);
            $table->decimal('price', 12, 2);
            $table->decimal('cost', 12, 2)->nullable();
            $table->string('sku', 80)->nullable();
            $table->string('barcode', 80)->nullable();
            $table->string('image_url', 500)->nullable();
            $table->boolean('active')->default(true);
            $table->boolean('track_stock')->default(false);
            $table->decimal('stock_qty', 12, 3)->default(0);
            $table->decimal('low_stock_threshold', 12, 3)->default(5);
            $table->string('unit', 20)->default('piece');
            $table->string('product_type', 30)->default('retail_item');
            $table->json('recipe')->nullable();
            $table->timestamps();
            $table->softDeletes();
            $table->unique(['store_id', 'sku']);
            $table->unique(['store_id', 'barcode']);
            $table->index(['store_id', 'active']);
            $table->index(['store_id', 'category_id']);
            $table->index(['store_id', 'track_stock', 'stock_qty']);
        });

        Schema::create('product_modifier_group', function (Blueprint $table): void {
            $table->foreignUlid('product_id')->constrained()->cascadeOnDelete();
            $table->foreignUlid('modifier_group_id')->constrained()->cascadeOnDelete();
            $table->primary(['product_id', 'modifier_group_id']);
        });

        Schema::create('stock_movements', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->cascadeOnDelete();
            $table->foreignUlid('product_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('created_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->decimal('delta', 12, 3);
            $table->decimal('balance_after', 12, 3);
            $table->decimal('unit_cost_snapshot', 12, 2)->nullable();
            $table->string('reason', 30);
            $table->string('note', 500)->nullable();
            $table->string('reference_type', 40)->nullable();
            $table->ulid('reference_id')->nullable();
            $table->timestamps();
            $table->index(['store_id', 'product_id', 'created_at']);
            $table->index(['reference_type', 'reference_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('stock_movements');
        Schema::dropIfExists('product_modifier_group');
        Schema::dropIfExists('products');
        Schema::dropIfExists('modifier_options');
        Schema::dropIfExists('modifier_groups');
        Schema::dropIfExists('categories');
    }
};
