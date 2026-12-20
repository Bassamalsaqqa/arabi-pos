<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('products', function (Blueprint $table) {
            $table->unsignedBigInteger('stock_version')->default(0);
        });
        Schema::table('stock_counts', function (Blueprint $table) {
            $table->unsignedInteger('review_version')->default(0);
        });
        Schema::table('stock_count_items', function (Blueprint $table) {
            $table->string('product_name_ar', 160)->nullable();
            $table->unsignedInteger('revision')->default(0);
            // Do not infer a physical observation from an old count's opening snapshot.
            $table->decimal('stock_at_count', 12, 3)->nullable();
            $table->decimal('approved_quantity', 12, 3)->nullable();
            $table->unsignedBigInteger('counted_version')->nullable();
            $table->timestamp('counted_at')->nullable();
            $table->foreignUlid('counted_by_user_id')->nullable()->constrained('users')->nullOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('stock_count_items', function (Blueprint $table) {
            $table->dropConstrainedForeignId('counted_by_user_id');
            $table->dropColumn(['product_name_ar', 'revision', 'stock_at_count', 'approved_quantity', 'counted_version', 'counted_at']);
        });
        Schema::table('stock_counts', fn (Blueprint $table) => $table->dropColumn('review_version'));
        Schema::table('products', fn (Blueprint $table) => $table->dropColumn('stock_version'));
    }
};
