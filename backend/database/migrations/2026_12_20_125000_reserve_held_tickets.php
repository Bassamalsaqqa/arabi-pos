<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('held_order_claims', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->cascadeOnDelete();
            $table->foreignUlid('held_order_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('user_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('register_id')->nullable()->constrained()->restrictOnDelete();
            $table->string('operator_name');
            $table->string('register_name')->nullable();
            $table->char('key_hash', 64);
            // One current claim. NULL keeps closed attempts for safe replay and audit.
            $table->boolean('active')->nullable()->default(true);
            $table->timestamp('released_at')->nullable();
            $table->foreignUlid('released_by_user_id')->nullable()->constrained('users')->restrictOnDelete();
            $table->string('reason', 500)->nullable();
            $table->timestamp('consumed_at')->nullable();
            $table->timestamps();
            $table->unique(['held_order_id', 'active']);
            $table->unique(['store_id', 'key_hash']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('held_order_claims');
    }
};
