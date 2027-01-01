<?php

namespace Tests\Feature;

use App\Models\Tenant;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

final class BusyDayTest extends TestCase
{
    use RefreshDatabase;

    private string $session;

    private array $stock = [];

    public function test_mixed_deliveries_and_trade_through_cycle_and_full_counts(): void
    {
        $this->travelTo(now()->setDate(2026, 12, 31)->setTime(12, 0));
        $tenant = Tenant::create(['company_code' => 'market', 'name' => 'Market', 'owner_name' => 'Owner',
            'owner_email' => 'owner@example.test', 'plan' => 'pro', 'status' => 'active']);
        $store = $tenant->stores()->create(['name' => 'Main', 'currency' => 'ILS']);
        $owner = $tenant->users()->create(['name' => 'Owner', 'username' => 'owner', 'password' => 'password123', 'active' => true]);
        $store->users()->attach($owner, ['role' => 'owner']);
        $this->withToken($this->postJson('/api/v1/auth/login', ['companyCode' => 'market', 'username' => 'owner',
            'password' => 'password123'])->assertOk()->json('data.token'));
        $this->session = $this->postJson('/api/v1/cash-sessions', ['openingFloat' => 200],
            ['Idempotency-Key' => 'open'])->assertCreated()->json('data.id');

        foreach (['Drinks', 'Groceries', 'Cleaning'] as $department) {
            $this->delivery($department);
            $this->travel(10)->minutes();
        }
        $this->assertDatabaseCount('suppliers', 3);
        $this->assertDatabaseCount('purchase_receipts', 3);
        $this->assertDatabaseCount('supplier_bills', 3);
        $this->assertDatabaseCount('stock_movements', 153);
        $this->assertInventory();

        $this->countWhileTrading('Monthly', 'cycle', array_slice(array_keys($this->stock), 0, 51));
        $this->countWhileTrading('Annual', 'full', array_keys($this->stock));

        $this->assertSame(402, (int) DB::table('products')->where('unit', 'box')->sum('stock_qty'));
        $this->assertSame(1877, (int) DB::table('products')->where('unit', 'piece')->sum('stock_qty'));
        // Purchase cost less four baskets at 910 cents and two net count losses at 550 cents.
        $value = DB::table('products')->selectRaw('SUM(stock_qty * ROUND(cost * 100)) as cents')->first();
        $this->assertSame(427125 - 4 * 910 - 2 * 550, (int) $value->cents);
        $this->assertDatabaseCount('orders', 4);
        $this->assertDatabaseCount('payments', 4);
        $this->assertDatabaseCount('stock_movements', 153 + 12 + 4);
        $this->assertDatabaseCount('supplier_bill_payments', 3);
        $this->getJson('/api/v1/reports/daily?date=2026-12-31')->assertOk()
            ->assertJsonPath('data.summary.cashReceived', 56.6)
            ->assertJsonPath('data.summary.netSales', 56.6)
            ->assertJsonPath('data.summary.grossMargin', 20.2)
            ->assertJsonPath('data.summary.inventoryLosses', 11)
            ->assertJsonPath('data.summary.estimatedProfitAfterLosses', 9.2)
            ->assertJsonPath('data.current.outstandingBills', 4120.5);
        $path = "/api/v1/cash-sessions/$this->session";
        $this->getJson("$path/stats")->assertOk()->assertJsonPath('data.supplierPayments', 150.75)
            ->assertJsonPath('data.expenses', 0)->assertJsonPath('data.expectedCash', 105.85);
        $this->postJson("$path/close", ['review' => $this->drawerReview($this->session), 'closingAmount' => 105.85],
            ['Idempotency-Key' => 'close'])->assertOk()->assertJsonPath('data.status', 'closed')->assertJsonPath('data.difference', 0);
    }

