<?php

namespace Tests\Feature;

use App\Models\Product;
use App\Models\Store;
use App\Models\Supplier;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class PurchaseOrderApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_partial_receiving_links_bill_updates_cost_and_posts_stock_once(): void
    {
        [$store, $token] = $this->merchant();
        $supplier = Supplier::create(['store_id' => $store->id, 'name' => 'Wholesale']);
        $product = Product::create([
            'store_id' => $store->id, 'name' => 'Cola', 'price' => 3, 'cost' => 1, 'active' => true,
            'track_stock' => true, 'stock_qty' => 0, 'low_stock_threshold' => 2, 'unit' => 'piece', 'product_type' => 'retail_item',
        ]);
        $order = $this->withToken($token)->postJson('/api/v1/purchase-orders', [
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
        $order = $this->withToken($token)->postJson('/api/v1/purchase-orders', [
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
