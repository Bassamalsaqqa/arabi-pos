<?php

namespace Tests\Feature;

use App\Models\Product;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Tests\TestCase;

class InventoryTransferApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_transfer_moves_stock_out_on_send_and_in_on_idempotent_partial_receipts(): void
    {
        [$source, $destination, $token] = $this->merchantWithTwoStores();
        [$sourceProduct, $destinationProduct] = $this->matchingProducts($source, $destination);
        $token = $this->selectStore($token, $source);

        $transfer = $this->withToken($token)->postJson('/api/v1/inventory-transfers', [
            'destinationStoreId' => $destination->id,
            'items' => [['productId' => $sourceProduct->id, 'quantity' => 6]],
            'note' => 'Replenish branch',
        ])->assertCreated()
            ->assertJsonPath('data.transferNumber', 'TR-000001')
            ->assertJsonPath('data.status', 'draft')
            ->assertJsonPath('data.direction', 'outbound')
            ->assertJsonPath('data.items.0.destinationMatched', true)
            ->json('data');

        $this->withToken($token)->postJson("/api/v1/inventory-transfers/{$transfer['id']}/send")
            ->assertOk()
            ->assertJsonPath('data.status', 'sent')
            ->assertJsonPath('data.items.0.sentQuantity', 6);
        $this->assertDatabaseHas('products', ['id' => $sourceProduct->id, 'stock_qty' => 4]);
        $this->assertDatabaseHas('products', ['id' => $destinationProduct->id, 'stock_qty' => 2]);
        $this->assertDatabaseHas('stock_movements', ['product_id' => $sourceProduct->id, 'reason' => 'transfer_out', 'delta' => -6]);

        $token = $this->selectStore($token, $destination);
        $this->withToken($token)->getJson('/api/v1/inventory-transfers')
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.direction', 'inbound');

        $partial = ['items' => [['itemId' => $transfer['items'][0]['id'], 'quantity' => 2]], 'note' => 'First box'];
        $this->withToken($token)->withHeader('Idempotency-Key', 'transfer-receipt-1')
            ->postJson("/api/v1/inventory-transfers/{$transfer['id']}/receipts", $partial)
            ->assertCreated()
            ->assertJsonPath('data.status', 'partially_received')
            ->assertJsonPath('data.items.0.receivedQuantity', 2);
        $this->withToken($token)->withHeader('Idempotency-Key', 'transfer-receipt-1')
            ->postJson("/api/v1/inventory-transfers/{$transfer['id']}/receipts", $partial)
            ->assertOk();
        $this->assertDatabaseCount('inventory_transfer_receipts', 1);
        $this->assertDatabaseHas('products', ['id' => $destinationProduct->id, 'stock_qty' => 4, 'cost' => 1.25]);

        $this->withToken($token)->withHeader('Idempotency-Key', 'transfer-over-receipt')
            ->postJson("/api/v1/inventory-transfers/{$transfer['id']}/receipts", [
                'items' => [['itemId' => $transfer['items'][0]['id'], 'quantity' => 5]],
            ])->assertUnprocessable();

        $this->withToken($token)->withHeader('Idempotency-Key', 'transfer-receipt-2')
            ->postJson("/api/v1/inventory-transfers/{$transfer['id']}/receipts", [
                'items' => [['itemId' => $transfer['items'][0]['id'], 'quantity' => 4]],
            ])->assertCreated()
            ->assertJsonPath('data.status', 'received')
            ->assertJsonPath('data.items.0.receivedQuantity', 6);
        $this->assertDatabaseHas('products', ['id' => $destinationProduct->id, 'stock_qty' => 8]);
        $this->assertDatabaseHas('stock_movements', ['product_id' => $destinationProduct->id, 'reason' => 'transfer_in', 'delta' => 4]);
        $this->assertDatabaseCount('inventory_transfer_receipts', 2);
        $this->assertDatabaseHas('business_audit_logs', ['action' => 'inventory_transfer.sent', 'target_id' => $transfer['id']]);
        $this->assertDatabaseHas('business_audit_logs', ['action' => 'inventory_transfer.received', 'target_id' => $transfer['id']]);
    }

    public function test_send_requires_destination_match_and_transfer_is_tenant_scoped(): void
    {
        [$source, $destination, $token] = $this->merchantWithTwoStores('primary');
        [$foreignSource, , $foreignToken] = $this->merchantWithTwoStores('foreign');
        $sourceProduct = Product::create([
            'store_id' => $source->id, 'name' => 'Unique stock', 'sku' => 'NO-MATCH',
            'price' => 3, 'cost' => 1, 'active' => true, 'track_stock' => true,
            'stock_qty' => 5, 'low_stock_threshold' => 1, 'unit' => 'piece', 'product_type' => 'retail_item',
        ]);
        $token = $this->selectStore($token, $source);
        $transfer = $this->withToken($token)->postJson('/api/v1/inventory-transfers', [
            'destinationStoreId' => $destination->id,
            'items' => [['productId' => $sourceProduct->id, 'quantity' => 2]],
        ])->assertCreated()->assertJsonPath('data.items.0.destinationMatched', false)->json('data');

        $this->withToken($token)->postJson("/api/v1/inventory-transfers/{$transfer['id']}/send")
            ->assertUnprocessable()
            ->assertJsonPath('error.code', 'validation_failed')
            ->assertJsonStructure(['error' => ['fields' => ['items']]]);
        $this->assertDatabaseHas('products', ['id' => $sourceProduct->id, 'stock_qty' => 5]);

        $foreignToken = $this->selectStore($foreignToken, $foreignSource);
        $this->withToken($foreignToken)->getJson('/api/v1/inventory-transfers')->assertOk()->assertJsonCount(0, 'data');
        $this->withToken($foreignToken)->postJson("/api/v1/inventory-transfers/{$transfer['id']}/send")->assertNotFound();

        $token = $this->selectStore($token, $source);
        $this->withToken($token)->postJson("/api/v1/inventory-transfers/{$transfer['id']}/cancel")
            ->assertOk()->assertJsonPath('data.status', 'cancelled');
    }

    public function test_transfer_cannot_target_an_inaccessible_branch_in_the_same_tenant(): void
    {
        [$source, , $token] = $this->merchantWithTwoStores('restricted');
        $inaccessible = Store::create(['tenant_id' => $source->tenant_id, 'name' => 'Restricted', 'currency' => 'ILS']);
        $product = Product::create([
            'store_id' => $source->id, 'name' => 'Stock', 'sku' => 'RESTRICTED-SKU',
            'price' => 2, 'cost' => 1, 'active' => true, 'track_stock' => true,
            'stock_qty' => 5, 'low_stock_threshold' => 1, 'unit' => 'piece', 'product_type' => 'retail_item',
        ]);
        $token = $this->selectStore($token, $source);

        $this->withToken($token)->postJson('/api/v1/inventory-transfers', [
            'destinationStoreId' => $inaccessible->id,
            'items' => [['productId' => $product->id, 'quantity' => 1]],
        ])->assertNotFound();
        $this->assertDatabaseCount('inventory_transfers', 0);
    }

    private function merchantWithTwoStores(string $suffix = 'main'): array
    {
        $tenant = Tenant::create([
            'company_code' => "transfer-$suffix", 'name' => 'Transfer Shop', 'owner_name' => 'Owner',
            'owner_email' => "$suffix@transfer.test", 'plan' => 'trial', 'status' => 'active',
        ]);
        $source = Store::create(['tenant_id' => $tenant->id, 'name' => 'Source', 'currency' => 'ILS']);
        $destination = Store::create(['tenant_id' => $tenant->id, 'name' => 'Destination', 'currency' => 'ILS']);
        $user = User::create([
            'tenant_id' => $tenant->id, 'name' => 'Owner', 'username' => 'owner',
            'password' => 'password123', 'active' => true,
        ]);
        $user->stores()->attach($source->id, ['role' => 'owner']);
        $user->stores()->attach($destination->id, ['role' => 'owner']);
        $token = $this->postJson('/api/v1/auth/login', [
            'companyCode' => $tenant->company_code, 'username' => 'owner', 'password' => 'password123',
        ])->assertOk()->json('data.token');

        return [$source, $destination, $token];
    }

    private function matchingProducts(Store $source, Store $destination): array
    {
        $base = [
            'name' => 'Cola case', 'sku' => 'COLA-CASE', 'barcode' => '123456789',
            'price' => 3, 'active' => true, 'track_stock' => true,
            'low_stock_threshold' => 1, 'unit' => 'piece', 'product_type' => 'retail_item',
        ];

        return [
            Product::create([...$base, 'store_id' => $source->id, 'cost' => 1.25, 'stock_qty' => 10]),
            Product::create([...$base, 'store_id' => $destination->id, 'cost' => 1, 'stock_qty' => 2]),
        ];
    }

    private function selectStore(string $token, Store $store): string
    {
        Auth::forgetGuards();
        $selected = $this->withToken($token)->postJson('/api/v1/auth/select-store', ['storeId' => $store->id])->assertOk()->json('data.token');
        Auth::forgetGuards();

        return $selected;
    }
}
