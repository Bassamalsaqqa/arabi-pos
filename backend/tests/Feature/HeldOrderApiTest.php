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

        $held = $this->withToken($token)->withHeader('Idempotency-Key', 'hold')->postJson('/api/v1/held-orders', [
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

        $held = $this->withToken($token)->withHeader('Idempotency-Key', 'hold')->postJson('/api/v1/held-orders', [
            'items' => [['productId' => $product->id, 'quantity' => 1, 'modifiers' => []]],
            'paymentMethod' => 'cash',
        ])->assertCreated()->json('data');

        Auth::forgetGuards();
        $this->flushHeaders()->withToken($otherToken)->getJson('/api/v1/held-orders')
            ->assertOk()->assertJsonCount(0, 'data');
        $this->withToken($otherToken)->getJson('/api/v1/held-orders/'.$held['id'])
            ->assertNotFound();

        Auth::forgetGuards();
        $this->flushHeaders()->withToken($token)->getJson('/api/v1/held-orders')
            ->assertOk()->assertJsonCount(1, 'data');
        $this->withToken($token)->getJson('/api/v1/held-orders/'.$held['id'])
            ->assertOk()->assertJsonPath('data.status', 'active');
        $this->getJson('/api/v1/held-orders/'.$held['id'])->assertOk()->assertJsonPath('data.status', 'active');
        $session = $this->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated()->json('data');
        $payload = [
            'cashSessionId' => $session['id'], 'heldOrderId' => $held['id'],
            'items' => [['productId' => $product->id, 'quantity' => 1, 'expectedUnitPrice' => 10]],
            'payments' => [['method' => 'cash', 'amount' => 10, 'tenderedAmount' => 10, 'changeAmount' => 0]],
        ];
        $this->withHeader('Idempotency-Key', 'resume-key');
        $invalid = $payload;
        $invalid['payments'][0]['amount'] = 5;
        $this->postJson('/api/v1/orders', $invalid)->assertUnprocessable();
        $this->assertDatabaseHas('held_orders', ['id' => $held['id'], 'status' => 'active']);
        $sale = $this->postJson('/api/v1/orders', $payload)->assertCreated()->assertJsonPath('data.heldOrderId', $held['id'])->json('data');
        $this->postJson('/api/v1/orders', $payload)->assertOk()->assertJsonPath('data.id', $sale['id']);
        $this->withHeader('Idempotency-Key', 'other-till')->postJson('/api/v1/orders', $payload)->assertUnprocessable();
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseHas('held_orders', ['id' => $held['id'], 'status' => 'consumed']);
        $this->assertDatabaseHas('business_audit_logs', ['action' => 'held_order.consumed', 'target_id' => $held['id']]);
        $this->getJson('/api/v1/held-orders')->assertOk()->assertJsonCount(0, 'data');
    }

    public function test_lost_checkout_response_is_scoped_and_never_creates_a_second_order(): void
    {
        [, , $token, $product] = $this->fixture('lost-response');
        $session = $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated()->json('data');
        $path = '/api/v1/orders/checkout-result?cashSessionId='.$session['id'];
        $this->withHeader('Idempotency-Key', 'lost-key')->getJson($path)->assertOk()->assertJsonPath('data', null);
        $basket = ['cashSessionId' => $session['id'], 'items' => [['productId' => $product->id, 'quantity' => 1]],
            'payments' => [['method' => 'cash', 'amount' => 10, 'tenderedAmount' => 10, 'changeAmount' => 0]]];
        $sale = $this->postJson('/api/v1/orders', $basket)->assertCreated()->json('data');
        $this->getJson($path)->assertOk()->assertJsonPath('data.id', $sale['id'])->assertJsonPath('data.total', 10);
        $this->getJson($path.'-other')->assertForbidden();
        $this->postJson('/api/v1/orders', $basket)->assertOk()->assertJsonPath('data.id', $sale['id']);
        $this->assertDatabaseCount('orders', 1);
        $this->withHeader('Idempotency-Key', 'next-basket')->postJson('/api/v1/orders', $basket)->assertCreated();
        $this->assertDatabaseCount('orders', 2);
    }

    public function test_duplicate_hold_reuses_ticket_and_conflicting_draft_is_rejected(): void
    {
        [, , $token, $product] = $this->fixture('retry-hold');
        $input = ['items' => [['productId' => $product->id, 'quantity' => 1, 'expectedUnitPrice' => 10]],
            'paymentMethod' => 'cash', 'note' => 'Pickup at noon'];
        $held = $this->withToken($token)->withHeader('Idempotency-Key', 'one-ticket')
            ->postJson('/api/v1/held-orders', $input)->assertCreated()->json('data');
        $this->postJson('/api/v1/held-orders', $input)->assertOk()->assertJsonPath('data.id', $held['id']);
        $input['note'] = 'Different customer';
        $this->postJson('/api/v1/held-orders', $input)->assertUnprocessable();
        $this->assertDatabaseCount('held_orders', 1);
    }

    public function test_cancel_is_audited_and_never_hard_deletes_the_ticket(): void
    {
        [$store, , $token, $product] = $this->fixture('cancel-shop');
        $held = $this->withToken($token)->withHeader('Idempotency-Key', 'hold')->postJson('/api/v1/held-orders', [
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
