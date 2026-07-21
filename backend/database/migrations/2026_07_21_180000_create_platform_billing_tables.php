<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('platform_plans', function (Blueprint $table): void {
            $table->string('id', 40)->primary();
            $table->string('code', 20)->unique();
            $table->string('name', 80);
            $table->string('name_ar', 80);
            $table->decimal('monthly_price', 12, 2);
            $table->decimal('yearly_price', 12, 2);
            $table->string('currency', 3)->default('ILS');
            $table->unsignedInteger('max_branches');
            $table->unsignedInteger('max_users');
            $table->unsignedInteger('max_products')->nullable();
            $table->json('features');
            $table->boolean('active')->default(true);
            $table->unsignedInteger('sort_order')->default(0);
            $table->timestamps();
        });

        Schema::create('platform_subscriptions', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('tenant_id')->unique()->constrained()->restrictOnDelete();
            $table->string('plan_id', 40);
            $table->foreign('plan_id')->references('id')->on('platform_plans')->restrictOnDelete();
            $table->string('status', 30);
            $table->dateTime('starts_at');
            $table->dateTime('trial_ends_at')->nullable();
            $table->dateTime('current_period_starts_at');
            $table->dateTime('current_period_ends_at');
            $table->dateTime('renews_at')->nullable();
            $table->dateTime('cancelled_at')->nullable();
            $table->dateTime('grace_ends_at')->nullable();
            $table->string('billing_status', 20)->default('ok');
            $table->text('manual_note')->nullable();
            $table->timestamps();
        });

        Schema::create('platform_invoice_sequences', function (Blueprint $table): void {
            $table->unsignedSmallInteger('year')->primary();
            $table->unsignedBigInteger('next_number')->default(1);
        });

        Schema::create('platform_invoices', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('tenant_id')->constrained()->restrictOnDelete();
            $table->foreignUlid('subscription_id')->constrained('platform_subscriptions')->restrictOnDelete();
            $table->string('invoice_number', 40)->unique();
            $table->decimal('amount', 12, 2);
            $table->string('currency', 3);
            $table->dateTime('period_start');
            $table->dateTime('period_end');
            $table->dateTime('issued_at');
            $table->dateTime('due_date');
            $table->string('status', 20);
            $table->dateTime('paid_at')->nullable();
            $table->string('payment_method', 80)->nullable();
            $table->text('note')->nullable();
            $table->timestamps();
            $table->index(['tenant_id', 'status']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('platform_invoices');
        Schema::dropIfExists('platform_invoice_sequences');
        Schema::dropIfExists('platform_subscriptions');
        Schema::dropIfExists('platform_plans');
    }
};
