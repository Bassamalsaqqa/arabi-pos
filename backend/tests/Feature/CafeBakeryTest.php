<?php

namespace Tests\Feature;

use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

final class CafeBakeryTest extends TestCase
{
    use RefreshDatabase;

    private string $drawer;

    private function openShop(string $code, string $name): void
    {
        $this->travelTo(now()->setDate(2026, 3, 12)->setTime(12, 0));
        $tenant = Tenant::create([
            'company_code' => $code, 'name' => $name, 'owner_name' => 'Owner',
            'owner_email' => "owner@$code.test", 'plan' => 'trial', 'status' => 'active',
        ]);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => $name, 'currency' => 'ILS']);
        $owner = User::create([
            'tenant_id' => $tenant->id, 'name' => 'Owner', 'username' => 'owner',
            'password' => 'password123', 'active' => true,
        ]);
        $owner->stores()->attach($store->id, ['role' => 'owner']);
        $token = $this->postJson('/api/v1/auth/login', [
            'companyCode' => $code, 'username' => 'owner', 'password' => 'password123',
        ])->assertOk()->json('data.token');
        $this->drawer = $this->withToken($token)->postJson('/api/v1/cash-sessions', ['openingFloat' => 0],
            ['Idempotency-Key' => 'open'])->assertCreated()->json('data.id');
    }

    public static function cupDispositions(): iterable
    {
        yield 'ordinary till refund' => ['no_restock', false];
        yield 'restock requested for an untracked sale' => ['restock', false];
        yield 'legacy sale without tracking evidence' => ['restock', true];
    }

    #[DataProvider('cupDispositions')]
    public function test_prepared_drink_refund_keeps_the_cost_of_all_three_cups_without_moving_stock(string $disposition, bool $legacy): void
    {
        $this->openShop('ramallah-cafe', 'مقهى التجربة في رام الله');
        $drink = $this->postJson('/api/v1/products', [
            'name' => 'Sahlab', 'nameAr' => 'سحلب', 'price' => 7.50, 'cost' => 2.25,
            'productType' => 'prepared_item', 'unit' => 'piece', 'trackStock' => false,
        ], ['Idempotency-Key' => 'drink'])->assertCreated()->assertJsonPath('data.productType', 'prepared_item')
            ->assertJsonPath('data.trackStock', false)->assertJsonPath('data.stockQty', 0)->json('data');

        $this->sellAndRefundOne($drink, 3, 22.50, $disposition, 'quality');
        if ($legacy) {
            DB::table('order_items')->where('product_id', $drink['id'])->update(['stock_tracked' => null]);
        }
        $path = "/api/v1/products/{$drink['id']}";
        $this->postJson("$path/stock-movements", ['delta' => 1, 'reason' => 'restock'], ['Idempotency-Key' => 'cup'])
            ->assertUnprocessable()->assertJsonValidationErrors('productId', 'error.fields');
        $this->getJson("$path/stock-movements")->assertOk()->assertJsonCount(0, 'data');
        $this->getJson("$path/stock-balance")->assertOk()->assertJsonPath('data.stockQty', 0)->assertJsonPath('data.net', 0);
        $this->assertDatabaseCount('stock_movements', 0);
        $this->reconcile($drink, sold: 2, gross: 22.50, refund: 7.50, net: 15, cost: 6.75, margin: 8.25);
    }

    public function test_bakery_batch_reconciles_restored_stock_damage_and_expiry_separately_from_sales(): void
    {
        $this->openShop('nablus-bakery', 'مخبز التجربة في نابلس');
        $bread = $this->postJson('/api/v1/products', [
            'name' => 'Kaak', 'nameAr' => 'كعك', 'sku' => 'KAAK-01', 'price' => 3.50, 'cost' => 1.25,
            'productType' => 'retail_item', 'unit' => 'piece', 'trackStock' => true,
        ], ['Idempotency-Key' => 'bread'])->assertCreated()->assertJsonPath('data.barcode', null)
            ->assertJsonPath('data.trackStock', true)->assertJsonPath('data.stockQty', 0)->json('data');
        $id = $bread['id'];
        $this->getJson('/api/v1/products/find-by-code?code=KAAK-01')->assertOk()->assertJsonPath('data.id', $id);
        $path = "/api/v1/products/$id/stock-movements";
        $batch = ['reason' => 'restock', 'delta' => 18, 'note' => 'دفعة الصباح', 'expectedScanCode' => 'KAAK-01'];
        $key = ['Idempotency-Key' => 'morning'];
        $movement = $this->postJson($path, $batch, $key)->assertCreated()->assertJsonPath('data.balanceAfter', 18)->json('data.id');
        $this->postJson($path, $batch, $key)->assertOk()->assertJsonPath('data.id', $movement);
        $this->assertDatabaseCount('purchase_receipts', 0);
        $this->assertDatabaseCount('supplier_bills', 0);

        [$sale, $refund] = $this->sellAndRefundOne($bread, 6, 21, 'restock', 'changed_mind');
        $damage = ['reason' => 'damage', 'delta' => -1, 'note' => 'انكسرت قطعة أثناء النقل'];
        $expiry = ['reason' => 'waste', 'delta' => -2, 'note' => 'انتهت صلاحية قطعتين من دفعة الصباح'];
        $this->postJson($path, $damage, ['Idempotency-Key' => 'broken'])->assertCreated()->assertJsonPath('data.balanceAfter', 12);
        $this->postJson($path, $expiry, ['Idempotency-Key' => 'expired'])->assertCreated()->assertJsonPath('data.balanceAfter', 10);

        $history = collect($this->getJson($path)->assertOk()->assertJsonCount(5, 'data')->json('data'));
        foreach ([
            ['restock', 18, 18, 'manual', $id, $batch['note']],
            ['sale', -6, 12, 'order', $sale, null],
            ['return', 1, 13, 'order', $refund, null],
            ['damage', -1, 12, 'manual', $id, $damage['note']],
            ['waste', -2, 10, 'manual', $id, $expiry['note']],
        ] as [$reason, $delta, $after, $source, $reference, $note]) {
            $entry = $history->sole('reason', $reason);
            $this->assertSame([$bread['storeId'], $id, 'piece', 'Owner', $delta, $after, $source, $reference], [
                $entry['storeId'], $entry['productId'], $entry['unit'], $entry['createdByName'], $entry['delta'],
                $entry['balanceAfter'], $entry['referenceType'], $entry['referenceId'],
            ]);
            if ($note !== null) {
                $this->assertSame($note, $entry['note']);
            }
            $this->assertDatabaseHas('stock_movements', ['id' => $entry['id'], 'unit_cost_snapshot' => 1.25]);
        }
        $this->getJson("/api/v1/products/$id/stock-balance")->assertOk()->assertJsonPath('data.stockQty', 10)
            ->assertJsonPath('data.net', 10)->assertJsonPath('data.unexplained', 0)->assertJsonPath('data.missingSources', 0)
            ->assertJsonPath('data.changes.damage', -1)->assertJsonPath('data.changes.waste', -2)
            ->assertJsonPath('data.returnedDamaged', 0);
        $shelf = $this->getJson('/api/v1/products')->assertOk()->assertJsonPath('data.0.id', $id)
            ->assertJsonPath('data.0.stockQty', 10)->json('data.0');
        $this->assertSame(12.50, $shelf['stockQty'] * $shelf['cost']);
        $this->reconcile($bread, sold: 5, gross: 21, refund: 3.50, net: 17.50, cost: 6.25, margin: 11.25);
        DB::table('order_items')->where('product_id', $id)->update(['stock_tracked' => null]);
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.summary.grossMargin', 11.25)
            ->assertJsonPath('data.inventoryLosses', 3.75)->assertJsonPath('data.estimatedProfitAfterLosses', 7.5);
    }

    private function sellAndRefundOne(array $product, int $quantity, int|float $gross, string $disposition, string $reason): array
    {
        $line = ['productId' => $product['id'], 'quantity' => $quantity, 'expectedUnit' => 'piece'];
        if ($product['sku']) {
            $line['scannedCodes'] = [$product['sku']];
        }
        $saleId = $this->postJson('/api/v1/orders', [
            'cashSessionId' => $this->drawer, 'items' => [$line],
            'payments' => [['method' => 'cash', 'amount' => $gross, 'tenderedAmount' => $gross]],
        ], ['Idempotency-Key' => 'sale'])->assertCreated()->json('data.id');
        $itemId = $this->getJson("/api/v1/orders/$saleId")->assertOk()->assertJsonPath('data.total', $gross)
            ->assertJsonPath('data.payments.0.method', 'cash')->assertJsonPath('data.payments.0.amount', $gross)
            ->assertJsonPath('data.items.0.quantity', $quantity)->assertJsonPath('data.items.0.stockTracked', $product['trackStock'])
            ->assertJsonPath('data.items.0.sku', $product['sku'])->json('data.items.0.id');
        $body = $this->quotedRefund([
            'cashSessionId' => $this->drawer, 'originalOrderId' => $saleId, 'mode' => 'refund',
            'lines' => [['orderItemId' => $itemId, 'quantity' => 1, 'disposition' => $disposition]],
            'reasonCode' => $reason, 'refundMethod' => 'cash',
        ]);
        $refundId = $this->postJson('/api/v1/orders/refunds', $body, ['Idempotency-Key' => 'refund'])
            ->assertCreated()->json('data.id');
        $this->getJson("/api/v1/orders/$refundId")->assertOk()->assertJsonPath('data.refundOfOrderId', $saleId)
            ->assertJsonPath('data.payments.0.method', 'cash')->assertJsonPath('data.payments.0.amount', -$product['price'])
            ->assertJsonPath('data.items.0.refundOfOrderItemId', $itemId)->assertJsonPath('data.items.0.quantity', -1)
            ->assertJsonPath('data.items.0.returnDisposition', $disposition)->assertJsonPath('data.total', -$product['price']);

        return [$saleId, $refundId];
    }

    private function reconcile(array $product, int $sold, int|float $gross, float $refund, int|float $net, float $cost, float $margin): void
    {
        $items = DB::table('order_items')->where('product_id', $product['id'])->get();
        $this->assertCount(2, $items);
        foreach ($items as $item) {
            $this->assertSame($product['cost'], (float) $item->unit_cost_snapshot);
        }
        $this->assertSame($cost, $items->reject(fn ($item) => $item->quantity < 0 && ! $product['trackStock'])
            ->sum(fn ($item) => $item->quantity * $item->unit_cost_snapshot));

        $daily = $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.totalCash', $net);
        $dates = 'from=2026-03-12&to=2026-03-12';
        $range = $this->getJson("/api/v1/reports/range?$dates")->assertOk()->assertJsonCount(1, 'data.products')
            ->assertJsonPath('data.products.0.id', $product['id'])->assertJsonPath('data.products.0.quantity', $sold)
            ->assertJsonPath('data.products.0.sales', $net)->assertJsonPath('data.products.0.margin', $margin);
        foreach ([$daily, $range] as $report) {
            $report->assertJsonPath('data.summary.grossSales', $gross)->assertJsonPath('data.summary.refundAmount', $refund)
                ->assertJsonPath('data.summary.netSales', $net)->assertJsonPath('data.summary.grossMargin', $margin)
                ->assertJsonPath('data.summary.expenseAmount', 0)->assertJsonPath('data.summary.estimatedProfit', $margin)
                ->assertJsonPath('data.current.outstandingBills', 0);
        }
        $csv = $this->getJson("/api/v1/reports/range.csv?$dates")->assertOk()->json('data.content');
        $row = sprintf('%s,%s,%d,%.2F,%.2F,%s,piece', $product['id'], $product['name'], $sold, $net, $margin, $product['nameAr']);
        $this->assertStringContainsString("\r\n$row\r\n", $csv);

        $path = "/api/v1/cash-sessions/{$this->drawer}";
        $review = $this->getJson("$path/stats")->assertOk()->assertJsonPath('data.cashReceived', $gross)
            ->assertJsonPath('data.cashReturned', $refund)->assertJsonPath('data.expectedCash', $net)->json('data.review');
        $this->postJson("$path/close", ['review' => $review, 'closingAmount' => $net], ['Idempotency-Key' => 'close'])
            ->assertOk()->assertJsonPath('data.status', 'closed')->assertJsonPath('data.difference', 0);
        $this->getJson("$path/report")->assertOk()->assertJsonPath('data.stats.expectedCash', $net);
    }
}
