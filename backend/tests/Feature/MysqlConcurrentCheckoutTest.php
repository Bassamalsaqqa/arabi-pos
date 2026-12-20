<?php

namespace Tests\Feature;

use App\Models\CashSession;
use App\Models\Category;
use App\Models\Product;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use App\Support\CheckoutService;
use Illuminate\Foundation\Testing\DatabaseTruncation;
use Illuminate\Support\Facades\Concurrency;
use PHPUnit\Framework\Attributes\Group;
use Tests\TestCase;

#[Group('mysql-concurrency')]
class MysqlConcurrentCheckoutTest extends TestCase
{
    use DatabaseTruncation;

    public function test_concurrent_duplicate_checkout_commits_once(): void
    {
        if (config('database.default') !== 'mysql') {
            $this->markTestSkipped('MySQL-only concurrency test.');
        }

        [$store, $user, $session, $product] = $this->fixture();
        $input = [
            'cashSessionId' => $session->id,
            'items' => [['productId' => $product->id, 'quantity' => 1, 'modifiers' => []]],
            'discount' => 0,
            'payments' => [['method' => 'card', 'terminalConfirmed' => true, 'amount' => 10]],
        ];
        $task = fn (): string => app(CheckoutService::class)->complete(
            Store::findOrFail($store->id), User::findOrFail($user->id), $input, 'concurrent-sale-1',
        )[0]->id;

        $ids = Concurrency::driver('process')->run([$task, $task]);

        $this->assertSame($ids[0], $ids[1]);
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('payments', 1);
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 1]);
        $this->assertDatabaseHas('stock_movements', ['product_id' => $product->id, 'delta' => -1, 'reason' => 'sale']);
    }

    /** @return array{Store, User, CashSession, Product} */
    private function fixture(): array
    {
        $tenant = Tenant::create(['company_code' => 'race-shop', 'name' => 'Race', 'owner_name' => 'Owner', 'owner_email' => 'race@test.local', 'plan' => 'trial', 'status' => 'active']);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => 'Store', 'currency' => 'ILS']);
        $user = User::create(['tenant_id' => $tenant->id, 'name' => 'Owner', 'username' => 'owner', 'password' => 'password123', 'active' => true]);
        $user->stores()->attach($store->id, ['role' => 'owner']);
        $category = Category::create(['store_id' => $store->id, 'name' => 'Products', 'sort_order' => 0, 'active' => true]);
        $product = Product::create(['store_id' => $store->id, 'category_id' => $category->id, 'name' => 'Item', 'price' => 10, 'cost' => 4, 'active' => true, 'track_stock' => true, 'stock_qty' => 2, 'low_stock_threshold' => 0, 'unit' => 'piece', 'product_type' => 'retail_item']);
        $session = CashSession::create(['store_id' => $store->id, 'opened_by_user_id' => $user->id, 'opened_at' => now(), 'opening_float' => 0, 'status' => 'open', 'open_key' => $store->id]);

        return [$store, $user, $session, $product];
    }
}
