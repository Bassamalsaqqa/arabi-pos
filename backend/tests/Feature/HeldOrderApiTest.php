<?php

namespace Tests\Feature;

use App\Models\BusinessAuditLog;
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

    public function test_old_hold_requests_cannot_duplicate_or_consume_an_active_pre_upgrade_ticket(): void
    {
        [$store, $user, $token, $product] = $this->fixture('old-hold');
        $ticket = $store->heldOrders()->create([
            'held_by_user_id' => $user->id, 'ticket_label' => 'H-1', 'payment_method' => 'cash',
            'subtotal' => 10, 'total' => 10, 'discount' => 0, 'status' => 'active',
        ]);
        $ticket->items()->create([
            'product_id' => $product->id, 'name' => $product->name, 'unit_price' => 10,
            'quantity' => 1, 'line_total' => 10,
        ]);
        $path = '/api/v1/held-orders/'.$ticket->id;
        $this->withToken($token)->withHeader('Idempotency-Key', 'open-drawer')
            ->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated();
        $this->withoutHeader('Idempotency-Key')->postJson('/api/v1/held-orders', [
            'items' => [['productId' => $product->id, 'quantity' => 1, 'modifiers' => []]],
            'paymentMethod' => 'cash',
        ])->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['idempotencyKey']]]);
        $this->postJson($path.'/consume')->assertNotFound();
        $this->getJson('/api/v1/held-orders')->assertOk()->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.id', $ticket->id)->assertJsonPath('data.0.claim', null);
        $this->withHeader('Idempotency-Key', 'new-claim')->postJson($path.'/claim', ['expectedRegisterId' => null])
            ->assertOk()->assertJsonPath('data.items.0.unit', null)->assertJsonStructure(['data' => ['claim' => ['id']]]);
        $this->assertDatabaseCount('held_orders', 1);
        $this->assertDatabaseHas('held_orders', ['id' => $ticket->id, 'status' => 'active', 'idempotency_key' => null]);
        $this->assertDatabaseCount('orders', 0);
        $this->assertDatabaseCount('stock_movements', 0);
    }

    public function test_retrieves_older_active_tickets_beyond_the_previous_cap(): void
    {
        [$store, $user, $token] = $this->fixture('long-holds');
        foreach (range(1, 251) as $i) {
            $store->heldOrders()->create(['held_by_user_id' => $user->id, 'ticket_label' => 'H-'.$i,
                'payment_method' => 'cash', 'subtotal' => 10, 'total' => 10, 'discount' => 0, 'status' => 'active']);
        }
        $labels = [];
        $cursor = null;
        do {
            $response = $this->withToken($token)->getJson('/api/v1/held-orders?page=true'.($cursor ? '&cursor='.$cursor : ''))
                ->assertOk()->assertJsonStructure(['data' => ['rows', 'nextCursor']])->json('data');
            $labels = array_merge($labels, array_column($response['rows'], 'ticketLabel'));
            $cursor = $response['nextCursor'];
        } while ($cursor && count($labels) <= 251);

        $this->assertCount(251, array_unique($labels));
        $this->assertSame('H-1', end($labels));
    }

    public function test_held_order_persists_snapshot_without_financial_or_stock_effects(): void
    {
        [$store, , $token, $product] = $this->fixture('held-shop');
        $product->update(['sku' => 'COF-04', 'barcode' => '000015']);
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
            ->assertJsonPath('data.items.0.sku', 'COF-04')->assertJsonPath('data.items.0.barcode', '000015')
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
        $this->withHeader('Idempotency-Key', 'first-claim')->postJson('/api/v1/held-orders/'.$held['id'].'/claim')
            ->assertOk()->assertJsonPath('data.claim.operator', 'Owner');
        $payload = [
            'cashSessionId' => $session['id'], 'heldOrderId' => $held['id'], 'heldClaimKey' => 'first-claim',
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

    public function test_first_register_can_bind_an_unassigned_claim_only_with_its_operator_and_original_key(): void
    {
        [$store, , $token, $product] = $this->fixture('held-first');
        $session = $this->withToken($token)->withHeader('Idempotency-Key', 'drawer')->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated()->json('data.id');
        $items = [['productId' => $product->id, 'quantity' => 1]];
        $id = $this->withHeader('Idempotency-Key', 'hold')->postJson('/api/v1/held-orders', [
            'items' => $items, 'paymentMethod' => 'cash',
        ])->assertCreated()->json('data.id');
        $path = '/api/v1/held-orders/'.$id;
        $this->withHeader('Idempotency-Key', 'claim-start')->postJson($path.'/claim', ['expectedRegisterId' => null])->assertOk();
        $a = $store->registers()->create(['name' => 'Counter A', 'code' => 'A', 'active' => true]);
        $b = $store->registers()->create(['name' => 'Counter B', 'code' => 'B', 'active' => true]);
        $select = ['registerId' => $a->id, 'heldOrderId' => $id, 'heldClaimKey' => 'claim-start'];
        $this->postJson('/api/v1/registers/select', ['heldClaimKey' => 'wrong'] + $select)->assertUnprocessable();
        $this->getJson('/api/v1/auth/me')->assertJsonPath('data.register', null);
        $this->postJson('/api/v1/registers/select', $select)->assertOk();
        $this->postJson('/api/v1/registers/select', $select)->assertOk();
        $this->postJson('/api/v1/registers/select', ['registerId' => $b->id] + $select)->assertUnprocessable();
        $this->getJson($path)->assertOk()->assertJsonPath('data.claim.register', 'Counter A');
        $this->withHeader('Idempotency-Key', 'checkout')->postJson('/api/v1/orders', [
            'cashSessionId' => $session, 'items' => $items, 'expectedRegisterId' => $a->id,
            'heldOrderId' => $id, 'heldClaimKey' => 'claim-start',
            'payments' => [['method' => 'cash', 'amount' => 10, 'tenderedAmount' => 10, 'changeAmount' => 0]],
        ])->assertCreated();
        $this->assertDatabaseHas('business_audit_logs', ['action' => 'held_order.assigned', 'target_id' => $id]);
        $this->assertSame(1, $store->orders()->count());
    }

    public function test_claim_is_resumable_only_on_its_own_till_and_release_does_not_collect_money(): void
    {
        [$store, , $token, $product] = $this->fixture('held-claim');
        $session = $this->withToken($token)->withHeader('Idempotency-Key', 'drawer')->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])
            ->assertCreated()->json('data.id');
        $a = $store->registers()->create(['name' => 'Counter A', 'code' => 'A', 'active' => true]);
        $b = $store->registers()->create(['name' => 'Counter B', 'code' => 'B', 'active' => true]);
        $this->postJson('/api/v1/registers/select', ['registerId' => $a->id])->assertOk();
        $items = [['productId' => $product->id, 'quantity' => 1]];
        $id = $this->withHeader('Idempotency-Key', 'hold')->postJson('/api/v1/held-orders', [
            'items' => $items, 'paymentMethod' => 'card',
        ])->assertCreated()->json('data.id');
        $path = '/api/v1/held-orders/'.$id;
        $claim = $this->withHeader('Idempotency-Key', 'claim-on-a')->postJson($path.'/claim', ['expectedRegisterId' => $a->id])
            ->assertOk()->assertJsonPath('data.claim.register', 'Counter A')->json('data.claim');
        $this->postJson($path.'/claim')->assertOk()->assertJsonPath('data.claim.id', $claim['id']);
        $this->getJson('/api/v1/held-orders')->assertOk()->assertJsonPath('data.0.claim.id', $claim['id'])->assertDontSee('claim-on-a');
        $this->withHeader('Idempotency-Key', 'other-tab')->postJson($path.'/claim')->assertUnprocessable();
        $this->postJson('/api/v1/registers/select', ['registerId' => $b->id])->assertOk();
        $this->withHeader('Idempotency-Key', 'claim-on-a')->postJson($path.'/claim')->assertUnprocessable();
        $this->postJson($path.'/cancel')->assertUnprocessable();
        $payment = ['heldOrderId' => $id, 'cashSessionId' => $session, 'items' => $items,
            'payments' => [['method' => 'card', 'amount' => 10, 'terminalConfirmed' => true]]];
        $this->withHeader('Idempotency-Key', 'checkout-b')->postJson('/api/v1/orders', $payment + ['heldClaimKey' => 'claim-on-a'])
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['heldOrderId']]]);
        $this->postJson('/api/v1/orders', $payment)->assertUnprocessable();
        $release = ['claimId' => $claim['id'], 'confirmedUnpaid' => true];
        $this->postJson($path.'/release', $release + ['claimKey' => 'claim-on-a'])->assertUnprocessable();
        $this->postJson($path.'/release', $release)->assertUnprocessable();
        $this->postJson($path.'/release', ['claimId' => $claim['id'], 'reason' => 'Device lost'])->assertUnprocessable();
        $this->postJson($path.'/release', $release + ['reason' => 'Checked both terminals and cash'])
            ->assertOk()->assertJsonPath('data.claim', null);
        $this->postJson($path.'/release', $release + ['reason' => 'Checked both terminals and cash'])->assertOk();
        $this->withHeader('Idempotency-Key', 'claim-on-b')->postJson($path.'/claim')->assertOk();
        $this->postJson($path.'/release', $release + ['reason' => 'Late duplicate'])->assertOk()->assertJsonPath('data.claim.register', 'Counter B');
        $this->withHeader('Idempotency-Key', 'claim-on-a')->postJson($path.'/claim')->assertUnprocessable();
        $this->assertDatabaseCount('payments', 0);
        $this->assertDatabaseCount('stock_movements', 0);
        $this->assertDatabaseCount('held_order_claims', 2);
        $this->assertSame(1, BusinessAuditLog::where('action', 'held_order.released')->count());
        $this->withHeader('Idempotency-Key', 'checkout-b')->postJson('/api/v1/orders', $payment + ['heldClaimKey' => 'claim-on-b'])->assertCreated();
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('payments', 1);
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 9]);
        $this->assertDatabaseMissing('held_order_claims', ['held_order_id' => $id, 'active' => 1]);
    }

    public function test_only_supervisors_can_recover_a_claim_without_the_original_device(): void
    {
        [$store, , $token, $product] = $this->fixture('other-claim');
        $this->withToken($token)->withHeader('Idempotency-Key', 'drawer')->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated();
        $id = $this->withHeader('Idempotency-Key', 'hold')->postJson('/api/v1/held-orders', [
            'items' => [['productId' => $product->id, 'quantity' => 1]], 'paymentMethod' => 'cash',
        ])->assertCreated()->json('data.id');
        $path = '/api/v1/held-orders/'.$id;
        $claim = $this->withHeader('Idempotency-Key', 'claim-1')->postJson($path.'/claim')->assertOk()->json('data.claim.id');
        $actor = User::create(['tenant_id' => $store->tenant_id, 'name' => 'Cashier', 'password' => 'password123', 'username' => 'cash', 'active' => true]);
        $actor->stores()->attach($store->id, ['role' => 'cashier']);
        Auth::forgetGuards();
        $cashier = $this->flushHeaders()->postJson('/api/v1/auth/login', ['companyCode' => 'other-claim', 'username' => 'cash', 'password' => 'password123'])->assertOk()->json('data.token');
        $release = ['claimId' => $claim, 'confirmedUnpaid' => true];
        $this->withToken($cashier)->postJson($path.'/release', $release + ['reason' => 'Lost device'])->assertForbidden();
        $this->postJson($path.'/release', $release + ['claimKey' => 'claim-1'])->assertUnprocessable();
        $this->withHeader('Idempotency-Key', 'claim-1')->postJson($path.'/claim')->assertUnprocessable();
        Auth::forgetGuards();
        $this->flushHeaders()->withToken($token)->postJson($path.'/release', $release + ['claimKey' => 'claim-1'])->assertOk();
        $this->postJson($path.'/cancel')->assertOk();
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

    public function test_committed_hold_replays_when_a_register_was_added_before_the_response_arrived(): void
    {
        [$store, , $token, $product] = $this->fixture('hold-first-register');
        $body = ['expectedRegisterId' => null, 'items' => [['productId' => $product->id, 'quantity' => 1]], 'paymentMethod' => 'cash'];
        $path = '/api/v1/held-orders';
        $id = $this->withToken($token)->withHeader('Idempotency-Key', 'accepted-before-register')
            ->postJson($path, $body)->assertCreated()->json('data.id');
        $first = $store->registers()->create(['name' => 'Front', 'code' => 'ONE', 'active' => true]);
        $this->postJson($path, $body)->assertOk()->assertJsonPath('data.id', $id);
        $this->postJson($path, $body + ['note' => 'different'])->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');
        $this->withHeader('Idempotency-Key', 'unassigned')->postJson($path, $body)->assertUnprocessable();
        $this->postJson('/api/v1/registers/select', ['registerId' => $first->id])->assertOk();
        $this->withHeader('Idempotency-Key', 'accepted-before-register')->postJson($path, $body)->assertOk()->assertJsonPath('data.id', $id);
        $this->assertDatabaseCount('held_orders', 1);
        $this->assertDatabaseCount('orders', 0);
    }

    public function test_duplicate_hold_reuses_ticket_and_conflicting_draft_is_rejected(): void
    {
        [, , $token, $product] = $this->fixture('retry-hold');
        $product->update(['barcode' => '0004']);
        $input = ['items' => [['productId' => $product->id, 'quantity' => 1, 'expectedUnitPrice' => 10]],
            'paymentMethod' => 'cash', 'note' => 'Pickup at noon'];
        $input['items'][0]['chosenCodes'] = ['0004'];
        $held = $this->withToken($token)->withHeader('Idempotency-Key', 'one-ticket')
            ->postJson('/api/v1/held-orders', $input)->assertCreated()->json('data');
        $this->assertSame(['0004'], $held['items'][0]['chosenCodes']);
        $this->postJson('/api/v1/held-orders', $input)->assertOk()->assertJsonPath('data.id', $held['id']);
        $product->update(['barcode' => '0005']);
        $this->withHeader('Idempotency-Key', 'no-match')->postJson('/api/v1/held-orders', $input)->assertUnprocessable();
        $this->withHeader('Idempotency-Key', 'one-ticket');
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
