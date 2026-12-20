<?php

namespace Tests\Feature;

use App\Models\Category;
use App\Models\Customer;
use App\Models\Product;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class PosCheckoutApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_cash_session_is_required_and_only_one_can_be_open(): void
    {
        [$store, , $token, $product] = $this->fixture();
        $this->withToken($token)->withHeader('Idempotency-Key', 'missing-session')
            ->postJson('/api/v1/orders', $this->orderPayload('missing', $product, 'cash'))->assertUnprocessable();

        $session = $this->openSession($token);
        $this->assertSame($store->id, $session['storeId']);
        $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/cash-sessions', ['openingFloat' => 10])->assertUnprocessable();
    }

    public function test_checkout_recalculates_snapshots_payments_stock_and_receipt_number(): void
    {
        [, $user, $token, $product] = $this->fixture();
        $session = $this->openSession($token);
        $payload = $this->orderPayload($session['id'], $product, 'cash');
        $payload['cashierId'] = 'forged-user';
        $payload['items'][0]['name'] = 'Forged name';
        $payload['items'][0]['unitPrice'] = 1;
        $payload['items'][0]['lineTotal'] = 1;

        $order = $this->withToken($token)->withHeader('Idempotency-Key', 'sale-1')->postJson('/api/v1/orders', $payload)
            ->assertCreated()->assertJsonPath('data.receiptNumber', 'R-000001')
            ->assertJsonPath('data.cashierId', $user->id)->assertJsonPath('data.items.0.name', $product->name)
            ->assertJsonPath('data.items.0.unitPrice', 10)->assertJsonPath('data.total', 20)
            ->assertJsonPath('data.payments.0.tenderedAmount', 50)->assertJsonPath('data.payments.0.changeAmount', 30)
            ->json('data');

        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 8]);
        $this->assertDatabaseHas('stock_movements', ['product_id' => $product->id, 'reason' => 'sale', 'delta' => -2, 'reference_id' => $order['id']]);
        $this->assertDatabaseHas('order_items', ['order_id' => $order['id'], 'name' => $product->name, 'unit_price' => 10, 'unit_cost_snapshot' => 4, 'line_total' => 20]);
    }

    public function test_idempotent_retry_returns_same_order_and_rejects_key_reuse(): void
    {
        [, , $token, $product] = $this->fixture();
        $session = $this->openSession($token);
        $payload = $this->orderPayload($session['id'], $product, 'card');

        $first = $this->withToken($token)->withHeader('Idempotency-Key', 'retry-1')->postJson('/api/v1/orders', $payload)->assertCreated()->json('data');
        $second = $this->withToken($token)->withHeader('Idempotency-Key', 'retry-1')->postJson('/api/v1/orders', $payload)->assertOk()->json('data');
        $this->assertSame($first['id'], $second['id']);
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('stock_movements', 1);

        $payload['items'][0]['quantity'] = 1;
        $payload['payments'][0]['amount'] = 10;
        $this->withToken($token)->withHeader('Idempotency-Key', 'retry-1')->postJson('/api/v1/orders', $payload)
            ->assertUnprocessable()->assertJsonPath('error.fields.idempotencyKey.0', 'This idempotency key was already used for a different checkout.');
    }

    public function test_invalid_cash_and_server_total_roll_back_every_write(): void
    {
        [, , $token, $product] = $this->fixture();
        $session = $this->openSession($token);
        $payload = $this->orderPayload($session['id'], $product, 'cash');
        $payload['payments'][0]['changeAmount'] = 29;

        $this->withToken($token)->withHeader('Idempotency-Key', 'bad-cash')->postJson('/api/v1/orders', $payload)->assertUnprocessable();
        $payload = $this->orderPayload($session['id'], $product, 'card');
        $payload['payments'][0]['amount'] = 1;
        $this->withToken($token)->withHeader('Idempotency-Key', 'bad-total')->postJson('/api/v1/orders', $payload)->assertUnprocessable();

        $this->assertDatabaseCount('orders', 0);
        $this->assertDatabaseCount('stock_movements', 0);
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 10]);
    }

    public function test_debt_checkout_requires_store_customer_and_updates_ledger_atomically(): void
    {
        [$store, , $token, $product] = $this->fixture();
        $session = $this->openSession($token);
        $payload = $this->orderPayload($session['id'], $product, 'debt');
        $this->withToken($token)->withHeader('Idempotency-Key', 'debt-no-customer')->postJson('/api/v1/orders', $payload)->assertUnprocessable();

        $customer = Customer::create(['store_id' => $store->id, 'name' => 'Customer', 'total_debt' => 0]);
        $payload['customerId'] = $customer->id;
        $payload['payments'][0]['customerId'] = $customer->id;
        $order = $this->withToken($token)->withHeader('Idempotency-Key', 'debt-1')->postJson('/api/v1/orders', $payload)
            ->assertCreated()->assertJsonPath('data.customerId', $customer->id)->json('data');

        $this->assertDatabaseHas('customers', ['id' => $customer->id, 'total_debt' => 20]);
        $this->assertDatabaseHas('customer_debt_movements', ['customer_id' => $customer->id, 'order_id' => $order['id'], 'type' => 'charge', 'amount' => 20, 'balance_after' => 20]);
    }

    public function test_debt_checkout_enforces_active_customer_credit_limit_and_due_date(): void
    {
        [$store, , $token, $product] = $this->fixture();
        $session = $this->openSession($token);
        $customer = Customer::create([
            'store_id' => $store->id, 'name' => 'Limited', 'total_debt' => 5,
            'credit_limit' => 20, 'payment_terms_days' => 10, 'active' => true,
        ]);
        $payload = $this->orderPayload($session['id'], $product, 'debt');
        $payload['customerId'] = $customer->id;
        $payload['payments'][0]['customerId'] = $customer->id;
        $this->withToken($token)->withHeader('Idempotency-Key', 'over-limit')
            ->postJson('/api/v1/orders', $payload)->assertUnprocessable();
        $this->assertDatabaseCount('orders', 0);

        $customer->update(['credit_limit' => 30]);
        $this->withToken($token)->withHeader('Idempotency-Key', 'within-limit')
            ->postJson('/api/v1/orders', $payload)->assertCreated();
        $movement = $customer->debtMovements()->where('type', 'charge')->firstOrFail();
        $this->assertTrue($movement->due_at->isSameDay(now()->addDays(10)));

        $customer->update(['active' => false]);
        $this->withToken($token)->withHeader('Idempotency-Key', 'inactive-customer')
            ->postJson('/api/v1/orders', $payload)->assertUnprocessable();
    }

    public function test_closed_session_cannot_accept_checkout_and_stats_reconcile(): void
    {
        [, , $token, $product] = $this->fixture();
        $session = $this->openSession($token);
        $this->withToken($token)->withHeader('Idempotency-Key', 'cash-stat')->postJson('/api/v1/orders', $this->orderPayload($session['id'], $product, 'cash'))->assertCreated();
        $this->withToken($token)->getJson('/api/v1/cash-sessions/'.$session['id'].'/stats')
            ->assertOk()->assertJsonPath('data.cashSales', 20)->assertJsonPath('data.expectedCash', 120);
        $this->withToken($token)->postJson('/api/v1/cash-sessions/'.$session['id'].'/close', ['closingAmount' => 125])
            ->assertOk()->assertJsonPath('data.expectedCash', 120)->assertJsonPath('data.difference', 5);
        $this->withToken($token)->withHeader('Idempotency-Key', 'after-close')->postJson('/api/v1/orders', $this->orderPayload($session['id'], $product, 'card'))->assertUnprocessable();
    }

    public function test_amount_precision_price_changes_and_conflicting_customers_fail_before_writes(): void
    {
        [$store, , $token, $product] = $this->fixture();
        $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/cash-sessions', ['openingFloat' => 0.001])->assertUnprocessable();
        $session = $this->openSession($token);
        $customer = Customer::create(['store_id' => $store->id, 'name' => 'Customer', 'total_debt' => 0]);
        foreach (['items.0.quantity' => 2.0001, 'payments.0.amount' => 20.001, 'items.0.expectedUnitPrice' => 9.99] as $field => $value) {
            $payload = $this->orderPayload($session['id'], $product, 'cash');
            data_set($payload, $field, $value);
            $this->withToken($token)->withHeader('Idempotency-Key', 'invalid-'.$field)
                ->postJson('/api/v1/orders', $payload)->assertUnprocessable();
        }
        $payload = $this->orderPayload($session['id'], $product, 'debt');
        $payload['customerId'] = $customer->id;
        $payload['payments'][0]['customerId'] = 'other';
        $this->withToken($token)->withHeader('Idempotency-Key', 'two-customers')
            ->postJson('/api/v1/orders', $payload)->assertUnprocessable();
        $this->assertDatabaseCount('orders', 0);
        $this->assertSame(10.0, $product->fresh()->stock_qty);
    }

    public function test_checkout_refuses_a_changed_or_ambiguous_scan_before_posting(): void
    {
        [$store,,$token,$product] = $this->fixture();
        $session = $this->openSession($token);
        $payload = $this->orderPayload($session['id'], $product, 'cash');
        $payload['items'][0]['scannedCodes'] = ['0007'];
        $other = $product->replicate();
        $other->fill(['name' => 'Second', 'sku' => '0007', 'barcode' => null])->save();
        $this->withToken($token)->withHeader('Idempotency-Key', 'stale')->postJson('/api/v1/orders', $payload)->assertUnprocessable();
        $product->update(['barcode' => '0007']);
        $this->postJson('/api/v1/orders', $payload)->assertUnprocessable();
        $this->assertDatabaseCount('stock_movements', 0);
        $other->update(['sku' => '0008']);
        $this->postJson('/api/v1/orders', $payload)->assertCreated();
        $this->assertEquals(8, $product->fresh()->stock_qty);
    }

    public function test_a_deliberate_barcode_choice_can_sell_a_legacy_collision_but_not_a_reassigned_code(): void
    {
        [$store,,$token,$product] = $this->fixture();
        $session = $this->openSession($token);
        $payload = $this->orderPayload($session['id'], $product, 'cash');
        $payload['items'][0]['chosenCodes'] = ['0007'];
        $other = $product->replicate();
        $other->fill(['name' => 'Second', 'sku' => '0007', 'barcode' => null])->save();
        $this->withToken($token)->withHeader('Idempotency-Key', 'stale-choice')->postJson('/api/v1/orders', $payload)->assertUnprocessable();
        $product->update(['barcode' => '0007']);
        $this->postJson('/api/v1/orders', $payload)->assertCreated();
        $this->assertEquals(8, $product->fresh()->stock_qty);
        $this->assertEquals(10, $other->fresh()->stock_qty);
        $product->update(['barcode' => '1234']);
        $this->withHeader('Idempotency-Key', 'changed-choice')->postJson('/api/v1/orders', $payload)->assertUnprocessable();
        $this->assertDatabaseCount('orders', 1);
    }

    private function openSession(string $token): array
    {
        return $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/cash-sessions', ['openingFloat' => 100])->assertCreated()->json('data');
    }

    private function orderPayload(string $sessionId, Product $product, string $method): array
    {
        $payment = ['method' => $method, 'amount' => 20];
        if ($method === 'card') {
            $payment['terminalConfirmed'] = true;
        }
        if ($method === 'cash') {
            $payment += ['tenderedAmount' => 50, 'changeAmount' => 30];
        }

        return [
            'cashSessionId' => $sessionId, 'cashierId' => 'client-value-is-ignored',
            'items' => [['productId' => $product->id, 'name' => 'Client snapshot', 'unitPrice' => 999, 'quantity' => 2, 'modifiers' => [], 'lineTotal' => 1998]],
            'discount' => 0, 'payments' => [$payment],
        ];
    }

    /** @return array{Store, User, string, Product} */
    private function fixture(): array
    {
        $tenant = Tenant::create(['company_code' => 'pos-shop', 'name' => 'POS', 'owner_name' => 'Owner', 'owner_email' => 'owner@pos.test', 'plan' => 'trial', 'status' => 'active']);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => 'Store', 'currency' => 'ILS']);
        $user = User::create(['tenant_id' => $tenant->id, 'name' => 'Owner', 'username' => 'owner', 'password' => 'password123', 'active' => true]);
        $user->stores()->attach($store->id, ['role' => 'owner']);
        $category = Category::create(['store_id' => $store->id, 'name' => 'Products', 'sort_order' => 0, 'active' => true]);
        $product = Product::create(['store_id' => $store->id, 'category_id' => $category->id, 'name' => 'Coffee', 'price' => 10, 'cost' => 4, 'active' => true, 'track_stock' => true, 'stock_qty' => 10, 'low_stock_threshold' => 2, 'unit' => 'piece', 'product_type' => 'retail_item']);
        $token = $this->postJson('/api/v1/auth/login', ['companyCode' => 'pos-shop', 'username' => 'owner', 'password' => 'password123'])->assertOk()->json('data.token');

        return [$store, $user, $token, $product];
    }
}
