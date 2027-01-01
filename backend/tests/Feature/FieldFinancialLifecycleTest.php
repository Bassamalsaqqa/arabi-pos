<?php

namespace Tests\Feature;

use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

final class FieldFinancialLifecycleTest extends TestCase
{
    use RefreshDatabase;

    private string $session;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo(now()->setDate(2026, 3, 12)->setTime(12, 0));
        $this->openShop('field', 'Ramallah');
    }

    private function openShop(string $code, string $branch): void
    {
        $tenant = Tenant::create([
            'company_code' => $code, 'name' => "$branch Market", 'owner_name' => 'Owner',
            'owner_email' => "owner@$code.test", 'plan' => 'trial', 'status' => 'active',
        ]);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => $branch, 'currency' => 'ILS']);
        $owner = User::create([
            'tenant_id' => $tenant->id, 'name' => 'Owner', 'username' => 'owner',
            'password' => 'password123', 'active' => true,
        ]);
        $owner->stores()->attach($store->id, ['role' => 'owner']);
        $token = $this->postJson('/api/v1/auth/login', [
            'companyCode' => $code, 'username' => 'owner', 'password' => 'password123',
        ])->assertOk()->json('data.token');
        $this->session = $this->withToken($token)->postJson('/api/v1/cash-sessions', ['openingFloat' => 0],
            ['Idempotency-Key' => 'open'])->assertCreated()->json('data.id');
    }

    public function test_held_cash_sale_short_tender_recovery_restock_and_close(): void
    {
        $id = $this->water();
        $ticket = [
            'items' => [['productId' => $id, 'quantity' => 2]],
            'orderDiscount' => ['type' => 'fixed', 'value' => 0.20, 'reasonCode' => 'promotion'],
        ];
        $held = '/api/v1/held-orders';
        $this->getJson($held)->assertOk()->assertJsonCount(0, 'data');
        $hold = $this->postJson($held, $ticket + ['paymentMethod' => 'cash'], ['Idempotency-Key' => 'hold'])
            ->assertCreated()->assertJsonPath('data.total', 1.80)->json('data.id');
        $this->getJson($held)->assertOk()->assertJsonCount(1, 'data')->assertJsonPath('data.0.id', $hold);
        $this->postJson("$held/$hold/claim", ['expectedRegisterId' => null], ['Idempotency-Key' => 'resume'])
            ->assertOk()->assertJsonPath('data.items.0.quantity', 2);
        $checkout = $ticket + ['cashSessionId' => $this->session, 'heldOrderId' => $hold, 'heldClaimKey' => 'resume'];
        $this->postJson('/api/v1/orders', $checkout + [
            'payments' => [['method' => 'cash', 'amount' => 1.80, 'tenderedAmount' => 1]],
        ], ['Idempotency-Key' => 'short'])->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['payments.0.tenderedAmount']]]);
        $this->assertDatabaseCount('orders', 0);
        $this->assertDatabaseCount('payments', 0);
        $this->assertDatabaseHas('held_orders', ['id' => $hold, 'status' => 'active']);
        $this->assertStock($id, 9);
        $this->getJson("/api/v1/cash-sessions/{$this->session}/stats")->assertOk()->assertJsonPath('data.expectedCash', 0);

        $sale = $this->cashReceipt($checkout + [
            'payments' => [['method' => 'cash', 'amount' => 1.80, 'tenderedAmount' => 5, 'changeAmount' => 3.20]],
        ], 'sale', 180);
        $this->assertSame($hold, $sale['heldOrderId']);
        $this->assertSame([2, 0.20, 1.80], [$sale['subtotal'], $sale['discount'], $sale['total']]);
        $this->assertSame([5, 3.20], [$sale['payments'][0]['tenderedAmount'], $sale['payments'][0]['changeAmount']]);
        $this->assertSame('ACCEPTANCE-001', $sale['items'][0]['sku']);
        $this->assertSame('ماء', $sale['items'][0]['nameAr']);
        $this->assertSame(2, $sale['items'][0]['quantity']);
        $this->assertDatabaseHas('order_items', ['order_id' => $sale['id'], 'unit_cost_snapshot' => 0.50]);
        $this->getJson($held)->assertOk()->assertJsonCount(0, 'data');

        // Abandon the first preview. No payout or restock until a reviewed quote posts.
        $input = $this->returnInput($sale, 2);
        $this->postJson('/api/v1/orders/refunds/quote', $input)->assertOk()->assertJsonPath('data.amountCents', 180);
        $this->assertStock($id, 7);
        $this->assertCash(180, 0, 100);
        $refund = $this->restock($sale, 2, 180, 0);
        $this->assertStock($id, 9);
        $this->assertCash(180, 180, 0);
        $this->getJson("/api/v1/orders/{$sale['id']}/refunded-by-item")->assertOk()
            ->assertJsonPath('data', [$sale['items'][0]['id'] => 2]);
        $this->postJson('/api/v1/orders/refunds/quote', $input)->assertUnprocessable();

        $path = "/api/v1/cash-sessions/{$this->session}";
        $this->postJson("$path/close", ['review' => $this->drawerReview($this->session), 'closingAmount' => 0],
            ['Idempotency-Key' => 'close'])->assertOk()->assertJsonPath('data.status', 'closed')
            ->assertJsonPath('data.expectedCash', 0)->assertJsonPath('data.closingAmount', 0)->assertJsonPath('data.difference', 0);
        $this->getJson("$path/report")->assertOk()->assertJsonPath('data.stats.cashReceived', 1.80)
            ->assertJsonPath('data.stats.cashReturned', 1.80)->assertJsonPath('data.stats.expectedCash', 0);
        $this->assertExport([$sale['id'] => '1.80', $refund['id'] => '-1.80']);
    }

    public function test_three_one_piece_returns_refund_exactly_299_cents_once(): void
    {
        $id = $this->water();
        $sale = $this->cashReceipt([
            'cashSessionId' => $this->session, 'items' => [['productId' => $id, 'quantity' => 3]],
            'orderDiscount' => ['type' => 'fixed', 'value' => 0.01, 'reasonCode' => 'promotion'],
            'payments' => [['method' => 'cash', 'amount' => 2.99, 'tenderedAmount' => 2.99]],
        ], 'sale', 299);
        $this->assertSame(3, $sale['subtotal']);
        $this->assertSame(0.01, $sale['items'][0]['discountShare']);
        $this->assertStock($id, 6);
        $this->assertCash(299, 0, 150);
        $entries = [$sale['id'] => '2.99'];

        // Rounded cumulative thirds of 299 cents are 100, 199, 299.
        foreach ([[100, 199, '-1.00'], [99, 100, '-0.99'], [100, 0, '-1.00']] as $i => [$cents, $remaining, $export]) {
            $refund = $this->restock($sale, 1, $cents, $remaining, 299 - $remaining - $cents);
            $entries[$refund['id']] = $export;
            $this->getJson("/api/v1/orders/{$sale['id']}/refunded-by-item")->assertOk()
                ->assertJsonPath('data', [$sale['items'][0]['id'] => $i + 1]);
            $this->assertStock($id, 7 + $i);
            $this->assertCash(299, 299 - $remaining, (2 - $i) * 50);
        }
        $this->postJson('/api/v1/orders/refunds/quote', $this->returnInput($sale, 1))->assertUnprocessable();
        $this->assertExport($entries);
    }

    public function test_damaged_return_after_partial_collection_cancels_only_unpaid_debt(): void
    {
        $id = $this->water();
        $customer = $this->postJson('/api/v1/customers', ['name' => 'نور', 'creditLimit' => 10])->assertCreated()->json('data.id');
        $account = "/api/v1/customers/$customer";
        $sale = $this->postJson('/api/v1/orders', [
            'customerId' => $customer, 'cashSessionId' => $this->session,
            'items' => [['productId' => $id, 'quantity' => 3]],
            'payments' => [
                ['method' => 'cash', 'amount' => 1.20, 'tenderedAmount' => 2, 'changeAmount' => 0.80],
                ['method' => 'debt', 'amount' => 1.80, 'customerId' => $customer],
            ],
        ], ['Idempotency-Key' => 'split'])->assertCreated()->assertJsonPath('data.total', 3)->json('data');
        $this->getJson($account)->assertOk()->assertJsonPath('data.customer.totalDebt', 1.80);
        $payment = ['cashSessionId' => $this->session, 'method' => 'cash', 'amount' => 0.65];
        $key = ['Idempotency-Key' => 'collect'];
        $paid = $this->postJson("$account/payments", $payment, $key)->assertCreated()
            ->assertJsonPath('data.balanceAfter', 1.15)->json('data.id');
        $this->postJson("$account/payments", $payment, $key)->assertOk()->assertJsonPath('data.id', $paid);
        $this->getJson("/api/v1/cash-sessions/{$this->session}/stats")->assertOk()->assertJsonPath('data.expectedCash', 1.85);

        $input = [
            'originalOrderId' => $sale['id'], 'cashSessionId' => $this->session,
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 3, 'disposition' => 'damaged']],
            'mode' => 'refund', 'reasonCode' => 'damaged', 'reason' => 'Part of the balance was paid in cash',
        ];
        $path = '/api/v1/orders/refunds';
        $this->postJson("$path/quote", $input + ['refundMethod' => 'original'])->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['refundMethod']]]);
        $input['refundMethod'] = 'cash';
        $quote = $this->postJson("$path/quote", $input)->assertOk()->assertJsonPath('data.amountCents', 300)
            ->assertJsonPath('data.sources.cash', 120)->assertJsonPath('data.sources.debt', 180)->json('data');
        $this->assertSame(['cash' => 185, 'debt' => 115], array_column($quote['payments'], 'amountCents', 'method'));
        $input['quoteId'] = $quote['quoteId'];
        $key = ['Idempotency-Key' => 'damaged'];
        $refund = $this->postJson($path, $input, $key)->assertCreated()->assertJsonPath('data.total', -3)->json('data.id');
        $this->postJson($path, $input, $key)->assertOk()->assertJsonPath('data.id', $refund);
        $payments = $this->getJson("/api/v1/orders/$refund")->assertOk()->assertJsonCount(2, 'data.payments')->json('data.payments');
        $byMethod = array_column($payments, 'amount', 'method');
        ksort($byMethod);
        $this->assertSame(['cash' => -1.85, 'debt' => -1.15], $byMethod);
        $this->getJson($account)->assertOk()->assertJsonPath('data.customer.totalDebt', 0)->assertJsonCount(3, 'data.movements');
        $this->getJson("/api/v1/products/$id/stock-balance")->assertOk()->assertJsonPath('data.returnedDamaged', 3)
            ->assertJsonPath('data.stockQty', 6)->assertJsonMissingPath('data.changes.return');
        $this->getJson("/api/v1/cash-sessions/{$this->session}/stats")->assertOk()->assertJsonPath('data.expectedCash', 0)
            ->assertJsonPath('data.collections', 0.65)->assertJsonPath('data.cashReceived', 1.20)->assertJsonPath('data.cashReturned', 1.85);
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.current.customerDebt', 0)
            ->assertJsonPath('data.summary.netSales', 0)->assertJsonPath('data.summary.cashCollected', 0.65)
            ->assertJsonPath('data.summary.grossMargin', -1.50)->assertJsonPath('data.summary.estimatedProfit', -1.50);
        $this->getJson('/api/v1/reports/accountant.csv?from=2026-03-12&to=2026-03-12')->assertOk()
            ->assertJsonPath('data.controlTotalsCents.ILS.2026-03-12.sale.cash', 120)
            ->assertJsonPath('data.controlTotalsCents.ILS.2026-03-12.sale.debt', 180)
            ->assertJsonPath('data.controlTotalsCents.ILS.2026-03-12.collection.cash', 65)
            ->assertJsonPath('data.controlTotalsCents.ILS.2026-03-12.return.cash', -185)
            ->assertJsonPath('data.controlTotalsCents.ILS.2026-03-12.return.debt', -115);
    }

    public function test_the_same_sku_and_retry_keys_in_two_companies_keep_separate_receipts_and_balances(): void
    {
        $water = $this->water();
        $first = $this->cashReceipt([
            'cashSessionId' => $this->session, 'items' => [['productId' => $water, 'quantity' => 2]],
            'payments' => [['method' => 'cash', 'amount' => 2, 'tenderedAmount' => 2]],
        ], 'sale', 200);
        $this->assertCash(200, 0, 100);

        auth()->forgetGuards();
        $this->flushHeaders();
        $this->openShop('oasis', 'Jericho');
        $bread = $this->postJson('/api/v1/products', [
            'name' => 'Sesame bread', 'nameAr' => 'كعك بالسمسم', 'sku' => 'ACCEPTANCE-001', 'unit' => 'piece',
            'price' => 2.50, 'cost' => 1.25, 'trackStock' => true, 'stockQty' => 30,
        ], ['Idempotency-Key' => 'product'])->assertCreated()->json('data.id');
        $this->getJson('/api/v1/products')->assertOk()->assertJsonCount(1, 'data')->assertJsonPath('data.0.id', $bread);
        $this->getJson("/api/v1/products/$water/stock-balance")->assertNotFound();
        $this->getJson("/api/v1/orders/{$first['id']}")->assertNotFound();
        $this->postJson('/api/v1/orders/refunds/quote', $this->returnInput($first, 2))->assertNotFound();
        $second = $this->cashReceipt([
            'cashSessionId' => $this->session, 'items' => [['productId' => $bread, 'quantity' => 1]],
            'payments' => [['method' => 'cash', 'amount' => 2.50, 'tenderedAmount' => 2.50]],
        ], 'sale', 250);
        $this->assertNotSame($first['storeId'], $second['storeId']);
        $this->assertDatabaseHas('products', ['id' => $water, 'stock_qty' => 7]);
        $this->assertStock($bread, 29);
        $this->assertCash(250, 0, 125);
        $csv = $this->getJson('/api/v1/reports/accountant.csv?from=2026-03-12&to=2026-03-12')->assertOk()
            ->assertJsonPath('data.controlTotalsCents.ILS.2026-03-12.sale.cash', 250)->json('data.content');
        $this->assertStringContainsString($second['id'], $csv);
        $this->assertStringNotContainsString($first['id'], $csv);
    }

    public static function measuredProducts(): iterable
    {
        // The API accepts sale units. The independent ledger uses ml or g, and integer cents.
        yield 'olive oil in ml' => [
            ['name' => 'Olive oil', 'nameAr' => 'زيت زيتون', 'unit' => 'liter', 'stockQty' => 12, 'price' => 25.50, 'cost' => 16.40],
            ['opening' => 12000, 'sold' => 9125, 'left' => 2875, 'firstReturn' => 125, 'lastReturn' => 9000],
            ['sale' => 23269, 'cost' => 14965, 'firstRefund' => 319, 'lastRefund' => 22950, 'remainingCost' => 14760, 'unitCost' => 1640],
        ];
        yield 'Jericho dates in g' => [
            ['name' => 'Jericho dates', 'nameAr' => 'تمر أريحا', 'unit' => 'kg', 'stockQty' => 15, 'price' => 12.50, 'cost' => 8.24],
            ['opening' => 15000, 'sold' => 12375, 'left' => 2625, 'firstReturn' => 375, 'lastReturn' => 12000],
            ['sale' => 15469, 'cost' => 10197, 'firstRefund' => 469, 'lastRefund' => 15000, 'remainingCost' => 9888, 'unitCost' => 824],
        ];
    }

    #[DataProvider('measuredProducts')]
    public function test_measured_stock_alert_cost_and_returns_after_repricing(array $product, array $units, array $cents): void
    {
        $unit = $product['unit'];
        $body = $product + ['trackStock' => true, 'lowStockThreshold' => 3];
        $key = ['Idempotency-Key' => 'opening'];
        $id = $this->postJson('/api/v1/products', $body, $key)->assertCreated()->json('data.id');
        $this->postJson('/api/v1/products', $body, $key)->assertOk()->assertJsonPath('data.id', $id);
        $this->assertMeasuredStock($id, $unit, $units['opening'], false);
        $this->getJson("/api/v1/products/$id/stock-balance")->assertOk()
            ->assertJsonPath('data.changes.opening', $units['opening'] / 1000);

        $amount = $cents['sale'] / 100;
        $sale = $this->cashReceipt([
            'cashSessionId' => $this->session,
            'items' => [[
                'productId' => $id, 'expectedUnit' => $unit, 'expectedUnitPrice' => $product['price'],
                'quantity' => $units['sold'] / 1000,
            ]],
            'payments' => [['method' => 'cash', 'amount' => $amount, 'tenderedAmount' => $amount]],
        ], 'sale', $cents['sale']);
        $this->assertSame($amount, $sale['items'][0]['lineTotal']);
        $this->assertMeasuredLine($sale, $product, $units['sold'], $units['left']);
        $this->assertMeasuredStock($id, $unit, $units['left'], true);
        $this->assertCash($cents['sale'], 0, $cents['cost']);

        // A stale edit may not restore the opening balance. Reviewed new costs apply only to future sales.
        $path = "/api/v1/products/$id";
        $this->patchJson($path, ['expectedSaleUnit' => $unit, 'stockQty' => $product['stockQty']])
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['stockQty']]]);
        $this->patchJson($path, ['expectedSaleUnit' => $unit, 'price' => 12.345, 'lowStockThreshold' => 3.0001])
            ->assertUnprocessable()->assertJsonValidationErrors(['price', 'lowStockThreshold'], 'error.fields');
        $this->patchJson($path, [
            'expectedSaleUnit' => $unit, 'expectedCost' => $cents['unitCost'], 'cost' => 19.55, 'price' => 30,
            'lowStockThreshold' => 3,
        ])->assertOk();
        $this->getJson('/api/v1/products')->assertOk()->assertJsonPath('data.0.cost', 19.55)
            ->assertJsonPath('data.0.price', 30)->assertJsonPath('data.0.stockQty', $units['left'] / 1000);

        $first = $this->restock($sale, $units['firstReturn'] / 1000, $cents['firstRefund'], $cents['lastRefund']);
        $this->assertMeasuredLine($first, $product, -$units['firstReturn'], 3000);
        $this->assertMeasuredStock($id, $unit, 3000, true);
        $this->assertCash($cents['sale'], $cents['firstRefund'], $cents['remainingCost']);
        $this->getJson('/api/v1/reports/range')->assertOk()->assertJsonPath('data.products.0.unit', $unit)
            ->assertJsonPath('data.products.0.quantity', $units['lastReturn'] / 1000)
            ->assertJsonPath('data.products.0.sales', $cents['lastRefund'] / 100);

        // Even one ml or g more than the remaining quantity must be refused.
        $excess = $this->returnInput($sale, ($units['lastReturn'] + 1) / 1000);
        $this->postJson('/api/v1/orders/refunds/quote', $excess)->assertUnprocessable()
            ->assertJsonValidationErrors('lines.0.quantity', 'error.fields');
        $last = $this->restock($sale, $units['lastReturn'] / 1000, $cents['lastRefund'], 0, $cents['firstRefund']);
        $this->assertMeasuredLine($last, $product, -$units['lastReturn'], $units['opening']);
        $this->assertMeasuredStock($id, $unit, $units['opening'], false);
        $this->getJson("$path/stock-balance")->assertOk()->assertJsonPath('data.changes.sale', -$units['sold'] / 1000)
            ->assertJsonPath('data.changes.return', $units['sold'] / 1000);
        $this->assertCash($cents['sale'], $cents['sale'], 0);
        $this->assertExport([
            $sale['id'] => number_format($amount, 2, '.', ''),
            $first['id'] => number_format(-$cents['firstRefund'] / 100, 2, '.', ''),
            $last['id'] => number_format(-$cents['lastRefund'] / 100, 2, '.', ''),
        ]);
    }

    private function assertMeasuredStock(string $id, string $unit, int $baseUnits, bool $low): void
    {
        $this->assertStock($id, $baseUnits / 1000);
        $this->getJson('/api/v1/products')->assertOk()->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.id', $id)->assertJsonPath('data.0.unit', $unit)
            ->assertJsonPath('data.0.stockQty', $baseUnits / 1000)->assertJsonPath('data.0.lowStockThreshold', 3000 / 1000);
        $this->assertSame($low ? [$id] : [], array_column($this->getJson('/api/v1/products/low-stock')->assertOk()->json('data'), 'id'));
    }

    private function assertMeasuredLine(array $receipt, array $product, int $signedUnits, int $balance): void
    {
        $line = $receipt['items'][0];
        $this->assertSame($product['nameAr'], $line['nameAr']);
        $this->assertSame($product['unit'], $line['unit']);
        $this->assertSame($product['price'], $line['unitPrice']);
        $this->assertSame($signedUnits / 1000, $line['quantity']);
        $this->assertDatabaseHas('order_items', ['id' => $line['id'], 'unit_cost_snapshot' => $product['cost']]);
        $this->assertDatabaseHas('stock_movements', [
            'reference_type' => 'order', 'reference_id' => $receipt['id'], 'product_id' => $line['productId'],
            'delta' => -$signedUnits / 1000, 'balance_after' => $balance / 1000, 'unit_cost_snapshot' => $product['cost'],
        ]);
    }

    private function water(): string
    {
        return $this->postJson('/api/v1/products', [
            'name' => 'Water', 'nameAr' => 'ماء', 'sku' => 'ACCEPTANCE-001', 'unit' => 'piece',
            'price' => 1, 'cost' => 0.50, 'trackStock' => true, 'stockQty' => 9,
        ], ['Idempotency-Key' => 'product'])->assertCreated()->json('data.id');
    }

    private function cashReceipt(array $body, string $key, int $cents): array
    {
        $sale = $cents > 0;
        $path = $sale ? '/api/v1/orders' : '/api/v1/orders/refunds';
        $headers = ['Idempotency-Key' => $key];
        $id = $this->postJson($path, $body, $headers)->assertCreated()->assertJsonPath('data.total', $cents / 100)->json('data.id');
        $this->postJson($path, $body, $headers)->assertOk()->assertJsonPath('data.id', $id);
        $receipt = $this->getJson("/api/v1/orders/$id")->assertOk()->assertJsonPath('data.total', $cents / 100)
            ->assertJsonCount(1, 'data.items')->assertJsonCount(1, 'data.payments')
            ->assertJsonPath('data.payments.0.method', 'cash')->assertJsonPath('data.payments.0.amount', $cents / 100)->json('data');
        $this->assertDatabaseHas('cash_drawer_events', [
            'cash_session_id' => $this->session, 'type' => $sale ? 'sale' : 'refund',
            'source_type' => 'payment', 'source_id' => $receipt['payments'][0]['id'], 'amount' => $cents / 100,
        ]);

        return $receipt;
    }

    private function returnInput(array $sale, int|float $quantity): array
    {
        return [
            'originalOrderId' => $sale['id'], 'cashSessionId' => $this->session,
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => $quantity, 'disposition' => 'restock']],
            'refundMethod' => 'cash', 'reasonCode' => 'changed_mind', 'mode' => 'refund',
        ];
    }

    private function restock(array $sale, int|float $quantity, int $cents, int $remaining, int $credited = 0): array
    {
        $input = $this->returnInput($sale, $quantity);
        $quote = $this->postJson('/api/v1/orders/refunds/quote', $input)->assertOk()
            ->assertJsonPath('data.amountCents', $cents)->assertJsonPath('data.sources', ['cash' => $cents])
            ->assertJsonPath('data.lines.0.creditedCents', $credited)->assertJsonPath('data.lines.0.remainingCents', $remaining)
            ->assertJsonPath('data.fullyReturned', $remaining === 0)
            ->json('data.quoteId');
        $body = $input + ['quoteId' => $quote];
        $refund = $this->cashReceipt($body, "return-$remaining", -$cents);
        $this->assertSame($sale['id'], $refund['refundOfOrderId']);
        $this->assertSame($sale['receiptNumber'], $refund['originalReceiptNumber']);
        $line = $refund['items'][0];
        $this->assertSame($sale['items'][0]['id'], $line['refundOfOrderItemId']);
        $this->assertSame($sale['items'][0]['nameAr'], $line['nameAr']);
        $this->assertSame('restock', $line['returnDisposition']);
        $this->assertSame(-$quantity, $line['quantity']);
        $this->assertSame(-$cents / 100, $line['lineTotal']);
        $this->getJson("/api/v1/orders/{$sale['id']}")->assertOk()
            ->assertJsonPath('data.status', $remaining ? 'partially_refunded' : 'refunded')
            ->assertJsonPath('data.refundedAmount', ($credited + $cents) / 100);
        if ($remaining === 0) {
            $this->postJson('/api/v1/orders/refunds', $body, ['Idempotency-Key' => 'over-return'])
                ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['originalOrderId']]]);
        }

        return $refund;
    }

    private function assertStock(string $id, int|float $quantity): void
    {
        $this->getJson("/api/v1/products/$id/stock-balance")->assertOk()
            ->assertJsonPath('data.stockQty', $quantity)->assertJsonPath('data.net', $quantity)
            ->assertJsonPath('data.unexplained', 0)->assertJsonPath('data.missingSources', 0);
    }

    private function assertCash(int $received, int $returned, int $cost): void
    {
        $net = ($received - $returned) / 100;
        $margin = ($received - $returned - $cost) / 100;
        $this->getJson("/api/v1/cash-sessions/{$this->session}/stats")->assertOk()
            ->assertJsonPath('data.cashReceived', $received / 100)->assertJsonPath('data.cashReturned', $returned / 100)
            ->assertJsonPath('data.cashSales', $net)->assertJsonPath('data.expectedCash', $net);
        foreach (['daily?date=2026-03-12', 'range?from=2026-03-12&to=2026-03-12'] as $path) {
            $this->getJson("/api/v1/reports/$path")->assertOk()
                ->assertJsonPath('data.summary.cashReceived', $received / 100)->assertJsonPath('data.summary.cashReturned', $returned / 100)
                ->assertJsonPath('data.summary.netSales', $net)->assertJsonPath('data.summary.grossMargin', $margin)
                ->assertJsonPath('data.summary.estimatedProfit', $margin)->assertJsonPath('data.current.customerDebt', 0);
        }
    }

    private function assertExport(array $expected): void
    {
        $this->assertDatabaseCount('orders', count($expected));
        $this->assertDatabaseCount('payments', count($expected));
        $this->assertDatabaseCount('stock_movements', count($expected) + 1);
        $this->assertDatabaseCount('cash_drawer_events', count($expected) + 1);
        $csv = $this->getJson('/api/v1/reports/accountant.csv?from=2026-03-12&to=2026-03-12')->assertOk()->json('data.content');
        $rows = preg_split('/\R/', trim(substr($csv, 3)));
        $header = str_getcsv(array_shift($rows), escape: '');
        $this->assertCount(count($expected), $rows);
        $saleId = array_key_first($expected);
        $actual = [];
        foreach ($rows as $line) {
            $row = array_combine($header, str_getcsv($line, escape: ''));
            $sale = $row['documentId'] === $saleId;
            $this->assertSame('2026-03-12', $row['businessDate']);
            $this->assertSame($sale ? 'sale' : 'return', $row['type']);
            $this->assertSame($sale ? '' : $saleId, $row['originalDocumentId']);
            $this->assertSame('cash', $row['method']);
            $this->assertSame('ILS', $row['currency']);
            $actual[$row['documentId']] = $row['amount'];
        }
        ksort($actual);
        ksort($expected);
        $this->assertSame($expected, $actual);
    }
}
