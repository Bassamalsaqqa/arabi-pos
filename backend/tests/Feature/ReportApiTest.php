<?php

namespace Tests\Feature;

use App\Models\Category;
use App\Models\Product;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ReportApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_daily_report_uses_snapshots_and_nets_refunds_and_expenses(): void
    {
        [$token, $product] = $this->fixture();
        $session = $this->withToken($token)->postJson('/api/v1/cash-sessions', ['openingFloat' => 100])->assertCreated()->json('data');
        $sale = $this->withToken($token)->withHeader('Idempotency-Key', 'report-sale')->postJson('/api/v1/orders', [
            'cashSessionId' => $session['id'],
            'items' => [['productId' => $product->id, 'quantity' => 2, 'modifiers' => []]],
            'orderDiscount' => ['type' => 'fixed', 'value' => 2, 'reasonCode' => 'promotion'],
            'payments' => [['method' => 'cash', 'amount' => 18, 'tenderedAmount' => 20, 'changeAmount' => 2]],
        ])->assertCreated()->json('data');
        $this->withToken($token)->withHeader('Idempotency-Key', 'report-refund')->postJson('/api/v1/orders/refunds', [
            'originalOrderId' => $sale['id'], 'cashSessionId' => $session['id'],
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1]], 'refundMethod' => 'cash',
        ])->assertCreated();
        $this->withToken($token)->postJson('/api/v1/expenses', [
            'category' => 'Internet', 'amount' => 3, 'paymentMethod' => 'card',
        ])->assertCreated();

        $date = now()->toDateString();
        $this->withToken($token)->getJson('/api/v1/reports/daily?date='.$date)->assertOk()
            ->assertJsonPath('data.totalSales', 9)->assertJsonPath('data.totalOrders', 1)
            ->assertJsonPath('data.totalCash', 9)->assertJsonPath('data.totalCard', 0)
            ->assertJsonPath('data.totalDiscount', 2)->assertJsonPath('data.totalExpenses', 3)
            ->assertJsonPath('data.estimatedProfit', 2)->assertJsonPath('data.topProducts.0.quantity', 1)
            ->assertJsonPath('data.topProducts.0.total', 9);

        $product->update(['price' => 100, 'cost' => 90]);
        $this->withToken($token)->getJson('/api/v1/reports/daily?date='.$date)
            ->assertOk()->assertJsonPath('data.totalSales', 9)->assertJsonPath('data.estimatedProfit', 2);
        $csv = $this->withToken($token)->getJson('/api/v1/reports/daily.csv?date='.$date)->assertOk()->json('data');
        $this->assertStringStartsWith("\xEF\xBB\xBF", $csv['content']);
        $this->assertStringContainsString("'=SUM(1,1)", $csv['content']);
    }

    public function test_daily_report_rejects_invalid_date(): void
    {
        [$token] = $this->fixture();
        $this->withToken($token)->getJson('/api/v1/reports/daily?date=21-07-2026')->assertUnprocessable();
    }

    /** @return array{string, Product} */
    private function fixture(): array
    {
        $tenant = Tenant::create(['company_code' => 'reports', 'name' => 'POS', 'owner_name' => 'Owner', 'owner_email' => 'owner@reports.test', 'plan' => 'trial', 'status' => 'active']);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => 'Store', 'currency' => 'ILS']);
        $user = User::create(['tenant_id' => $tenant->id, 'name' => 'Owner', 'username' => 'owner', 'password' => 'password123', 'active' => true]);
        $user->stores()->attach($store->id, ['role' => 'owner']);
        $category = Category::create(['store_id' => $store->id, 'name' => 'Products', 'sort_order' => 0, 'active' => true]);
        $product = Product::create(['store_id' => $store->id, 'category_id' => $category->id, 'name' => '=SUM(1,1)', 'price' => 10, 'cost' => 4, 'active' => true, 'track_stock' => true, 'stock_qty' => 10, 'low_stock_threshold' => 2, 'unit' => 'piece', 'product_type' => 'retail_item']);
        $token = $this->postJson('/api/v1/auth/login', ['companyCode' => 'reports', 'username' => 'owner', 'password' => 'password123'])->assertOk()->json('data.token');

        return [$token, $product];
    }
}
