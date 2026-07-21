<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('order_items', function (Blueprint $table): void {
            $table->decimal('discount_share', 12, 2)->default(0)->after('line_total');
        });

        Schema::create('expenses', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->cascadeOnDelete();
            $table->foreignUlid('cash_session_id')->nullable()->constrained()->restrictOnDelete();
            $table->foreignUlid('created_by_user_id')->constrained('users')->restrictOnDelete();
            $table->string('category', 120);
            $table->decimal('amount', 12, 2);
            $table->string('payment_method', 20);
            $table->text('note')->nullable();
            $table->timestamps();
            $table->softDeletes();
            $table->index(['store_id', 'created_at']);
            $table->index('cash_session_id');
        });

        Schema::create('business_audit_logs', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->cascadeOnDelete();
            $table->foreignUlid('user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->string('action', 80);
            $table->string('target_type', 80);
            $table->ulid('target_id');
            $table->json('metadata')->nullable();
            $table->string('ip_address', 45)->nullable();
            $table->text('user_agent')->nullable();
            $table->timestamps();
            $table->index(['store_id', 'created_at']);
            $table->index(['target_type', 'target_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('business_audit_logs');
        Schema::dropIfExists('expenses');
        Schema::table('order_items', fn (Blueprint $table) => $table->dropColumn('discount_share'));
    }
};
