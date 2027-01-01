<?php

namespace Tests\Feature;

use App\Models\Product;
use App\Models\StockMovement;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class StockCountApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_full_count_snapshots_requires_complete_count_and_posts_variances_once(): void
    {
        [$store, $token] = $this->merchant('owner');
        $product = Product::create([
            'store_id' => $store->id, 'name' => 'Cola', 'category_id' => null, 'price' => 3, 'cost' => 1,
            'active' => true, 'track_stock' => true, 'stock_qty' => 10, 'low_stock_threshold' => 2,
            'unit' => 'piece', 'product_type' => 'retail_item',
        ]);
        $count = $this->withToken($token)->withHeader('Idempotency-Key', 'start')->postJson('/api/v1/stock-counts', ['name' => 'Night count', 'type' => 'full'])
            ->assertCreated()->assertJsonPath('data.items.0.expectedQuantity', 10)->json('data');
        $this->withToken($token)->postJson("/api/v1/stock-counts/{$count['id']}/submit")->assertUnprocessable();
        $this->withToken($token)->withHeader('Idempotency-Key', 'line')->patchJson("/api/v1/stock-counts/{$count['id']}/items/{$count['items'][0]['id']}", ['countedQuantity' => 8, 'revision' => 0, 'reviewVersion' => 0, 'stockVersion' => 0])
            ->assertOk()->assertJsonPath('data.items.0.variance', -2);
        $this->withToken($token)->postJson("/api/v1/stock-counts/{$count['id']}/submit")->assertOk()->assertJsonPath('data.status', 'review');
        $this->withToken($token)->postJson("/api/v1/stock-counts/{$count['id']}/approve")->assertOk()->assertJsonPath('data.status', 'approved');
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 8]);
        $this->assertDatabaseHas('stock_movements', ['reference_type' => 'stock_count', 'reference_id' => $count['id'], 'delta' => -2]);
        $movementCount = StockMovement::query()->where('reference_id', $count['id'])->count();
        $this->withToken($token)->postJson("/api/v1/stock-counts/{$count['id']}/approve")->assertOk();
        $this->assertSame($movementCount, StockMovement::query()->where('reference_id', $count['id'])->count());
    }

    public function test_cycle_count_is_store_scoped(): void
    {
        [$store, $token] = $this->merchant('owner', 'one');
        [$other] = $this->merchant('owner', 'two');
        $foreign = Product::create(['store_id' => $other->id, 'name' => 'Foreign', 'price' => 1, 'cost' => 0, 'active' => true, 'track_stock' => true, 'stock_qty' => 1, 'low_stock_threshold' => 0, 'unit' => 'piece', 'product_type' => 'retail_item']);
        $this->withToken($token)->withHeader('Idempotency-Key', 'start')->postJson('/api/v1/stock-counts', ['name' => 'Cycle', 'type' => 'cycle', 'productIds' => [$foreign->id]])->assertUnprocessable();
        $this->assertDatabaseCount('stock_counts', 0);
    }

    public function test_count_reconciles_sales_before_physical_count_and_keeps_later_effects(): void
    {
        [$store, $token] = $this->merchant('owner');
        $p = $this->product($store);
        $session = $this->withToken($token)->withHeader('Idempotency-Key', 'opening')->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])
            ->assertCreated()->json('data.id');
        $sell = fn (int $qty) => $this->withHeader('Idempotency-Key', 'sale-'.$qty)->postJson('/api/v1/orders', [
            'cashSessionId' => $session, 'items' => [['productId' => $p->id, 'quantity' => $qty, 'modifiers' => []]],
            'payments' => [['method' => 'cash', 'amount' => 3 * $qty, 'tenderedAmount' => 3 * $qty, 'changeAmount' => 0]],
        ])->assertCreated();
        [$count, $line] = $this->start();
        $sell(2);
        $this->assertSame(8.0, $p->refresh()->stock_qty);
        $saved = $this->withHeader('Idempotency-Key', 'count-eight')->patchJson($line, [
            'countedQuantity' => 8, 'reviewVersion' => 0, 'stockVersion' => 1, 'revision' => 0,
        ])->assertOk();
        $this->postJson($count.'/submit')->assertOk();
        $sell(1);
        $this->postJson($count.'/approve')->assertOk();
        $this->assertSame(7.0, $p->refresh()->stock_qty);
        $this->getJson($count)->assertJsonPath('data.items.0.approvedQuantity', 7);
        $saved->assertJsonPath('data.items.0.expectedQuantity', 10)->assertJsonPath('data.items.0.atCount', 8)
            ->assertJsonPath('data.items.0.variance', 0)->assertJsonPath('data.items.0.countedVersion', 1);
        $this->assertDatabaseCount('stock_movements', 2);
        $this->assertDatabaseCount('orders', 2);
        $this->assertSame(9.0, (float) $store->orders()->sum('total'));
    }

    public function test_pending_count_rejects_competing_edits_and_a_stale_stock_observation(): void
    {
        [$store, $token] = $this->merchant('owner');
        $p = $this->product($store);
        $this->withToken($token);
        [$count, $line] = $this->start();
        $body = ['revision' => 0, 'reviewVersion' => 0, 'stockVersion' => 0, 'countedQuantity' => 9];
        $this->withHeader('Idempotency-Key', 'one')->patchJson($line, $body)->assertOk();
        $this->withHeader('Idempotency-Key', 'two')->patchJson($line, [...$body, 'countedQuantity' => 7])->assertUnprocessable();
        $this->withHeader('Idempotency-Key', 'waste')->postJson('/api/v1/products/'.$p->id.'/stock-movements', ['delta' => -1, 'reason' => 'waste'])->assertCreated();
        $this->withHeader('Idempotency-Key', 'one')->patchJson($line, $body)->assertOk()->assertJsonPath('data.items.0.variance', -1);
        $this->withHeader('Idempotency-Key', 'three')->patchJson($line, [...$body, 'revision' => 1])->assertUnprocessable();
        $this->postJson($count.'/submit')->assertOk();
        $this->postJson($count.'/approve')->assertOk();
        $this->postJson($count.'/approve')->assertOk();
        $this->assertSame(8.0, $p->refresh()->stock_qty);
        $this->assertDatabaseCount('stock_movements', 2);
    }

    public function test_fresh_count_is_unset_and_only_explicit_zero_can_empty_the_shelf(): void
    {
        [$store, $token] = $this->merchant('owner');
        $p = $this->product($store);
        $this->withToken($token);
        [$count, $line] = $this->start();
        $this->getJson($count)->assertOk()->assertJsonPath('data.items.0.productNameAr', 'حليب')->assertJsonPath('data.items.0.countedQuantity', null);
        $this->getJson('/api/v1/stock-counts?summary=1')->assertOk()->assertJsonPath('data.rows.0.totalLines', 1)
            ->assertJsonMissingPath('data.rows.0.items');
        $this->postJson($count.'/submit')->assertUnprocessable();
        foreach ([null, '', 0.5, -1] as $i => $qty) {
            $this->withHeader('Idempotency-Key', 'invalid-'.$i)->patchJson($line, ['countedQuantity' => $qty, 'reviewVersion' => 0, 'stockVersion' => 0, 'revision' => 0])->assertUnprocessable();
        }
        $this->withHeader('Idempotency-Key', 'zero')->patchJson($line.'?line=1', ['countedQuantity' => 0, 'reviewVersion' => 0, 'stockVersion' => 0, 'revision' => 0])
            ->assertOk()->assertJsonPath('data.countedQuantity', 0)->assertJsonPath('data.revision', 1)->assertJsonMissingPath('data.items');
        $this->postJson($count.'/submit')->assertOk();
        $this->postJson($count.'/submit')->assertOk();
        $this->postJson($count.'/approve')->assertOk();
        $this->assertSame(0.0, $p->refresh()->stock_qty);
    }

    public function test_counts_never_overlap_and_legacy_uncertain_lines_must_be_recounted(): void
    {
        [$store, $token] = $this->merchant('owner');
        $p = $this->product($store);
        $this->withToken($token);
        [$count, $line] = $this->start();
        $this->postJson('/api/v1/stock-counts', ['type' => 'full', 'name' => 'Count'])->assertOk();
        $this->withHeader('Idempotency-Key', 'overlap')->postJson('/api/v1/stock-counts', ['type' => 'cycle', 'name' => 'Cycle', 'productIds' => [$p->id]])->assertUnprocessable();
        $model = $store->stockCounts()->firstOrFail();
        $model->items()->update(['counted_quantity' => 1, 'variance' => -9]);
        $model->update(['status' => 'review']);
        $this->postJson($count.'/approve')->assertUnprocessable();
        $this->postJson($count.'/reopen')->assertOk()->assertJsonPath('data.status', 'counting');
        $this->postJson($count.'/submit')->assertUnprocessable();
        $this->postJson($count.'/cancel')->assertOk();
        $this->postJson($count.'/cancel')->assertOk();
        $this->patchJson($line, ['revision' => 0, 'reviewVersion' => 0, 'stockVersion' => 0, 'countedQuantity' => 1])->assertConflict();
        $this->assertSame(10.0, $p->refresh()->stock_qty);
        $this->assertDatabaseCount('stock_movements', 0);
    }

    public function test_archive_or_negative_post_count_balance_rolls_back_the_whole_approval(): void
    {
        [$store, $token] = $this->merchant('owner');
        $one = $this->product($store);
        $two = $this->product($store);
        $data = $this->withToken($token)->withHeader('Idempotency-Key', 'count')->postJson('/api/v1/stock-counts', ['name' => 'Count', 'type' => 'full'])->json('data');
        $path = '/api/v1/stock-counts/'.$data['id'];
        foreach ($data['items'] as $i => $item) {
            $this->withHeader('Idempotency-Key', 'line-'.$i)->patchJson($path.'/items/'.$item['id'], [
                'revision' => 0, 'reviewVersion' => 0, 'stockVersion' => 0, 'countedQuantity' => 0,
            ])->assertOk();
        }
        $this->postJson($path.'/submit')->assertOk();
        $two->update(['active' => false]);
        $this->postJson($path.'/approve')->assertUnprocessable();
        $two->update(['active' => true]);
        $this->withHeader('Idempotency-Key', 'after')->postJson('/api/v1/products/'.$two->id.'/stock-movements', ['reason' => 'damage', 'delta' => -2])->assertCreated();
        $this->postJson($path.'/approve')->assertUnprocessable();
        $this->assertSame(10.0, $one->refresh()->stock_qty);
        $this->assertSame(8.0, $two->refresh()->stock_qty);
        $this->assertDatabaseCount('stock_movements', 1);
    }

    public function test_pre_upgrade_overlapping_observations_cannot_both_correct_the_same_shelf(): void
    {
        [$store,$token] = $this->merchant('owner');
        $product = $this->product($store);
        $this->withToken($token);
        $paths = [];
        foreach (['First', 'Second'] as $name) {
            $count = $store->stockCounts()->create(['name' => $name, 'status' => 'review', 'type' => 'full', 'review_version' => 1]);
            $count->items()->create(['product_id' => $product->id, 'product_name' => $product->name, 'unit' => 'piece', 'expected_quantity' => 10,
                'counted_quantity' => 8, 'variance' => -2, 'stock_at_count' => 10, 'counted_at' => now(), 'counted_version' => 0, 'revision' => 1]);
            $paths[] = '/api/v1/stock-counts/'.$count->id;
        }
        foreach ($paths as $path) {
            $this->postJson($path.'/approve', ['reviewVersion' => 1])->assertUnprocessable();
        }
        $this->postJson($paths[1].'/cancel', ['reviewVersion' => 1])->assertOk();
        $this->postJson($paths[0].'/approve', ['reviewVersion' => 1])->assertOk();
        $this->assertEquals(8, $product->fresh()->stock_qty);
        $this->assertDatabaseCount('stock_movements', 1);
    }

    public function test_count_scans_must_still_identify_the_same_product_across_the_whole_branch(): void
    {
        [$store, $token] = $this->merchant('owner');
        $one = $this->product($store);
        $one->update(['barcode' => '0007']);
        $two = $this->product($store);
        $count = $this->withToken($token)->withHeader('Idempotency-Key', 'start')->postJson('/api/v1/stock-counts', [
            'type' => 'cycle', 'name' => 'Cycle', 'productIds' => [$one->id],
        ])->assertCreated()->json('data');
        $path = '/api/v1/stock-counts/'.$count['id'];
        $line = $path.'/items/'.$count['items'][0]['id'];
        $entry = ['countedQuantity' => 3, 'reviewVersion' => 0, 'stockVersion' => 0, 'revision' => 0, 'scannedCodes' => ['٠٠٠٧']];
        $one->update(['barcode' => null]);
        $two->update(['sku' => '0007']);
        $this->withHeader('Idempotency-Key', 'stale')->patchJson($line, $entry)->assertUnprocessable();
        $one->update(['barcode' => '0007']);
        $this->withHeader('Idempotency-Key', 'duplicate')->patchJson($line, $entry)->assertUnprocessable();
        $this->getJson($path)->assertJsonPath('data.items.0.countedQuantity', null);
        $two->update(['sku' => '0008']);
        $this->withHeader('Idempotency-Key', 'same')->patchJson($line, $entry)->assertOk()->assertJsonPath('data.items.0.countedQuantity', 3);
        $this->patchJson($line, $entry)->assertOk();
        $this->assertDatabaseCount('stock_movements', 0);
    }

    public function test_only_an_approved_count_can_correct_a_fractional_legacy_piece_balance(): void
    {
        [$store, $token] = $this->merchant('owner');
        $one = $this->product($store);
        $one->update(['stock_qty' => 1.5]);
        $two = $this->product($store);
        $this->withToken($token)->withHeader('Idempotency-Key', 'manual')->postJson('/api/v1/products/'.$one->id.'/stock-movements', [
            'delta' => -0.5, 'reason' => 'correction',
        ])->assertUnprocessable();
        $count = $this->withHeader('Idempotency-Key', 'balance')->postJson('/api/v1/stock-counts', ['name' => 'Balance', 'type' => 'full'])->assertCreated()->json('data');
        $path = '/api/v1/stock-counts/'.$count['id'];
        foreach ($count['items'] as $item) {
            $this->withHeader('Idempotency-Key', $item['id'])->patchJson($path.'/items/'.$item['id'], [
                'countedQuantity' => $item['productId'] === $one->id ? 1 : 9, 'reviewVersion' => 0, 'stockVersion' => 0, 'revision' => 0,
            ])->assertOk();
        }
        $this->postJson($path.'/submit')->assertOk();
        $this->postJson($path.'/approve')->assertOk();
        $this->postJson($path.'/approve')->assertOk();
        $this->assertEquals(1, $one->fresh()->stock_qty);
        $this->assertEquals(9, $two->fresh()->stock_qty);
        $this->assertDatabaseCount('stock_movements', 2);
        $this->assertDatabaseHas('stock_movements', ['product_id' => $one->id, 'reference_type' => 'stock_count',
            'reference_id' => $count['id'], 'reason' => 'correction', 'delta' => -0.5, 'balance_after' => 1]);
    }

    private function product(Store $store): Product
    {
        return $store->products()->create(['name' => 'Milk', 'name_ar' => 'حليب', 'price' => 3, 'active' => true,
            'track_stock' => true, 'stock_qty' => 10, 'unit' => 'piece', 'product_type' => 'retail_item']);
    }

    private function start(): array
    {
        $data = $this->withHeader('Idempotency-Key', 'start')->postJson('/api/v1/stock-counts', ['type' => 'full', 'name' => 'Count'])->assertCreated()->json('data');
        $path = '/api/v1/stock-counts/'.$data['id'];

        return [$path, $path.'/items/'.$data['items'][0]['id']];
    }

    private function merchant(string $role, string $suffix = 'main'): array
    {
        $tenant = Tenant::create(['company_code' => "count-$suffix", 'name' => 'Shop', 'owner_name' => 'Owner', 'owner_email' => "$suffix@test.local", 'plan' => 'trial', 'status' => 'active']);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => 'Store', 'currency' => 'ILS']);
        $user = User::create(['tenant_id' => $tenant->id, 'name' => 'Owner', 'username' => 'owner', 'password' => 'password123', 'active' => true]);
        $user->stores()->attach($store->id, ['role' => $role]);
        $token = $this->postJson('/api/v1/auth/login', ['companyCode' => $tenant->company_code, 'username' => 'owner', 'password' => 'password123'])->json('data.token');

        return [$store, $token];
    }
}
