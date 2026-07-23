<?php

namespace Tests\Feature;

use App\Models\Category;
use App\Models\Customer;
use App\Models\Product;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Tests\TestCase;

class HeldOrderApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_held_order_persists_snapshot_without_financial_or_stock_effects(): void
    {
        [$store, , $token, $product] = $this->fixture('held-shop');
        $customer = Customer::create(['store_id' => $store->id, 'name' => 'Customer', 'total_debt' => 0]);

        $held = $this->withToken($token)->postJson('/api/v1/held-orders', [
            'items' => [['productId' => $product->id, 'quantity' => 2, 'modifiers' => []]],
            'orderDiscount' => ['type' => 'fixed', 'value' => 2, 'reasonCode' => 'promotion'],
            'paymentMethod' => 'debt',
            'customerId' => $customer->id,
            'note' => 'Pickup at noon',
        ])->assertCreated()
            ->assertJsonPath('data.status', 'active')
            ->assertJsonPath('data.items.0.name', 'Coffee')
            ->assertJsonPath('data.items.0.unitPrice', 10)
            ->assertJsonPath('data.subtotal', 20)
            ->assertJsonPath('data.discount', 2)
            ->assertJsonPath('data.total', 18)
            ->assertJsonPath('data.customerId', $customer->id)
            ->json('data');

        $this->assertStringStartsWith('H-', $held['ticketLabel']);
        $this->assertDatabaseHas('held_orders', [
            'id' => $held['id'], 'store_id' => $store->id, 'status' => 'active',
        ]);
        $this->assertDatabaseHas('held_order_items', [
            'held_order_id' => $held['id'], 'product_id' => $product->id,
            'name' => 'Coffee', 'unit_price' => 10, 'quantity' => 2,
        ]);
        $this->assertDatabaseHas('business_audit_logs', [
            'store_id' => $store->id, 'action' => 'held_order.created',
            'target_id' => $held['id'],
        ]);
        $this->assertDatabaseCount('orders', 0);
        $this->assertDatabaseCount('payments', 0);
        $this->assertDatabaseCount('stock_movements', 0);
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 10]);
    }

    public function test_active_held_orders_are_store_scoped_and_consumed_once(): void
    {
        [, , $token, $product] = $this->fixture('first-shop');
        [, , $otherToken] = $this->fixture('other-shop');

        $held = $this->withToken($token)->postJson('/api/v1/held-orders', [
            'items' => [['productId' => $product->id, 'quantity' => 1, 'modifiers' => []]],
            'paymentMethod' => 'cash',
        ])->assertCreated()->json('data');

        Auth::forgetGuards();
        $this->flushHeaders()->withToken($otherToken)->getJson('/api/v1/held-orders')
            ->assertOk()->assertJsonCount(0, 'data');
        $this->withToken($otherToken)->postJson('/api/v1/held-orders/'.$held['id'].'/consume')
            ->assertNotFound();

        Auth::forgetGuards();
        $this->flushHeaders()->withToken($token)->getJson('/api/v1/held-orders')
            ->assertOk()->assertJsonCount(1, 'data');
        $this->withToken($token)->postJson('/api/v1/held-orders/'.$held['id'].'/consume')
            ->assertOk()->assertJsonPath('data.status', 'consumed');
        $this->withToken($token)->postJson('/api/v1/held-orders/'.$held['id'].'/consume')
            ->assertUnprocessable();
        $this->withToken($token)->getJson('/api/v1/held-orders')
            ->assertOk()->assertJsonCount(0, 'data');
    }

    public function test_cancel_is_audited_and_never_hard_deletes_the_ticket(): void
    {
        [$store, , $token, $product] = $this->fixture('cancel-shop');
        $held = $this->withToken($token)->postJson('/api/v1/held-orders', [
            'items' => [['productId' => $product->id, 'quantity' => 1, 'modifiers' => []]],
            'paymentMethod' => 'card',
        ])->assertCreated()->json('data');

        $this->withToken($token)->postJson('/api/v1/held-orders/'.$held['id'].'/cancel')
            ->assertOk()->assertJsonPath('data.status', 'cancelled');
        $this->assertDatabaseHas('held_orders', [
            'id' => $held['id'], 'status' => 'cancelled',
        ]);
        $this->assertDatabaseHas('business_audit_logs', [
            'store_id' => $store->id, 'action' => 'held_order.cancelled',
            'target_id' => $held['id'],
        ]);
    }

    /** @return array{Store, User, string, Product} */
    private function fixture(string $companyCode): array
    {
        $tenant = Tenant::create([
            'company_code' => $companyCode, 'name' => $companyCode,
            'owner_name' => 'Owner', 'owner_email' => $companyCode.'@test.local',
            'plan' => 'trial', 'status' => 'active',
        ]);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => 'Store', 'currency' => 'ILS']);
        $user = User::create([
            'tenant_id' => $tenant->id, 'name' => 'Owner',
            'username' => 'owner', 'password' => 'password123', 'active' => true,
        ]);
        $user->stores()->attach($store->id, ['role' => 'owner']);
        $category = Category::create([
            'store_id' => $store->id, 'name' => 'Products',
            'sort_order' => 0, 'active' => true,
        ]);
        $product = Product::create([
            'store_id' => $store->id, 'category_id' => $category->id,
            'name' => 'Coffee', 'price' => 10, 'cost' => 4,
            'active' => true, 'track_stock' => true, 'stock_qty' => 10,
            'low_stock_threshold' => 2, 'unit' => 'piece',
            'product_type' => 'retail_item',
        ]);
        $token = $this->postJson('/api/v1/auth/login', [
            'companyCode' => $companyCode, 'username' => 'owner',
            'password' => 'password123',
        ])->assertOk()->json('data.token');

        return [$store, $user, $token, $product];
    }
}
