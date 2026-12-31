<?php

namespace Tests\Feature;

use App\Models\Category;
use App\Models\Product;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class StudioReconciliationTest extends TestCase
{
    use RefreshDatabase;

    private Product $product;

    private string $session;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo(now()->setDate(2026, 3, 12)->setTime(12, 0));
        $tenant = Tenant::create(['company_code' => 'reports', 'name' => 'POS', 'owner_name' => 'Owner', 'owner_email' => 'owner@reports.test', 'plan' => 'trial', 'status' => 'active']);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => 'Store', 'currency' => 'ILS']);
        $user = User::create(['tenant_id' => $tenant->id, 'name' => 'Owner', 'username' => 'owner', 'password' => 'password123', 'active' => true]);
        $user->stores()->attach($store->id, ['role' => 'owner']);
        $category = Category::create(['store_id' => $store->id, 'name' => 'Products', 'sort_order' => 0, 'active' => true]);
        $product = Product::create(['store_id' => $store->id, 'category_id' => $category->id, 'name' => 'Bread', 'price' => 50, 'cost' => 20, 'active' => true, 'track_stock' => true, 'stock_qty' => 10, 'low_stock_threshold' => 2, 'unit' => 'piece', 'product_type' => 'retail_item']);
        $token = $this->postJson('/api/v1/auth/login', ['companyCode' => 'reports', 'username' => 'owner', 'password' => 'password123'])->assertOk()->json('data.token');

        $this->product = $product;
        $this->session = $this->withToken($token)->postJson('/api/v1/cash-sessions', ['openingFloat' => 0], ['Idempotency-Key' => 'open'])->assertCreated()->json('data.id');
    }

    private function sale(?string $customer = null): array
    {
        $payments = $customer ? [
            ['method' => 'cash', 'amount' => 30, 'tenderedAmount' => 30, 'changeAmount' => 0],
            ['method' => 'card', 'amount' => 40, 'terminalConfirmed' => true, 'terminalReference' => 'CARD-40'],
            ['method' => 'debt', 'amount' => 20, 'customerId' => $customer],
        ] : [['method' => 'cash', 'amount' => 90, 'tenderedAmount' => 100, 'changeAmount' => 10]];
        $line = ['productId' => $this->product->id, 'quantity' => 1];
        $body = ['cashSessionId' => $this->session, 'customerId' => $customer, 'items' => [$line, $line],
            'orderDiscount' => ['type' => 'fixed', 'value' => 10, 'reasonCode' => 'promotion'], 'payments' => $payments];
        $key = ['Idempotency-Key' => 'sale'];
        $id = $this->postJson('/api/v1/orders', $body, $key)->assertCreated()->json('data.id');
        $this->postJson('/api/v1/orders', $body, $key)->assertOk()->assertJsonPath('data.id', $id);
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseHas('orders', ['id' => $id, 'subtotal' => 100, 'discount' => 10, 'total' => 90]);
        $this->assertDatabaseCount('payments', count($payments));
        foreach ($payments as $payment) {
            $this->assertDatabaseHas('payments', ['order_id' => $id, 'method' => $payment['method'], 'amount' => $payment['amount']]);
        }
        $receipt = $this->getJson("/api/v1/orders/$id")->assertOk()->assertJsonPath('data.total', 90)
            ->assertJsonPath('data.discount', 10)->assertJsonPath('data.items.0.discountShare', 5)
            ->assertJsonPath('data.items.1.discountShare', 5)->json('data');
        foreach ($receipt['items'] as $item) {
            $this->assertDatabaseHas('order_items', ['id' => $item['id'], 'unit_cost_snapshot' => 20, 'discount_share' => 5]);
        }
        $this->assertCount(count($payments), $receipt['payments']);
        $amounts = array_column($receipt['payments'], 'amount', 'method');
        foreach ($payments as $payment) {
            $this->assertSame($payment['amount'], $amounts[$payment['method']]);
        }
        if (! $customer) {
            $this->assertDatabaseHas('payments', ['order_id' => $id, 'tendered_amount' => 100, 'change_amount' => 10]);
            $this->assertSame(100, $receipt['payments'][0]['tenderedAmount']);
            $this->assertSame(10, $receipt['payments'][0]['changeAmount']);
            $this->reconcile(8, 90, 90, 50, 0, 50, [['sale', 'cash', '90.00']]);
        }

        return $receipt;
    }

    private function reconcile(int $stock, int $drawer, int $net, int $margin, int $expenses, int $profit, array $entries, int $debt = 0, int $collected = 0): void
    {
        $this->assertEquals($stock, $this->product->fresh()->stock_qty);
        $this->assertEquals($stock - 10, DB::table('stock_movements')->sum('delta'));
        $this->getJson("/api/v1/cash-sessions/{$this->session}/stats")->assertOk()->assertJsonPath('data.expectedCash', $drawer);
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.current.customerDebt', $debt)
            ->assertJsonPath('data.totalSales', $net)->assertJsonPath('data.totalCard', $debt ? 40 : 0)
            ->assertJsonPath('data.totalDebt', $debt ? 20 : 0)->assertJsonPath('data.totalCash', $debt ? 30 : $net);
        foreach (['daily?date=2026-03-12', 'range?from=2026-03-11&to=2026-03-13'] as $path) {
            $this->getJson('/api/v1/reports/'.$path)->assertOk()->assertJsonPath('data.summary.netSales', $net)
                ->assertJsonPath('data.summary.grossMargin', $margin)->assertJsonPath('data.summary.expenseAmount', $expenses)
                ->assertJsonPath('data.summary.estimatedProfit', $profit)->assertJsonPath('data.summary.cashCollected', $collected);
        }
        foreach ([0, 1] as $controls) {
            $csv = $this->getJson("/api/v1/reports/accountant.csv?from=2026-03-12&to=2026-03-12&controls=$controls")->assertOk()->json('data.content');
            $lines = preg_split('/\R/', trim($csv));
            $header = str_getcsv(ltrim(array_shift($lines), "\xEF\xBB\xBF"), escape: '');
            $actual = [];
            foreach ($lines as $line) {
                $row = array_combine($header, str_getcsv($line, escape: ''));
                $this->assertSame('2026-03-12', $row['businessDate']);
                $this->assertSame('ILS', $row['currency']);
                $actual[] = [$row['type'], $row['method'], $row[$controls ? 'total' : 'amount']];
            }
            sort($actual);
            sort($entries);
            $this->assertSame($entries, $actual);
        }
    }

    private function refund(string $disposition): void
    {
        $sale = $this->sale();
        $body = $this->quotedRefund([
            'originalOrderId' => $sale['id'], 'cashSessionId' => $this->session,
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => $disposition]],
            'refundMethod' => 'cash', 'reasonCode' => $disposition === 'restock' ? 'changed_mind' : 'damaged', 'mode' => 'refund',
        ]);
        $id = $this->postJson('/api/v1/orders/refunds', $body, ['Idempotency-Key' => 'refund'])->assertCreated()->json('data.id');
        $this->getJson("/api/v1/orders/$id")->assertOk()->assertJsonPath('data.total', -45);
        $this->assertDatabaseHas('orders', ['id' => $sale['id'], 'refunded_amount' => 45]);
        $this->assertDatabaseHas('payments', ['order_id' => $id, 'method' => 'cash', 'amount' => -45]);
        $this->assertDatabaseHas('order_items', ['order_id' => $id, 'return_disposition' => $disposition]);
    }

    private function recordCashExpense(): void
    {
        $this->postJson('/api/v1/expenses', ['category' => 'Delivery', 'amount' => 5, 'paymentMethod' => 'cash', 'cashSessionId' => $this->session],
            ['Idempotency-Key' => 'expense'])->assertCreated();
        $this->assertDatabaseHas('expenses', ['amount' => 5, 'payment_method' => 'cash']);
    }

    public function test_restock_and_cash_expense(): void
    {
        $this->refund('restock');
        $this->recordCashExpense();
        $this->reconcile(9, 40, 45, 25, 5, 20, [['sale', 'cash', '90.00'], ['return', 'cash', '-45.00'], ['expense', 'cash', '-5.00']]);
    }

    public function test_damaged_return_retains_both_units_of_cost(): void
    {
        $this->refund('damaged');
        $this->assertDatabaseMissing('stock_movements', ['reason' => 'return']);
        $this->recordCashExpense();
        $this->reconcile(8, 40, 45, 5, 5, 0, [['sale', 'cash', '90.00'], ['return', 'cash', '-45.00'], ['expense', 'cash', '-5.00']]);
    }

    public function test_split_payment_collection_and_replayed_reversal(): void
    {
        $buyer = $this->product->store->customers()->create(['name' => 'Buyer', 'active' => true]);
        $this->sale($buyer->id);
        $entries = [['sale', 'cash', '30.00'], ['sale', 'card', '40.00'], ['sale', 'debt', '20.00']];
        $this->assertEquals(20, $buyer->fresh()->total_debt);
        $this->reconcile(8, 30, 90, 50, 0, 50, $entries, 20);
        $path = "/api/v1/customers/{$buyer->id}/payments";
        $paid = $this->postJson($path, ['amount' => 15, 'method' => 'cash', 'cashSessionId' => $this->session], ['Idempotency-Key' => 'collect'])
            ->assertCreated()->assertJsonPath('data.balanceAfter', 5)->json('data.id');
        $entries[] = ['collection', 'cash', '15.00'];
        $this->assertEquals(5, $buyer->fresh()->total_debt);
        $this->reconcile(8, 45, 90, 50, 0, 50, $entries, 5, 15);
        $key = ['Idempotency-Key' => 'reverse'];
        $input = ['reason' => 'Wrong collection', 'expectedRegisterId' => null];
        $claim = $this->postJson("$path/$paid/reserve-return", $input, $key)->assertCreated()->json('data.id');
        $input += ['claimId' => $claim, 'fundsReturned' => true];
        $this->postJson("$path/$paid/reverse", $input, $key)->assertCreated()->assertJsonPath('data.balanceAfter', 20);
        $this->postJson("$path/$paid/reverse", $input, $key)->assertOk();
        $this->assertDatabaseCount('customer_debt_movements', 3);
        $this->assertDatabaseHas('customer_debt_movements', ['reversal_of_id' => $paid, 'amount' => 15]);
        $this->assertEquals(20, $buyer->fresh()->total_debt);
        $entries[] = ['collection_reversal', 'cash', '-15.00'];
        $this->reconcile(8, 30, 90, 50, 0, 50, $entries, 20);
    }
}
