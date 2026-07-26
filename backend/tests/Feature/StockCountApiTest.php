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
        $count = $this->withToken($token)->postJson('/api/v1/stock-counts', ['name' => 'Night count', 'type' => 'full'])
            ->assertCreated()->assertJsonPath('data.items.0.expectedQuantity', 10)->json('data');
        $this->withToken($token)->postJson("/api/v1/stock-counts/{$count['id']}/submit")->assertUnprocessable();
        $this->withToken($token)->patchJson("/api/v1/stock-counts/{$count['id']}/items/{$count['items'][0]['id']}", ['countedQuantity' => 8])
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
        $this->withToken($token)->postJson('/api/v1/stock-counts', ['name' => 'Cycle', 'type' => 'cycle', 'productIds' => [$foreign->id]])->assertUnprocessable();
        $this->assertDatabaseCount('stock_counts', 0);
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
