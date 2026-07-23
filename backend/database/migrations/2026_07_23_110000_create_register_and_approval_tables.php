<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('registers', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->cascadeOnDelete();
            $table->string('name', 120);
            $table->string('code', 40);
            $table->boolean('active')->default(true);
            $table->timestamp('last_seen_at')->nullable();
            $table->timestamps();
            $table->unique(['store_id', 'code']);
            $table->index(['store_id', 'active']);
        });

        Schema::table('store_user', function (Blueprint $table): void {
            $table->string('pin')->nullable()->after('role');
        });

        Schema::table('personal_access_tokens', function (Blueprint $table): void {
            $table->foreignUlid('register_id')->nullable()->after('tokenable_id')
                ->constrained('registers')->nullOnDelete();
        });

        Schema::create('approval_grants', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained()->cascadeOnDelete();
            $table->foreignUlid('register_id')->nullable()->constrained()->nullOnDelete();
            $table->foreignUlid('requested_by_user_id')->constrained('users')->restrictOnDelete();
            $table->foreignUlid('approved_by_user_id')->constrained('users')->restrictOnDelete();
            $table->string('action', 80);
            $table->char('token_hash', 64)->unique();
            $table->timestamp('expires_at');
            $table->timestamp('used_at')->nullable();
            $table->timestamps();
            $table->index(['store_id', 'action', 'expires_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('approval_grants');
        Schema::table('personal_access_tokens', function (Blueprint $table): void {
            $table->dropConstrainedForeignId('register_id');
        });
        Schema::table('store_user', function (Blueprint $table): void {
            $table->dropColumn('pin');
        });
        Schema::dropIfExists('registers');
    }
};