    private function delivery(string $department): void
    {
        $supplier = $this->postJson('/api/v1/suppliers', ['name' => "$department Supply"],
            ['Idempotency-Key' => "supplier-$department"])->assertCreated()->json('data.id');
        $items = [];
        for ($i = 1; $i <= 17; $i++) {
            // Sealed cartons, two opened dozen packs plus three loose units, and loose goods.
            foreach ([['box', 8, 625, 950], ['piece', 2 * 12 + 3, 75, 125], ['piece', 10, 135, 215]] as $kind => [$unit, $qty, $cost, $price]) {
                $sku = "$department-$i-$kind";
                $id = $this->postJson('/api/v1/products', ['name' => $sku, 'sku' => $sku, 'unit' => $unit,
                    'price' => $price / 100, 'cost' => $cost / 100, 'trackStock' => true, 'stockQty' => 0],
                    ['Idempotency-Key' => "register-$sku"])->assertCreated()->json('data.id');
                $this->stock[$id] = $qty;
                $items[$id] = ['productId' => $id, 'quantity' => $qty, 'unitCost' => $cost / 100,
                    'expectedSaleUnit' => $unit, 'scannedCodes' => [$sku]];
            }
        }
        $order = $this->postJson('/api/v1/purchase-orders', ['supplierId' => $supplier, 'items' => array_values($items)],
            ['Idempotency-Key' => "draft-$department"])->assertCreated()->json('data.id');
        $path = "/api/v1/purchase-orders/$order";
        $this->travel(2)->minutes();
        $draft = $this->getJson($path)->assertOk()->assertJsonPath('data.status', 'draft')
            ->assertJsonPath('data.supplierId', $supplier)->assertJsonPath('data.estimatedTotal', 1423.75)
            ->assertJsonCount(51, 'data.items')->json('data.items');
        $lines = [];
        foreach ($draft as $row) {
            $input = $items[$row['productId']];
            $this->assertSame($input['expectedSaleUnit'], $row['unit']);
            $this->assertSame($input['quantity'], $row['orderedQuantity']);
            $this->assertSame($input['unitCost'], $row['estimatedUnitCost']);
            $lines[] = ['itemId' => $row['id'], 'acceptedQuantity' => $input['quantity'], 'unitCost' => $input['unitCost'],
                'scannedCodes' => $input['scannedCodes'], 'damagedQuantity' => 0, 'rejectedQuantity' => 0, 'backorderedQuantity' => 0];
        }
        $body = ['directDelivery' => true, 'expectedRevision' => 1, 'supplierInvoiceNumber' => "INV-$department",
            'createBill' => true, 'billTotal' => 1423.75, 'items' => $lines];
        $key = ['Idempotency-Key' => "receive-$department"];
        $posted = $this->postJson("$path/receipts", $body, $key)->assertCreated()
            ->assertJsonPath('data.receipts.0.netAmount', 1423.75)
            ->assertJsonPath('data.receipts.0.bill.remainingAmount', 1423.75)->json('data');
        $receipt = $posted['posting']['receiptId'];
        $this->postJson("$path/receipts", $body, $key)->assertOk()->assertJsonPath('data.posting.receiptId', $receipt);

        $bill = $posted['receipts'][0]['bill']['id'];
        $payment = ['method' => 'cash', 'amount' => 50.25, 'cashSessionId' => $this->session];
        $key = ['Idempotency-Key' => "pay-$department"];
        $this->postJson("/api/v1/supplier-bills/$bill/payments", $payment, $key)->assertCreated();
        $this->postJson("/api/v1/supplier-bills/$bill/payments", $payment, $key)->assertOk();
        $this->getJson("/api/v1/supplier-bills/$bill/balance")->assertOk()
            ->assertJsonPath('data.supplierId', $supplier)->assertJsonPath('data.remainingAmount', 1373.5);
    }

