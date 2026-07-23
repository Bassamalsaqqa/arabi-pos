<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('held_orders', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->cascadeOnDelete();
            $table->foreignUlid('held_by_user_id')->constrained('users')->restrictOnDelete();
            $table->foreignUlid('customer_id')->nullable()->constrained()->nullOnDelete();
            $table->foreignUlid('consumed_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->string('ticket_label', 40);
            $table->string('payment_method', 20)->default('cash');
            $table->decimal('subtotal', 12, 2);
            $table->decimal('discount', 12, 2)->default(0);
            $table->decimal('total', 12, 2);
            $table->string('status', 20)->default('active');
            $table->text('note')->nullable();
            $table->timestamp('consumed_at')->nullable();
            $table->timestamp('cancelled_at')->nullable();
            $table->timestamps();
            $table->unique(['store_id', 'ticket_label']);
            $table->index(['store_id', 'status', 'created_at']);
        });

        Schema::create('held_order_items', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('held_order_id')->constrained()->cascadeOnDelete();
            $table->foreignUlid('product_id')->nullable()->constrained()->nullOnDelete();
            $table->string('name', 160);
            $table->decimal('unit_price', 12, 2);
            $table->decimal('unit_cost_snapshot', 12, 2)->nullable();
            $table->decimal('quantity', 12, 3);
            $table->decimal('line_total', 12, 2);
            $table->timestamps();
            $table->index('held_order_id');
        });

        Schema::create('held_order_item_modifiers', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('held_order_item_id')->constrained()->cascadeOnDelete();
            $table->ulid('group_id')->nullable();
            $table->ulid('option_id')->nullable();
            $table->string('name', 120);
            $table->decimal('price_delta', 12, 2);
            $table->timestamps();
            $table->index('held_order_item_id');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('held_order_item_modifiers');
        Schema::dropIfExists('held_order_items');
        Schema::dropIfExists('held_orders');
    }
};
