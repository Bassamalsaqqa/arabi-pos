<?php

namespace Tests\Feature;

use App\Models\BusinessAuditLog;
use App\Models\OrderItem;
use App\Models\Product;
use App\Models\StockMovement;
use App\Models\Store;
use App\Models\Supplier;
use App\Models\SupplierReturnItem;
use App\Models\Tenant;
use App\Models\User;
use App\Support\Posting;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class PurchaseOrderApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_draft_rechecks_original_unit_and_scan_ownership_before_replacing_lines(): void
    {
        [, $product, $path, $line, $draft] = $this->purchase(12, send: false);
        $product->update(['unit' => 'box', 'barcode' => '001204']);
        $draft['items'][0]['expectedSaleUnit'] = 'piece';
        $draft['items'][0]['scannedCodes'] = ['001204'];
        $this->withHeader('Idempotency-Key', 'changed-unit')->patchJson($path, $draft)
            ->assertUnprocessable()->assertJsonValidationErrors('items.0.expectedSaleUnit', 'error.fields');
        $product->update(['unit' => 'piece', 'barcode' => '1204']);
        $this->withHeader('Idempotency-Key', 'changed-code')->patchJson($path, $draft)
            ->assertUnprocessable()->assertJsonValidationErrors('items.0.scannedCodes', 'error.fields');
        $this->getJson($path)->assertOk()->assertJsonPath('data.revision', 1)->assertJsonPath('data.items.0.id', $line);
    }

    public function test_recheck_receipt_codes_after_retry_lookup_under_the_store_lock(): void
    {
        [, $product, $path, $line] = $this->purchase(12);
        $product->update(['barcode' => '001204', 'sku' => 'B-001']);
        $input = ['expectedRevision' => 2, 'items' => [[
            'itemId' => $line, 'acceptedQuantity' => 4, 'damagedQuantity' => 0, 'rejectedQuantity' => 0, 'backorderedQuantity' => 0,
            'unitCost' => 3, 'scannedCodes' => ['001204', 'b-001'],
        ]]];
        $this->withHeader('Idempotency-Key', 'accepted')->postJson("$path/receipts", $input)->assertCreated();
        $product->update(['barcode' => '1204']);
        $this->postJson("$path/receipts", $input)->assertOk();
        $input['expectedRevision'] = 3;
        $this->withHeader('Idempotency-Key', 'fresh')->postJson("$path/receipts", $input)
            ->assertUnprocessable()->assertJsonValidationErrors('items', 'error.fields');
        $this->assertEquals(4, $product->refresh()->stock_qty);
        $this->assertDatabaseCount('purchase_receipts', 1);
    }

    public function test_delivery_without_a_prior_order_requires_explicit_complete_review_and_posts_once(): void
    {
        [, $product, $path, $line] = $this->purchase(12, send: false);
        $row = ['itemId' => $line, 'acceptedQuantity' => 10, 'damagedQuantity' => 1, 'rejectedQuantity' => 1, 'backorderedQuantity' => 0, 'unitCost' => 3];
        $body = ['items' => [$row], 'supplierInvoiceNumber' => 'DEL-1', 'createBill' => true, 'billTotal' => 30];
        $this->withHeader('Idempotency-Key', 'ordinary')->postJson("$path/receipts", $body)->assertConflict();
        $body['directDelivery'] = true;
        $this->withHeader('Idempotency-Key', 'unversioned')->postJson("$path/receipts", $body)->assertUnprocessable();
        $this->withHeader('Idempotency-Key', 'stale')->postJson("$path/receipts", ['expectedRevision' => 2] + $body)->assertConflict();
        $body['expectedRevision'] = 1;
        $partial = $body;
        $partial['items'][0]['damagedQuantity'] = 0;
        $this->withHeader('Idempotency-Key', 'partial')->postJson("$path/receipts", $partial)->assertUnprocessable();
        $partial['items'][0]['backorderedQuantity'] = 1;
        $this->withHeader('Idempotency-Key', 'backorder')->postJson("$path/receipts", $partial)->assertUnprocessable();
        $this->assertEquals(0, $product->refresh()->stock_qty);
        $this->assertDatabaseCount('supplier_bills', 0);

        $receipt = $this->withHeader('Idempotency-Key', 'received')->postJson("$path/receipts", $body)->assertCreated()
            ->assertJsonPath('data.status', 'received')->assertJsonPath('data.receipts.0.bill.remainingAmount', 30)
            ->json('data.posting.receiptId');
        $this->postJson("$path/receipts", $body)->assertOk()->assertJsonPath('data.posting.receiptId', $receipt);
        $this->assertEquals(10, $product->refresh()->stock_qty);
        $this->assertDatabaseCount('purchase_receipts', 1);
        $this->assertDatabaseCount('supplier_bills', 1);
        $this->assertDatabaseHas('purchase_orders', ['status' => 'received', 'sent_at' => null]);
        $this->assertDatabaseCount('stock_movements', 1);
    }

    public function test_replay_identifies_the_original_posting_even_after_an_equal_delivery_and_return(): void
    {
        [$store, $product, $path, $line] = $this->purchase(8);
        $row = ['itemId' => $line, 'acceptedQuantity' => 4, 'damagedQuantity' => 0, 'rejectedQuantity' => 0, 'backorderedQuantity' => 0, 'unitCost' => 3];
        $input = ['expectedRevision' => 2, 'items' => [$row]];
        $first = $this->withHeader('Idempotency-Key', 'one')->postJson("$path/receipts", $input)->assertCreated()->json('data');
        $receipt = $first['receipts'][0];
        $this->assertSame(['key' => 'one', 'receiptId' => $receipt['id']], $first['posting']);
        $this->withHeader('Idempotency-Key', 'other')->postJson("$path/receipts", ['expectedRevision' => 3] + $input)->assertCreated();
        $this->withHeader('Idempotency-Key', 'one')->postJson("$path/receipts", $input)->assertOk()
            ->assertJsonPath('data.posting.receiptId', $receipt['id'])->assertJsonPath('data.posting.key', 'one');
        $this->withHeader('Idempotency-Key', 'unseen')->postJson("$path/receipts", $input)->assertConflict()
            ->assertJsonPath('error.code', 'validation_failed')->assertJsonStructure(['error' => ['fields' => ['expectedRevision']]]);

        $return = $this->returnItems($line, $receipt['items'][0]['id'], 2) + ['expectedRevision' => 4, 'expectedAmount' => 6];
        $saved = $this->withHeader('Idempotency-Key', 'back')->postJson("$path/returns", $return)->assertCreated()->json('data');
        $this->assertSame(['key' => 'back', 'returnId' => $saved['returns'][0]['id']], $saved['posting']);
        $this->withHeader('Idempotency-Key', 'again')->postJson("$path/returns", ['expectedRevision' => 5] + $return)->assertCreated();
        $this->withHeader('Idempotency-Key', 'back')->postJson("$path/returns", $return)->assertOk()
            ->assertJsonPath('data.posting.returnId', $saved['returns'][0]['id'])->assertJsonPath('data.posting.key', 'back');
        $this->postJson("$path/returns", ['reason' => 'Changed'] + $return)->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['idempotencyKey']]]);
        $this->getJson($path)->assertOk()->assertJsonMissingPath('data.posting')->assertJsonPath('data.revision', 6);
        $this->assertDatabaseCount('purchase_receipts', 2);
        $this->assertDatabaseCount('supplier_returns', 2);
        $this->assertDatabaseCount('stock_movements', 4);
        $this->assertEquals(4, $product->fresh()->stock_qty);
        $this->assertSame(0, $store->supplierBills()->count());
    }

    public function test_partial_receiving_links_bill_updates_cost_and_posts_stock_once(): void
    {
        [$store, $token] = $this->merchant();
        $supplier = Supplier::create(['store_id' => $store->id, 'name' => 'Wholesale']);
        $product = Product::create([
            'store_id' => $store->id, 'name' => 'Cola', 'price' => 3, 'cost' => 1, 'active' => true,
            'track_stock' => true, 'stock_qty' => 0, 'low_stock_threshold' => 2, 'unit' => 'piece', 'product_type' => 'retail_item',
        ]);
        $order = $this->withToken($token)->withHeader('Idempotency-Key', 'draft-1')->postJson('/api/v1/purchase-orders', [
            'supplierId' => $supplier->id, 'items' => [['productId' => $product->id, 'quantity' => 10, 'unitCost' => 1.5]],
        ])->assertCreated()->assertJsonPath('data.status', 'draft')->assertJsonPath('data.orderNumber', 'PO-000001')->json('data');
        $this->withToken($token)->postJson("/api/v1/purchase-orders/{$order['id']}/send")->assertOk()->assertJsonPath('data.status', 'sent');

        $receipt = [
            'supplierInvoiceNumber' => 'INV-9', 'createBill' => true,
            'items' => [[
                'itemId' => $order['items'][0]['id'], 'acceptedQuantity' => 6, 'damagedQuantity' => 1,
                'rejectedQuantity' => 1, 'backorderedQuantity' => 2, 'unitCost' => 2,
            ]],
        ];
        $first = $this->withToken($token)->withHeader('Idempotency-Key', 'receipt-1')
            ->postJson("/api/v1/purchase-orders/{$order['id']}/receipts", $receipt)
            ->assertCreated()->assertJsonPath('data.status', 'partial')->json('data');
        $this->withToken($token)->withHeader('Idempotency-Key', 'receipt-1')
            ->postJson("/api/v1/purchase-orders/{$order['id']}/receipts", $receipt)->assertOk();
        $this->assertDatabaseCount('purchase_receipts', 1);
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 6, 'cost' => 2]);
        $this->assertDatabaseHas('supplier_bills', [
            'purchase_order_id' => $order['id'], 'purchase_receipt_id' => $first['receipts'][0]['id'],
            'invoice_number' => 'INV-9', 'total_amount' => 12,
        ]);
        $this->assertDatabaseCount('stock_movements', 1);

        $this->withToken($token)->withHeader('Idempotency-Key', 'receipt-2')
            ->postJson("/api/v1/purchase-orders/{$order['id']}/receipts", [
                'items' => [[
                    'itemId' => $order['items'][0]['id'], 'acceptedQuantity' => 2, 'damagedQuantity' => 0,
                    'rejectedQuantity' => 0, 'backorderedQuantity' => 0, 'unitCost' => 2.25,
                ]],
            ])->assertCreated()->assertJsonPath('data.status', 'received');
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 8, 'cost' => 2.25]);
    }

    public function test_supplier_return_is_bounded_idempotent_and_store_scoped(): void
    {
        [$store, $token] = $this->merchant('main');
        [$foreign] = $this->merchant('foreign');
        $supplier = Supplier::create(['store_id' => $store->id, 'name' => 'Supplier']);
        $product = Product::create([
            'store_id' => $store->id, 'name' => 'Bread', 'price' => 2, 'cost' => 1, 'active' => true,
            'track_stock' => true, 'stock_qty' => 0, 'low_stock_threshold' => 1, 'unit' => 'piece', 'product_type' => 'retail_item',
        ]);
        $order = $this->withToken($token)->withHeader('Idempotency-Key', 'draft-1')->postJson('/api/v1/purchase-orders', [
            'supplierId' => $supplier->id, 'items' => [['productId' => $product->id, 'quantity' => 5, 'unitCost' => 1]],
        ])->assertCreated()->json('data');
        $this->withToken($token)->postJson("/api/v1/purchase-orders/{$order['id']}/send")->assertOk();
        $this->withToken($token)->withHeader('Idempotency-Key', 'receive-all')->postJson("/api/v1/purchase-orders/{$order['id']}/receipts", [
            'items' => [[
                'itemId' => $order['items'][0]['id'], 'acceptedQuantity' => 5, 'damagedQuantity' => 0,
                'rejectedQuantity' => 0, 'backorderedQuantity' => 0, 'unitCost' => 1,
            ]],
        ])->assertCreated();
        $return = ['reason' => 'Quality issue', 'items' => [['itemId' => $order['items'][0]['id'], 'quantity' => 2]]];
        $this->withToken($token)->withHeader('Idempotency-Key', 'return-1')
            ->postJson("/api/v1/purchase-orders/{$order['id']}/returns", $return)->assertCreated();
        $this->withToken($token)->withHeader('Idempotency-Key', 'return-1')
            ->postJson("/api/v1/purchase-orders/{$order['id']}/returns", $return)->assertOk();
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 3]);
        $this->assertDatabaseCount('supplier_returns', 1);
        $this->withToken($token)->withHeader('Idempotency-Key', 'return-too-many')
            ->postJson("/api/v1/purchase-orders/{$order['id']}/returns", [
                'reason' => 'Too many', 'items' => [['itemId' => $order['items'][0]['id'], 'quantity' => 4]],
            ])->assertUnprocessable();
        $this->withToken($token)->getJson('/api/v1/purchase-orders')->assertOk()->assertJsonCount(1, 'data');
        $this->assertDatabaseMissing('purchase_orders', ['store_id' => $foreign->id]);
    }

    public function test_return_requires_review_of_the_new_credit_split_before_stock_moves_and_replays_once(): void
    {
        [$store, $product, $path, $line] = $this->purchase(10);
        $receipt = $this->receive($path, $line, 10, 4, 'SPLIT');
        $order = $store->purchaseOrders()->sole();
        $bill = $receipt['bill'];
        $this->assertEquals(40, $bill['remainingAmount']);
        $draft = $this->returnItems($line, $receipt['items'][0]['id'], 2) + ['expectedRevision' => $order->revision, 'expectedAmount' => 8];
        $this->withHeader('Idempotency-Key', 'elsewhere')->postJson("/api/v1/supplier-bills/{$bill['id']}/payments", [
            'amount' => 35, 'method' => 'transfer', 'expectedRemainingAmount' => 40,
        ])->assertCreated()->assertJsonPath('data.remainingAmount', 5);

        $this->withHeader('Idempotency-Key', 'split');
        foreach ([['expectedRemainingAmount' => 40], [], ['expectedRemainingAmount' => '5.001']] as $review) {
            $this->postJson("$path/returns", $draft + $review)->assertUnprocessable()
                ->assertJsonStructure(['error' => ['fields' => ['expectedRemainingAmount']]]);
        }
        $reviewed = $draft + ['expectedRemainingAmount' => 5];
        $this->postJson("$path/returns", array_diff_key($reviewed, ['expectedAmount' => true]))
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['expectedAmount']]]);
        $this->getJson($path)->assertOk()->assertJsonPath('data.revision', $order->revision)
            ->assertJsonPath('data.receipts.0.bill.remainingAmount', 5)->assertJsonPath('data.receipts.0.items.0.returnableQuantity', 10);
        $this->assertEquals(10, $product->fresh()->stock_qty);
        $this->assertDatabaseCount('stock_movements', 1);
        $this->assertDatabaseCount('supplier_returns', 0);
        $this->assertDatabaseCount('supplier_credits', 0);
        $this->assertDatabaseCount('supplier_credit_applications', 0);
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'supplier_return.completed']);

        $this->postJson("$path/returns", $reviewed)->assertCreated()->assertJsonPath('data.receipts.0.bill.creditedAmount', 5)
            ->assertJsonPath('data.receipts.0.bill.remainingAmount', 0)->assertJsonPath('data.returns.0.creditAmount', 8);
        $this->postJson("$path/returns", $reviewed)->assertOk()->assertJsonCount(1, 'data.returns');
        $this->postJson("$path/returns", ['expectedRemainingAmount' => 0] + $reviewed)->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['idempotencyKey']]]);
        $this->getJson('/api/v1/supplier-credits')->assertOk()->assertJsonCount(1, 'data')->assertJsonPath('data.0.available', 3);
        $this->assertEquals(8, $product->fresh()->stock_qty);
        $this->assertDatabaseCount('stock_movements', 2);
        $this->assertDatabaseCount('supplier_returns', 1);
        $this->assertDatabaseCount('supplier_credits', 1);
        $this->assertDatabaseCount('supplier_credit_applications', 1);
        $this->assertDatabaseCount('supplier_bill_payments', 1);
        $this->assertDatabaseCount('cash_drawer_events', 0);
    }

    public function test_pre_upgrade_billed_return_can_only_replay_its_original_request(): void
    {
        [$store, $product, $path, $line] = $this->purchase(10);
        $this->receive($path, $line, 10, 4, 'OLD');
        $order = $store->purchaseOrders()->sole();
        $input = [
            'reason' => 'Quality', 'items' => [['itemId' => $line, 'quantity' => 2]],
            'expectedAmount' => 8, 'expectedRevision' => $order->revision,
        ];
        $reviewed = $input + ['expectedRemainingAmount' => 40];
        $this->withHeader('Idempotency-Key', 'old-return')->postJson("$path/returns", $reviewed)->assertCreated();
        $request = Request::create("$path/returns", 'POST', $input);
        $request->setUserResolver(fn () => User::findOrFail($order->created_by_user_id));
        $order->returns()->sole()->update(['request_hash' => Posting::hash($request, 'supplier_return.completed/'.$order->id, $input)]);

        $this->postJson("$path/returns", $input)->assertOk()->assertJsonPath('data.receipts.0.bill.remainingAmount', 32);
        $this->postJson("$path/returns", $reviewed)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['idempotencyKey']]]);
        $this->assertEquals(8, $product->fresh()->stock_qty);
        $this->assertDatabaseCount('supplier_credits', 1);
        $this->assertDatabaseCount('stock_movements', 2);
    }

    public function test_credit_reduces_outstanding_without_making_a_payment_or_moving_cash(): void
    {
        [$store, $product, $path, $line] = $this->purchase(10);
        $receipt = $this->receive($path, $line, 10, 4, '101');
        $bill = $store->supplierBills()->sole();
        $this->withHeader('Idempotency-Key', 'transfer')->postJson("/api/v1/supplier-bills/{$bill->id}/payments", ['method' => 'transfer', 'amount' => 15])->assertCreated();
        $payload = $this->returnItems($line, $receipt['items'][0]['id'] ?? null, 2) + ['expectedAmount' => 8, 'expectedRemainingAmount' => 25];
        $this->withHeader('Idempotency-Key', 'ret-101')->postJson("$path/returns", $payload)->assertCreated();
        $this->assertEquals(8, $product->fresh()->stock_qty);
        $this->assertEquals(17, $bill->fresh()->remaining_amount);
        $this->getJson("/api/v1/products/{$product->id}/stock-balance")->assertOk()->assertJsonPath('data.stockQty', 8)
            ->assertJsonPath('data.changes.purchase_receipt', 10)->assertJsonPath('data.changes.supplier_return', -2)
            ->assertJsonPath('data.unexplained', 0)->assertJsonPath('data.missingSources', 0);
        $this->postJson("$path/returns", $payload)->assertOk()->assertJsonPath('data.receipts.0.bill.creditedAmount', 8)
            ->assertJsonPath('data.receipts.0.bill.paidAmount', 15)->assertJsonPath('data.receipts.0.bill.totalAmount', 40);
        $payload['items'][0]['quantity'] = 1;
        $this->postJson("$path/returns", $payload)->assertUnprocessable();
        $this->assertDatabaseCount('cash_drawer_events', 0);
        $this->assertDatabaseCount('supplier_bill_payments', 1);
        $this->assertDatabaseCount('supplier_credit_applications', 1);
        $this->assertDatabaseCount('stock_movements', 2);
        $this->withHeader('Idempotency-Key', 'next')->postJson("/api/v1/supplier-bills/{$bill->id}/payments", ['amount' => 18, 'method' => 'card'])->assertUnprocessable();
        $this->postJson("/api/v1/supplier-bills/{$bill->id}/payments", ['amount' => 17, 'method' => 'card'])->assertCreated()->assertJsonPath('data.paidAmount', 32)->assertJsonPath('data.remainingAmount', 0);
    }

    public function test_later_delivery_never_reprices_a_return_and_over_return_has_no_effect(): void
    {
        [$store, $product, $path, $line] = $this->purchase(12);
        $first = $this->receive($path, $line, 10, 4, 'A');
        $this->travel(1)->second();
        $this->receive($path, $line, 2, 6, 'B');
        $id = $first['items'][0]['id'] ?? null;
        $this->withHeader('Idempotency-Key', 'ret')->postJson("$path/returns", $this->returnItems($line, $id, 2)
            + ['expectedAmount' => 8, 'expectedRemainingAmount' => 40])->assertCreated()
            ->assertJsonPath('data.returns.0.items.0.unitCost', 4)->assertJsonPath('data.returns.0.items.0.amount', 8);
        $this->assertEquals(6, $product->fresh()->cost);
        $this->assertDatabaseHas('stock_movements', ['reason' => 'supplier_return', 'unit_cost_snapshot' => 4]);
        $this->assertDatabaseHas('supplier_bills', ['invoice_number' => 'A', 'credited_amount' => 8, 'remaining_amount' => 32]);
        $this->assertDatabaseHas('supplier_bills', ['invoice_number' => 'B', 'credited_amount' => 0, 'remaining_amount' => 12]);
        foreach ([[$id, 9], [null, 1], ['bogus', 1]] as [$source,$qty]) {
            $this->withHeader('Idempotency-Key', 'ret-fail')->postJson("$path/returns", $this->returnItems($line, $source, $qty))->assertUnprocessable();
        }
        $this->assertEquals(10, $product->fresh()->stock_qty);
        $this->assertDatabaseCount('supplier_credits', 1);
        $this->assertDatabaseCount('supplier_returns', 1);
        $this->assertDatabaseCount('supplier_return_items', 1);
    }

    public function test_zero_cost_unbilled_and_fractional_returns_keep_their_source(): void
    {
        [, $product, $path, $line] = $this->purchase(0.3, 'kg');
        $input = ['items' => [['itemId' => $line, 'acceptedQuantity' => 0.3, 'unitCost' => 0,
            'damagedQuantity' => 0, 'rejectedQuantity' => 0, 'backorderedQuantity' => 0]]];
        $this->withHeader('Idempotency-Key', 'placeholder')->postJson("$path/receipts", $input)
            ->assertUnprocessable()->assertJsonValidationErrors('supplierCost', 'error.fields');
        $input['items'][0]['supplierCostEntered'] = true;
        $receipt = $this->withHeader('Idempotency-Key', 'free')->postJson("$path/receipts", $input)->assertCreated()->json('data.receipts.0');
        foreach ([0.1, 0.2] as $i => $quantity) {
            $this->withHeader('Idempotency-Key', "ret-$i")->postJson("$path/returns", $this->returnItems($line, $receipt['items'][0]['id'] ?? null, $quantity))
                ->assertCreated()->assertJsonPath("data.returns.$i.items.0.unitCost", 0)->assertJsonPath("data.returns.$i.items.0.amount", 0);
        }
        $this->assertEquals(0, $product->fresh()->stock_qty);
        $this->assertDatabaseCount('supplier_credits', 0);
        $this->assertDatabaseCount('supplier_bills', 0);
    }

    public function test_net_discount_returns_round_cumulatively_and_an_excess_credit_can_only_pay_the_same_supplier_once(): void
    {
        [$store, , $path,$line] = $this->purchase(3);
        $receipt = $this->receive($path, $line, 3, 1, 'C', 2);
        $bill = $store->supplierBills()->sole();
        $this->assertEquals(1, $bill->total_amount);
        $this->withHeader('Idempotency-Key', 'card')->postJson("/api/v1/supplier-bills/{$bill->id}/payments", ['method' => 'card', 'amount' => 0.5])->assertCreated();
        foreach ([0.33, 0.34, 0.33] as $i => $amount) {
            $this->withHeader('Idempotency-Key', "return-$i")->postJson("$path/returns", $this->returnItems($line, $receipt['items'][0]['id'], 1)
                + ['expectedAmount' => $amount, 'expectedRemainingAmount' => [0.50, 0.17, 0][$i]])
                ->assertCreated()->assertJsonPath("data.returns.$i.items.0.amount", $amount);
        }
        $this->assertDatabaseHas('supplier_bills', ['id' => $bill->id, 'credited_amount' => 0.5, 'paid_amount' => 0.5, 'remaining_amount' => 0]);
        $this->getJson('/api/v1/supplier-bills/totals')->assertOk()->assertJsonPath('data.availableCredit', 0.5);
        $credits = $this->getJson('/api/v1/supplier-credits')->assertOk()->assertJsonCount(2, 'data')->json('data');
        $credit = collect($credits)->firstWhere('available', 0.33);
        $other = Supplier::create(['store_id' => $store->id, 'name' => 'Other']);
        foreach ([$other->id, $bill->supplier_id] as $supplier) {
            $new = $this->withHeader('Idempotency-Key', "bill-$supplier")->postJson('/api/v1/supplier-bills', ['supplierId' => $supplier, 'totalAmount' => 5])->assertCreated()->json('data.id');
            $data = ['creditId' => $credit['id'], 'amount' => 0.33];
            $url = "/api/v1/supplier-bills/$new/credits";
            $this->withHeader('Idempotency-Key', 'use-credit');
            if ($supplier === $other->id) {
                $this->postJson($url, $data)->assertUnprocessable();

                continue;
            }
            $this->postJson($url, $data)->assertCreated()->assertJsonPath('data.remainingAmount', 4.67);
            $this->postJson($url, $data)->assertOk()->assertJsonPath('data.paidAmount', 0)->assertJsonPath('data.credits.0.amount', 0.33);
            $this->withHeader('Idempotency-Key', 'again')->postJson($url, $data)->assertUnprocessable();
        }
        $this->getJson('/api/v1/supplier-bills/totals')->assertOk()->assertJsonPath('data.availableCredit', 0.17);
        $this->assertDatabaseCount('supplier_bill_payments', 1);
        $this->assertDatabaseCount('cash_drawer_events', 0);
    }

    public function test_draft_replay_update_cancel_and_summary_stay_scoped(): void
    {
        [$store,$product,$path,$line,$draft] = $this->purchase(3, send: false);
        $this->postJson('/api/v1/purchase-orders', $draft)->assertOk();
        $this->getJson('/api/v1/purchase-orders?summary=1')->assertOk()->assertJsonCount(1, 'data.rows')->assertJsonMissingPath('data.rows.0.receipts');
        $draft['items'][0]['quantity'] = 0.5;
        $this->withHeader('Idempotency-Key', 'bad')->patchJson($path, $draft)->assertUnprocessable();
        $draft['items'][0]['quantity'] = 4;
        $this->withHeader('Idempotency-Key', 'good')->patchJson($path, $draft)->assertOk()->assertJsonPath('data.items.0.orderedQuantity', 4);
        $this->patchJson($path, $draft)->assertOk();
        $this->getJson($path)->assertOk()->assertJsonPath('data.items.0.productNameAr', 'قهوة');
        $this->postJson("$path/cancel")->assertOk()->assertJsonPath('data.status', 'cancelled');
        $this->postJson("$path/cancel")->assertOk();
        $this->postJson("$path/send")->assertConflict();
        $this->assertDatabaseCount('purchase_orders', 1);
        [, $other] = $this->merchant('another');
        Auth::forgetGuards();
        $this->withToken($other)->getJson($path)->assertNotFound();
        $user = User::create(['tenant_id' => $store->tenant_id, 'name' => 'Staff', 'username' => 'staff', 'password' => 'password123', 'active' => true]);
        $user->stores()->attach($store->id, ['role' => 'cashier']);
        $cashier = $this->postJson('/api/v1/auth/login', ['companyCode' => 'po-main', 'username' => 'staff', 'password' => 'password123'])->json('data.token');
        Auth::forgetGuards();
        foreach (['/api/v1/purchase-orders', $path, '/api/v1/supplier-credits'] as $endpoint) {
            $this->withToken($cashier)->getJson($endpoint)->assertForbidden();
        }
    }

    public function test_rejects_invalid_receipts_and_ordered_units_without_leaving_any_writes(): void
    {
        [$store,$product,$path,$line] = $this->purchase(5);
        $row = ['itemId' => $line, 'acceptedQuantity' => 1, 'damagedQuantity' => 0, 'rejectedQuantity' => 0, 'backorderedQuantity' => 0, 'unitCost' => 4];
        $this->withHeader('Idempotency-Key', 'bad');
        foreach ([['items' => [array_replace($row, ['acceptedQuantity' => 0.5])]], ['items' => [array_replace($row, ['backorderedQuantity' => 5])]], ['items' => [$row, $row]], ['items' => [$row], 'discountAmount' => 5], ['items' => [$row], 'billTotal' => 2, 'createBill' => true, 'supplierInvoiceNumber' => '1']] as $input) {
            $this->postJson("$path/receipts", $input)->assertUnprocessable();
        }
        $product->update(['track_stock' => false]);
        $this->postJson("$path/receipts", ['items' => [$row]])->assertUnprocessable();
        $this->assertDatabaseCount('purchase_receipt_items', 0);
        $this->assertDatabaseCount('stock_movements', 0);
        $product->update(['track_stock' => true]);
        $this->receive($path, $line, 1, 4, 'same');
        $this->withHeader('Idempotency-Key', 'second')->postJson("$path/receipts", ['items' => [$row], 'createBill' => true, 'supplierInvoiceNumber' => 'same'])->assertUnprocessable();
        $this->postJson("$path/cancel")->assertConflict();
        $this->assertEquals(1, $product->fresh()->stock_qty);
        $this->assertDatabaseCount('supplier_bills', 1);
    }

    public function test_two_identical_deliveries_can_coexist_and_closing_a_shortage_preserves_stock_and_bills(): void
    {
        [$store,$product,$path,$line] = $this->purchase(10);
        $first = $this->receive($path, $line, 2, 3, '100');
        $row = ['itemId' => $line, 'acceptedQuantity' => 2, 'damagedQuantity' => 0, 'rejectedQuantity' => 0, 'backorderedQuantity' => 0, 'unitCost' => 3];
        $this->withHeader('Idempotency-Key', 'r2')->postJson("$path/receipts", ['items' => [$row], 'expectedRevision' => 2])->assertConflict();
        $this->postJson("$path/receipts", ['items' => [$row], 'expectedRevision' => 3])->assertCreated();
        $this->postJson("$path/receipts", ['items' => [$row], 'expectedRevision' => 3])->assertOk();
        $this->withHeader('Idempotency-Key', 'r3')->postJson("$path/receipts", ['items' => [$row], 'expectedRevision' => 4])->assertCreated();
        $this->postJson("$path/close")->assertUnprocessable();
        $this->postJson("$path/close", ['reason' => 'No more available', 'expectedRevision' => 5])->assertOk()->assertJsonPath('data.status', 'closed');
        $this->withHeader('Idempotency-Key', 'r4')->postJson("$path/receipts", ['items' => [$row]])->assertConflict();
        $this->assertEquals(6, $product->fresh()->stock_qty);
        $this->postJson("$path/returns", $this->returnItems($line, $first['items'][0]['id'], 1)
            + ['expectedAmount' => 3, 'expectedRemainingAmount' => 6])->assertCreated();
        $this->assertEquals(5, $product->fresh()->stock_qty);
        $this->assertEquals(3, $store->supplierBills()->sole()->remaining_amount);
        $this->assertDatabaseCount('purchase_receipts', 3);
    }

    public function test_unlinked_historical_returns_cannot_be_credited_against_an_arbitrary_delivery(): void
    {
        [$store,$product,$path,$line] = $this->purchase(5);
        $first = $this->receive($path, $line, 2, 3, 'first');
        $this->receive($path, $line, 3, 2, 'second');
        $payload = $this->returnItems($line, $first['items'][0]['id'], 1) + ['expectedAmount' => 3, 'expectedRemainingAmount' => 6];
        $this->withHeader('Idempotency-Key', 'one')->postJson("$path/returns", $payload)->assertCreated();
        SupplierReturnItem::query()->update(['purchase_receipt_item_id' => null, 'amount' => null]);
        $this->getJson($path)->assertOk()->assertJsonPath('data.receipts.0.items.0.returnableQuantity', null)
            ->assertJsonPath('data.receipts.1.items.0.returnableQuantity', null);
        $this->withHeader('Idempotency-Key', 'two')->postJson("$path/returns", $payload)->assertUnprocessable();
        $this->assertEquals(4, $product->fresh()->stock_qty);
        $this->assertDatabaseCount('supplier_returns', 1);
    }

    public function test_manual_bill_and_delivery_require_an_explicit_match_before_returning_stock(): void
    {
        [$store,$product,$path,$line] = $this->purchase(20);
        $supplierId = $store->suppliers()->sole()->id;
        foreach ([false, true] as $first) {
            $ref = $first ? 'INV-PRE' : 'INV-POST';
            $bill = function () use ($ref, $supplierId) {
                return $this->withHeader('Idempotency-Key', $ref)->postJson('/api/v1/supplier-bills', ['supplierId' => $supplierId, 'totalAmount' => 40, 'invoiceNumber' => $ref])->assertCreated()->json('data.id');
            };
            if ($first) {
                $id = $bill();
            }
            $row = ['itemId' => $line, 'acceptedQuantity' => 10, 'damagedQuantity' => 0, 'rejectedQuantity' => 0, 'backorderedQuantity' => 0, 'unitCost' => 4];
            $data = $this->withHeader('Idempotency-Key', 'receive-'.$ref)->postJson("$path/receipts", ['items' => [$row], 'supplierInvoiceNumber' => $ref])->assertCreated()->json('data');
            $receipt = end($data['receipts']);
            if (! $first) {
                $id = $bill();
            }
            $this->withHeader('Idempotency-Key', 'pay-'.$ref)->postJson("/api/v1/supplier-bills/$id/payments", ['method' => 'transfer', 'amount' => 15])->assertCreated();
            $payload = $this->returnItems($line, $receipt['items'][0]['id'], 2);
            $this->withHeader('Idempotency-Key', 'return-'.$ref)->postJson("$path/returns", $payload)->assertUnprocessable();
            $url = "$path/receipts/{$receipt['id']}/bill";
            $link = ['billId' => $id, 'invoiceNumber' => $ref, 'amount' => 40, 'expectedRevision' => $data['revision']];
            $this->withHeader('Idempotency-Key', 'link-'.$ref)->postJson($url, $link)->assertCreated();
            $this->postJson($url, $link)->assertOk();
            $payload += ['expectedAmount' => 8, 'expectedRemainingAmount' => 25];
            $this->withHeader('Idempotency-Key', 'return-'.$ref)->postJson("$path/returns", $payload)->assertCreated();
            $this->assertDatabaseHas('supplier_bills', ['id' => $id, 'remaining_amount' => 17, 'paid_amount' => 15, 'credited_amount' => 8]);
        }
        $this->assertEquals(16, $product->fresh()->stock_qty);
        $this->assertDatabaseCount('supplier_bills', 2);
    }

    public function test_delayed_bill_must_match_receipt_and_cannot_be_issued_twice(): void
    {
        [$store,,$path,$line] = $this->purchase(5);
        $receipt = $this->receive($path, $line, 5, 3);
        $url = "$path/receipts/{$receipt['id']}/bill";
        $payload = ['invoiceNumber' => '001', 'amount' => 15, 'expectedRevision' => 3];
        $this->withHeader('Idempotency-Key', 'bill')->postJson($url, ['amount' => 10] + $payload)->assertUnprocessable();
        $this->postJson($url, $payload)->assertCreated()->assertJsonPath('data.receipts.0.bill.remainingAmount', 15);
        $this->postJson($url, $payload)->assertOk();
        $this->withHeader('Idempotency-Key', 'duplicate')->postJson($url, $payload)->assertConflict();
        $this->assertDatabaseCount('supplier_bills', 1);
    }

    public function test_legacy_return_without_a_credit_blocks_further_payments_and_returns(): void
    {
        [$store,$product,$path,$line] = $this->purchase(10);
        $receipt = $this->receive($path, $line, 10, 4, 'H');
        $order = $store->purchaseOrders()->sole();
        $return = $order->returns()->create(['store_id' => $store->id, 'created_by_user_id' => $order->created_by_user_id, 'idempotency_key' => 'legacy', 'request_hash' => str_repeat('a', 64), 'reason' => 'quality', 'returned_at' => now()]);
        $return->items()->create(['product_id' => $product->id, 'purchase_order_item_id' => $line, 'quantity' => 2, 'unit_cost' => 4]);
        $order->items()->update(['returned_quantity' => 2]);
        $product->update(['stock_qty' => 8]);
        $this->withHeader('Idempotency-Key', 'next')->postJson("$path/returns", $this->returnItems($line, $receipt['items'][0]['id'], 8))->assertUnprocessable();
        $this->getJson($path)->assertJsonPath('data.receipts.0.items.0.returnableQuantity', null);
        $bill = $store->supplierBills()->sole();
        $this->getJson('/api/v1/supplier-bills')->assertJsonPath('data.0.needsReview', true);
        $this->postJson("/api/v1/supplier-bills/{$bill->id}/payments", ['method' => 'transfer', 'amount' => 15])->assertUnprocessable();
        $this->assertEquals(8, $product->fresh()->stock_qty);
        $this->assertEquals(40, $bill->fresh()->remaining_amount);
    }

    public function test_a_new_batch_blocks_an_open_estimate_but_not_an_exact_replay_or_deliberately_free_delivery(): void
    {
        [$store, $product, $path, $line, $draft] = $this->purchase(1000);
        $product->update(['cost' => 0]);
        $draft['items'][0]['unitCost'] = 0;
        $other = $this->withHeader('Idempotency-Key', 'repeat')->postJson('/api/v1/purchase-orders', $draft)->assertCreated()->json('data');
        $repeat = '/api/v1/purchase-orders/'.$other['id'];
        $this->postJson("$repeat/send")->assertOk();
        $row = ['itemId' => $other['items'][0]['id'], 'acceptedQuantity' => 1,
            'damagedQuantity' => 0, 'rejectedQuantity' => 0, 'backorderedQuantity' => 0, 'unitCost' => 0];
        $payload = ['items' => [$row], 'expectedRevision' => 2];
        $post = fn (string $key, array $input) => $this->withHeader('Idempotency-Key', $key)->postJson("$repeat/receipts", $input);
        $post('implicit', $payload)->assertUnprocessable()->assertJsonValidationErrors('supplierCost', 'error.fields');
        $free = $payload;
        $free['items'][0]['supplierCostEntered'] = true;
        $post('first', $free)->assertCreated();
        // Model a pre-confirmation receipt so the original markerless request must replay unchanged.
        $order = $store->purchaseOrders()->findOrFail($other['id']);
        $request = Request::create("$repeat/receipts", 'POST', $payload);
        $request->setUserResolver(fn () => User::findOrFail($order->created_by_user_id));
        $order->receipts()->sole()->update(['request_hash' => Posting::hash($request, 'purchase_order.received/'.$order->id, $payload)]);

        $this->receive($path, $line, 1000, 0.01, 'Batch', 6);
        $post('first', $payload)->assertOk();
        $payload['expectedRevision'] = 3;
        $post('unconfirmed', $payload)->assertUnprocessable()->assertJsonValidationErrors('supplierCost', 'error.fields');
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 1001, 'cost_basis_cents' => 400, 'cost_basis_units' => 1000000]);
        $this->getJson($repeat)->assertJsonCount(1, 'data.receipts')->assertJsonPath('data.revision', 3);

        $damage = array_replace($row, ['acceptedQuantity' => 0, 'damagedQuantity' => 1]);
        $post('damaged', ['items' => [$damage], 'expectedRevision' => 3])->assertCreated();
        $this->assertEquals(400, $product->fresh()->cost_basis_cents);
        $payload['expectedRevision'] = 4;
        $confirmed = $payload;
        $confirmed['items'][0]['supplierCostEntered'] = true;
        $post('free', $confirmed)->assertCreated();
        $post('free', $confirmed)->assertOk();
        $post('free', $payload)->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 1002, 'cost' => 0, 'cost_basis_units' => null]);
        $this->getJson($path)->assertJsonPath('data.receipts.0.netAmount', 4);
    }

    public function test_an_exact_receipt_on_another_order_cannot_authorize_free_stock_or_a_stale_zero_draft(): void
    {
        [, $product, $path, $line, $draft] = $this->purchase(1000);
        $product->update(['cost' => 0]);
        $draft['items'][0]['unitCost'] = 0;
        $url = '/api/v1/purchase-orders';
        foreach (['a', 'b', 'saved'] as $key) {
            $order = $this->withHeader('Idempotency-Key', $key)->postJson($url, $draft)->assertCreated()->json('data');
            $paths[$key] = "$url/".$order['id'];
            $lines[$key] = $order['items'][0]['id'];
            if ($key !== 'saved') {
                $this->postJson($paths[$key].'/send')->assertOk();
            }
        }
        $this->receive($path, $line, 1000, 0.01, 'Previous', 6);
        $this->receive($paths['a'], $lines['a'], 1000, 0.01);
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 2000, 'cost' => 0.01, 'cost_basis_units' => null]);
        $input = ['expectedRevision' => 2, 'items' => [['itemId' => $lines['b'], 'acceptedQuantity' => 1000, 'unitCost' => 0,
            'damagedQuantity' => 0, 'rejectedQuantity' => 0, 'backorderedQuantity' => 0]]];
        $post = fn (string $key, array $body) => $this->withHeader('Idempotency-Key', $key)->postJson($paths['b'].'/receipts', $body);
        $post('stale', $input)->assertUnprocessable()->assertJsonValidationErrors('supplierCost', 'error.fields');
        $this->postJson($paths['saved'].'/send')->assertUnprocessable()->assertJsonValidationErrors('supplierCost', 'error.fields');
        $this->withHeader('Idempotency-Key', 'edit')->patchJson($paths['saved'], $draft + ['expectedRevision' => 1])
            ->assertUnprocessable()->assertJsonValidationErrors('supplierCost', 'error.fields');
        $this->getJson($paths['saved'])->assertJsonPath('data.status', 'draft')->assertJsonPath('data.revision', 1);
        $this->getJson($paths['b'])->assertJsonCount(0, 'data.receipts');
        $this->assertEquals(2000, $product->fresh()->stock_qty);
        $input['items'][0]['supplierCostEntered'] = true;
        $post('free', $input)->assertCreated()->assertJsonPath('data.receipts.0.netAmount', 0);
        $post('free', $input)->assertOk();
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 3000, 'cost' => 0]);
        $this->assertDatabaseCount('supplier_bills', 1);
    }

    public function test_partial_receipts_cannot_restore_a_superseded_zero_estimate(): void
    {
        [, $product, $path, $line, $draft] = $this->purchase(1000);
        $product->update(['cost' => 0]);
        $draft['items'][0]['quantity'] = 2000;
        $draft['items'][0]['unitCost'] = 0;
        $order = $this->withHeader('Idempotency-Key', 'partial')->postJson('/api/v1/purchase-orders', $draft)->assertCreated()->json('data');
        $repeat = '/api/v1/purchase-orders/'.$order['id'];
        $this->postJson("$repeat/send")->assertOk();
        $this->receive($path, $line, 1000, 0.01, 'Previous', 6);
        $id = $order['items'][0]['id'];
        $this->receive($repeat, $id, 1000, 0.01);
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 2000, 'cost' => 0.01, 'cost_basis_units' => null]);

        $input = ['expectedRevision' => 3, 'items' => [['itemId' => $id, 'acceptedQuantity' => 1000, 'unitCost' => 0,
            'damagedQuantity' => 0, 'rejectedQuantity' => 0, 'backorderedQuantity' => 0]]];
        $this->withHeader('Idempotency-Key', 'implicit')->postJson("$repeat/receipts", $input)
            ->assertUnprocessable()->assertJsonValidationErrors('supplierCost', 'error.fields');
        $this->getJson($repeat)->assertJsonCount(1, 'data.receipts')->assertJsonPath('data.revision', 3);
        $this->assertEquals(2000, $product->fresh()->stock_qty);
        $input['items'][0]['supplierCostEntered'] = true;
        $receipts = $this->withHeader('Idempotency-Key', 'free')->postJson("$repeat/receipts", $input)->assertCreated()
            ->assertJsonPath('data.status', 'received')->json('data.receipts');
        $this->assertEqualsCanonicalizing([10, 0], array_column($receipts, 'netAmount'));
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 3000, 'cost' => 0]);
    }

    public function test_stale_draft_creation_update_and_send_require_review_but_replays_still_work(): void
    {
        [, $product, $path, $line, $draft] = $this->purchase(1000);
        $product->update(['cost' => 0]);
        $draft['items'][0]['unitCost'] = 0;
        $url = '/api/v1/purchase-orders';
        $order = $this->withHeader('Idempotency-Key', 'old')->postJson($url, $draft)->assertCreated()->json('data');
        $repeat = "$url/".$order['id'];
        $this->receive($path, $line, 1000, 0.01, 'Previous', 6);
        $this->withHeader('Idempotency-Key', 'old')->postJson($url, $draft)->assertOk()->assertJsonPath('data.id', $order['id']);
        $this->withHeader('Idempotency-Key', 'stale')->postJson($url, $draft)->assertUnprocessable()->assertJsonValidationErrors('supplierCost', 'error.fields');
        $this->withHeader('Idempotency-Key', 'edit')->patchJson($repeat, $draft + ['expectedRevision' => 1])
            ->assertUnprocessable()->assertJsonValidationErrors('supplierCost', 'error.fields');
        $this->postJson("$repeat/send", ['expectedRevision' => 1])->assertUnprocessable()->assertJsonValidationErrors('supplierCost', 'error.fields');
        $this->assertDatabaseCount('purchase_orders', 2);
        $this->getJson($repeat)->assertJsonPath('data.revision', 1)->assertJsonPath('data.status', 'draft');

        $draft['items'][0]['supplierCostEntered'] = true;
        $updated = $this->withHeader('Idempotency-Key', 'review')->patchJson($repeat, $draft + ['expectedRevision' => 1])
            ->assertOk()->assertJsonPath('data.revision', 2)->json('data');
        $this->postJson("$repeat/send", ['expectedRevision' => 2, 'reviewedItemIds' => [$order['items'][0]['id']]])
            ->assertUnprocessable()->assertJsonValidationErrors('supplierCost', 'error.fields');
        $this->postJson("$repeat/send", ['expectedRevision' => 2, 'reviewedItemIds' => [$updated['items'][0]['id']]])
            ->assertOk()->assertJsonPath('data.status', 'sent');
        $this->postJson("$repeat/send", ['expectedRevision' => 2])->assertOk()->assertJsonPath('data.revision', 3);
        $this->assertEquals(400, $product->fresh()->cost_basis_cents);
    }

    public static function repeatPurchases(): iterable
    {
        yield 'zero estimate without bill' => [0.01, 6, 4, 0, false];
        yield 'zero estimate on mixed bill' => [0.01, 6, 4, 0, true];
        yield 'rounded up estimate on mixed bill' => [1, 4, 996, 1, true];
    }

    #[DataProvider('repeatPurchases')]
    public function test_repeat_delivery_keeps_the_actual_batch_cost_in_the_next_sale(
        float $quote, int $discount, int $net, int $estimate, bool $bill
    ): void {
        $this->freezeTime();
        [, $product, $path, $line, $draft] = $this->purchase(1000);
        $product->update(['cost' => $estimate]);
        $draft['items'][0]['unitCost'] = $estimate;
        if ($bill) {
            // Equal accepted gross amounts split the discount in half.
            $other = $product->replicate()->fill(['name' => 'Other']);
            $other->save();
            $draft['items'][] = ['productId' => $other->id, 'quantity' => 1, 'unitCost' => 1000 * $quote];
        }
        $order = $this->withHeader('Idempotency-Key', 'repeat')->postJson('/api/v1/purchase-orders', $draft)->assertCreated()->json('data');
        $repeat = '/api/v1/purchase-orders/'.$order['id'];
        $this->postJson("$repeat/send")->assertOk();
        $this->receive($path, $line, 1000, $quote, 'Previous', $discount);
        $input = ['createBill' => $bill, 'supplierInvoiceNumber' => $bill ? 'Mixed' : null, 'expectedRevision' => 2];
        foreach ($order['items'] as $item) {
            $input['items'][] = ['itemId' => $item['id'], 'unitCost' => $item['estimatedUnitCost'], 'acceptedQuantity' => $item['orderedQuantity'],
                'rejectedQuantity' => 0, 'damagedQuantity' => 0, 'backorderedQuantity' => 0];
        }
        $this->withHeader('Idempotency-Key', 'estimate')->postJson("$repeat/receipts", $input)
            ->assertUnprocessable()->assertJsonValidationErrors('supplierCost', 'error.fields');
        $this->getJson($repeat)->assertJsonCount(0, 'data.receipts');
        $this->assertEquals(1000, $product->fresh()->stock_qty);
        $input['items'][0]['unitCost'] = $quote;
        $input['items'][0]['supplierCostEntered'] = true;
        // The next sale must use the replacement batch, even with the same rounded unit cost.
        $replacement = $net - 1;
        $input['discountAmount'] = ($bill ? 2 : 1) * ($discount + 1);
        $this->withHeader('Idempotency-Key', 'quoted')->postJson("$repeat/receipts", $input)->assertCreated()
            ->assertJsonPath('data.receipts.0.netAmount', $bill ? 2 * $replacement : $replacement)
            ->assertJsonPath('data.receipts.0.bill.totalAmount', $bill ? 2 * $replacement : null);
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 2000, 'cost_basis_cents' => $replacement * 100, 'cost_basis_units' => 1000000]);

        $session = $this->withHeader('Idempotency-Key', 'drawer')->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])
            ->assertCreated()->json('data.id');
        $this->withHeader('Idempotency-Key', 'sale')->postJson('/api/v1/orders', [
            'cashSessionId' => $session, 'items' => [['productId' => $product->id, 'quantity' => 1000]],
            'payments' => [['method' => 'cash', 'amount' => 8000, 'tenderedAmount' => 8000]],
        ])->assertCreated();
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.estimatedProfit', 8000 - $replacement);
        $this->getJson('/api/v1/reports/range')->assertOk()->assertJsonPath('data.products.0.margin', 8000 - $replacement);
        $this->getJson($path)->assertJsonPath('data.receipts.0.netAmount', $net);
    }

    public static function discountedBatches(): iterable
    {
        // POS_TEST_INDIVIDUAL_SALES=1 adds 2,000 real one-unit checkouts to the two bulk sales.
        foreach (getenv('POS_TEST_INDIVIDUAL_SALES') === '1' ? [1000, 1] : [1000] as $quantity) {
            yield "996 net, $quantity per sale" => [$quantity, 1, 4, 996, 1.20, 204];
            yield "4 net, $quantity per sale" => [$quantity, 0.01, 6, 4, 0.01, 6];
        }
    }

    #[DataProvider('discountedBatches')]
    public function test_thousand_unit_batch_keeps_its_net_cost_through_checkout_and_reports(
        int $quantity, float $unitCost, int $discount, int $net, float $price, int $margin
    ): void {
        $this->travelTo(CarbonImmutable::parse('2026-12-15 10:00:00', 'Asia/Hebron')->utc());
        [, $product, $path, $line] = $this->purchase(1000);
        $product->update(['price' => $price]);
        $receipt = $this->receive($path, $line, 1000, $unitCost, 'Batch', $discount);
        $this->assertEquals($net, $receipt['netAmount']);
        $this->assertEquals($net, $receipt['bill']['totalAmount']);
        $session = $this->withHeader('Idempotency-Key', 'open')->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])
            ->assertCreated()->json('data.id');
        $count = intdiv(1000, $quantity);
        $amount = $quantity * $price;
        for ($i = 0; $i < $count; $i++) {
            // Spread requests over the trading day within the normal API rate limit.
            if ($i > 0 && $i % 100 === 0) {
                $this->travel(1)->minute();
            }
            $this->withHeader('Idempotency-Key', "sale-$i")->postJson('/api/v1/orders', [
                'cashSessionId' => $session, 'items' => [['productId' => $product->id, 'quantity' => $quantity]],
                'payments' => [['method' => 'cash', 'amount' => $amount, 'tenderedAmount' => $amount]],
            ])->assertCreated();
        }

        $basis = ['product_id' => $product->id, 'cost_basis_cents' => $net * 100, 'cost_basis_units' => 1_000_000];
        $this->assertSame($count, OrderItem::where($basis)->where('quantity', $quantity)->count());
        $this->assertSame($count, StockMovement::where($basis)->where('reason', 'sale')->where('delta', -$quantity)->count());
        $this->assertEquals(0, $product->fresh()->stock_qty);
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.estimatedProfit', $margin);
        $this->getJson('/api/v1/reports/range')->assertOk()
            ->assertJsonPath('data.summary.orderCount', $count)->assertJsonPath('data.summary.costKnownLines', $count)
            ->assertJsonPath('data.summary.netSales', $net + $margin)->assertJsonPath('data.summary.grossMargin', $margin)
            ->assertJsonPath('data.products.0.margin', $margin)->assertJsonPath('data.categories.0.margin', $margin);
        $this->assertStringContainsString("estimatedProfit,$margin.00", $this->getJson('/api/v1/reports/range.csv')->assertOk()->json('data.content'));
    }

    public function test_ten_shekel_thirds_refund_exactly_and_only_restocked_weight_recovers_cost(): void
    {
        $this->freezeTime();
        [, $product, $path, $line] = $this->purchase(3.75, 'kg');
        $product->update(['price' => 3.20]);
        $this->receive($path, $line, 3.75, 1, 'Weighed', 2.75);
        $session = $this->withHeader('Idempotency-Key', 'open')->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])
            ->assertCreated()->json('data.id');
        $sale = $this->withHeader('Idempotency-Key', 'sale')->postJson('/api/v1/orders', [
            'cashSessionId' => $session, 'items' => [['productId' => $product->id, 'quantity' => 3.75]],
            'orderDiscount' => ['type' => 'fixed', 'value' => 2, 'reasonCode' => 'promotion'],
            'payments' => [['method' => 'cash', 'amount' => 10, 'tenderedAmount' => 10]],
        ])->assertCreated()->assertJsonPath('data.total', 10)->json('data');

        // The 3.75 kg cost ₪1 in total. The damaged third remains a cost even after a full refund.
        $returns = [
            ['damaged', 333, 0, 5.67],
            ['restock', 334, 1.25, 2.66],
            ['restock', 333, 2.50, -0.33],
        ];
        foreach ($returns as $index => [$disposition, $cents, $stock, $profit]) {
            $input = [
                'originalOrderId' => $sale['id'], 'cashSessionId' => $session,
                'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1.25, 'disposition' => $disposition]],
                'refundMethod' => 'cash', 'reasonCode' => $disposition === 'damaged' ? 'damaged' : 'changed_mind', 'mode' => 'refund',
            ];
            $quote = $this->postJson('/api/v1/orders/refunds/quote', $input)->assertOk()
                ->assertJsonPath('data.amountCents', $cents)->json('data.quoteId');
            $refund = $this->withHeader('Idempotency-Key', "third-$index")
                ->postJson('/api/v1/orders/refunds', $input + ['quoteId' => $quote])->assertCreated()
                ->assertJsonPath('data.total', -$cents / 100)->assertJsonPath('data.payments.0.amount', -$cents / 100)->json('data.id');
            $this->assertDatabaseHas('order_items', ['order_id' => $refund, 'return_disposition' => $disposition,
                'quantity' => -1.25, 'cost_basis_cents' => 100, 'cost_basis_units' => 3750]);
            $this->assertEquals($stock, $product->fresh()->stock_qty);
            $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.estimatedProfit', $profit);
        }
        $this->postJson('/api/v1/orders/refunds/quote', $input)->assertUnprocessable();
        $this->assertDatabaseHas('orders', ['id' => $sale['id'], 'status' => 'refunded', 'refunded_amount' => 10]);
        $this->getJson("/api/v1/products/{$product->id}/stock-balance")->assertOk()
            ->assertJsonPath('data.returnedDamaged', 1.25)->assertJsonPath('data.changes.return', 2.5);
        $this->getJson('/api/v1/reports/range')->assertOk()->assertJsonPath('data.summary.cashReturned', 10)
            ->assertJsonPath('data.summary.netSales', 0)->assertJsonPath('data.summary.grossMargin', -0.33)
            ->assertJsonPath('data.products.0.margin', -0.33)->assertJsonPath('data.categories.0.margin', -0.33);
    }

    public function test_discounted_receipt_cost_survives_split_sales_repricing_and_partial_restock(): void
    {
        [$store, $product, $path, $line] = $this->purchase(4);
        $receipt = $this->receive($path, $line, 3, 1, 'Discount', 2);
        $this->assertEquals(1, $receipt['items'][0]['netAmount']);
        $this->assertDatabaseHas('stock_movements', ['product_id' => $product->id, 'reason' => 'purchase_receipt',
            'unit_cost_snapshot' => 0.33, 'cost_basis_cents' => 100, 'cost_basis_units' => 3000]);
        $this->patchJson("/api/v1/products/{$product->id}", ['name' => 'Coffee beans', 'cost' => 0.33])
            ->assertOk()->assertJsonPath('data.costBasis.amount', 1)->assertJsonPath('data.costBasis.quantity', 3);
        $this->getJson('/api/v1/products?till=1')->assertOk()->assertJsonMissingPath('data.0.costBasis');
        $this->assertEquals(1, $receipt['bill']['totalAmount']);
        $this->assertEquals(3, $product->fresh()->stock_qty);
        $session = $this->withHeader('Idempotency-Key', 'open')->postJson('/api/v1/cash-sessions', ['openingFloat' => 20])
            ->assertCreated()->json('data.id');
        foreach ([1, 2] as $quantity) {
            $input = ['cashSessionId' => $session, 'items' => [['productId' => $product->id, 'quantity' => $quantity]],
                'payments' => [['method' => 'cash', 'amount' => 8 * $quantity, 'tenderedAmount' => 8 * $quantity]]];
            $sale = $this->withHeader('Idempotency-Key', "sell-$quantity")->postJson('/api/v1/orders', $input)->assertCreated()->json('data');
            $this->postJson('/api/v1/orders', $input)->assertOk()->assertJsonPath('data.id', $sale['id']);
        }
        $this->assertEquals(0, $product->fresh()->stock_qty);
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.estimatedProfit', 23);
        $this->receive($path, $line, 1, 7, 'Later');
        $this->getJson('/api/v1/reports/range')->assertOk()->assertJsonPath('data.summary.grossMargin', 23)
            ->assertJsonPath('data.products.0.margin', 23)->assertJsonPath('data.categories.0.margin', 23);
        $this->assertStringContainsString('estimatedProfit,23.00', $this->getJson('/api/v1/reports/range.csv')->assertOk()->json('data.content'));
        $this->withHeader('Idempotency-Key', 'return')->postJson('/api/v1/orders/refunds', $this->quotedRefund([
            'originalOrderId' => $sale['id'], 'cashSessionId' => $session,
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']],
            'refundMethod' => 'cash', 'reasonCode' => 'changed_mind', 'mode' => 'refund',
        ]))->assertCreated();
        $this->assertEquals(2, $product->fresh()->stock_qty);
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.estimatedProfit', 15.33);
        $this->assertEquals(7, $product->fresh()->cost);
        $this->assertNull($product->fresh()->cost_basis_units);
        $this->assertDatabaseHas('stock_movements', ['product_id' => $product->id, 'reason' => 'return',
            'cost_basis_cents' => 100, 'cost_basis_units' => 3000]);
        $this->assertDatabaseHas('order_items', ['order_id' => $sale['id'], 'cost_basis_cents' => 100, 'cost_basis_units' => 3000]);

        Auth::forgetGuards();
        [, $other] = $this->merchant('other');
        Auth::forgetGuards();
        $this->withToken($other)->getJson($path)->assertNotFound();
        $this->getJson('/api/v1/reports/range')->assertOk()->assertJsonPath('data.summary.estimatedProfit', 0)
            ->assertJsonCount(0, 'data.products');
    }

    public function test_mixed_costs_round_once_at_a_half_cent_and_reverse_on_the_void_day(): void
    {
        $start = CarbonImmutable::parse('2026-12-15 23:55:00', 'Asia/Hebron')->utc();
        $this->travelTo($start);
        [, $product, $path, $line] = $this->purchase(10);
        $session = $this->withHeader('Idempotency-Key', 'open')->postJson('/api/v1/cash-sessions', ['openingFloat' => 50])
            ->assertCreated()->json('data.id');
        $sales = [];
        // One third of a cent plus one sixth of a cent and an ordinary 50-cent snapshot.
        foreach ([[3, 0.01, 0.02], [6, 0.01, 0.05], [1, 0.50, 0]] as [$count, $price, $discount]) {
            $this->receive($path, $line, $count, $price, "Bill-$count", $discount);
            $sales[] = $this->withHeader('Idempotency-Key', "sell-$count")->postJson('/api/v1/orders', [
                'cashSessionId' => $session, 'items' => [['productId' => $product->id, 'quantity' => 1]],
                'payments' => [['method' => 'cash', 'amount' => 8, 'tenderedAmount' => 8]],
            ])->assertCreated()->json('data.id');
        }
        $this->withHeader('Idempotency-Key', 'expense')->postJson('/api/v1/expenses', [
            'category' => 'Delivery', 'amount' => 0.5, 'paymentMethod' => 'card', 'reference' => 'CARD1',
        ])->assertCreated();
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.estimatedProfit', 22.99);
        $this->travelTo($start->addMinutes(10));
        foreach ($sales as $id) {
            $this->withHeader('Idempotency-Key', "void-$id")->postJson("/api/v1/orders/$id/void", ['reason' => 'Wrong ticket'])->assertOk();
        }
        $this->getJson('/api/v1/reports/range?from=2026-12-16&to=2026-12-16')->assertOk()
            ->assertJsonPath('data.summary.estimatedProfit', -23.49)->assertJsonPath('data.products.0.margin', -23.49)
            ->assertJsonPath('data.comparison.summary.estimatedProfit', 22.99);
        $this->getJson('/api/v1/reports/range?from=2026-12-15&to=2026-12-16')->assertOk()
            ->assertJsonPath('data.summary.grossMargin', 0)->assertJsonPath('data.summary.estimatedProfit', -0.5);
        $this->assertEquals(10, $product->fresh()->stock_qty);
    }

    public function test_fractional_receipts_use_net_over_accepted_weight_only_after_a_discount(): void
    {
        [, $product, $path, $line] = $this->purchase(0.25, 'kg');
        $this->receive($path, $line, 0.125, 1.01, 'Plain');
        $this->assertEquals(1.01, $product->fresh()->cost);
        $discounted = $this->receive($path, $line, 0.125, 1.01, 'Reduced', 0.01);
        $this->assertEquals(0.12, $discounted['netAmount']);
        $this->assertEquals(0.96, $product->fresh()->cost);
        $this->assertNull($product->fresh()->cost_basis_units);
    }

    public function test_subcent_cost_keeps_the_half_cent_and_manual_edits_do_not_reprice_history(): void
    {
        [$store, $product, $path, $line] = $this->purchase(6);
        $receipt = $this->receive($path, $line, 6, 0.01, 'Small', 0.05);
        $this->getJson('/api/v1/products')->assertOk()->assertJsonPath('data.0.cost', 0)
            ->assertJsonPath('data.0.costBasis.amount', 0.01)->assertJsonPath('data.0.costBasis.quantity', 6);
        $this->withHeader('Idempotency-Key', 'source')->postJson("$path/returns",
            $this->returnItems($line, $receipt['items'][0]['id'], 1) + ['expectedAmount' => 0, 'expectedRemainingAmount' => 0.01])
            ->assertCreated()->assertJsonPath('data.returns.0.items.0.amount', 0);
        $this->assertDatabaseHas('stock_movements', ['product_id' => $product->id, 'reason' => 'supplier_return',
            'cost_basis_cents' => 1, 'cost_basis_units' => 6000]);
        $session = $this->withHeader('Idempotency-Key', 'open')->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])
            ->assertCreated()->json('data.id');
        $sale = $this->withHeader('Idempotency-Key', 'sale')->postJson('/api/v1/orders', [
            'cashSessionId' => $session, 'items' => [['productId' => $product->id, 'quantity' => 3]],
            'payments' => [['method' => 'cash', 'amount' => 24, 'tenderedAmount' => 24]],
        ])->assertCreated()->json('data.id');
        $this->patchJson("/api/v1/products/{$product->id}", [
            'cost' => 5, 'expectedCost' => ['amountCents' => 1, 'quantityUnits' => 6000],
        ])->assertOk()->assertJsonMissingPath('data.costBasis');
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.estimatedProfit', 23.99);
        $history = $store->orders()->findOrFail($sale)->items();
        $history->update(['cost_basis_units' => null]);
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.estimatedProfit', null);
        // A legacy sale has only its original two-decimal snapshot. Never reconstruct one from the catalog.
        $history->update(['cost_basis_cents' => null, 'unit_cost_snapshot' => 0.33]);
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.estimatedProfit', 23.01);
    }

    public function test_catalog_import_rechecks_the_exact_cost_when_a_later_delivery_rounds_to_the_same_price(): void
    {
        [$store, $product, $path, $line] = $this->purchase(12);
        $category = $store->categories()->create(['name' => 'Food', 'active' => true]);
        $product->update(['category_id' => $category->id, 'sku' => 'COFFEE']);
        $this->receive($path, $line, 3, 1, 'First', 2);
        $url = '/api/v1/products/import';
        $input = ['policy' => 'update', 'rows' => [
            ['sku' => 'COFFEE', 'name' => 'Coffee', 'category' => 'Food', 'price' => '8.00', 'cost' => '2.00'],
        ]];
        $first = $this->withHeader('Idempotency-Key', 'import')->postJson("$url/preview", $input)->assertOk()
            ->assertJsonPath('data.summary.update', 1)->assertJsonPath('data.rows.0.previous.cost', 0.33)->json('data');

        $this->receive($path, $line, 9, 1, 'Second', 5.99);
        $this->withHeader('Idempotency-Key', 'import')->postJson("$url/apply", $input + ['previewId' => $first['previewId']])
            ->assertUnprocessable()->assertJsonValidationErrors('previewId', 'error.fields');
        $this->assertDatabaseCount('catalog_import_batches', 0);
        $this->assertDatabaseHas('products', ['id' => $product->id, 'cost' => 0.33, 'cost_basis_cents' => 301, 'cost_basis_units' => 9000]);

        $this->assertSame(['amount' => 1, 'quantity' => 3], $first['rows'][0]['previous']['costBasis']);
        $fresh = $this->postJson("$url/preview", $input)->assertOk()->assertJsonPath('data.rows.0.previous.cost', 0.33)
            ->assertJsonPath('data.rows.0.previous.costBasis.amount', 3.01)->assertJsonPath('data.rows.0.previous.costBasis.quantity', 9)
            ->json('data.previewId');
        $this->assertNotSame($first['previewId'], $fresh);
        $apply = $input + ['previewId' => $fresh];
        $this->postJson("$url/apply", $apply)->assertOk()->assertJsonPath('data.products.0.cost', 2)
            ->assertJsonMissingPath('data.products.0.costBasis')->assertJsonPath('data.products.0.stockQty', 12);
        $this->postJson("$url/apply", $apply)->assertOk();
        $this->assertDatabaseCount('catalog_import_batches', 1);
        $this->assertDatabaseCount('stock_movements', 2);
        $this->assertDatabaseHas('products', ['id' => $product->id, 'cost' => 2, 'cost_basis_cents' => null, 'cost_basis_units' => null]);
    }

    public function test_single_product_cost_checks_the_exact_shipment_and_preserves_unrelated_edits(): void
    {
        [, $product, $path, $line] = $this->purchase(12);
        $url = "/api/v1/products/{$product->id}";
        $this->receive($path, $line, 3, 1, 'First', 2);
        $first = ['amountCents' => 100, 'quantityUnits' => 3000];
        $this->receive($path, $line, 9, 1, 'Second', 5.99);
        $edit = ['cost' => 5, 'name' => 'Tea', 'modifierGroupIds' => []];
        foreach ([['expectedCost' => $first], ['expectedCost' => 33], ['expectedCost' => null], [],
            ['expectedCost' => ['amountCents' => 301, 'quantityUnits' => 9000, 'extra' => true]]] as $preview) {
            $this->patchJson($url, $edit + $preview)->assertUnprocessable()->assertJsonValidationErrors('expectedCost', 'error.fields');
        }
        $this->assertDatabaseHas('products', ['id' => $product->id, 'name' => 'Coffee', 'cost' => 0.33,
            'cost_basis_cents' => 301, 'cost_basis_units' => 9000]);
        $this->patchJson($url, ['price' => 9])->assertOk()->assertJsonPath('data.costBasis.amount', 3.01);
        $this->patchJson($url, ['cost' => 0.33, 'name' => 'Beans'])->assertOk()->assertJsonPath('data.costBasis.quantity', 9);

        $fresh = $edit + ['expectedCost' => ['amountCents' => 301, 'quantityUnits' => 9000]];
        $this->patchJson($url, $fresh)->assertOk()->assertJsonPath('data.cost', 5)->assertJsonMissingPath('data.costBasis');
        $this->patchJson($url, $fresh)->assertOk()->assertJsonPath('data.cost', 5);
        $this->patchJson($url, ['name' => 'Restored'])->assertOk();
        $this->patchJson($url, $fresh)->assertUnprocessable()->assertJsonValidationErrors('expectedCost', 'error.fields');
        $this->assertDatabaseHas('products', ['id' => $product->id, 'name' => 'Restored', 'cost' => 5,
            'cost_basis_cents' => null, 'cost_basis_units' => null]);
    }

    public function test_single_product_cost_checks_ordinary_cents_and_distinguishes_missing_from_zero(): void
    {
        [, $product, $path, $line] = $this->purchase(1);
        $url = "/api/v1/products/{$product->id}";
        $this->receive($path, $line, 1, 3.01);
        foreach ([[], ['expectedCost' => 300], ['expectedCost' => '301'], ['expectedCost' => null]] as $preview) {
            $this->patchJson($url, ['cost' => null] + $preview)->assertUnprocessable()->assertJsonValidationErrors('expectedCost', 'error.fields');
        }
        $clear = ['cost' => null, 'expectedCost' => 301];
        $this->patchJson($url, $clear)->assertOk()->assertJsonPath('data.cost', null);
        $this->patchJson($url, $clear)->assertOk()->assertJsonPath('data.cost', null);
        $this->patchJson($url, ['cost' => 4])->assertUnprocessable();
        $this->patchJson($url, ['cost' => 4, 'expectedCost' => 0])->assertUnprocessable();
        $this->patchJson($url, ['cost' => 0, 'expectedCost' => null])->assertOk()->assertJsonPath('data.cost', 0);
        $this->patchJson($url, $clear)->assertUnprocessable();
        $this->patchJson($url, ['cost' => 4, 'expectedCost' => null])->assertUnprocessable();
        $this->patchJson($url, ['cost' => 4, 'expectedCost' => 0])->assertOk()->assertJsonPath('data.cost', 4);
    }

    public function test_bulk_cost_uses_the_exact_receipt_basis_once_and_rejects_an_equally_rounded_stale_preview(): void
    {
        [, $product, $path, $line] = $this->purchase(12);
        $this->receive($path, $line, 3, 1, 'First', 2);
        $url = '/api/v1/products/bulk';
        $input = ['productIds' => [$product->id], 'operation' => 'adjust_cost_percent', 'value' => 100,
            'expectedValues' => [$product->id => ['amountCents' => 100, 'quantityUnits' => 3000]]];
        $this->withHeader('Idempotency-Key', 'double')->patchJson($url, $input)->assertOk()
            ->assertJsonPath('data.0.cost', 0.67)->assertJsonMissingPath('data.0.costBasis');
        $this->patchJson($url, $input)->assertOk()->assertJsonPath('data.0.cost', 0.67);
        $this->patchJson($url, ['value' => 50] + $input)->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');

        $this->receive($path, $line, 9, 1, 'Second', 5.99);
        $this->assertEquals(0.33, $product->fresh()->cost);
        foreach (['adjust_cost_percent', 'set_cost'] as $operation) {
            $this->withHeader('Idempotency-Key', "stale-$operation")->patchJson($url, ['operation' => $operation] + $input)
                ->assertUnprocessable()->assertJsonValidationErrors('expectedValues', 'error.fields');
        }
        $this->withHeader('Idempotency-Key', 'double')->patchJson($url, $input)->assertOk()
            ->assertJsonPath('data.0.costBasis.amount', 3.01)->assertJsonPath('data.0.costBasis.quantity', 9);
        $this->assertSame(1, BusinessAuditLog::where('action', 'catalog.products_bulk_updated')->count());
        $this->withHeader('Idempotency-Key', 'manual')->patchJson($url, [
            'operation' => 'set_cost', 'value' => 0.33, 'productIds' => [$product->id],
            'expectedValues' => [$product->id => ['amountCents' => 301, 'quantityUnits' => 9000]],
        ])->assertOk()->assertJsonPath('data.0.cost', 0.33)->assertJsonMissingPath('data.0.costBasis');
    }

    public function test_bulk_cost_requires_a_matching_basis_and_keeps_a_zero_percent_no_op(): void
    {
        [, $product, $path, $line] = $this->purchase(3);
        $this->receive($path, $line, 3, 1, 'Basis', 2);
        $url = '/api/v1/products/bulk';
        $input = ['productIds' => [$product->id], 'operation' => 'adjust_cost_percent', 'value' => 100];
        foreach ([[$product->id => 33], null, [$product->id => ['amountCents' => 100, 'quantityUnits' => 3001]]] as $i => $expected) {
            $body = $expected === null ? $input : $input + ['expectedValues' => $expected];
            $this->withHeader('Idempotency-Key', "stale-$i")->patchJson($url, $body)
                ->assertUnprocessable()->assertJsonValidationErrors('expectedValues', 'error.fields');
        }
        $input['expectedValues'] = [$product->id => ['quantityUnits' => 3000, 'amountCents' => 100]];
        $this->withHeader('Idempotency-Key', 'keep')->patchJson($url, ['value' => 0] + $input)
            ->assertOk()->assertJsonPath('data.0.costBasis.amount', 1);
        $this->withHeader('Idempotency-Key', 'tiny')->patchJson($url, ['value' => 0.01] + $input)
            ->assertOk()->assertJsonPath('data.0.cost', 0.33)->assertJsonMissingPath('data.0.costBasis');
        $this->withHeader('Idempotency-Key', 'now-ordinary')->patchJson($url, $input)
            ->assertUnprocessable()->assertJsonValidationErrors('expectedValues', 'error.fields');
        $this->withHeader('Idempotency-Key', 'legacy')->patchJson($url, ['expectedValues' => [$product->id => 33]] + $input)
            ->assertOk()->assertJsonPath('data.0.cost', 0.66);
    }

    public function test_bulk_cost_removes_subcent_basis_when_reduced_to_zero_before_checkout(): void
    {
        [, $product, $path, $line] = $this->purchase(6);
        $this->receive($path, $line, 6, 0.01, 'Small', 0.05);
        $this->withHeader('Idempotency-Key', 'free')->patchJson('/api/v1/products/bulk', [
            'productIds' => [$product->id], 'operation' => 'adjust_cost_percent', 'value' => -100,
            'expectedValues' => [$product->id => ['amountCents' => 1, 'quantityUnits' => 6000]],
        ])->assertOk()->assertJsonPath('data.0.cost', 0)->assertJsonMissingPath('data.0.costBasis');
        $session = $this->withHeader('Idempotency-Key', 'open')->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])
            ->assertCreated()->json('data.id');
        $this->withHeader('Idempotency-Key', 'sale')->postJson('/api/v1/orders', [
            'cashSessionId' => $session, 'items' => [['productId' => $product->id, 'quantity' => 6]],
            'payments' => [['method' => 'cash', 'amount' => 48, 'tenderedAmount' => 48]],
        ])->assertCreated();
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.estimatedProfit', 48);
    }

    public function test_bulk_cost_handles_large_quantities_and_rejects_out_of_range_results_atomically(): void
    {
        [, $product, $path, $line] = $this->purchase(2);
        $this->receive($path, $line, 2, 1, 'Two', 0.01);
        $large = $product->fresh()->replicate();
        $large->forceFill(['name' => 'Large', 'unit' => 'kg', 'cost' => 10, 'cost_basis_cents' => 999999999998, 'cost_basis_units' => 999999999999])->save();
        $url = '/api/v1/products/bulk';
        $this->withHeader('Idempotency-Key', 'large')->patchJson($url, [
            'productIds' => [$large->id], 'operation' => 'adjust_cost_percent', 'value' => 10000,
            'expectedValues' => [$large->id => ['amountCents' => 999999999998, 'quantityUnits' => 999999999999]],
        ])->assertOk()->assertJsonPath('data.0.cost', 1010)->assertJsonMissingPath('data.0.costBasis');
        $large->forceFill(['cost' => 5000000000, 'cost_basis_cents' => 999999999999, 'cost_basis_units' => 2000])->save();
        $this->withHeader('Idempotency-Key', 'overflow')->patchJson($url, [
            'productIds' => [$product->id, $large->id], 'operation' => 'adjust_cost_percent', 'value' => 10000,
            'expectedValues' => [$product->id => ['amountCents' => 199, 'quantityUnits' => 2000],
                $large->id => ['amountCents' => 999999999999, 'quantityUnits' => 2000]],
        ])->assertUnprocessable()->assertJsonValidationErrors('value', 'error.fields');
        $this->assertEquals(199, $product->fresh()->cost_basis_cents);
        $this->assertEquals(999999999999, $large->fresh()->cost_basis_cents);

        Auth::forgetGuards();
        [, $other] = $this->merchant('other');
        Auth::forgetGuards();
        $this->withToken($other)->withHeader('Idempotency-Key', 'foreign')->patchJson($url, [
            'productIds' => [$product->id], 'operation' => 'adjust_cost_percent', 'value' => 10,
            'expectedValues' => [$product->id => ['amountCents' => 199, 'quantityUnits' => 2000]],
        ])->assertUnprocessable()->assertJsonValidationErrors('productIds', 'error.fields');
        $this->assertEquals(199, $product->fresh()->cost_basis_cents);
    }

    private function purchase(float $quantity, string $unit = 'piece', bool $send = true): array
    {
        [$store,$token] = $this->merchant();
        $supplier = Supplier::create(['store_id' => $store->id, 'name' => 'Supplier']);
        $product = Product::create(['store_id' => $store->id, 'name' => 'Coffee', 'name_ar' => 'قهوة', 'price' => 8, 'cost' => 3, 'active' => true, 'track_stock' => true, 'stock_qty' => 0, 'low_stock_threshold' => 0, 'unit' => $unit, 'product_type' => 'retail_item']);
        $draft = ['supplierId' => $supplier->id, 'items' => [['productId' => $product->id, 'quantity' => $quantity, 'unitCost' => 3]]];
        $order = $this->withToken($token)->withHeader('Idempotency-Key', 'draft')->postJson('/api/v1/purchase-orders', $draft)->assertCreated()->json('data');
        $path = '/api/v1/purchase-orders/'.$order['id'];
        if ($send) {
            $this->postJson("$path/send")->assertOk();
        }

        return [$store, $product, $path, $order['items'][0]['id'], $draft];
    }

    private function receive(string $path, string $line, float $qty, float $cost, ?string $invoice = null, float $discount = 0): array
    {
        $payload = ['supplierInvoiceNumber' => $invoice, 'createBill' => $invoice !== null, 'discountAmount' => $discount, 'items' => [[
            'itemId' => $line, 'acceptedQuantity' => $qty, 'damagedQuantity' => 0, 'rejectedQuantity' => 0, 'backorderedQuantity' => 0, 'unitCost' => $cost,
        ]]];
        $response = $this->withHeader('Idempotency-Key', 'receive-'.$invoice)->postJson("$path/receipts", $payload)->assertCreated()->json('data.receipts');

        return end($response);
    }

    private function returnItems(string $line, ?string $source, float $qty): array
    {
        return ['reason' => 'Quality', 'items' => [['itemId' => $line, 'receiptItemId' => $source, 'quantity' => $qty]]];
    }

    private function merchant(string $suffix = 'main'): array
    {
        $tenant = Tenant::create(['company_code' => "po-$suffix", 'name' => 'Shop', 'owner_name' => 'Owner', 'owner_email' => "$suffix@po.test", 'plan' => 'trial', 'status' => 'active']);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => 'Store', 'currency' => 'ILS']);
        $user = User::create(['tenant_id' => $tenant->id, 'name' => 'Owner', 'username' => 'owner', 'password' => 'password123', 'active' => true]);
        $user->stores()->attach($store->id, ['role' => 'owner']);
        $token = $this->postJson('/api/v1/auth/login', ['companyCode' => $tenant->company_code, 'username' => 'owner', 'password' => 'password123'])->json('data.token');

        return [$store, $token];
    }
}
