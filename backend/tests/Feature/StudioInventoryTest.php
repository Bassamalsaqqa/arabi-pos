<?php

namespace Tests\Feature;

use App\Models\Product;
use App\Models\Store;
use App\Models\Supplier;
use App\Models\Tenant;
use App\Models\User;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class StudioInventoryTest extends TestCase
{
    use RefreshDatabase;

    public function test_supplier_credit_survives_reversal_of_the_drawer_payment(): void
    {
        $this->freezeTime();
        [$product, $session, $path, $line, $receipt] = $this->stockedDrawer();
        $this->assertEquals(10, $product->fresh()->stock_qty);
        $this->assertSame(30, $receipt['bill']['remainingAmount']);
        $payments = "/api/v1/supplier-bills/{$receipt['bill']['id']}/payments";
        $payment = $this->withHeader('Idempotency-Key', 'pay')->postJson($payments, [
            'cashSessionId' => $session, 'amount' => 12, 'method' => 'cash', 'expectedRemainingAmount' => 30,
        ])->assertCreated()->assertJsonPath('data.remainingAmount', 18)->json('data.payments.0.id');
        $this->assertDrawer($session, 88);
        $revision = $this->getJson($path)->assertOk()->json('data.revision');
        $this->withHeader('Idempotency-Key', 'return')->postJson("$path/returns", [
            'reason' => 'Quality', 'expectedRevision' => $revision, 'expectedAmount' => 6, 'expectedRemainingAmount' => 18,
            'items' => [['itemId' => $line, 'receiptItemId' => $receipt['items'][0]['id'], 'quantity' => 2]],
        ])->assertCreated()->assertJsonPath('data.receipts.0.bill.remainingAmount', 12)
            ->assertJsonPath('data.receipts.0.bill.creditedAmount', 6);
        $this->assertDrawer($session, 88);
        $this->assertEquals(8, $product->fresh()->stock_qty);
        $this->withHeader('Idempotency-Key', 'reverse')->postJson("$payments/$payment/reverse", [
            'reason' => 'Supplier was not paid', 'confirmedUnpaid' => true, 'expectedRemainingAmount' => 12,
        ])->assertCreated()->assertJsonPath('data.remainingAmount', 24)->assertJsonPath('data.paidAmount', 0);
        $this->getJson($path)->assertOk()->assertJsonPath('data.receipts.0.bill.remainingAmount', 24)
            ->assertJsonPath('data.receipts.0.bill.creditedAmount', 6);
        $this->assertDrawer($session, 100);
        $this->assertEquals(8, $product->fresh()->stock_qty);
    }

    public function test_count_shortage_keeps_its_cost_after_repricing(): void
    {
        [$product] = $this->stockedDrawer();
        $count = $this->withHeader('Idempotency-Key', 'start')->postJson('/api/v1/stock-counts', [
            'name' => 'Night count', 'type' => 'full',
        ])->assertCreated()->json('data');
        $path = "/api/v1/stock-counts/{$count['id']}";
        $this->withHeader('Idempotency-Key', 'count')->patchJson("$path/items/{$count['items'][0]['id']}", [
            'countedQuantity' => 8, 'reviewVersion' => $count['reviewVersion'], 'revision' => 0, 'stockVersion' => $product->fresh()->stock_version,
        ])->assertOk();
        $this->postJson("$path/submit")->assertOk();
        $this->postJson("$path/approve")->assertOk();
        $product->update(['cost' => 9]);
        $this->assertDatabaseHas('stock_movements', [
            'reference_type' => 'stock_count', 'reference_id' => $count['id'], 'product_id' => $product->id,
            'delta' => -2, 'balance_after' => 8, 'unit_cost_snapshot' => 3,
        ]);
    }

    public static function hebronDays(): iterable
    {
        // UTC instants enclosing the 23-hour and 25-hour local trading days.
        yield 'spring' => ['2026-03-28', '2026-03-27 22:00', '2026-03-28 21:00'];
        yield 'autumn' => ['2026-10-24', '2026-10-23 21:00', '2026-10-24 22:00'];
    }

    #[DataProvider('hebronDays')]
    public function test_report_includes_only_sales_between_hebron_midnights(string $day, string $start, string $end): void
    {
        $first = CarbonImmutable::parse($start, 'UTC');
        $next = CarbonImmutable::parse($end, 'UTC');
        $this->travelTo($first->subMinute());
        [$product, $session] = $this->stockedDrawer();
        foreach ([$first->subSecond(), $first, $next->subSecond(), $next] as $index => $instant) {
            $this->travelTo($instant);
            $quantity = [1, 2, 3, 1][$index];
            $this->withHeader('Idempotency-Key', "sale-$index")->postJson('/api/v1/orders', [
                'cashSessionId' => $session, 'items' => [['productId' => $product->id, 'quantity' => $quantity]],
                'payments' => [['method' => 'cash', 'amount' => 8 * $quantity, 'tenderedAmount' => 8 * $quantity]],
            ])->assertCreated();
        }
        $this->getJson("/api/v1/reports/range?from=$day&to=$day")->assertOk()
            ->assertJsonPath('data.summary.netSales', 40)->assertJsonPath('data.summary.grossMargin', 25);
    }

    public static function portions(): iterable
    {
        yield 'even' => [300, [50, 50, 50, 50, 50, 50]];
        yield 'remainder' => [299, [50, 50, 50, 49, 50, 50]];
    }

    #[DataProvider('portions')]
    public function test_six_restocked_portions_reconcile_to_the_original_sale(int $total, array $parts): void
    {
        $this->freezeTime();
        [$product, $session] = $this->stockedDrawer(.150, 'kg');
        $product->update(['price' => 20]);
        $sale = $this->withHeader('Idempotency-Key', 'sale')->postJson('/api/v1/orders', [
            'cashSessionId' => $session, 'items' => [['productId' => $product->id, 'quantity' => .150]],
            'payments' => [['method' => 'cash', 'amount' => $total / 100, 'tenderedAmount' => $total / 100]],
        ] + ($total === 300 ? [] : ['orderDiscount' => ['type' => 'fixed', 'value' => .01, 'reasonCode' => 'promotion']]))
            ->assertCreated()->assertJsonPath('data.total', $total / 100)->json('data');
        $input = [
            'originalOrderId' => $sale['id'], 'cashSessionId' => $session,
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => .025, 'disposition' => 'restock']],
            'refundMethod' => 'cash', 'reasonCode' => 'changed_mind', 'mode' => 'refund',
        ];
        $remaining = $total;
        foreach ($parts as $index => $cents) {
            $quote = $this->postJson('/api/v1/orders/refunds/quote', $input)->assertOk()
                ->assertJsonPath('data.amountCents', $cents)->json('data.quoteId');
            $this->withHeader('Idempotency-Key', "portion-$index")->postJson('/api/v1/orders/refunds', $input + ['quoteId' => $quote])
                ->assertCreated()->assertJsonPath('data.total', -$cents / 100)->assertJsonPath('data.payments.0.amount', -$cents / 100);
            $remaining -= $cents;
            $this->assertEquals(($index + 1) * 25 / 1000, $product->fresh()->stock_qty);
            $this->assertDrawer($session, (10000 + $remaining) / 100);
        }
        $this->postJson('/api/v1/orders/refunds/quote', $input)->assertUnprocessable();
        $this->withHeader('Idempotency-Key', 'seventh')->postJson('/api/v1/orders/refunds', $input + ['quoteId' => $quote])->assertUnprocessable();
        $this->assertDatabaseCount('orders', 7);
        $this->assertDatabaseHas('orders', ['id' => $sale['id'], 'status' => 'refunded', 'refunded_amount' => $total / 100]);
        $this->assertEquals(.150, $product->fresh()->stock_qty);
        $this->assertDrawer($session, 100);
        $this->getJson('/api/v1/reports/range')->assertOk()->assertJsonPath('data.summary.cashReturned', $total / 100)
            ->assertJsonPath('data.summary.netSales', 0)->assertJsonPath('data.summary.grossMargin', 0);
    }

    private function assertDrawer(string $session, int|float $expected): void
    {
        $this->getJson("/api/v1/cash-sessions/$session/stats")->assertOk()->assertJsonPath('data.expectedCash', $expected);
    }

    private function stockedDrawer(float $quantity = 10, string $unit = 'piece'): array
    {
        [$store,$token] = $this->merchant();
        $supplier = Supplier::create(['store_id' => $store->id, 'name' => 'Supplier']);
        $product = Product::create(['store_id' => $store->id, 'name' => 'Coffee', 'name_ar' => 'قهوة', 'price' => 8, 'cost' => 3, 'active' => true, 'track_stock' => true, 'stock_qty' => 0, 'low_stock_threshold' => 0, 'unit' => $unit, 'product_type' => 'retail_item']);
        $draft = ['supplierId' => $supplier->id, 'items' => [['productId' => $product->id, 'quantity' => $quantity, 'unitCost' => 3]]];
        $order = $this->withToken($token)->withHeader('Idempotency-Key', 'draft')->postJson('/api/v1/purchase-orders', $draft)->assertCreated()->json('data');
        $path = '/api/v1/purchase-orders/'.$order['id'];
        $this->postJson("$path/send")->assertOk();
        $line = $order['items'][0]['id'];
        $payload = ['supplierInvoiceNumber' => 'Studio', 'createBill' => true, 'discountAmount' => 0, 'items' => [[
            'itemId' => $line, 'acceptedQuantity' => $quantity, 'damagedQuantity' => 0, 'rejectedQuantity' => 0, 'backorderedQuantity' => 0, 'unitCost' => 3,
        ]]];
        $response = $this->withHeader('Idempotency-Key', 'receive')->postJson("$path/receipts", $payload)->assertCreated()->json('data.receipts');

        $session = $this->withHeader('Idempotency-Key', 'open')->postJson('/api/v1/cash-sessions', ['openingFloat' => 100])->assertCreated()->json('data.id');

        return [$product, $session, $path, $line, $response[0]];
    }

    private function merchant(): array
    {
        $tenant = Tenant::create(['company_code' => 'studio', 'name' => 'Shop', 'owner_name' => 'Owner', 'owner_email' => 'studio@po.test', 'plan' => 'trial', 'status' => 'active']);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => 'Store', 'currency' => 'ILS']);
        $user = User::create(['tenant_id' => $tenant->id, 'name' => 'Owner', 'username' => 'owner', 'password' => 'password123', 'active' => true]);
        $user->stores()->attach($store->id, ['role' => 'owner']);
        $token = $this->postJson('/api/v1/auth/login', ['companyCode' => $tenant->company_code, 'username' => 'owner', 'password' => 'password123'])->json('data.token');

        return [$store, $token];
    }
}
