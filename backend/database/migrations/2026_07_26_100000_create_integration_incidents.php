<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('integration_incidents', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->cascadeOnDelete();
            $table->string('integration', 80);
            $table->string('operation', 120);
            $table->string('error_code', 100)->nullable();
            $table->string('message', 500);
            $table->json('context')->nullable();
            $table->timestamp('occurred_at');
            $table->timestamp('resolved_at')->nullable();
            $table->timestamps();
            $table->index(['store_id', 'resolved_at', 'occurred_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('integration_incidents');
    }
};
