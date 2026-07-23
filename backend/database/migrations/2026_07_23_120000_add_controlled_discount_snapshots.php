<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('orders', function (Blueprint $table): void {
            $table->string('discount_type', 20)->nullable()->after('discount');
            $table->decimal('discount_value', 12, 3)->nullable()->after('discount_type');
            $table->string('discount_reason_code', 40)->nullable()->after('discount_value');
            $table->string('discount_reason_note', 500)->nullable()->after('discount_reason_code');
            $table->foreignUlid('discount_approved_by_user_id')->nullable()->after('discount_reason_note')
                ->constrained('users')->nullOnDelete();
        });
        Schema::table('order_items', function (Blueprint $table): void {
            $table->decimal('line_discount', 12, 2)->default(0)->after('line_total');
            $table->decimal('order_discount_share', 12, 2)->default(0)->after('line_discount');
            $table->string('discount_type', 20)->nullable()->after('order_discount_share');
            $table->decimal('discount_value', 12, 3)->nullable()->after('discount_type');
            $table->string('discount_reason_code', 40)->nullable()->after('discount_value');
            $table->string('discount_reason_note', 500)->nullable()->after('discount_reason_code');
        });
        Schema::table('held_orders', function (Blueprint $table): void {
            $table->string('discount_type', 20)->nullable()->after('discount');
            $table->decimal('discount_value', 12, 3)->nullable()->after('discount_type');
            $table->string('discount_reason_code', 40)->nullable()->after('discount_value');
            $table->string('discount_reason_note', 500)->nullable()->after('discount_reason_code');
            $table->foreignUlid('discount_approved_by_user_id')->nullable()->after('discount_reason_note')
                ->constrained('users')->nullOnDelete();
        });
        Schema::table('held_order_items', function (Blueprint $table): void {
            $table->decimal('line_discount', 12, 2)->default(0)->after('line_total');
            $table->decimal('order_discount_share', 12, 2)->default(0)->after('line_discount');
            $table->string('discount_type', 20)->nullable()->after('order_discount_share');
            $table->decimal('discount_value', 12, 3)->nullable()->after('discount_type');
            $table->string('discount_reason_code', 40)->nullable()->after('discount_value');
            $table->string('discount_reason_note', 500)->nullable()->after('discount_reason_code');
        });
    }

    public function down(): void
    {
        Schema::table('held_orders', fn (Blueprint $table) => $table->dropConstrainedForeignId('discount_approved_by_user_id'));
        Schema::table('orders', fn (Blueprint $table) => $table->dropConstrainedForeignId('discount_approved_by_user_id'));
        Schema::table('held_order_items', fn (Blueprint $table) => $table->dropColumn([
            'line_discount', 'order_discount_share', 'discount_type', 'discount_value',
            'discount_reason_code', 'discount_reason_note',
        ]));
        Schema::table('held_orders', fn (Blueprint $table) => $table->dropColumn([
            'discount_type', 'discount_value', 'discount_reason_code', 'discount_reason_note',
        ]));
        Schema::table('order_items', fn (Blueprint $table) => $table->dropColumn([
            'line_discount', 'order_discount_share', 'discount_type', 'discount_value',
            'discount_reason_code', 'discount_reason_note',
        ]));
        Schema::table('orders', fn (Blueprint $table) => $table->dropColumn([
            'discount_type', 'discount_value', 'discount_reason_code', 'discount_reason_note',
        ]));
    }
};
