<?php

namespace Tests\Feature;

use App\Models\Category;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class CatalogInventoryApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_catalog_crud_is_store_scoped_and_archival_is_not_a_hard_delete(): void
    {
        [$store, $owner, $token] = $this->merchant('owner');
        [$otherStore] = $this->merchant('owner', 'other');

        $category = $this->withToken($token)->withHeader('Idempotency-Key', 'new-category')->postJson('/api/v1/categories', [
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

    public function test_stock_history_can_read_older_effects_only_on_the_same_product(): void
    {
        [$store, , $token] = $this->merchant('owner');
        $create = fn ($name) => $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/products', [
            'name' => $name, 'trackStock' => true, 'stockQty' => 5, 'price' => 2,
        ])->assertCreated()->json('data.id');
        $one = $create('First');
        $two = $create('Second');
        $path = '/api/v1/products/'.$one.'/stock-movements';
        $this->travel(1)->second();
        $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->postJson($path, ['reason' => 'damage', 'delta' => -1])->assertCreated();
        $last = $this->getJson($path.'?limit=1')->assertOk()->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.balanceAfter', 4)->json('data.0.id');
        $this->getJson($path.'?limit=1&before='.$last)->assertOk()->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.referenceType', 'opening')->assertJsonPath('data.0.balanceAfter', 5);
        $this->getJson('/api/v1/products/'.$two.'/stock-movements?before='.$last)->assertNotFound();
    }

    public function test_reconcile_scoped_opening_adjustments_and_disclose_legacy_gaps_without_writing_them(): void
    {
        [$store, , $token] = $this->merchant('manager');
        [$foreign] = $this->merchant('owner', 'foreign');
        $id = $this->withToken($token)->withHeader('Idempotency-Key', 'opening')->postJson('/api/v1/products', [
            'name' => 'Rice', 'price' => 2, 'unit' => 'kg', 'stockQty' => 1.125, 'trackStock' => true,
        ])->assertCreated()->json('data.id');
        $base = "/api/v1/products/$id";
        foreach (['damage' => -.125, 'restock' => .75, 'waste' => -.25, 'correction' => -.5] as $reason => $delta) {
            $this->withHeader('Idempotency-Key', $reason)->postJson($base.'/stock-movements', compact('delta', 'reason'))->assertCreated();
        }
        $store->products()->whereKey($id)->update(['low_stock_threshold' => 1]);
        $this->getJson('/api/v1/products/low-stock')->assertOk()->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.id', $id)->assertJsonPath('data.0.stockQty', 1);
        $this->getJson($base.'/stock-balance')->assertOk()->assertJsonPath('data.stockQty', 1)
            ->assertJsonPath('data.net', 1)->assertJsonPath('data.unexplained', 0)
            ->assertJsonPath('data.missingSources', 0)->assertJsonPath('data.changes.opening', 1.125)
            ->assertJsonPath('data.changes.damage', -.125)->assertJsonPath('data.changes.waste', -.25)
            ->assertJsonPath('data.changes.restock', .75)->assertJsonPath('data.changes.correction', -.5);
        $store->products()->whereKey($id)->update(['stock_qty' => 3]);
        DB::table('stock_movements')->where('product_id', $id)->where('reason', 'waste')->update(['reference_id' => null]);
        $this->getJson($base.'/stock-balance')->assertOk()->assertJsonPath('data.unexplained', 2)
            ->assertJsonPath('data.missingSources', 1);
        $this->assertDatabaseCount('stock_movements', 5);
        $this->assertEquals(3, $store->products()->find($id)->stock_qty);
        $other = $foreign->products()->create(['name' => 'Other', 'price' => 5]);
        $this->getJson("/api/v1/products/{$other->id}/stock-balance")->assertNotFound();
    }

    public function test_product_relations_codes_and_reads_are_store_scoped(): void
    {
        [$store, , $token] = $this->merchant('owner');
        [$otherStore] = $this->merchant('owner', 'other');
        $category = Category::create(['store_id' => $store->id, 'name' => 'Food', 'sort_order' => 0, 'active' => true]);
        $otherCategory = Category::create(['store_id' => $otherStore->id, 'name' => 'Other', 'sort_order' => 0, 'active' => true]);

        $product = $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/products', $this->productPayload($category->id))
            ->assertCreated()->assertJsonPath('data.stockQty', 4)->json('data');

        $foreign = $otherStore->products()->create(['name' => 'Other', 'price' => 5, 'cost' => 3]);
        $this->patchJson("/api/v1/products/{$foreign->id}", ['cost' => 4, 'expectedCost' => 300])->assertNotFound();
        $this->assertDatabaseHas('stock_movements', ['product_id' => $product['id'], 'reason' => 'correction', 'balance_after' => 4]);
        $this->withToken($token)->getJson('/api/v1/products/find-by-code?code=sku-1')
            ->assertOk()->assertJsonPath('data.id', $product['id']);
        $this->withToken($token)->getJson('/api/v1/products?active=active')
            ->assertOk()->assertJsonPath('data.0.id', $product['id']);
        $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/products', $this->productPayload($category->id))
            ->assertUnprocessable()->assertJsonPath('error.code', 'validation_failed');
        $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/products', $this->productPayload($otherCategory->id, 'SKU-2', '222'))
            ->assertUnprocessable()->assertJsonPath('error.fields.categoryId.0', 'The selected category is invalid for this store.');
    }

    public function test_stock_adjustments_are_transactional_append_only_and_cannot_go_negative(): void
    {
        [$store, , $token] = $this->merchant('owner');
        $category = Category::create(['store_id' => $store->id, 'name' => 'Food', 'sort_order' => 0, 'active' => true]);
        $product = $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/products', $this->productPayload($category->id))->json('data');

        $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/products/'.$product['id'].'/stock-movements', [
            'delta' => -2, 'reason' => 'damage', 'note' => 'Broken',
        ])->assertCreated()->assertJsonPath('data.delta', -2);
        $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/products/'.$product['id'].'/stock-movements', [
            'delta' => -3, 'reason' => 'damage',
        ])->assertUnprocessable();

        $this->assertDatabaseHas('products', ['id' => $product['id'], 'stock_qty' => 2]);
        $this->assertDatabaseCount('stock_movements', 2);

        $this->withToken($token)->withHeader('Idempotency-Key', 'count-correction')->postJson('/api/v1/products/'.$product['id'].'/stock-movements', [
            'delta' => 5, 'reason' => 'correction', 'note' => 'Recount',
        ])->assertCreated()->assertJsonPath('data.balanceAfter', 7);
        $this->assertDatabaseHas('stock_movements', ['product_id' => $product['id'], 'delta' => 5, 'balance_after' => 7]);
    }

    public function test_modifier_rules_cannot_strand_sellers_or_remove_required_choices(): void
    {
        [, , $token] = $this->merchant('owner');
        $group = ['name' => 'Size', 'selectionType' => 'single', 'required' => true,
            'options' => [['name' => 'Small', 'priceDelta' => -1.05]]];
        $path = '/api/v1/modifier-groups';
        $this->withToken($token)->withHeader('Idempotency-Key', 'new')->postJson($path,
            [...$group, 'minSelect' => 2])->assertUnprocessable();
        $created = $this->postJson($path, $group)->assertCreated()->json('data');
        $this->postJson($path, $group)->assertOk()->assertJsonPath('data.id', $created['id']);
        $path .= '/'.$created['id'];
        $option = $created['options'][0]['id'];
        $this->deleteJson($path.'/options/'.$option)->assertUnprocessable();
        $this->withHeader('Idempotency-Key', 'option')->postJson($path.'/options', ['name' => 'Large', 'priceDelta' => 1.25])
            ->assertCreated();
        $this->postJson($path.'/options', ['name' => 'Large', 'priceDelta' => 1.25])->assertOk();
        $this->withHeader('Idempotency-Key', 'update')->patchJson($path, ['selectionType' => 'multiple', 'minSelect' => 2, 'maxSelect' => 2])->assertOk();
        $this->withHeader('Idempotency-Key', 'bad')->patchJson($path, ['maxSelect' => 1])->assertUnprocessable();
        $this->deleteJson($path.'/options/'.$option)->assertUnprocessable();
        $this->withHeader('Idempotency-Key', 'lower')->patchJson($path, ['minSelect' => 1, 'maxSelect' => 1])->assertOk();
        $this->deleteJson($path.'/options/'.$option)->assertOk();
        $this->assertSoftDeleted('modifier_options', ['id' => $option]);
    }

    public function test_replacing_options_preserves_existing_ids_and_guards_against_competing_edits(): void
    {
        [, , $token] = $this->merchant('owner');
        $path = '/api/v1/modifier-groups';
        $group = $this->withToken($token)->withHeader('Idempotency-Key', 'create')->postJson($path, [
            'name' => 'Milk', 'selectionType' => 'single', 'required' => true, 'options' => [['name' => 'Oat', 'priceDelta' => 2]],
        ])->assertCreated()->json('data');
        $path .= '/'.$group['id'];
        $choice = $group['options'][0];
        $patch = ['version' => $group['version'] ?? '', 'options' => [
            ['id' => $choice['id'], 'name' => 'Oats', 'nameAr' => 'شوفان', 'priceDelta' => 1.05],
            ['name' => 'Almond', 'priceDelta' => -1],
        ]];
        $this->withHeader('Idempotency-Key', 'patch')->patchJson($path, $patch)->assertOk()->assertJsonCount(2, 'data.options');
        $this->patchJson($path, $patch)->assertOk()->assertJsonCount(2, 'data.options');
        $this->assertDatabaseHas('modifier_options', ['id' => $choice['id'], 'price_delta' => 1.05, 'name_ar' => 'شوفان']);
        $this->withHeader('Idempotency-Key', 'stale')->patchJson($path, [...$patch, 'name' => 'Stale'])->assertUnprocessable();
        $this->assertDatabaseMissing('modifier_groups', ['name' => 'Stale']);
    }

    public function test_category_create_retries_once_and_sort_and_archive_are_visible_on_read(): void
    {
        [, , $token] = $this->merchant('owner');
        $this->withToken($token)->withHeader('Idempotency-Key', 'add');
        $path = '/api/v1/categories';
        $fields = ['name' => 'Fruit', 'nameAr' => 'فواكه', 'color' => '#ef4444', 'sortOrder' => 25];
        $id = $this->postJson($path, $fields)->assertCreated()->json('data.id');
        $this->postJson($path, $fields)->assertOk()->assertJsonPath('data.id', $id);
        $this->getJson($path.'/colors')->assertOk()->assertJsonFragment(['#ef4444']);
        $this->patchJson($path.'/'.$id, ['sortOrder' => 4, 'active' => false])->assertOk();
        $this->getJson($path.'?active=inactive')->assertOk()->assertJsonCount(1, 'data')->assertJsonPath('data.0.sortOrder', 4);
        $this->patchJson($path.'/'.$id, ['active' => true])->assertOk();
    }

    public function test_modifier_groups_options_and_product_links_are_preserved(): void
    {
        [$store, , $token] = $this->merchant('owner');
        $category = Category::create(['store_id' => $store->id, 'name' => 'Food', 'sort_order' => 0, 'active' => true]);
        $group = $this->withToken($token)->withHeader('Idempotency-Key', 'new-group')->postJson('/api/v1/modifier-groups', [
            'name' => 'Size', 'selectionType' => 'single', 'required' => true,
            'minSelect' => 1, 'maxSelect' => 1, 'options' => [['name' => 'Large', 'priceDelta' => 2]],
        ])->assertCreated()->assertJsonCount(1, 'data.options')->json('data');
        $this->getJson('/api/v1/modifier-groups')->assertOk()->assertJsonPath('data.0.id', $group['id'])
            ->assertJsonPath('data.0.options.0.priceDelta', 2);

        $payload = $this->productPayload($category->id);
        $payload['modifierGroupIds'] = [$group['id']];
        $product = $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/products', $payload)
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

    public function test_till_only_loads_links_for_matches_and_skips_empty_results(): void
    {
        [$other] = $this->merchant('owner', 'other');
        [$store, , $token] = $this->merchant('cashier');
        $createGroup = fn (Store $branch, string $name) => $branch->modifierGroups()->create([
            'name' => $name, 'selection_type' => 'single',
        ]);
        $first = $createGroup($store, 'Milk');
        $second = $createGroup($store, 'Sugar');
        $deleted = $createGroup($store, 'Archived');
        $foreign = $createGroup($other, 'Other');
        $coffee = $store->products()->create(['name' => 'Coffee', 'name_ar' => 'قهوة بالهيل', 'price' => 5]);
        $tea = $store->products()->create(['name' => 'Tea', 'price' => 2]);
        $archived = $store->products()->create(['name' => 'Archived', 'name_ar' => 'الهيل', 'price' => 3]);
        $outside = $other->products()->create(['name' => 'Other', 'name_ar' => 'الهيل', 'price' => 4]);
        $archived->modifierGroups()->attach($first->id);
        $outside->modifierGroups()->attach($first->id);
        $archived->delete();
        $coffee->modifierGroups()->attach([$second->id, $first->id, $deleted->id, $foreign->id]);
        $tea->modifierGroups()->attach($first->id);
        $deleted->delete();

        $this->withToken($token)->withHeader('X-Checkout-Stock', '1');
        $all = $this->getJson('/api/v1/products')->assertOk()->assertJsonCount(2, 'data')
            ->assertJsonMissingPath('data.0.cost')->assertJsonStructure(['data' => [['stockVersion']]])->json('data');
        $this->assertEqualsCanonicalizing([$first->id, $second->id], $all[0]['modifierGroupIds']);

        $lookups = [];
        $outerLevel = DB::transactionLevel();
        DB::listen(function ($event) use (&$lookups, $outerLevel) {
            if (str_contains($event->sql, 'product_modifier_group')) {
                $this->assertGreaterThan($outerLevel, $event->connection->transactionLevel());
                $lookups[] = $event->bindings;
            }
        });
        $this->getJson('/api/v1/products?search='.rawurlencode('الهيل'))->assertOk()
            ->assertJsonPath('data', [$all[0]]);
        $this->assertCount(1, $lookups);
        $this->assertContains($coffee->id, $lookups[0]);
        $this->assertNotContains($tea->id, $lookups[0]);
        $this->assertNotContains($archived->id, $lookups[0]);
        $this->assertNotContains($outside->id, $lookups[0]);

        $this->getJson('/api/v1/products?search=missing')->assertOk()->assertExactJson(['data' => []]);
        $this->assertCount(1, $lookups);

        $this->getJson('/api/v1/products?till=1&active=active')->assertOk()->assertJsonPath('data', $all);
        $this->assertCount(2, $lookups);
        $this->assertNotContains($coffee->id, $lookups[1]);

        DB::table('products')->insert(array_map(fn ($i) => [
            'id' => (string) str()->ulid(), 'store_id' => $store->id, 'name' => "Extra $i",
            'name_ar' => 'الهيل', 'price' => 1,
        ], range(1, 500)));
        $this->getJson('/api/v1/products?search='.rawurlencode('الهيل'))->assertOk()
            ->assertJsonCount(501, 'data')->assertJsonPath('data.0', $all[0]);
        $this->assertCount(3, $lookups);
        $this->assertNotContains($coffee->id, $lookups[2]);
    }

    public function test_cashier_can_read_catalog_but_cannot_mutate_it_or_adjust_stock(): void
    {
        [$store, , $token] = $this->merchant('cashier');
        $category = Category::create(['store_id' => $store->id, 'name' => 'Food', 'sort_order' => 0, 'active' => true]);

        $this->withToken($token)->getJson('/api/v1/categories')->assertOk();
        $product = $store->products()->create(['name' => 'Rice', 'price' => 2]);
        $this->withToken($token)->patchJson("/api/v1/products/{$product->id}", ['cost' => 3, 'expectedCost' => null])->assertForbidden();
        $this->withToken($token)->getJson("/api/v1/products/{$product->id}/stock-movements")->assertForbidden();
        $this->getJson("/api/v1/products/{$product->id}/stock-balance")->assertForbidden();
        $this->getJson('/api/v1/products/low-stock')->assertForbidden();
        $this->getJson('/api/v1/suppliers')->assertForbidden();
        $this->getJson('/api/v1/customers/total-outstanding')->assertForbidden();
        $this->withToken($token)->postJson('/api/v1/categories', ['name' => 'Blocked'])->assertForbidden();
        $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/products', $this->productPayload($category->id))->assertForbidden();
    }

    public function test_catalog_import_previews_conflicts_and_applies_clean_rows_without_stock_mutation(): void
    {
        [$store, , $token] = $this->merchant('owner');
        $category = Category::create(['store_id' => $store->id, 'name' => 'Food', 'sort_order' => 0, 'active' => true]);
        $existing = $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/products', $this->productPayload($category->id))->json('data');
        $rows = [
            ['name' => 'Updated', 'category' => 'Food', 'price' => '12.50', 'cost' => '5', 'sku' => 'SKU-1', 'barcode' => '111'],
            ['name' => 'New item', 'category' => 'Food', 'price' => '7', 'sku' => 'SKU-NEW', 'barcode' => '222', 'soldOut' => 'true'],
        ];

        $previewId = $this->withToken($token)->postJson('/api/v1/products/import/preview', ['rows' => $rows, 'policy' => 'update'])
            ->assertOk()
            ->assertJsonPath('data.summary.update', 1)
            ->assertJsonPath('data.summary.create', 1)
            ->assertJsonPath('data.summary.invalid', 0)->json('data.previewId');
        $this->withToken($token)->withHeader('Idempotency-Key', 'catalog-import-1')
            ->postJson('/api/v1/products/import/apply', ['rows' => $rows, 'policy' => 'update', 'previewId' => $previewId])
            ->assertOk()->assertJsonCount(2, 'data.products');
        $this->withToken($token)->withHeader('Idempotency-Key', 'catalog-import-1')
            ->postJson('/api/v1/products/import/apply', ['rows' => $rows, 'policy' => 'update', 'previewId' => $previewId])
            ->assertOk()->assertJsonCount(2, 'data.products');

        $this->assertDatabaseHas('products', ['id' => $existing['id'], 'name' => 'Updated', 'price' => 12.5, 'stock_qty' => 4]);
        $this->assertDatabaseHas('products', ['store_id' => $store->id, 'sku' => 'SKU-NEW', 'sold_out' => true, 'stock_qty' => 0]);

        $duplicateRows = [$rows[1], [...$rows[1], 'name' => 'Duplicate']];
        $invalidId = $this->withToken($token)->withHeader('Idempotency-Key', 'catalog-import-2')->postJson('/api/v1/products/import/preview', ['rows' => $duplicateRows, 'policy' => 'update'])
            ->assertOk()->assertJsonPath('data.summary.invalid', 1)->json('data.previewId');
        $this->withToken($token)->withHeader('Idempotency-Key', 'catalog-import-2')
            ->postJson('/api/v1/products/import/apply', ['rows' => $duplicateRows, 'policy' => 'update', 'previewId' => $invalidId])->assertUnprocessable();
        $this->assertDatabaseCount('catalog_import_batches', 1);
    }

    public function test_bulk_catalog_updates_are_atomic_store_scoped_and_audited(): void
    {
        [$store, , $token] = $this->merchant('owner');
        [$otherStore] = $this->merchant('owner', 'other');
        $category = Category::create(['store_id' => $store->id, 'name' => 'Food', 'sort_order' => 0, 'active' => true]);
        $otherCategory = Category::create(['store_id' => $otherStore->id, 'name' => 'Other', 'sort_order' => 0, 'active' => true]);
        $first = $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/products', $this->productPayload($category->id))->json('data');
        $secondPayload = $this->productPayload($category->id, 'SKU-2', '222');
        $second = $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/products', $secondPayload)->json('data');
        $foreign = $otherStore->products()->create([
            'category_id' => $otherCategory->id, 'name' => 'Foreign', 'price' => 9, 'active' => true,
        ]);

        $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->patchJson('/api/v1/products/bulk', [
            'productIds' => [$first['id'], $second['id']], 'operation' => 'adjust_price_percent', 'value' => 10,
        ])->assertOk()->assertJsonPath('data.0.price', 11);
        $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->patchJson('/api/v1/products/bulk', [
            'productIds' => [$first['id'], $second['id']], 'operation' => 'set_sold_out', 'value' => true,
        ])->assertOk()->assertJsonPath('data.0.soldOut', true);
        $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->patchJson('/api/v1/products/bulk', [
            'productIds' => [$first['id'], $foreign->id], 'operation' => 'set_price', 'value' => 1,
        ])->assertUnprocessable();

        $this->assertDatabaseHas('products', ['id' => $first['id'], 'price' => 11, 'sold_out' => true]);
        $this->assertDatabaseHas('products', ['id' => $foreign->id, 'price' => 9]);
        $this->assertDatabaseHas('business_audit_logs', ['store_id' => $store->id, 'action' => 'catalog.products_bulk_updated']);
    }

    public function test_a_lost_stock_or_percentage_response_does_not_apply_twice(): void
    {
        [$store, , $token] = $this->merchant('owner');
        $category = $store->categories()->create(['name' => 'Food', 'active' => true]);
        $payload = $this->productPayload($category->id);
        $product = $this->withToken($token)->withHeader('Idempotency-Key', 'create')->postJson('/api/v1/products', $payload)->assertCreated()->json('data');
        $this->postJson('/api/v1/products', $payload)->assertOk()->assertJsonPath('data.id', $product['id']);
        $this->assertDatabaseCount('stock_movements', 1);
        $path = '/api/v1/products/'.$product['id'].'/stock-movements';
        $input = ['delta' => -1, 'reason' => 'waste', 'note' => 'Spoiled'];
        $line = $this->withHeader('Idempotency-Key', 'waste')->postJson($path, $input)->assertCreated()->json('data');
        $this->postJson($path, $input)->assertOk()->assertJsonPath('data.id', $line['id']);
        $this->postJson($path, [...$input, 'delta' => -2])->assertUnprocessable();
        $this->assertDatabaseHas('products', ['id' => $product['id'], 'stock_qty' => 3]);
        $this->getJson($path)->assertOk()->assertJsonPath('data.0.balanceAfter', 3);
        $this->assertDatabaseCount('stock_movements', 2);
        $this->withHeader('Idempotency-Key', 'copy')->postJson('/api/v1/products/'.$product['id'].'/duplicate')->assertCreated()
            ->assertJsonPath('data.stockQty', 0)->assertJsonPath('data.sku', null)->assertJsonPath('data.active', false);
        $this->postJson('/api/v1/products/'.$product['id'].'/duplicate')->assertOk();
        $this->assertDatabaseCount('products', 2);
    }

    public function test_stock_adjustment_rechecks_the_scanned_identifier_but_replays_the_original_movement(): void
    {
        [$store, , $token] = $this->merchant('owner');
        $category = $store->categories()->create(['name' => 'Food', 'active' => true]);
        $product = $store->products()->create([
            'category_id' => $category->id, 'name' => 'Water', 'price' => 3, 'cost' => 1, 'barcode' => '000123',
            'unit' => 'piece', 'track_stock' => true, 'stock_qty' => 1, 'active' => true,
        ]);
        $path = '/api/v1/products/'.$product->id.'/stock-movements';
        $body = ['delta' => -1, 'reason' => 'damage', 'expectedScanCode' => '٠٠٠١٢٣'];
        $this->withToken($token)->withHeader('Idempotency-Key', 'damaged')->postJson($path, $body)->assertCreated();
        $product->update(['barcode' => '123']);
        $this->postJson($path, $body)->assertOk();
        $this->withHeader('Idempotency-Key', 'outdated')->postJson($path, ['delta' => 1, 'reason' => 'restock'] + $body)
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['expectedScanCode']]]);
        $this->assertSame(0.0, $product->refresh()->stock_qty);
        $this->assertSame(1, $product->stockMovements()->count());
    }

    public function test_stock_and_bulk_edits_reject_changed_sale_units_under_the_write_lock(): void
    {
        [$store, , $token] = $this->merchant('owner');
        $category = $store->categories()->create(['name' => 'Food', 'active' => true]);
        $create = fn ($name) => $store->products()->create([
            'category_id' => $category->id, 'name' => $name, 'price' => 10, 'cost' => 5,
            'unit' => 'kg', 'track_stock' => true, 'stock_qty' => 0, 'active' => true,
        ]);
        $dates = $create('Jericho dates');
        $oil = $create('Olive oil');
        $path = '/api/v1/products/'.$oil->id;
        $this->withToken($token)->patchJson($path, ['unit' => 'liter', 'expectedSaleUnit' => 'kg', 'lowStockThreshold' => 0])
            ->assertOk()->assertJsonPath('data.unit', 'liter');

        foreach (['set_price' => 1000, 'set_cost' => 500] as $operation => $cents) {
            $this->withHeader('Idempotency-Key', $operation)->patchJson('/api/v1/products/bulk', [
                'productIds' => [$dates->id, $oil->id], 'operation' => $operation, 'value' => 12,
                'expectedValues' => [$dates->id => $cents, $oil->id => $cents],
                'expectedSaleUnits' => [$dates->id => 'kg', $oil->id => 'kg'],
            ])->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['expectedSaleUnits']]]);
        }
        foreach ([$dates, $oil] as $product) {
            $this->assertSame(10.0, $product->refresh()->price);
            $this->assertSame(5.0, $product->cost);
        }

        $movement = ['delta' => 12, 'reason' => 'restock', 'expectedSaleUnit' => 'kg'];
        $this->withHeader('Idempotency-Key', 'old-unit')->postJson($path.'/stock-movements', $movement)
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['expectedSaleUnit']]]);
        $this->assertSame(0, $oil->stockMovements()->count());
        $movement['expectedSaleUnit'] = 'liter';
        $this->withHeader('Idempotency-Key', 'reviewed-unit')->postJson($path.'/stock-movements', $movement)->assertCreated();
        $this->postJson($path.'/stock-movements', $movement)->assertOk();
        $this->assertSame(1, $oil->stockMovements()->count());
        $this->assertSame(12.0, $oil->refresh()->stock_qty);
    }

    public function test_bulk_price_change_has_one_effect_and_preserves_exact_cents(): void
    {
        [$store, , $token] = $this->merchant('owner');
        $category = $store->categories()->create(['name' => 'Food', 'active' => true]);
        $product = $store->products()->create(['category_id' => $category->id, 'name' => 'Water', 'price' => 1.05, 'active' => true]);
        $operation = ['productIds' => [$product->id], 'expectedValues' => [$product->id => 105], 'operation' => 'adjust_price_percent', 'value' => 10];
        $this->withToken($token)->withHeader('Idempotency-Key', 'ten')->patchJson('/api/v1/products/bulk', $operation)
            ->assertOk()->assertJsonPath('data.0.price', 1.16);
        $this->patchJson('/api/v1/products/bulk', $operation)->assertOk()->assertJsonPath('data.0.price', 1.16);
        $this->patchJson('/api/v1/products/bulk', [...$operation, 'value' => 11])->assertUnprocessable();
        $this->withHeader('Idempotency-Key', 'old-preview')->patchJson('/api/v1/products/bulk',
            [...$operation, 'expectedValues' => [$product->id => 105]])->assertUnprocessable()->assertJsonValidationErrors('expectedValues', 'error.fields');
        foreach ([-1, 2.001, '1e3', '99999999999'] as $i => $amount) {
            $this->withHeader('Idempotency-Key', 'bad-price-'.$i)->patchJson('/api/v1/products/bulk',
                [...$operation, 'operation' => 'set_price', 'value' => $amount])->assertUnprocessable();
        }
        $this->withHeader('Idempotency-Key', 'no-cost')->patchJson('/api/v1/products/bulk',
            [...$operation, 'operation' => 'adjust_cost_percent'])->assertUnprocessable();
        $this->assertNull($product->refresh()->cost);
        $this->assertSame(1.16, $product->price);
    }

    public function test_an_old_product_form_cannot_reverse_a_sale_or_change_the_counting_unit(): void
    {
        [$store, , $token] = $this->merchant('owner');
        $category = $store->categories()->create(['name' => 'Food', 'active' => true]);
        $product = $this->withToken($token)->withHeader('Idempotency-Key', 'create')->postJson('/api/v1/products', $this->productPayload($category->id))->json('data');
        $path = '/api/v1/products/'.$product['id'];
        $this->withHeader('Idempotency-Key', 'less')->postJson($path.'/stock-movements', ['delta' => -1, 'reason' => 'waste'])->assertCreated();
        $this->patchJson($path, ['name' => 'Stale product form', 'stockQty' => 4])->assertUnprocessable();
        $this->patchJson($path, ['name' => 'New name'])->assertOk()->assertJsonPath('data.stockQty', 3);
        $this->patchJson($path, ['unit' => 'liter'])->assertUnprocessable();
        $this->patchJson($path, ['trackStock' => false])->assertUnprocessable();
        foreach ([[0.5, 'restock'], [1, 'damage'], [-1, 'restock'], [-1, 'sale'], [1, 'return'], [0.00001, 'correction']] as $i => [$delta,$reason]) {
            $this->withHeader('Idempotency-Key', 'invalid-'.$i)->postJson($path.'/stock-movements', compact('delta', 'reason'))->assertUnprocessable();
        }
        $this->deleteJson('/api/v1/categories/'.$category->id)->assertUnprocessable();
        $this->patchJson('/api/v1/categories/'.$category->id, ['active' => false])->assertUnprocessable();
        $this->postJson($path.'/archive')->assertOk()->assertJsonPath('data.active', false);
        $this->withHeader('Idempotency-Key', 'inactive')->postJson($path.'/stock-movements', ['delta' => 1, 'reason' => 'restock'])->assertUnprocessable();
        $this->postJson($path.'/restore')->assertOk()->assertJsonPath('data.active', true);
        $this->assertDatabaseHas('products', ['id' => $product['id'], 'stock_qty' => 3]);
    }

    public function test_exact_lookup_disambiguates_legacy_codes_and_preserves_zeroes(): void
    {
        [$store, , $token] = $this->merchant('owner');
        $category = $store->categories()->create(['name' => 'Food', 'active' => true]);
        $item = ['category_id' => $category->id, 'name' => 'Orange', 'name_ar' => 'برتقال', 'active' => true, 'price' => 2, 'cost' => 1];
        $store->products()->create($item + ['sku' => '0007']);
        $store->products()->create($item + ['barcode' => '0007']);
        $zero = $store->products()->create($item + ['sku' => '0']);
        $this->withToken($token)->getJson('/api/v1/products/find-by-code?code=0007')->assertUnprocessable();
        $this->getJson('/api/v1/products/find-by-code?matches=1&code=٠٠٠٧')->assertOk()->assertJsonCount(2, 'data');
        $this->getJson('/api/v1/products/find-by-code?code=7')->assertOk()->assertJsonPath('data', null);
        $this->getJson('/api/v1/products/find-by-code?code=0')->assertOk()->assertJsonPath('data.id', $zero->id);
        $this->getJson('/api/v1/products?search=0')->assertOk()->assertJsonCount(3, 'data');
        $this->withHeader('Idempotency-Key', 'blocked')->postJson('/api/v1/products', $this->productPayload($category->id, 'NEW', '0'))->assertUnprocessable();
        $this->withHeader('Idempotency-Key', 'simple')->postJson('/api/v1/products', ['name' => 'قهوة', 'barcode' => '٠٣', 'price' => 1.05])
            ->assertCreated()->assertJsonPath('data.barcode', '03')->assertJsonPath('data.price', 1.05);
        $this->getJson('/api/v1/products?search=0')->assertOk()->assertJsonCount(4, 'data');
    }

    public function test_sparse_import_updates_only_the_columns_previewed_and_handles_arabic_codes(): void
    {
        [$store, , $token] = $this->merchant('owner');
        $cat = $store->categories()->create(['name' => 'Food', 'name_ar' => 'طعام', 'active' => true]);
        $first = $this->withToken($token)->withHeader('Idempotency-Key', 'one')->postJson('/api/v1/products', $this->productPayload($cat->id, '0', '009'))->json('data');
        $rows = [['name' => 'Olives', 'nameAr' => 'زيتون', 'category' => 'طعام', 'price' => '١٫٠٥', 'sku' => '٠', 'barcode' => '', 'cost' => '']];
        $args = ['rows' => $rows, 'policy' => 'update'];
        $preview = $this->postJson('/api/v1/products/import/preview', $args)->assertOk()->assertJsonPath('data.summary.update', 1)
            ->assertJsonPath('data.rows.0.previous.price', 10)->assertJsonPath('data.rows.0.data.price', 1.05)
            ->assertJsonPath('data.rows.0.data.sku', '0')->json('data.previewId');
        $this->withHeader('Idempotency-Key', 'batch')->postJson('/api/v1/products/import/apply', $args + ['previewId' => $preview])
            ->assertOk()->assertJsonPath('data.products.0.id', $first['id'])
            ->assertJsonPath('data.products.0.cost', 4)->assertJsonPath('data.products.0.trackStock', true)
            ->assertJsonPath('data.products.0.stockQty', 4)->assertJsonPath('data.products.0.barcode', '009');
        $this->assertDatabaseCount('stock_movements', 1);
    }

    public function test_import_rejects_unreviewed_and_stale_changes_without_partial_writes(): void
    {
        [$store, , $token] = $this->merchant('owner');
        $cat = $store->categories()->create(['name' => 'Food', 'active' => true]);
        $first = $this->withToken($token)->withHeader('Idempotency-Key', 'one')->postJson('/api/v1/products', $this->productPayload($cat->id))->json('data');
        $item = ['name' => 'Item', 'category' => 'Food', 'price' => '5.90', 'sku' => 'SKU-1'];
        $args = ['policy' => 'update', 'rows' => [[...$item, 'sku' => 'new'], $item]];
        $this->postJson('/api/v1/products/import/preview', ['rows' => [$item]])->assertOk()->assertJsonPath('data.summary.invalid', 1);
        $previewId = $this->postJson('/api/v1/products/import/preview', $args)->assertOk()->assertJsonPath('data.summary.update', 1)->json('data.previewId');
        $this->withHeader('Idempotency-Key', 'batch')->postJson('/api/v1/products/import/apply', $args)->assertUnprocessable();
        $this->patchJson('/api/v1/products/'.$first['id'], ['price' => 7])->assertOk();
        $this->postJson('/api/v1/products/import/apply', $args + compact('previewId'))->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['previewId']]]);
        $this->assertDatabaseCount('products', 1);
        $this->assertDatabaseHas('products', ['id' => $first['id'], 'price' => 7]);
        $this->assertDatabaseCount('catalog_import_batches', 0);
    }

    public function test_import_rejects_archives_code_collisions_extra_decimals_and_bad_units(): void
    {
        [$store, , $token] = $this->merchant('owner');
        $cat = $store->categories()->create(['name' => 'Food', 'active' => true]);
        $first = $this->withToken($token)->withHeader('Idempotency-Key', 'one')->postJson('/api/v1/products', $this->productPayload($cat->id))->json('data');
        $item = ['name' => 'Item', 'category' => 'Food', 'price' => '1.50'];
        $rows = [
            $item + ['sku' => 'SKU-1'], $item + ['barcode' => '111'], [...$item, 'price' => '1.001'], [...$item, 'price' => '1e6'],
            $item + ['unit' => 'CASE'], $item + ['cost' => '-1'], $item + ['active' => 'maybe'], $item + ['stockQty' => 2],
            $item + ['sku' => 'Z'], $item + ['barcode' => 'Z'], $item + ['trackStock' => true, 'openingQty' => '0.125'],
        ];
        $this->postJson('/api/v1/products/import/preview', ['rows' => $rows, 'policy' => 'update'])
            ->assertOk()->assertJsonPath('data.summary.invalid', 9)
            ->assertJsonPath('data.rows.1.errors.0', 'duplicate_target')
            ->assertJsonPath('data.rows.2.errors.0', 'price_invalid')
            ->assertJsonPath('data.rows.9.errors.0', 'code_duplicate_in_file');
        $this->postJson('/api/v1/products/'.$first['id'].'/archive')->assertOk();
        $this->postJson('/api/v1/products/import/preview', ['rows' => [$rows[0]], 'policy' => 'update'])
            ->assertOk()->assertJsonPath('data.rows.0.errors.0', 'archived_product');
    }

    public function test_quantity_grouping_cannot_rescale_imported_stock_thresholds_or_costs(): void
    {
        [$store, , $token] = $this->merchant('owner');
        $store->categories()->create(['name' => 'Food', 'active' => true]);
        $row = [
            'name' => 'Olive oil', 'category' => 'Food', 'price' => '١٢٫٥٠', 'unit' => 'liter',
            'trackStock' => 'yes', 'openingQty' => '١٢،٠٠٠', 'lowStockThreshold' => '٣،٠٠٠',
            'costAmount' => '١٠٠', 'costQuantity' => '١٢،٠٠٠',
        ];
        $this->withToken($token)->postJson('/api/v1/products/import/preview', ['policy' => 'create', 'rows' => [$row]])
            ->assertOk()->assertJsonPath('data.summary.invalid', 1)
            ->assertJsonFragment(['errors' => ['lowStockThreshold_invalid', 'openingQty_invalid', 'cost_basis_invalid']]);
        $this->assertSame(0, $store->products()->count());
    }

    public function test_import_new_stock_is_traceable_to_one_batch_and_recovers_a_lost_response(): void
    {
        [$store, , $token] = $this->merchant('owner');
        $store->categories()->create(['name' => 'Food', 'active' => true]);
        $args = ['policy' => 'create', 'rows' => [['name' => 'Olives', 'category' => 'Food', 'price' => '10', 'sku' => '001', 'unit' => 'kg', 'trackStock' => 'yes', 'cost' => '4.00', 'openingQty' => '۰٫۱۲۵']]];
        $this->withToken($token)->withHeader('Idempotency-Key', 'batch');
        $previewId = $this->postJson('/api/v1/products/import/preview', $args)->assertOk()->assertJsonPath('data.summary.create', 1)->json('data.previewId');
        $this->postJson('/api/v1/products/import/apply', $args + compact('previewId'))->assertOk()->assertJsonPath('data.products.0.stockQty', 0.125);
        $this->postJson('/api/v1/products/import/apply', $args + compact('previewId'))->assertOk();
        $this->postJson('/api/v1/products/import/preview', $args)->assertOk()->assertJsonPath('data.applied', true);
        $this->assertDatabaseCount('products', 1);
        $this->assertDatabaseCount('stock_movements', 1);
        $batch = DB::table('catalog_import_batches')->first();
        $this->assertDatabaseHas('stock_movements', ['reference_type' => 'catalog_import', 'reference_id' => $batch->id, 'delta' => 0.125, 'unit_cost_snapshot' => 4]);
    }

    public function test_import_creates_exact_costs_in_an_empty_branch_and_sales_use_them(): void
    {
        [$store, , $token] = $this->merchant('owner');
        $store->categories()->create(['name' => 'Food', 'active' => true]);
        $url = '/api/v1/products/import';
        $rows = [
            ['name' => 'Tea', 'price' => '0.01', 'cost' => '', 'costAmount' => '4.00', 'costQuantity' => '1000'],
            ['name' => 'Coffee', 'price' => '1.20', 'costAmount' => '٩٩٦٫٠٠', 'costQuantity' => '١٠٠٠'],
            ['name' => 'Free', 'price' => '0.01', 'cost' => '0.00'],
            ['name' => 'Unknown', 'price' => '1', 'cost' => ''],
        ];
        $rows = array_map(fn ($row) => $row + ['category' => 'Food', 'trackStock' => true, 'openingQty' => '1000'], $rows);
        $this->withToken($token)->withHeader('Idempotency-Key', 'import');
        $previewId = $this->postJson("$url/preview", compact('rows'))->assertOk()->assertJsonPath('data.summary.create', 4)
            ->assertJsonPath('data.rows.0.data.costBasis', ['amount' => 4, 'quantity' => 1000])->json('data.previewId');
        $edited = $rows;
        $edited[0]['costAmount'] = '3.99';
        $this->postJson("$url/apply", ['rows' => $edited, 'previewId' => $previewId])->assertUnprocessable();
        $this->assertSame(0, $store->products()->count());
        $saved = $this->postJson("$url/apply", compact('rows', 'previewId'))->assertOk()
            ->assertJsonPath('data.products.1.costBasis.amount', 996)->assertJsonPath('data.products.2.cost', 0)
            ->assertJsonMissingPath('data.products.2.costBasis')->assertJsonPath('data.products.3.cost', null)->json('data.products');
        $this->postJson("$url/apply", compact('rows', 'previewId'))->assertOk();
        $this->assertDatabaseCount('stock_movements', 4);
        $session = $this->withHeader('Idempotency-Key', 'open')->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])
            ->assertCreated()->json('data.id');
        foreach ([[400, 10, 6], [99600, 1200, 204], [null, 10, 10]] as $i => [$cents, $sale, $margin]) {
            $id = $saved[$i]['id'];
            $basis = ['cost_basis_cents' => $cents, 'cost_basis_units' => $cents ? 1_000_000 : null];
            $this->assertDatabaseHas('products', ['id' => $id] + $basis);
            $this->assertDatabaseHas('stock_movements', ['product_id' => $id, 'reference_type' => 'catalog_import'] + $basis);
            $this->withHeader('Idempotency-Key', "sale-$i")->postJson('/api/v1/orders', [
                'cashSessionId' => $session, 'items' => [['productId' => $id, 'quantity' => 1000]],
                'payments' => [['method' => 'cash', 'amount' => $sale, 'tenderedAmount' => $sale]],
            ])->assertCreated();
            $this->assertDatabaseHas('order_items', ['product_id' => $id] + $basis);
            $report = $this->getJson('/api/v1/reports/range')->assertOk()->json('data.products');
            $this->assertSame($margin, collect($report)->firstWhere('id', $id)['margin']);
        }
    }

    public function test_import_checks_cost_pairs_and_never_overwrites_a_newer_basis(): void
    {
        [$store, , $token] = $this->merchant('owner');
        $store->categories()->create(['name' => 'Food', 'active' => true]);
        $url = '/api/v1/products/import';
        $row = ['sku' => 'A', 'name' => 'Tea', 'category' => 'Food', 'price' => '1', 'costAmount' => '4.00', 'costQuantity' => '1000'];
        $this->withToken($token)->withHeader('Idempotency-Key', 'import');
        $invalid = [['cost' => '0.00'], ['costAmount' => '4.001'], ['costAmount' => '.50'], ['costAmount' => '1.'],
            ['costQuantity' => '.25', 'unit' => 'kg'], ['costQuantity' => '0'], ['costAmount' => ''],
            ['costQuantity' => ''], ['costQuantity' => '1.5'], ['costQuantity' => '1.0001'],
            ['unit' => 'kg', 'costAmount' => '9999999999.99', 'costQuantity' => '0.001']];
        $rows = array_map(fn ($patch, $i) => ['sku' => "bad-$i"] + $patch + $row, $invalid, array_keys($invalid));
        $previewId = $this->postJson("$url/preview", compact('rows'))->assertOk()
            ->assertJsonPath('data.summary.invalid', count($rows))->json('data.previewId');
        $this->postJson("$url/apply", compact('rows', 'previewId'))->assertUnprocessable();
        $this->assertDatabaseCount('products', 0);

        $rows = [$row];
        $previewId = $this->postJson("$url/preview", compact('rows'))->assertOk()->json('data.previewId');
        $this->postJson("$url/apply", compact('rows', 'previewId'))->assertOk();
        $edit = ['policy' => 'update', 'rows' => [['name' => 'Green tea'] + $row]];
        $this->withHeader('Idempotency-Key', 'edit');
        $previewId = $this->postJson("$url/preview", $edit)->assertOk()->assertJsonPath('data.summary.update', 1)->json('data.previewId');
        $store->products()->update(['cost_basis_cents' => 399]);
        $this->postJson("$url/apply", $edit + compact('previewId'))->assertUnprocessable()->assertJsonValidationErrors('previewId', 'error.fields');
        $this->postJson("$url/preview", $edit)->assertOk()->assertJsonPath('data.rows.0.errors', ['cost_basis_conflict']);
        $this->assertDatabaseHas('products', ['name' => 'Tea', 'cost' => 0, 'cost_basis_cents' => 399]);
    }

    public function test_changing_an_imported_unit_requires_a_reviewed_cost_for_the_new_unit(): void
    {
        [$store, , $token] = $this->merchant('owner');
        $store->categories()->create(['name' => 'Food', 'active' => true]);
        $this->withToken($token)->withHeader('Idempotency-Key', 'import');
        $row = ['category' => 'Food', 'price' => '1', 'unit' => 'kg', 'costAmount' => '1.00', 'costQuantity' => '1.5'];
        $rows = [['name' => 'Tea'] + $row, ['name' => 'Coffee'] + $row, ['name' => 'Rice'] + $row];
        $url = '/api/v1/products/import';
        $previewId = $this->postJson("$url/preview", compact('rows'))->assertOk()->json('data.previewId');
        $saved = $this->postJson("$url/apply", compact('rows', 'previewId'))->assertOk()->json('data.products');
        $id = $saved[0]['id'];
        $url = "/api/v1/products/$id";
        $expectedCost = ['amountCents' => 100, 'quantityUnits' => 1500];
        $this->patchJson($url, ['unit' => 'kg', 'cost' => 0.67])->assertOk()->assertJsonPath('data.costBasis.quantity', 1.5);
        foreach ([[], compact('expectedCost'), ['cost' => 0.67], ['cost' => 0.67, 'expectedCost' => 67],
            ['cost' => 0, 'expectedCost' => ['amountCents' => 200, 'quantityUnits' => 3000]]] as $patch) {
            $this->patchJson($url, ['unit' => 'piece', 'price' => 5] + $patch)
                ->assertUnprocessable()->assertJsonValidationErrors('expectedCost', 'error.fields');
        }
        $this->assertDatabaseHas('products', ['id' => $id, 'unit' => 'kg', 'price' => 1, 'cost_basis_cents' => 100, 'cost_basis_units' => 1500]);
        foreach ([0.67, 0, null] as $i => $cost) {
            $path = '/api/v1/products/'.$saved[$i]['id'];
            $edit = ['unit' => 'piece', 'expectedSaleUnit' => 'kg'] + compact('cost', 'expectedCost');
            $this->patchJson($path, $edit)->assertOk()->assertJsonPath('data.unit', 'piece')
                ->assertJsonPath('data.cost', $cost)->assertJsonMissingPath('data.costBasis');
            $this->patchJson($path, $edit)->assertOk();
        }
        $this->patchJson($url, ['cost' => 2.50, 'expectedCost' => 67, 'expectedSaleUnit' => 'kg'])
            ->assertUnprocessable()->assertJsonValidationErrors('expectedSaleUnit', 'error.fields');
        $this->patchJson($url, ['unit' => 'box'])->assertOk()->assertJsonPath('data.cost', 0.67);
        $session = $this->withHeader('Idempotency-Key', 'open')->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])
            ->assertCreated()->json('data.id');
        $this->withHeader('Idempotency-Key', 'sale')->postJson('/api/v1/orders', [
            'cashSessionId' => $session, 'items' => [['productId' => $id, 'quantity' => 3]],
            'payments' => [['method' => 'cash', 'amount' => 3, 'tenderedAmount' => 3]],
        ])->assertCreated();
        $this->assertDatabaseHas('order_items', ['product_id' => $id, 'unit_cost_snapshot' => 0.67, 'cost_basis_cents' => null, 'cost_basis_units' => null]);
        $this->getJson('/api/v1/reports/range')->assertOk()->assertJsonPath('data.summary.grossMargin', 0.99);
        $this->patchJson($url, ['unit' => 'piece', 'cost' => 0])->assertUnprocessable()->assertJsonValidationErrors('unit', 'error.fields');
    }

    public function test_unit_edits_reconcile_thresholds_and_reject_drafts_for_another_unit(): void
    {
        [$store, , $token] = $this->merchant('owner');
        $product = $store->products()->create(['name' => 'Rice', 'unit' => 'kg', 'price' => 5, 'cost' => 2,
            'track_stock' => true, 'low_stock_threshold' => 0.125]);
        $url = "/api/v1/products/$product->id";
        $this->withToken($token);
        $change = ['unit' => 'piece', 'price' => 1, 'expectedSaleUnit' => 'kg'];
        foreach ([[], ['lowStockThreshold' => 0.125], ['lowStockThreshold' => null]] as $threshold) {
            $this->patchJson($url, $change + $threshold)->assertUnprocessable()->assertJsonValidationErrors('lowStockThreshold', 'error.fields');
        }
        $this->assertDatabaseHas('products', ['id' => $product->id, 'price' => 5, 'unit' => 'kg', 'low_stock_threshold' => 0.125]);
        $change['lowStockThreshold'] = 3;
        $this->patchJson($url, $change)->assertOk()->assertJsonPath('data.lowStockThreshold', 3);
        $this->patchJson($url, $change)->assertOk();
        foreach ([['price' => 9], ['cost' => 2.50, 'expectedCost' => 200], ['lowStockThreshold' => 0.5], ['lowStockThreshold' => 1],
            ['trackStock' => false], ['unit' => 'piece', 'lowStockThreshold' => 4], ['unit' => 'piece', 'stockQty' => 3]] as $patch) {
            $this->patchJson($url, $patch + ['expectedSaleUnit' => 'kg'])->assertUnprocessable()
                ->assertJsonValidationErrors('expectedSaleUnit', 'error.fields');
        }
        $this->assertDatabaseHas('products', ['id' => $product->id, 'unit' => 'piece', 'price' => 1, 'track_stock' => true, 'cost' => 2, 'low_stock_threshold' => 3]);
        $this->patchJson($url, ['unit' => 'box'])->assertUnprocessable()->assertJsonValidationErrors('lowStockThreshold', 'error.fields');
        $this->patchJson($url, ['trackStock' => false, 'expectedSaleUnit' => 'piece'])->assertOk()
            ->assertJsonPath('data.trackStock', false)->assertJsonPath('data.lowStockThreshold', 3);
        $this->patchJson($url, ['trackStock' => true, 'expectedSaleUnit' => 'piece', 'lowStockThreshold' => 0])->assertOk();
        $this->assertDatabaseHas('products', ['id' => $product->id, 'unit' => 'piece', 'track_stock' => true, 'low_stock_threshold' => 0]);
        $this->patchJson($url, ['unit' => 'kg', 'lowStockThreshold' => 0.125])->assertOk();
        $this->patchJson($url, ['unit' => 'piece', 'trackStock' => false])->assertOk()->assertJsonPath('data.lowStockThreshold', 0);
        $this->patchJson($url, ['unit' => 'kg', 'trackStock' => true])->assertUnprocessable()->assertJsonValidationErrors('lowStockThreshold', 'error.fields');
        $this->patchJson($url, ['unit' => 'kg', 'trackStock' => true, 'lowStockThreshold' => 0])->assertOk();
    }

    public function test_cashier_cannot_preview_or_apply_a_cost_pair(): void
    {
        [, , $token] = $this->merchant('cashier');
        $input = ['rows' => [['name' => 'Tea', 'category' => 'Food', 'price' => '1', 'costAmount' => '4', 'costQuantity' => '1000']]];
        $this->withToken($token)->withHeader('Idempotency-Key', 'import');
        $this->postJson('/api/v1/products/import/preview', $input)->assertForbidden();
        $this->postJson('/api/v1/products/import/apply', $input + ['previewId' => str_repeat('a', 64)])->assertForbidden();
        $this->assertDatabaseCount('products', 0);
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