    private function countWhileTrading(string $name, string $type, array $ids): void
    {
        $input = ['name' => $name, 'type' => $type];
        if ($type === 'cycle') {
            $input['productIds'] = $ids;
        }
        $count = $this->postJson('/api/v1/stock-counts', $input, ['Idempotency-Key' => $name])
            ->assertCreated()->assertJsonCount(count($ids), 'data.items')->json('data');
        $path = '/api/v1/stock-counts/'.$count['id'];
        $rows = array_column($count['items'], null, 'productId');
        $stale = $rows[$ids[0]];
        $this->sell("$name-before", $ids);
        $this->patchJson("$path/items/".$stale['id'], ['revision' => 0, 'reviewVersion' => 0,
            'stockVersion' => $stale['stockVersion'], 'countedQuantity' => $stale['currentQuantity']],
            ['Idempotency-Key' => "$name-stale"])->assertUnprocessable()->assertJsonValidationErrors('recount', 'error.fields');

        $rows = array_column($this->getJson($path)->assertOk()->json('data.items'), null, 'productId');
        $variance = [$ids[0] => -1, $ids[1] => 1];
        $lines = [];
        foreach ($ids as $id) {
            $row = $rows[$id];
            $this->assertSame($this->stock[$id], $row['currentQuantity']);
            $lines[] = ['itemId' => $row['id'], 'key' => "$name-$id", 'input' => [
                'revision' => 0, 'reviewVersion' => 0, 'stockVersion' => $row['stockVersion'],
                'countedQuantity' => $this->stock[$id] + ($variance[$id] ?? 0),
            ]];
        }
        foreach (array_chunk($lines, 40) as $index => $batch) {
            $this->patchJson("$path/items", ['lines' => $batch])->assertOk()
                ->assertJsonPath('data.stopped', null)->assertJsonCount(count($batch), 'data.items');
            if ($index === 0) {
                $this->travel(5)->minutes();
                $this->getJson($path)->assertOk()->assertJsonPath('data.countedLines', 40);
                $this->postJson("$path/submit")->assertUnprocessable()->assertJsonValidationErrors('items', 'error.fields');
                $this->patchJson("$path/items", ['lines' => $batch])->assertOk()->assertJsonCount(40, 'data.items')
                    ->assertJsonPath('data.stopped', null);
            }
        }
        $this->postJson("$path/submit")->assertOk()->assertJsonPath('data.status', 'review');
        $this->sell("$name-after", $ids);
        $this->postJson("$path/approve")->assertOk()->assertJsonPath('data.status', 'approved');
        $this->postJson("$path/approve")->assertOk();
        foreach ($variance as $id => $change) {
            $this->stock[$id] += $change;
        }
        foreach ($this->getJson($path)->assertOk()->assertJsonCount(count($ids), 'data.items')->json('data.items') as $row) {
            $this->assertSame(1, $row['revision']);
            $this->assertSame($this->stock[$row['productId']], $row['approvedQuantity']);
        }
        $this->assertInventory();
    }

    private function sell(string $key, array $ids): void
    {
        $items = [];
        foreach ([1, 2, 1] as $i => $qty) {
            $items[] = ['productId' => $ids[$i], 'quantity' => $qty];
            $this->stock[$ids[$i]] -= $qty;
        }
        $input = ['cashSessionId' => $this->session, 'items' => $items,
            'payments' => [['method' => 'cash', 'amount' => 14.15, 'tenderedAmount' => 20, 'changeAmount' => 5.85]]];
        $headers = ['Idempotency-Key' => $key];
        $order = $this->postJson('/api/v1/orders', $input, $headers)->assertCreated()
            ->assertJsonPath('data.total', 14.15)->json('data.id');
        $this->postJson('/api/v1/orders', $input, $headers)->assertOk()->assertJsonPath('data.id', $order);
    }

    private function assertInventory(): void
    {
        $balances = DB::table('products')->pluck('stock_qty', 'id');
        $movements = DB::table('stock_movements')->groupBy('product_id')
            ->selectRaw('product_id, SUM(delta) as balance')->pluck('balance', 'product_id');
        $this->assertCount(153, $balances);
        foreach ($this->stock as $id => $expected) {
            $this->assertSame((float) $expected, (float) $balances[$id], "Shelf $id");
            $this->assertSame((float) $expected, (float) $movements[$id], "Ledger $id");
        }
    }
}
