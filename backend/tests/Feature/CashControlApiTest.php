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

class CashControlApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_receipt_reprint_requires_a_reason_and_creates_a_store_scoped_audit_record(): void
    {
        [$store, $user, $token, $product] = $this->fixture();
        $session = $this->openSession($token);
        $sale = $this->sale($token, $session['id'], $product, 'cash', 1);

        $this->withToken($token)->postJson('/api/v1/orders/'.$sale['id'].'/reprints', [
            'reasonCode' => 'other', 'copies' => 1,
        ])->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['reasonNote']]]);

        $this->withToken($token)->postJson('/api/v1/orders/'.$sale['id'].'/reprints', [
            'reasonCode' => 'printer_failure', 'copies' => 1,
        ])->assertOk()->assertJsonPath('data.recorded', true);

        $this->assertDatabaseHas('business_audit_logs', [
            'store_id' => $store->id, 'user_id' => $user->id,
            'action' => 'receipt.reprinted', 'target_type' => 'order', 'target_id' => $sale['id'],
        ]);
        $this->withToken($token)->postJson('/api/v1/orders/not-in-store/reprints', [
            'reasonCode' => 'duplicate', 'copies' => 1,
        ])->assertNotFound();
    }

    public function test_discounted_partial_refund_is_idempotent_and_cannot_over_refund(): void
    {
        [, , $token, $product] = $this->fixture();
        $session = $this->openSession($token);
        $sale = $this->sale($token, $session['id'], $product, 'cash', 2);

        $payload = [
            'originalOrderId' => $sale['id'], 'cashSessionId' => $session['id'],
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']],
            'refundMethod' => 'cash', 'reason' => 'Customer return',
            'reasonCode' => 'changed_mind', 'mode' => 'refund',
        ];
        $refund = $this->withToken($token)->withHeader('Idempotency-Key', 'refund-one')
            ->postJson('/api/v1/orders/refunds', $payload)->assertCreated()
            ->assertJsonPath('data.total', -9)->assertJsonPath('data.payments.0.amount', -9)->json('data');
        $retry = $this->withToken($token)->withHeader('Idempotency-Key', 'refund-one')
            ->postJson('/api/v1/orders/refunds', $payload)->assertOk()->json('data');

        $this->assertSame($refund['id'], $retry['id']);
        $this->assertDatabaseCount('orders', 2);
        $this->assertDatabaseHas('orders', ['id' => $sale['id'], 'status' => 'partially_refunded', 'refunded_amount' => 9]);
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 9]);
        $this->assertDatabaseHas('business_audit_logs', ['action' => 'order.refunded', 'target_id' => $refund['id']]);
        $this->withToken($token)->getJson('/api/v1/orders/'.$sale['id'].'/refunded-by-item')
            ->assertOk()->assertJsonPath('data.'.$sale['items'][0]['id'], 1);

        $payload['lines'][0]['quantity'] = 2;
        $this->withToken($token)->withHeader('Idempotency-Key', 'refund-too-many')
            ->postJson('/api/v1/orders/refunds', $payload)->assertUnprocessable();
        $payload['lines'][0]['quantity'] = 1;
        $this->withToken($token)->withHeader('Idempotency-Key', 'refund-two')
            ->postJson('/api/v1/orders/refunds', $payload)->assertCreated()->assertJsonPath('data.total', -9);
        $this->assertDatabaseHas('orders', ['id' => $sale['id'], 'status' => 'refunded', 'refunded_amount' => 18]);
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 10]);
    }

    public function test_exchange_links_replacement_receipt_and_only_restock_disposition_increases_sellable_stock(): void
    {
        [, , $token, $product] = $this->fixture();
        $session = $this->openSession($token);
        $original = $this->sale($token, $session['id'], $product, 'cash', 1);
        $replacement = $this->sale($token, $session['id'], $product, 'card', 1);

        $refund = $this->withToken($token)->withHeader('Idempotency-Key', 'exchange-damaged-one')
            ->postJson('/api/v1/orders/refunds', [
                'originalOrderId' => $original['id'],
                'cashSessionId' => $session['id'],
                'lines' => [[
                    'orderItemId' => $original['items'][0]['id'],
                    'quantity' => 1,
                    'disposition' => 'damaged',
                ]],
                'refundMethod' => 'cash',
                'reasonCode' => 'defective',
                'mode' => 'exchange',
                'exchangeOrderId' => $replacement['id'],
            ])->assertCreated()
            ->assertJsonPath('data.returnReasonCode', 'defective')
            ->assertJsonPath('data.returnMode', 'exchange')
            ->assertJsonPath('data.exchangeOrderId', $replacement['id'])
            ->assertJsonPath('data.items.0.returnDisposition', 'damaged')
            ->json('data');

        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 8]);
        $this->assertDatabaseHas('business_audit_logs', ['action' => 'order.exchanged', 'target_id' => $refund['id']]);

        $this->withToken($token)->withHeader('Idempotency-Key', 'exchange-reuse')
            ->postJson('/api/v1/orders/refunds', [
                'originalOrderId' => $replacement['id'],
                'cashSessionId' => $session['id'],
                'lines' => [[
                    'orderItemId' => $replacement['items'][0]['id'],
                    'quantity' => 1,
                    'disposition' => 'restock',
                ]],
                'refundMethod' => 'card',
                'reasonCode' => 'wrong_item',
                'mode' => 'exchange',
                'exchangeOrderId' => $replacement['id'],
            ])->assertUnprocessable();
    }

    public function test_store_credit_is_issued_redeemed_restored_and_cannot_be_overdrawn(): void
    {
        [$store, , $token, $product] = $this->fixture();
        $customer = Customer::create(['store_id' => $store->id, 'name' => 'Credit customer', 'total_debt' => 0, 'active' => true]);
        $session = $this->openSession($token);
        $sale = $this->sale($token, $session['id'], $product, 'cash', 1, $customer->id);

        $refund = $this->withToken($token)->withHeader('Idempotency-Key', 'credit-issue')
            ->postJson('/api/v1/orders/refunds', [
                'originalOrderId' => $sale['id'], 'cashSessionId' => $session['id'],
                'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']],
                'refundMethod' => 'store_credit', 'customerId' => $customer->id,
                'reasonCode' => 'changed_mind', 'mode' => 'refund',
            ])->assertCreated()->assertJsonPath('data.payments.0.method', 'store_credit')->json('data');

        $this->assertDatabaseHas('customers', ['id' => $customer->id, 'store_credit_balance' => 8]);
        $this->assertDatabaseHas('customer_store_credit_movements', [
            'customer_id' => $customer->id, 'order_id' => $refund['id'], 'type' => 'issue',
            'amount' => 8, 'balance_after' => 8,
        ]);

        $checkout = [
            'cashSessionId' => $session['id'], 'customerId' => $customer->id,
            'items' => [['productId' => $product->id, 'quantity' => 1, 'modifiers' => []]],
            'payments' => [
                ['method' => 'store_credit', 'amount' => 8, 'customerId' => $customer->id],
                ['method' => 'card', 'amount' => 2],
            ],
        ];
        $redeemedSale = $this->withToken($token)->withHeader('Idempotency-Key', 'credit-redeem')
            ->postJson('/api/v1/orders', $checkout)->assertCreated()->json('data');
        $this->assertDatabaseHas('customers', ['id' => $customer->id, 'store_credit_balance' => 0]);
        $this->assertDatabaseHas('customer_store_credit_movements', [
            'order_id' => $redeemedSale['id'], 'type' => 'redeem', 'amount' => 8, 'balance_after' => 0,
        ]);

        $this->withToken($token)->postJson('/api/v1/customers/'.$customer->id.'/archive')->assertOk();

        $this->withToken($token)->postJson('/api/v1/orders/'.$redeemedSale['id'].'/void', ['reason' => 'Correction'])
            ->assertOk()->assertJsonPath('data.status', 'voided');
        $this->assertDatabaseHas('customers', ['id' => $customer->id, 'store_credit_balance' => 8]);
        $this->assertDatabaseHas('customer_store_credit_movements', [
            'order_id' => $redeemedSale['id'], 'type' => 'restore', 'amount' => 8, 'balance_after' => 8,
        ]);
        $this->withToken($token)->postJson('/api/v1/customers/'.$customer->id.'/restore')->assertOk();

        $checkout['payments'] = [
            ['method' => 'store_credit', 'amount' => 9, 'customerId' => $customer->id],
            ['method' => 'card', 'amount' => 1],
        ];
        $this->withToken($token)->withHeader('Idempotency-Key', 'credit-overdraw')
            ->postJson('/api/v1/orders', $checkout)->assertUnprocessable();
        $this->assertDatabaseMissing('orders', ['idempotency_key' => 'credit-overdraw']);
        $this->withToken($token)->postJson('/api/v1/customers/'.$customer->id.'/archive')->assertUnprocessable();
        $this->withToken($token)->getJson('/api/v1/customers/'.$customer->id)
            ->assertOk()->assertJsonPath('data.customer.storeCreditBalance', 8)
            ->assertJsonCount(3, 'data.storeCreditMovements');
    }

    public function test_void_reverses_stock_and_customer_debt_and_is_audited(): void
    {
        [$store, , $token, $product] = $this->fixture();
        $customer = Customer::create(['store_id' => $store->id, 'name' => 'Debt customer', 'total_debt' => 0]);
        $session = $this->openSession($token);
        $sale = $this->sale($token, $session['id'], $product, 'debt', 2, $customer->id);

        $this->withToken($token)->postJson('/api/v1/orders/'.$sale['id'].'/void', ['reason' => 'Cashier correction'])
            ->assertOk()->assertJsonPath('data.status', 'voided')->assertJsonPath('data.voidReason', 'Cashier correction');
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 10]);
        $this->assertDatabaseHas('customers', ['id' => $customer->id, 'total_debt' => 0]);
        $this->assertDatabaseHas('customer_debt_movements', ['customer_id' => $customer->id, 'order_id' => $sale['id'], 'type' => 'payment', 'amount' => 18]);
        $this->assertDatabaseHas('business_audit_logs', ['action' => 'order.voided', 'target_id' => $sale['id']]);

        $this->withToken($token)->getJson('/api/v1/cash-sessions/'.$session['id'].'/stats')
            ->assertOk()->assertJsonPath('data.totalSales', 0)->assertJsonPath('data.orders', 0);
    }

    public function test_cash_expenses_reconcile_drawer_and_are_immutable_after_close(): void
    {
        [, , $token] = $this->fixture();
        $session = $this->openSession($token);
        $this->withToken($token)->postJson('/api/v1/expenses', [
            'category' => 'Supplies', 'amount' => 5, 'paymentMethod' => 'cash',
        ])->assertUnprocessable();
        $cashExpense = $this->withToken($token)->postJson('/api/v1/expenses', [
            'category' => 'Supplies', 'amount' => 5, 'paymentMethod' => 'cash', 'cashSessionId' => $session['id'],
        ])->assertCreated()->assertJsonPath('data.cashSessionId', $session['id'])->json('data');
        $this->withToken($token)->postJson('/api/v1/expenses', [
            'category' => 'Hosting', 'amount' => 3, 'paymentMethod' => 'card', 'cashSessionId' => $session['id'],
        ])->assertCreated()->assertJsonPath('data.cashSessionId', null);

        $this->withToken($token)->getJson('/api/v1/cash-sessions/'.$session['id'].'/stats')
            ->assertOk()->assertJsonPath('data.expenses', 5)->assertJsonPath('data.expectedCash', 95);
        $this->withToken($token)->postJson('/api/v1/cash-sessions/'.$session['id'].'/close', ['closingAmount' => 95])
            ->assertOk()->assertJsonPath('data.expectedCash', 95)->assertJsonPath('data.difference', 0);
        $this->withToken($token)->deleteJson('/api/v1/expenses/'.$cashExpense['id'])->assertUnprocessable();
        $this->assertDatabaseHas('business_audit_logs', ['action' => 'cash_session.closed', 'target_id' => $session['id']]);
    }

    public function test_drawer_events_are_idempotent_and_drive_expected_cash(): void
    {
        [, , $token] = $this->fixture();
        $session = $this->openSession($token);
        $payload = ['type' => 'pay_in', 'amount' => 20, 'reasonCode' => 'change_fund'];

        $first = $this->withToken($token)->withHeader('Idempotency-Key', 'drawer-in-1')
            ->postJson('/api/v1/cash-sessions/'.$session['id'].'/events', $payload)
            ->assertCreated()->assertJsonPath('data.amount', 20)->json('data');
        $retry = $this->withToken($token)->withHeader('Idempotency-Key', 'drawer-in-1')
            ->postJson('/api/v1/cash-sessions/'.$session['id'].'/events', $payload)
            ->assertOk()->json('data');

        $this->assertSame($first['id'], $retry['id']);
        $this->assertDatabaseCount('cash_drawer_events', 2);
        $this->withToken($token)->withHeader('Idempotency-Key', 'drawer-in-1')
            ->postJson('/api/v1/cash-sessions/'.$session['id'].'/events', [
                ...$payload, 'amount' => 21,
            ])->assertUnprocessable();
        $this->withToken($token)->getJson('/api/v1/cash-sessions/'.$session['id'].'/stats')
            ->assertOk()->assertJsonPath('data.expectedCash', 120)->assertJsonPath('data.movementCount', 2);
    }

    public function test_denomination_close_snapshots_count_and_shift_report(): void
    {
        [, , $token] = $this->fixture();
        $session = $this->openSession($token);
        $closed = $this->withToken($token)->postJson('/api/v1/cash-sessions/'.$session['id'].'/close', [
            'denominations' => [['value' => 50, 'count' => 2]],
        ])->assertOk()->assertJsonPath('data.closingAmount', 100)
            ->assertJsonPath('data.closingMethod', 'denominations')->json('data');

        $this->assertSame(2, $closed['denominationCounts'][0]['count']);
        $this->withToken($token)->getJson('/api/v1/cash-sessions/'.$session['id'].'/report')
            ->assertOk()->assertJsonPath('data.stats.expectedCash', 100)
            ->assertJsonPath('data.events.0.type', 'opening_float');
    }

    private function sale(string $token, string $sessionId, Product $product, string $method, int $quantity, ?string $customerId = null): array
    {
        $total = $quantity * 10 - 2;
        $payment = ['method' => $method, 'amount' => $total];
        if ($method === 'cash') {
            $payment += ['tenderedAmount' => 20, 'changeAmount' => 20 - $total];
        }
        if ($method === 'debt') {
            $payment['customerId'] = $customerId;
        }
        $payload = [
            'cashSessionId' => $sessionId, 'items' => [[
                'productId' => $product->id, 'quantity' => $quantity, 'modifiers' => [],
            ]],
            'orderDiscount' => ['type' => 'fixed', 'value' => 2, 'reasonCode' => 'promotion'],
            'payments' => [$payment], 'customerId' => $customerId,
        ];

        return $this->withToken($token)->withHeader('Idempotency-Key', 'sale-'.$method)
            ->postJson('/api/v1/orders', $payload)->assertCreated()->json('data');
    }

    private function openSession(string $token): array
    {
        return $this->withToken($token)->postJson('/api/v1/cash-sessions', ['openingFloat' => 100])
            ->assertCreated()->json('data');
    }

    /** @return array{Store, User, string, Product} */
    private function fixture(): array
    {
        $tenant = Tenant::create(['company_code' => 'cash-control', 'name' => 'POS', 'owner_name' => 'Owner', 'owner_email' => 'owner@cash.test', 'plan' => 'trial', 'status' => 'active']);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => 'Store', 'currency' => 'ILS']);
        $user = User::create(['tenant_id' => $tenant->id, 'name' => 'Owner', 'username' => 'owner', 'password' => 'password123', 'active' => true]);
        $user->stores()->attach($store->id, ['role' => 'owner']);
        $category = Category::create(['store_id' => $store->id, 'name' => 'Products', 'sort_order' => 0, 'active' => true]);
        $product = Product::create(['store_id' => $store->id, 'category_id' => $category->id, 'name' => 'Coffee', 'price' => 10, 'cost' => 4, 'active' => true, 'track_stock' => true, 'stock_qty' => 10, 'low_stock_threshold' => 2, 'unit' => 'piece', 'product_type' => 'retail_item']);
        $token = $this->postJson('/api/v1/auth/login', ['companyCode' => 'cash-control', 'username' => 'owner', 'password' => 'password123'])
            ->assertOk()->json('data.token');

        return [$store, $user, $token, $product];
    }
}
