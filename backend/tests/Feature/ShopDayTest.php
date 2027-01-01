<?php

namespace Tests\Feature;

use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

final class ShopDayTest extends TestCase
{
    use RefreshDatabase;

    private Store $branch;

    private User $owner;

    private string $drawer;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo(now()->setDate(2026, 3, 12)->setTime(12, 0));
        $tenant = Tenant::create([
            'company_code' => 'shop-day', 'name' => 'Market', 'owner_name' => 'Owner',
            'owner_email' => 'owner@market.test', 'plan' => 'trial', 'status' => 'active',
        ]);
        $this->branch = Store::create(['tenant_id' => $tenant->id, 'name' => 'Ramallah', 'currency' => 'ILS']);
        $this->owner = $this->staff('owner');
        $this->login('owner');
    }

    private function staff(string $role): User
    {
        $user = User::create([
            'tenant_id' => $this->branch->tenant_id, 'name' => $role, 'username' => $role,
            'password' => 'password123', 'active' => true,
        ]);
        $user->stores()->attach($this->branch->id, ['role' => $role]);

        return $user;
    }

    private function login(string $role): void
    {
        Auth::forgetGuards();
        $token = $this->withoutToken()->postJson('/api/v1/auth/login', [
            'companyCode' => 'shop-day', 'username' => $role, 'password' => 'password123',
        ])->assertOk()->json('data.token');
        $this->withToken($token);
    }

    private function openDrawer(): void
    {
        $this->drawer = $this->postJson('/api/v1/cash-sessions', ['openingFloat' => 0],
            ['Idempotency-Key' => 'open'])->assertCreated()->json('data.id');
    }

    public function test_partial_water_delivery_sale_return_transfer_and_shortage_leave_seventeen_pieces(): void
    {
        $this->openDrawer();
        $water = $this->water();
        $this->receive($water, ordered: 24, accepted: 20, cost: 2, bill: 40, rejected: 2, backordered: 2);
        $this->postJson('/api/v1/orders', $this->ticket($water, 21, 73.50), ['Idempotency-Key' => 'too-many'])
            ->assertUnprocessable()->assertJsonValidationErrors('delta', 'error.fields');
        $this->assertDatabaseCount('orders', 0);
        $this->assertDatabaseCount('payments', 0);
        $sale = $this->cashPosting($water, 3, 10.50, cost: 2, stock: 17);
        $this->cashPosting($water, 1, 3.50, cost: 2, stock: 18, original: $sale);
        $this->getJson("/api/v1/orders/{$sale['id']}")->assertOk()->assertJsonPath('data.status', 'partially_refunded')
            ->assertJsonPath('data.refundedAmount', 3.50);
        $this->assertShelf($water, 18, 36);
        $this->assertWaterBooks($water);

        $other = $this->transferFour($water);
        $this->assertShelf($water, 14, 28);
        $this->assertCombined($water, $other, 18);
        $this->assertWaterBooks($water);
        $count = $this->startCount($water, 14);
        $review = $this->observeAndSubmit($count, 13);
        $this->assertShelf($water, 14, 28);
        $this->approveShortage($water, $review, 13);
        $this->assertShelf($water, 13, 26);
        $this->assertCombined($water, $other, 17);
        $this->assertDatabaseCount('stock_movements', 6);
        $this->assertWaterBooks($water);
        $this->closeDrawer(7);

        // Repricing after the count must not change the historical shortage.
        $this->branch->products()->whereKey($water['id'])->update(['cost' => 9]);
        $path = "/api/v1/products/{$water['id']}/stock-movements";
        $rows = collect($this->getJson($path)->assertOk()->assertJsonCount(5, 'data')->json('data'));
        foreach ($rows as $row) {
            $this->assertDatabaseHas('stock_movements', [
                'store_id' => $water['storeId'], 'product_id' => $water['id'], 'id' => $row['id'],
                'reference_type' => $row['referenceType'], 'reference_id' => $row['referenceId'],
                'delta' => $row['delta'], 'balance_after' => $row['balanceAfter'], 'unit_cost_snapshot' => $row['unitCostSnapshot'],
            ]);
        }
        $this->assertCount(5, $rows->unique('id'));
        $this->assertSame([2], $rows->pluck('unitCostSnapshot')->unique()->values()->all());
        $this->assertSame(-2, $rows->sole('referenceId', $review['id'])['unitCostSnapshot'] * $review['items'][0]['variance']);
        $this->getJson("/api/v1/products/{$other['id']}/stock-movements")->assertNotFound();

        $this->staff('manager');
        $this->login('manager');
        $manager = collect($this->getJson($path)->assertOk()->json('data'));
        $this->assertSame(2, $manager->sole('reason', 'transfer_out')['unitCostSnapshot']);
        $this->assertArrayNotHasKey('unitCostSnapshot', $manager->sole('referenceId', $review['id']));
        $this->staff('cashier');
        $this->login('cashier');
        $this->getJson($path)->assertForbidden();
    }

    public function test_history_distinguishes_missing_free_and_fractional_costs_across_pages(): void
    {
        $water = $this->water(opening: 1);
        $path = "/api/v1/products/{$water['id']}/stock-movements";
        foreach ([0 => [], 1 => ['cost_basis_cents' => 1, 'cost_basis_units' => 6000]] as $key => $basis) {
            $this->branch->products()->whereKey($water['id'])->update(['cost' => 0] + $basis);
            $this->postJson($path, ['reason' => 'restock', 'delta' => 1], ['Idempotency-Key' => "add-$key"])->assertCreated();
        }
        $page = $this->getJson("$path?limit=2")->assertOk()->assertJsonCount(2, 'data')
            ->assertJsonPath('data.0.costBasis.amount', 0.01)->assertJsonPath('data.0.costBasis.quantity', 6)
            ->assertJsonPath('data.1.unitCostSnapshot', 0)->assertJsonMissingPath('data.1.costBasis');
        $this->getJson($path.'?before='.$page->json('data.1.id'))->assertOk()->assertJsonCount(1, 'data')
            ->assertJsonStructure(['data' => [['unitCostSnapshot']]])->assertJsonPath('data.0.unitCostSnapshot', null);

        $this->staff('manager');
        $this->login('manager');
        $this->getJson($path)->assertOk()->assertJsonMissingPath('data.0.costBasis')
            ->assertJsonMissingPath('data.0.costRounded')->assertJsonMissingPath('data.0.unitCostSnapshot');
    }

    private function assertWaterBooks(array $water): void
    {
        $this->assertBooks($water, sold: 2, gross: 10.50, refund: 3.50, net: 7, cost: 4, margin: 3, payable: 40);
    }

    private function selectBranch(Store $store): void
    {
        $token = $this->postJson('/api/v1/auth/select-store', ['storeId' => $store->id])->assertOk()->json('data.token');
        Auth::forgetGuards();
        $this->withToken($token);
    }

    private function transferFour(array $water): array
    {
        $destination = Store::create(['tenant_id' => $this->branch->tenant_id, 'name' => 'Branch B', 'currency' => 'ILS']);
        $this->owner->stores()->attach($destination->id, ['role' => 'owner']);
        $this->selectBranch($destination);
        $other = $this->water(cost: 2);
        $this->selectBranch($this->branch);
        $draft = $this->postJson('/api/v1/inventory-transfers', [
            'destinationStoreId' => $destination->id, 'items' => [['productId' => $water['id'], 'quantity' => 4]],
        ], ['Idempotency-Key' => 'transfer'])->assertCreated()->assertJsonPath('data.status', 'draft')
            ->assertJsonPath('data.items.0.destinationProductId', $other['id'])->json('data');
        $path = "/api/v1/inventory-transfers/{$draft['id']}";
        $this->postJson("$path/send", ['expectedRevision' => 1])->assertOk()->assertJsonPath('data.status', 'sent')
            ->assertJsonPath('data.items.0.inTransitQuantity', 4)->assertJsonPath('data.items.0.unitCostSnapshot', 2);
        $this->postJson("$path/send", ['expectedRevision' => 1])->assertOk();
        $this->assertMovement($water, 'inventory_transfer', $draft['id'], 'transfer_out', -4, 14, 2);
        $this->getJson("/api/v1/products/{$water['id']}/stock-balance")->assertOk()
            ->assertJsonPath('data.stockQty', 14)->assertJsonPath('data.outgoing', 4);

        $this->selectBranch($destination);
        $this->getJson("/api/v1/products/{$water['id']}/stock-balance")->assertNotFound();
        $this->getJson("/api/v1/products/{$other['id']}/stock-balance")->assertOk()
            ->assertJsonPath('data.stockQty', 0)->assertJsonPath('data.incoming', 4);
        $line = $draft['items'][0]['id'];
        $this->postJson("$path/receipts", ['items' => [['itemId' => $line, 'quantity' => 5]]],
            ['Idempotency-Key' => 'excess'])->assertUnprocessable()->assertJsonValidationErrors('quantity', 'error.fields');
        $body = ['expectedRevision' => 2, 'items' => [['itemId' => $line, 'quantity' => 4]]];
        $key = ['Idempotency-Key' => 'accept'];
        $receipt = $this->postJson("$path/receipts", $body, $key)->assertCreated()->assertJsonPath('data.status', 'received')
            ->assertJsonPath('data.items.0.receivedQuantity', 4)->assertJsonPath('data.items.0.inTransitQuantity', 0)
            ->json('data.receipts.0.id');
        $this->postJson("$path/receipts", $body, $key)->assertOk()->assertJsonCount(1, 'data.receipts')
            ->assertJsonPath('data.receipts.0.id', $receipt);
        $this->assertMovement($other, 'inventory_transfer_receipt', $receipt, 'transfer_in', 4, 4, 2);
        $this->getJson("/api/v1/products/{$other['id']}/stock-movements")->assertOk()->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.referenceId', $receipt)->assertJsonPath('data.0.unitCostSnapshot', 2)
            ->assertJsonPath('data.0.balanceAfter', 4)->assertJsonPath('data.0.delta', 4);
        $this->assertShelf($other, 4, 8);
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.summary.netSales', 0)
            ->assertJsonPath('data.current.outstandingBills', 0);
        $this->selectBranch($this->branch);
        $this->getJson("/api/v1/products/{$water['id']}/stock-balance")->assertOk()->assertJsonPath('data.outgoing', 0);

        return $other;
    }

    private function assertCombined(array $water, array $other, int $expected): void
    {
        $this->assertDatabaseHas('products', ['id' => $other['id'], 'store_id' => $other['storeId'], 'stock_qty' => 4]);
        $total = DB::table('products')->whereIn('id', [$water['id'], $other['id']])->sum('stock_qty');
        $this->assertSame((float) $expected, (float) $total);
    }

    public function test_a_sale_during_review_preserves_the_original_shortage_and_leaves_eight(): void
    {
        $water = $this->water(opening: 10, cost: 2);
        $review = $this->observeAndSubmit($this->startCount($water, 10), 9);
        $this->cashierSellsOne($water);
        $this->postJson("/api/v1/stock-counts/{$review['id']}/approve")->assertUnprocessable()
            ->assertJsonValidationErrors('approval', 'error.fields');
        $this->login('owner');
        $this->approveAfterSale($water, $review);
    }

    public function test_a_sale_before_saving_requires_a_fresh_observation_of_eight(): void
    {
        $water = $this->water(opening: 10, cost: 2);
        $count = $this->startCount($water, 10);
        $path = "/api/v1/stock-counts/{$count['id']}";
        $line = $count['items'][0];
        $stale = ['reviewVersion' => $count['reviewVersion'], 'revision' => 0, 'stockVersion' => $line['stockVersion'], 'countedQuantity' => 9];
        $this->cashierSellsOne($water);
        $this->login('owner');
        $this->patchJson("$path/items/{$line['id']}", $stale, ['Idempotency-Key' => 'expired'])
            ->assertUnprocessable()->assertJsonValidationErrors('recount', 'error.fields');
        $this->postJson("$path/submit")->assertUnprocessable()->assertJsonValidationErrors('items', 'error.fields');
        $fresh = $this->getJson($path)->assertOk()->assertJsonPath('data.items.0.countedQuantity', null)
            ->assertJsonPath('data.items.0.currentQuantity', 9)->json('data');
        $this->approveAfterSale($water, $this->observeAndSubmit($fresh, 8));
    }

    private function cashierSellsOne(array $water): void
    {
        $this->assertMovement($water, 'opening', $water['id'], 'correction', 10, 10, 2);
        $cashier = $this->staff('cashier');
        $this->login('cashier');
        $this->openDrawer();
        $sale = $this->cashPosting($water, 1, 3.50, cost: 2, stock: 9);
        $this->assertDatabaseHas('stock_movements', ['reference_id' => $sale['id'], 'created_by_user_id' => $cashier->id]);
    }

    private function approveAfterSale(array $water, array $review): void
    {
        $this->assertShelf($water, 9, 18);
        $this->approveShortage($water, $review, 8);
        $this->assertDatabaseCount('stock_movements', 3);
        $this->assertShelf($water, 8, 16);
        $this->assertBooks($water, sold: 1, gross: 3.50, refund: 0, net: 3.50, cost: 2, margin: 1.50, payable: 0);
        $this->closeDrawer(3.50);
    }

    private function startCount(array $water, int $book): array
    {
        return $this->postJson('/api/v1/stock-counts', [
            'name' => 'Shelf check', 'type' => 'cycle', 'productIds' => [$water['id']],
        ], ['Idempotency-Key' => 'start'])->assertCreated()->assertJsonPath('data.items.0.expectedQuantity', $book)
            ->assertJsonPath('data.items.0.countedQuantity', null)->json('data');
    }

    private function observeAndSubmit(array $count, int $observed): array
    {
        $line = $count['items'][0];
        $path = "/api/v1/stock-counts/{$count['id']}";
        $body = ['reviewVersion' => $count['reviewVersion'], 'countedQuantity' => $observed, 'stockVersion' => $line['stockVersion'], 'revision' => $line['revision']];
        $key = ['Idempotency-Key' => 'observe'];
        $this->patchJson("$path/items/{$line['id']}", $body, $key)->assertOk()->assertJsonPath('data.items.0.variance', -1);
        $this->patchJson("$path/items/{$line['id']}", $body, $key)->assertOk()->assertJsonPath('data.items.0.revision', 1);

        return $this->postJson("$path/submit")->assertOk()->assertJsonPath('data.status', 'review')
            ->assertJsonPath('data.items.0.atCount', $observed + 1)->assertJsonPath('data.items.0.countedQuantity', $observed)
            ->assertJsonPath('data.items.0.variance', -1)->json('data');
    }

    private function approveShortage(array $water, array $review, int $final): void
    {
        $path = "/api/v1/stock-counts/{$review['id']}";
        $body = ['reviewVersion' => $review['reviewVersion']];
        $this->postJson("$path/approve", $body)->assertOk()->assertJsonPath('data.status', 'approved');
        $this->postJson("$path/approve", $body)->assertOk();
        $this->getJson($path)->assertOk()->assertJsonPath('data.items.0.approvedQuantity', $final)
            ->assertJsonPath('data.items.0.variance', -1)->assertJsonPath('data.items.0.atCount', $review['items'][0]['atCount']);
        $this->assertMovement($water, 'stock_count', $review['id'], 'correction', -1, $final, 2);
        $history = $this->getJson("/api/v1/products/{$water['id']}/stock-movements")->assertOk()->json('data');
        $entry = collect($history)->sole('referenceId', $review['id']);
        $this->assertSame($this->branch->id, $entry['storeId']);
        $this->assertSame($this->owner->id, $entry['createdByUserId']);
        $this->assertSame(now()->toISOString(), $entry['createdAt']);
        $this->assertSame(['stock_count', 'correction', 'Shelf check', 'piece', -1, $final], [
            $entry['referenceType'], $entry['reason'], $entry['note'], $entry['unit'], $entry['delta'], $entry['balanceAfter'],
        ]);
    }

    public function test_weighed_delivery_and_reopened_receipt_keep_the_cost_per_kilogram_through_refund(): void
    {
        $this->openDrawer();
        $dates = $this->postJson('/api/v1/products', [
            'name' => 'Dates', 'nameAr' => 'تمر', 'price' => 28, 'unit' => 'kg', 'trackStock' => true,
        ], ['Idempotency-Key' => 'dates'])->assertCreated()->assertJsonPath('data.stockQty', 0)
            ->assertJsonPath('data.unit', 'kg')->assertJsonPath('data.price', 28)->json('data');
        $this->receive($dates, ordered: 15, accepted: 15, cost: 18, bill: 270);
        $sale = $this->cashPosting($dates, 0.750, 21, cost: 18, stock: 14.250);
        $this->assertShelf($dates, 14.250, 256.50);
        $this->assertBooks($dates, sold: 0.750, gross: 21, refund: 0, net: 21, cost: 13.50, margin: 7.50, payable: 270);

        $this->postJson('/api/v1/orders/refunds/quote', $this->returnInput($sale, 0.751))
            ->assertUnprocessable()->assertJsonValidationErrors('lines.0.quantity', 'error.fields');
        $this->cashPosting($dates, 0.750, 21, cost: 18, stock: 15, original: $sale);
        $this->getJson("/api/v1/orders/{$sale['id']}")->assertOk()->assertJsonPath('data.status', 'refunded')
            ->assertJsonPath('data.refundedAmount', 21)->assertJsonPath('data.items.0.quantity', 0.750);
        $this->assertDatabaseCount('stock_movements', 3);
        $this->assertShelf($dates, 15, 270);
        $this->assertBooks($dates, sold: 0, gross: 21, refund: 21, net: 0, cost: 0, margin: 0, payable: 270);
        $this->closeDrawer(0);
    }

    private function water(int $opening = 0, ?int $cost = null): array
    {
        return $this->postJson('/api/v1/products', [
            'name' => 'Water', 'nameAr' => 'ماء', 'barcode' => '012345678905', 'sku' => 'WATER',
            'price' => 3.50, 'cost' => $cost, 'unit' => 'piece', 'stockQty' => $opening, 'trackStock' => true,
        ], ['Idempotency-Key' => 'water'])->assertCreated()->assertJsonPath('data.barcode', '012345678905')
            ->assertJsonPath('data.unit', 'piece')->assertJsonPath('data.price', 3.50)
            ->assertJsonPath('data.stockQty', $opening)->json('data');
    }

    private function receive(array $product, int $ordered, int $accepted, int $cost, int $bill, int $rejected = 0, int $backordered = 0): void
    {
        $supplier = $this->postJson('/api/v1/suppliers', ['name' => 'Wholesale'], ['Idempotency-Key' => 'supplier'])
            ->assertCreated()->json('data.id');
        $order = $this->postJson('/api/v1/purchase-orders', [
            'supplierId' => $supplier, 'items' => [['productId' => $product['id'], 'quantity' => $ordered, 'unitCost' => $cost]],
        ], ['Idempotency-Key' => 'order'])->assertCreated()->assertJsonPath('data.status', 'draft')
            ->assertJsonPath('data.estimatedTotal', $ordered * $cost)->json('data');
        $path = "/api/v1/purchase-orders/{$order['id']}";
        $this->postJson("$path/send", ['expectedRevision' => 1])->assertOk()->assertJsonPath('data.status', 'sent');
        $this->assertDatabaseCount('stock_movements', 0);
        $this->getJson("/api/v1/products/{$product['id']}/stock-balance")->assertOk()->assertJsonPath('data.stockQty', 0);

        $body = [
            'expectedRevision' => 2, 'supplierInvoiceNumber' => 'INV-1', 'createBill' => true, 'billTotal' => $bill,
            'items' => [[
                'itemId' => $order['items'][0]['id'], 'acceptedQuantity' => $accepted, 'rejectedQuantity' => $rejected,
                'damagedQuantity' => 0, 'backorderedQuantity' => $backordered, 'unitCost' => $cost,
            ]],
        ];
        if ($backordered) {
            $this->postJson("$path/receipts", ['billTotal' => 48] + $body, ['Idempotency-Key' => 'entire-order'])
                ->assertUnprocessable()->assertJsonValidationErrors('billTotal', 'error.fields');
            $this->assertDatabaseCount('purchase_receipts', 0);
            $this->assertDatabaseCount('supplier_bills', 0);
            $this->assertDatabaseCount('stock_movements', 0);
        }
        $key = ['Idempotency-Key' => 'delivery'];
        $id = $this->postJson("$path/receipts", $body, $key)->assertCreated()->json('data.posting.receiptId');
        $this->postJson("$path/receipts", $body, $key)->assertOk()->assertJsonPath('data.posting.receiptId', $id);
        if ($backordered) {
            // A duplicate invoice must also roll back the attempted change of cost on the remaining two.
            $duplicate = $body;
            $duplicate['expectedRevision'] = 3;
            $duplicate['billTotal'] = 6;
            $duplicate['items'][0] = [
                'acceptedQuantity' => 2, 'rejectedQuantity' => 0, 'backorderedQuantity' => 0, 'unitCost' => 3,
            ] + $body['items'][0];
            $this->postJson("$path/receipts", $duplicate, ['Idempotency-Key' => 'another-delivery'])
                ->assertUnprocessable()->assertJsonValidationErrors('supplierInvoiceNumber', 'error.fields');
        }
        $receipt = $this->getJson($path)->assertOk()->assertJsonPath('data.status', $backordered ? 'partial' : 'received')
            ->assertJsonPath('data.items.0.unit', $product['unit'])->assertJsonPath('data.items.0.orderedQuantity', $ordered)
            ->assertJsonPath('data.items.0.acceptedQuantity', $accepted)->assertJsonPath('data.items.0.rejectedQuantity', $rejected)
            ->assertJsonCount(1, 'data.receipts')->assertJsonPath('data.receipts.0.id', $id)
            ->assertJsonPath('data.receipts.0.items.0.backorderedQuantity', $backordered)
            ->assertJsonPath('data.receipts.0.items.0.unitCost', $cost)->assertJsonPath('data.receipts.0.currency', 'ILS')
            ->assertJsonPath('data.receipts.0.netAmount', $bill)->assertJsonPath('data.receipts.0.bill.remainingAmount', $bill)
            ->json('data.receipts.0');
        $this->assertDatabaseHas('supplier_bills', [
            'id' => $receipt['bill']['id'], 'supplier_id' => $supplier, 'purchase_order_id' => $order['id'],
            'purchase_receipt_id' => $id, 'invoice_number' => 'INV-1', 'status' => 'unpaid', 'total_amount' => $bill,
        ]);
        $this->assertDatabaseCount('stock_movements', 1);
        $this->assertMovement($product, 'purchase_receipt', $id, 'purchase_receipt', $accepted, $accepted, $cost);
        $this->assertShelf($product, $accepted, $bill);
    }

    private function assertShelf(array $product, int|float $quantity, int|float $value): void
    {
        $cost = $this->getJson('/api/v1/products')->assertOk()->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.id', $product['id'])->assertJsonPath('data.0.unit', $product['unit'])
            ->assertJsonPath('data.0.stockQty', $quantity)->json('data.0.cost');
        $this->assertSame((float) $value, (float) ($quantity * $cost));
        $this->getJson("/api/v1/products/{$product['id']}/stock-balance")->assertOk()
            ->assertJsonPath('data.stockQty', $quantity)->assertJsonPath('data.net', $quantity)
            ->assertJsonPath('data.unexplained', 0)->assertJsonPath('data.missingSources', 0);
    }

    private function assertMovement(array $product, string $type, string $id, string $reason, int|float $delta, int|float $balance, int $cost): void
    {
        $this->assertDatabaseHas('stock_movements', [
            'store_id' => $product['storeId'], 'product_id' => $product['id'], 'reference_type' => $type,
            'reference_id' => $id, 'reason' => $reason, 'delta' => $delta, 'balance_after' => $balance,
            'unit_cost_snapshot' => $cost,
        ]);
    }

    private function ticket(array $product, int|float $quantity, int|float $amount): array
    {
        return [
            'cashSessionId' => $this->drawer, 'items' => [['productId' => $product['id'], 'quantity' => $quantity]],
            'payments' => [['method' => 'cash', 'amount' => $amount, 'tenderedAmount' => $amount]],
        ];
    }

    private function returnInput(array $sale, int|float $quantity): array
    {
        return [
            'originalOrderId' => $sale['id'], 'cashSessionId' => $this->drawer,
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => $quantity, 'disposition' => 'restock']],
            'refundMethod' => 'cash', 'reasonCode' => 'changed_mind', 'mode' => 'refund',
        ];
    }

    private function cashPosting(array $product, int|float $quantity, int|float $amount, int $cost, int|float $stock, ?array $original = null): array
    {
        if ($original) {
            $body = $this->quotedRefund($this->returnInput($original, $quantity));
            $quantity = -$quantity;
            $amount = -$amount;
        } else {
            $body = $this->ticket($product, $quantity, $amount);
        }
        $path = $original ? '/api/v1/orders/refunds' : '/api/v1/orders';
        $type = $original ? 'refund' : 'sale';
        $key = ['Idempotency-Key' => $type];
        $id = $this->postJson($path, $body, $key)->assertCreated()->assertJsonPath('data.total', $amount)->json('data.id');
        $this->postJson($path, $body, $key)->assertOk()->assertJsonPath('data.id', $id);
        $receipt = $this->getJson("/api/v1/orders/$id")->assertOk()->assertJsonPath('data.total', $amount)
            ->assertJsonCount(1, 'data.items')->assertJsonPath('data.items.0.productId', $product['id'])
            ->assertJsonPath('data.items.0.unit', $product['unit'])->assertJsonPath('data.items.0.unitPrice', $product['price'])
            ->assertJsonPath('data.items.0.quantity', $quantity)->assertJsonPath('data.items.0.lineTotal', $amount)
            ->assertJsonCount(1, 'data.payments')->assertJsonPath('data.payments.0.method', 'cash')
            ->assertJsonPath('data.payments.0.amount', $amount)->json('data');
        if ($original) {
            $this->assertSame($original['id'], $receipt['refundOfOrderId']);
            $this->assertSame($original['items'][0]['id'], $receipt['items'][0]['refundOfOrderItemId']);
            $this->assertSame('restock', $receipt['items'][0]['returnDisposition']);
        }
        $this->assertDatabaseHas('order_items', ['id' => $receipt['items'][0]['id'], 'unit_cost_snapshot' => $cost]);
        $this->assertDatabaseHas('cash_drawer_events', [
            'cash_session_id' => $this->drawer, 'type' => $type, 'source_type' => 'payment',
            'source_id' => $receipt['payments'][0]['id'], 'amount' => $amount,
        ]);
        $this->assertMovement($product, 'order', $id, $original ? 'return' : 'sale', -$quantity, $stock, $cost);

        return $receipt;
    }

    private function assertBooks(
        array $product, int|float $sold, int|float $gross, int|float $refund, int|float $net,
        int|float $cost, int|float $margin, int $payable,
    ): void {
        $documents = $refund ? 2 : 1;
        $this->assertDatabaseCount('orders', $documents);
        $this->assertDatabaseCount('payments', $documents);
        $this->assertDatabaseCount('cash_drawer_events', $documents + 1);
        $this->assertDatabaseCount('supplier_bills', $payable ? 1 : 0);
        $this->assertDatabaseCount('supplier_bill_payments', 0);
        $this->getJson('/api/v1/supplier-bills/totals')->assertOk()->assertJsonPath('data.outstanding', $payable)
            ->assertJsonPath('data.paid', 0)->assertJsonPath('data.credited', 0)->assertJsonPath('data.unpaid', $payable ? 1 : 0);
        $this->getJson("/api/v1/cash-sessions/{$this->drawer}/stats")->assertOk()
            ->assertJsonPath('data.cashReceived', $gross)->assertJsonPath('data.cashReturned', $refund)
            ->assertJsonPath('data.supplierPayments', 0)->assertJsonPath('data.expectedCash', $net);

        // These receipts contain only ordinary per-unit costs and all returns go back on the shelf.
        $signedCost = DB::table('order_items')->where('product_id', $product['id'])->get(['quantity', 'unit_cost_snapshot'])
            ->sum(fn ($line) => $line->quantity * $line->unit_cost_snapshot);
        $this->assertSame((float) $cost, (float) $signedCost);
        $daily = $this->getJson('/api/v1/reports/daily?date=2026-03-12')->assertOk();
        $range = $this->getJson('/api/v1/reports/range?from=2026-03-12&to=2026-03-12')->assertOk();
        foreach ([$daily, $range] as $report) {
            $report->assertJsonPath('data.current.outstandingBills', $payable)->assertJsonPath('data.current.customerDebt', 0)
                ->assertJsonPath('data.summary.grossSales', $gross)->assertJsonPath('data.summary.refundAmount', $refund)
                ->assertJsonPath('data.summary.cashReceived', $gross)->assertJsonPath('data.summary.cashReturned', $refund)
                ->assertJsonPath('data.summary.costKnownLines', $documents)->assertJsonPath('data.summary.netSales', $net)
                ->assertJsonPath('data.summary.grossMargin', $margin)->assertJsonPath('data.summary.estimatedProfit', $margin);
        }
        $daily->assertJsonPath('data.topProducts.0.unit', $product['unit'])->assertJsonPath('data.topProducts.0.quantity', $sold)
            ->assertJsonPath('data.totalCash', $net);
        $range->assertJsonCount(1, 'data.products')->assertJsonPath('data.products.0.id', $product['id'])
            ->assertJsonPath('data.products.0.unit', $product['unit'])->assertJsonPath('data.products.0.quantity', $sold)
            ->assertJsonPath('data.products.0.sales', $net)->assertJsonPath('data.products.0.margin', $margin);
        $csv = $this->getJson('/api/v1/reports/range.csv?from=2026-03-12&to=2026-03-12')->assertOk()->json('data.content');
        $row = sprintf('%s,%s,%s,%.2F,%.2F,%s,%s', $product['id'], $product['name'], $sold, $net, $margin, $product['nameAr'], $product['unit']);
        $this->assertStringContainsString("\r\n$row\r\n", $csv);
    }

    private function closeDrawer(int|float $amount): void
    {
        $path = "/api/v1/cash-sessions/{$this->drawer}";
        $body = ['review' => $this->drawerReview($this->drawer), 'closingAmount' => $amount];
        $key = ['Idempotency-Key' => 'close'];
        $this->postJson("$path/close", $body, $key)->assertOk()->assertJsonPath('data.status', 'closed')
            ->assertJsonPath('data.expectedCash', $amount)->assertJsonPath('data.closingAmount', $amount)->assertJsonPath('data.difference', 0);
        $this->postJson("$path/close", $body, $key)->assertOk()->assertJsonPath('data.difference', 0);
        $this->getJson("$path/report")->assertOk()->assertJsonPath('data.stats.expectedCash', $amount);
    }
}
