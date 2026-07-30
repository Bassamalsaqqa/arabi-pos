<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('orders', function (Blueprint $table): void {
            $table->string('return_reason_code', 40)->nullable()->after('refund_reason');
            $table->string('return_mode', 20)->nullable()->after('return_reason_code');
            $table->foreignUlid('exchange_order_id')->nullable()->after('return_mode')
                ->constrained('orders')->nullOnDelete();
            $table->index(['store_id', 'exchange_order_id']);
        });

        Schema::table('order_items', function (Blueprint $table): void {
            $table->string('return_disposition', 30)->nullable()->after('refund_of_order_item_id');
        });
    }

    public function down(): void
    {
        Schema::table('order_items', function (Blueprint $table): void {
            $table->dropColumn('return_disposition');
        });

        Schema::table('orders', function (Blueprint $table): void {
            $table->dropIndex(['store_id', 'exchange_order_id']);
            $table->dropConstrainedForeignId('exchange_order_id');
            $table->dropColumn(['return_reason_code', 'return_mode']);
        });
    }
};
