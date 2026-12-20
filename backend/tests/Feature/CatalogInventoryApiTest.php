<?php

namespace Tests\Feature;

use App\Models\Category;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class CatalogInventoryApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_catalog_crud_is_store_scoped_and_archival_is_not_a_hard_delete(): void
    {
        [$store, $owner, $token] = $this->merchant('owner');
        [$otherStore] = $this->merchant('owner', 'other');

        $category = $this->withToken($token)->postJson('/api/v1/categories', [
            'name' => 'Coffee', 'color' => '#123456', 'sortOrder' => 2,
        ])->assertCreated()->json('data');

        $this->assertSame($store->id, $category['storeId']);
        $this->withToken($token)->patchJson('/api/v1/categories/'.$category['id'], ['name' => 'Hot drinks'])
            ->assertOk()->assertJsonPath('data.name', 'Hot drinks');
        $this->withToken($token)->patchJson('/api/v1/categories/'.Category::create([
            'store_id' => $otherStore->id, 'name' => 'Other', 'sort_order' => 0, 'active' => true,
        ])->id, ['name' => 'Intrusion'])->assertNotFound();

        $this->withToken($token)->deleteJson('/api/v1/categories/'.$category['id'])->assertOk();
        $this->assertSoftDeleted('categories', ['id' => $category['id'], 'store_id' => $store->id]);
        $this->assertDatabaseHas('categories', ['id' => $category['id'], 'active' => false]);
    }

    public function test_product_relations_codes_and_reads_are_store_scoped(): void
    {
        [$store, , $token] = $this->merchant('owner');
        [$otherStore] = $this->merchant('owner', 'other');
        $category = Category::create(['store_id' => $store->id, 'name' => 'Food', 'sort_order' => 0, 'active' => true]);
        $otherCategory = Category::create(['store_id' => $otherStore->id, 'name' => 'Other', 'sort_order' => 0, 'active' => true]);

        $product = $this->withToken($token)->postJson('/api/v1/products', $this->productPayload($category->id))
            ->assertCreated()->assertJsonPath('data.stockQty', 4)->json('data');

        $this->assertDatabaseHas('stock_movements', ['product_id' => $product['id'], 'reason' => 'correction', 'balance_after' => 4]);
        $this->withToken($token)->getJson('/api/v1/products/find-by-code?code=sku-1')
            ->assertOk()->assertJsonPath('data.id', $product['id']);
        $this->withToken($token)->getJson('/api/v1/products?active=active')
            ->assertOk()->assertJsonPath('data.0.id', $product['id']);
        $this->withToken($token)->postJson('/api/v1/products', $this->productPayload($category->id))
            ->assertUnprocessable()->assertJsonPath('error.code', 'validation_failed');
        $this->withToken($token)->postJson('/api/v1/products', $this->productPayload($otherCategory->id, 'SKU-2', '222'))
            ->assertUnprocessable()->assertJsonPath('error.fields.categoryId.0', 'The selected category is invalid for this store.');
    }

    public function test_stock_adjustments_are_transactional_append_only_and_cannot_go_negative(): void
    {
        [$store, , $token] = $this->merchant('owner');
        $category = Category::create(['store_id' => $store->id, 'name' => 'Food', 'sort_order' => 0, 'active' => true]);
        $product = $this->withToken($token)->postJson('/api/v1/products', $this->productPayload($category->id))->json('data');

        $this->withToken($token)->postJson('/api/v1/products/'.$product['id'].'/stock-movements', [
            'delta' => -2, 'reason' => 'damage', 'note' => 'Broken',
        ])->assertCreated()->assertJsonPath('data.delta', -2);
        $this->withToken($token)->postJson('/api/v1/products/'.$product['id'].'/stock-movements', [
            'delta' => -3, 'reason' => 'damage',
        ])->assertUnprocessable();

        $this->assertDatabaseHas('products', ['id' => $product['id'], 'stock_qty' => 2]);
        $this->assertDatabaseCount('stock_movements', 2);

        $this->withToken($token)->patchJson('/api/v1/products/'.$product['id'], ['stockQty' => 7])
            ->assertOk()->assertJsonPath('data.stockQty', 7);
        $this->assertDatabaseHas('stock_movements', ['product_id' => $product['id'], 'delta' => 5, 'balance_after' => 7]);
    }

    public function test_modifier_groups_options_and_product_links_are_preserved(): void
    {
        [$store, , $token] = $this->merchant('owner');
        $category = Category::create(['store_id' => $store->id, 'name' => 'Food', 'sort_order' => 0, 'active' => true]);
        $group = $this->withToken($token)->postJson('/api/v1/modifier-groups', [
            'name' => 'Size', 'selectionType' => 'single', 'required' => true,
            'minSelect' => 1, 'maxSelect' => 1, 'options' => [['name' => 'Large', 'priceDelta' => 2]],
        ])->assertCreated()->assertJsonCount(1, 'data.options')->json('data');

        $payload = $this->productPayload($category->id);
        $payload['modifierGroupIds'] = [$group['id']];
        $product = $this->withToken($token)->postJson('/api/v1/products', $payload)
            ->assertCreated()->assertJsonPath('data.modifierGroupIds.0', $group['id'])->json('data');

        $this->withToken($token)->getJson('/api/v1/products?till=1&active=active')
            ->assertOk()->assertJsonPath('data.0.id', $product['id'])
            ->assertJsonPath('data.0.modifierGroupIds.0', $group['id'])
            ->assertJsonPath('data.0.price', 10)->assertJsonMissingPath('data.0.cost')
            ->assertJsonMissingPath('data.0.recipe');

        $this->withToken($token)->deleteJson('/api/v1/modifier-groups/'.$group['id'])
            ->assertUnprocessable();
        $this->withToken($token)->patchJson('/api/v1/products/'.$product['id'], ['modifierGroupIds' => []])->assertOk();
        $this->withToken($token)->deleteJson('/api/v1/modifier-groups/'.$group['id'])->assertOk();
        $this->assertSoftDeleted('modifier_groups', ['id' => $group['id']]);
        $this->assertSoftDeleted('modifier_options', ['modifier_group_id' => $group['id']]);
    }

    public function test_cashier_can_read_catalog_but_cannot_mutate_it_or_adjust_stock(): void
    {
        [$store, , $token] = $this->merchant('cashier');
        $category = Category::create(['store_id' => $store->id, 'name' => 'Food', 'sort_order' => 0, 'active' => true]);

        $this->withToken($token)->getJson('/api/v1/categories')->assertOk();
        $this->withToken($token)->postJson('/api/v1/categories', ['name' => 'Blocked'])->assertForbidden();
        $this->withToken($token)->postJson('/api/v1/products', $this->productPayload($category->id))->assertForbidden();
    }

    public function test_catalog_import_previews_conflicts_and_applies_clean_rows_without_stock_mutation(): void
    {
        [$store, , $token] = $this->merchant('owner');
        $category = Category::create(['store_id' => $store->id, 'name' => 'Food', 'sort_order' => 0, 'active' => true]);
        $existing = $this->withToken($token)->postJson('/api/v1/products', $this->productPayload($category->id))->json('data');
        $rows = [
            ['name' => 'Updated', 'category' => 'Food', 'price' => '12.50', 'cost' => '5', 'sku' => 'SKU-1', 'barcode' => '111'],
            ['name' => 'New item', 'category' => 'Food', 'price' => '7', 'sku' => 'SKU-NEW', 'barcode' => '222', 'soldOut' => 'true'],
        ];

        $this->withToken($token)->postJson('/api/v1/products/import/preview', ['rows' => $rows])
            ->assertOk()
            ->assertJsonPath('data.summary.update', 1)
            ->assertJsonPath('data.summary.create', 1)
            ->assertJsonPath('data.summary.invalid', 0);
        $this->withToken($token)->withHeader('Idempotency-Key', 'catalog-import-1')
            ->postJson('/api/v1/products/import/apply', ['rows' => $rows])
            ->assertOk()->assertJsonCount(2, 'data.products');
        $this->withToken($token)->withHeader('Idempotency-Key', 'catalog-import-1')
            ->postJson('/api/v1/products/import/apply', ['rows' => $rows])
            ->assertOk()->assertJsonCount(2, 'data.products');

        $this->assertDatabaseHas('products', ['id' => $existing['id'], 'name' => 'Updated', 'price' => 12.5, 'stock_qty' => 4]);
        $this->assertDatabaseHas('products', ['store_id' => $store->id, 'sku' => 'SKU-NEW', 'sold_out' => true, 'stock_qty' => 0]);

        $duplicateRows = [$rows[1], [...$rows[1], 'name' => 'Duplicate']];
        $this->withToken($token)->postJson('/api/v1/products/import/preview', ['rows' => $duplicateRows])
            ->assertOk()->assertJsonPath('data.summary.invalid', 1);
        $this->withToken($token)->withHeader('Idempotency-Key', 'catalog-import-2')
            ->postJson('/api/v1/products/import/apply', ['rows' => $duplicateRows])->assertUnprocessable();
        $this->assertDatabaseCount('catalog_import_batches', 1);
    }

    public function test_bulk_catalog_updates_are_atomic_store_scoped_and_audited(): void
    {
        [$store, , $token] = $this->merchant('owner');
        [$otherStore] = $this->merchant('owner', 'other');
        $category = Category::create(['store_id' => $store->id, 'name' => 'Food', 'sort_order' => 0, 'active' => true]);
        $otherCategory = Category::create(['store_id' => $otherStore->id, 'name' => 'Other', 'sort_order' => 0, 'active' => true]);
        $first = $this->withToken($token)->postJson('/api/v1/products', $this->productPayload($category->id))->json('data');
        $secondPayload = $this->productPayload($category->id, 'SKU-2', '222');
        $second = $this->withToken($token)->postJson('/api/v1/products', $secondPayload)->json('data');
        $foreign = $otherStore->products()->create([
            'category_id' => $otherCategory->id, 'name' => 'Foreign', 'price' => 9, 'active' => true,
        ]);

        $this->withToken($token)->patchJson('/api/v1/products/bulk', [
            'productIds' => [$first['id'], $second['id']], 'operation' => 'adjust_price_percent', 'value' => 10,
        ])->assertOk()->assertJsonPath('data.0.price', 11);
        $this->withToken($token)->patchJson('/api/v1/products/bulk', [
            'productIds' => [$first['id'], $second['id']], 'operation' => 'set_sold_out', 'value' => true,
        ])->assertOk()->assertJsonPath('data.0.soldOut', true);
        $this->withToken($token)->patchJson('/api/v1/products/bulk', [
            'productIds' => [$first['id'], $foreign->id], 'operation' => 'set_price', 'value' => 1,
        ])->assertUnprocessable();

        $this->assertDatabaseHas('products', ['id' => $first['id'], 'price' => 11, 'sold_out' => true]);
        $this->assertDatabaseHas('products', ['id' => $foreign->id, 'price' => 9]);
        $this->assertDatabaseHas('business_audit_logs', ['store_id' => $store->id, 'action' => 'catalog.products_bulk_updated']);
    }

    private function productPayload(string $categoryId, string $sku = 'SKU-1', string $barcode = '111'): array
    {
        return [
            'categoryId' => $categoryId, 'name' => 'Product', 'price' => 10, 'cost' => 4,
            'sku' => $sku, 'barcode' => $barcode, 'active' => true, 'modifierGroupIds' => [],
            'trackStock' => true, 'stockQty' => 4, 'lowStockThreshold' => 2,
            'unit' => 'piece', 'productType' => 'retail_item',
        ];
    }

    /** @return array{Store, User, string} */
    private function merchant(string $role, string $suffix = 'main'): array
    {
        $tenant = Tenant::create([
            'company_code' => 'shop-'.$suffix.'-'.$role, 'name' => 'Shop', 'owner_name' => 'Owner',
            'owner_email' => $suffix.'-'.$role.'@test.local', 'plan' => 'trial', 'status' => 'active',
        ]);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => 'Store', 'currency' => 'ILS']);
        $user = User::create([
            'tenant_id' => $tenant->id, 'name' => ucfirst($role), 'username' => $role,
            'password' => 'password123', 'active' => true,
        ]);
        $user->stores()->attach($store->id, ['role' => $role]);
        $token = $this->postJson('/api/v1/auth/login', [
            'companyCode' => $tenant->company_code, 'username' => $role, 'password' => 'password123',
        ])->assertOk()->json('data.token');

        return [$store, $user, $token];
    }
}
