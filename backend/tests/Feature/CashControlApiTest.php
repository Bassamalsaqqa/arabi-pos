<?php

namespace Tests\Feature;

use App\Models\BusinessAuditLog;
use App\Models\CardReturnClaim;
use App\Models\Category;
use App\Models\Customer;
use App\Models\OrderItem;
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
            'action' => 'receipt.reprint_requested', 'target_type' => 'order', 'target_id' => $sale['id'],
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
        $payload = $this->quotedRefund($payload);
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
        $this->withToken($token)->withHeader('Idempotency-Key', 'stale')
            ->postJson('/api/v1/orders/refunds', $payload)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['quoteId']]]);
        $payload = $this->quotedRefund($payload);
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

        $preview = '/api/v1/orders/'.$replacement['id'].'?forVoid=1';
        $this->withToken($token)->getJson($preview)->assertOk()->assertJsonPath('data.status', 'completed');
        $refund = $this->withToken($token)->withHeader('Idempotency-Key', 'exchange-damaged-one')
            ->postJson('/api/v1/orders/refunds', $this->quotedRefund([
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
            ]))->assertCreated()
            ->assertJsonPath('data.returnReasonCode', 'defective')
            ->assertJsonPath('data.returnMode', 'exchange')
            ->assertJsonPath('data.exchangeOrderId', $replacement['id'])
            ->assertJsonPath('data.items.0.returnDisposition', 'damaged')
            ->json('data');

        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 8]);
        $this->assertDatabaseHas('business_audit_logs', ['action' => 'order.exchanged', 'target_id' => $refund['id']]);

        $this->getJson($preview)->assertUnprocessable()->assertJsonValidationErrors('orderId', 'error.fields');
        $this->getJson('/api/v1/orders/'.$replacement['id'])->assertOk()->assertJsonPath('data.status', 'completed');

        $this->withToken($token)->withHeader('Idempotency-Key', 'exchange-reuse')
            ->postJson('/api/v1/orders/refunds/quote', [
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

    public function test_credit_receipt_identifies_the_reviewed_customer_without_exposing_a_phone_on_the_copy(): void
    {
        [$store, , $token, $product] = $this->fixture();
        $customer = Customer::create(['store_id' => $store->id, 'name' => 'آية', 'phone' => '٠٥٩ ١٢٣ ٤٥٦٧', 'total_debt' => 0, 'active' => true]);
        $session = $this->openSession($token);
        $sale = $this->sale($token, $session['id'], $product, 'cash', 1);
        $input = [
            'originalOrderId' => $sale['id'], 'cashSessionId' => $session['id'],
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']],
            'refundMethod' => 'store_credit', 'customerId' => $customer->id, 'reason' => 'Customer requested credit',
            'reasonCode' => 'changed_mind', 'mode' => 'refund',
        ];
        $quote = $this->postJson('/api/v1/orders/refunds/quote', $input)->assertOk()
            ->assertJsonPath('data.customerLabel.name', 'آية')->assertJsonPath('data.customerLabel.phoneEnding', '4567')->json('data');
        $customer->update(['phone' => '0591112222']);
        $this->withHeader('Idempotency-Key', 'old-customer')->postJson('/api/v1/orders/refunds', $input + ['quoteId' => $quote['quoteId']])
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['quoteId']]]);
        $refund = $this->withHeader('Idempotency-Key', 'current-customer')->postJson('/api/v1/orders/refunds', $this->quotedRefund($input))
            ->assertCreated()->assertJsonPath('data.customerLabel.phoneEnding', '2222')->json('data');
        $customer->update(['name' => 'Renamed', 'phone' => '0596667777']);
        $copy = $this->getJson('/api/v1/orders/'.$refund['id'])->assertOk()->assertJsonPath('data.customerLabel.name', 'آية')
            ->assertJsonPath('data.customerLabel.phoneEnding', '2222');
        $this->assertStringNotContainsString('0591112222', $copy->getContent());
        $this->assertStringNotContainsString('0596667777', $copy->getContent());
        $this->assertDatabaseCount('customer_store_credit_movements', 1);
        $this->assertDatabaseHas('customers', ['id' => $customer->id, 'store_credit_balance' => 8]);
    }

    public function test_store_credit_is_issued_redeemed_restored_and_cannot_be_overdrawn(): void
    {
        [$store, , $token, $product] = $this->fixture();
        $customer = Customer::create(['store_id' => $store->id, 'name' => 'Credit customer', 'phone' => '0590000111', 'total_debt' => 0, 'active' => true]);
        $session = $this->openSession($token);
        $sale = $this->sale($token, $session['id'], $product, 'cash', 1, $customer->id);

        $this->assertSame('0111', $sale['customerLabel']['phoneEnding']);

        $refund = $this->withToken($token)->withHeader('Idempotency-Key', 'credit-issue')
            ->postJson('/api/v1/orders/refunds', $this->quotedRefund([
                'originalOrderId' => $sale['id'], 'cashSessionId' => $session['id'],
                'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']],
                'refundMethod' => 'store_credit', 'customerId' => $customer->id, 'reason' => 'Customer requested credit',
                'reasonCode' => 'changed_mind', 'mode' => 'refund',
            ]))->assertCreated()->assertJsonPath('data.payments.0.method', 'store_credit')->json('data');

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
                ['method' => 'card', 'terminalConfirmed' => true, 'amount' => 2],
            ],
        ];
        $redeemedSale = $this->withToken($token)->withHeader('Idempotency-Key', 'credit-redeem')
            ->postJson('/api/v1/orders', $checkout)->assertCreated()->json('data');
        $this->assertDatabaseHas('customers', ['id' => $customer->id, 'store_credit_balance' => 0]);
        $this->assertDatabaseHas('customer_store_credit_movements', [
            'order_id' => $redeemedSale['id'], 'type' => 'redeem', 'amount' => 8, 'balance_after' => 0,
        ]);

        $this->withToken($token)->postJson('/api/v1/customers/'.$customer->id.'/archive')->assertOk();

        $void = ['reason' => 'Correction', 'expectedRegisterId' => null];
        $this->withHeader('Idempotency-Key', 'credit-void')->postJson('/api/v1/orders/'.$redeemedSale['id'].'/card-return',
            ['kind' => 'void', 'body' => $void])->assertCreated();
        $this->withToken($token)->postJson('/api/v1/orders/'.$redeemedSale['id'].'/void', $void + ['terminalConfirmed' => true])
            ->assertOk()->assertJsonPath('data.status', 'voided');
        $this->assertDatabaseHas('customers', ['id' => $customer->id, 'store_credit_balance' => 8]);
        $this->assertDatabaseHas('customer_store_credit_movements', [
            'order_id' => $redeemedSale['id'], 'type' => 'restore', 'amount' => 8, 'balance_after' => 8,
        ]);
        $this->withToken($token)->postJson('/api/v1/customers/'.$customer->id.'/restore')->assertOk();

        $checkout['payments'] = [
            ['method' => 'store_credit', 'amount' => 9, 'customerId' => $customer->id],
            ['method' => 'card', 'terminalConfirmed' => true, 'amount' => 1],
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
        $this->withToken($token)->withHeader('Idempotency-Key', 'expense-0')->postJson('/api/v1/expenses', [
            'category' => 'Supplies', 'amount' => 5, 'paymentMethod' => 'cash',
        ])->assertUnprocessable();
        $cashExpense = $this->withToken($token)->withHeader('Idempotency-Key', 'expense-1')->postJson('/api/v1/expenses', [
            'category' => 'Supplies', 'amount' => 5, 'paymentMethod' => 'cash', 'cashSessionId' => $session['id'],
        ])->assertCreated()->assertJsonPath('data.cashSessionId', $session['id'])->json('data');
        $this->withToken($token)->withHeader('Idempotency-Key', 'expense-2')->postJson('/api/v1/expenses', [
            'category' => 'Hosting', 'reference' => 'H-1', 'amount' => 3, 'paymentMethod' => 'card', 'cashSessionId' => $session['id'],
        ])->assertCreated()->assertJsonPath('data.cashSessionId', null);

        $this->withToken($token)->getJson('/api/v1/cash-sessions/'.$session['id'].'/stats')
            ->assertOk()->assertJsonPath('data.expenses', 5)->assertJsonPath('data.expectedCash', 95);
        $this->withToken($token)->postJson('/api/v1/cash-sessions/'.$session['id'].'/close', ['review' => $this->drawerReview($session['id']), 'closingAmount' => 95])
            ->assertOk()->assertJsonPath('data.expectedCash', 95)->assertJsonPath('data.difference', 0);
        $this->withToken($token)->deleteJson('/api/v1/expenses/'.$cashExpense['id'], ['reason' => 'Entered twice'])->assertUnprocessable();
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
            'review' => $this->drawerReview($session['id']), 'denominations' => [['value' => 50, 'count' => 2]],
        ])->assertOk()->assertJsonPath('data.closingAmount', 100)
            ->assertJsonPath('data.closingMethod', 'denominations')->json('data');

        $this->assertSame(2, $closed['denominationCounts'][0]['count']);
        $this->withToken($token)->getJson('/api/v1/cash-sessions/'.$session['id'].'/report')
            ->assertOk()->assertJsonPath('data.stats.expectedCash', 100)
            ->assertJsonPath('data.events.0.type', 'opening_float');
    }

    public function test_three_partial_returns_consume_the_exact_discounted_line(): void
    {
        [, , $token, $product] = $this->fixture();
        $session = $this->openSession($token);
        $product->update(['price' => 1, 'cost' => 0.40, 'name_ar' => 'ماء']);
        $sale = $this->withToken($token)->withHeader('Idempotency-Key', 'thirds')->postJson('/api/v1/orders', [
            'cashSessionId' => $session['id'],
            'items' => [['productId' => $product->id, 'quantity' => 3]],
            'orderDiscount' => ['type' => 'fixed', 'value' => 2, 'reasonCode' => 'promotion'],
            'payments' => [['method' => 'cash', 'amount' => 1, 'tenderedAmount' => 1, 'changeAmount' => 0]],
        ])->assertCreated()->json('data');
        $payload = [
            'originalOrderId' => $sale['id'], 'cashSessionId' => $session['id'],
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']],
            'refundMethod' => 'cash', 'reasonCode' => 'changed_mind', 'mode' => 'refund',
        ];
        $product->update(['track_stock' => false, 'cost' => 6, 'name_ar' => 'اسم جديد']);
        foreach ([33, 34, 33] as $index => $cents) {
            $payload = $this->quotedRefund($payload);
            $this->withToken($token)->withHeader('Idempotency-Key', 'third-'.$index)
                ->postJson('/api/v1/orders/refunds', $payload)->assertCreated()->assertJsonPath('data.total', -$cents / 100)
                ->assertJsonPath('data.items.0.nameAr', 'ماء');
        }
        $this->assertDatabaseHas('products', ['id' => $product->id, 'track_stock' => false, 'stock_qty' => 10]);
        $this->assertDatabaseHas('stock_movements', ['product_id' => $product->id, 'reason' => 'return', 'unit_cost_snapshot' => .40]);
        $this->assertDatabaseHas('orders', ['id' => $sale['id'], 'refunded_amount' => 1, 'status' => 'refunded']);
    }

    public function test_archived_legacy_weighed_line_can_be_returned_in_discounted_thirds_without_inventing_a_unit(): void
    {
        [, , $token, $product] = $this->fixture();
        $session = $this->openSession($token);
        $product->update(['price' => 8, 'unit' => 'kg']);
        $sale = $this->withToken($token)->withHeader('Idempotency-Key', 'weighed')->postJson('/api/v1/orders', [
            'cashSessionId' => $session['id'],
            'items' => [['productId' => $product->id, 'quantity' => .375]],
            'orderDiscount' => ['type' => 'fixed', 'value' => 2, 'reasonCode' => 'promotion'],
            'payments' => [['method' => 'cash', 'amount' => 1, 'tenderedAmount' => 1, 'changeAmount' => 0]],
        ])->assertCreated()->json('data');
        $line = $sale['items'][0]['id'];
        OrderItem::whereKey($line)->update(['stock_tracked' => null, 'unit' => null]);
        $product->delete();
        $this->getJson('/api/v1/orders/'.$sale['id'])->assertOk()->assertJsonStructure(['data' => ['items' => [['stockTracked']]]])
            ->assertJsonPath('data.items.0.stockTracked', null);
        $body = [
            'originalOrderId' => $sale['id'], 'cashSessionId' => $session['id'],
            'lines' => [['orderItemId' => $line, 'quantity' => .125, 'disposition' => 'restock']],
            'refundMethod' => 'cash', 'reasonCode' => 'changed_mind', 'mode' => 'refund',
        ];
        foreach ([33, 34, 33] as $index => $cents) {
            $payload = $this->quotedRefund($body);
            $this->withHeader('Idempotency-Key', 'partial-weighed-'.$index)->postJson('/api/v1/orders/refunds', $payload)
                ->assertCreated()->assertJsonPath('data.total', -$cents / 100)
                ->assertJsonPath('data.items.0.unit', null);
        }
        $this->postJson('/api/v1/orders/refunds/quote', $body)->assertUnprocessable();
        $this->assertDatabaseHas('order_items', ['id' => $line, 'unit' => null, 'quantity' => .375]);
        $this->assertDatabaseHas('orders', ['id' => $sale['id'], 'refunded_amount' => 1, 'status' => 'refunded']);
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 10]);
        $this->assertSoftDeleted($product);
    }

    public function test_return_units_match_the_original_receipt_and_cannot_create_half_a_piece(): void
    {
        [$store,,$token,$product] = $this->fixture();
        $session = $this->openSession($token);
        foreach (['piece', 'box', 'kg'] as $unit) {
            $product->update(['unit' => $unit]);
            $sale = $this->withToken($token)->withHeader('Idempotency-Key', 'sale-'.$unit)->postJson('/api/v1/orders', [
                'cashSessionId' => $session['id'], 'items' => [['productId' => $product->id, 'quantity' => 1]], 'payments' => [['method' => 'cash', 'amount' => 10, 'tenderedAmount' => 10, 'changeAmount' => 0]],
            ])->assertCreated()->json('data');
            $input = ['originalOrderId' => $sale['id'], 'cashSessionId' => $session['id'], 'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => $unit === 'kg' ? 0.125 : 0.5, 'disposition' => 'restock']],
                'refundMethod' => 'cash', 'reasonCode' => 'changed_mind', 'mode' => 'refund'];
            if ($unit !== 'kg') {
                $this->postJson('/api/v1/orders/refunds/quote', $input)->assertUnprocessable();

                continue;
            }
            $quote = $this->postJson('/api/v1/orders/refunds/quote', $input)->assertOk()->assertJsonPath('data.amountCents', 125)->json('data');
            $this->withHeader('Idempotency-Key', 'return-kg')->postJson('/api/v1/orders/refunds', $input + ['quoteId' => $quote['quoteId']])->assertCreated();
        }
        $this->assertEquals(7.125, $product->fresh()->stock_qty);
    }

    public function test_return_uses_saved_split_and_confirms_manual_card_without_a_second_cash_event(): void
    {
        [$store, , $token, $product] = $this->fixture();
        $product->update(['unit' => 'kg']);
        $session = $this->openSession($token);
        $payload = [
            'cashSessionId' => $session['id'],
            'items' => [['productId' => $product->id, 'quantity' => 1]],
            'payments' => [
                ['method' => 'cash', 'amount' => 4, 'tenderedAmount' => 5, 'changeAmount' => 1],
                ['method' => 'card', 'amount' => 6],
            ],
        ];
        $this->withToken($token)->withHeader('Idempotency-Key', 'split')
            ->postJson('/api/v1/orders', $payload)->assertUnprocessable();
        $payload['payments'][1] += ['terminalConfirmed' => true, 'terminalReference' => '1234'];
        $sale = $this->postJson('/api/v1/orders', $payload)->assertCreated()->json('data');
        $store->update(['name' => 'Renamed']);
        $this->getJson('/api/v1/orders/'.$sale['id'])->assertJsonPath('data.seller.name', 'Store');
        $input = [
            'originalOrderId' => $sale['id'], 'cashSessionId' => $session['id'],
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => .5, 'disposition' => 'damaged']],
            'refundMethod' => 'original', 'reasonCode' => 'damaged', 'mode' => 'refund',
        ];
        $this->postJson('/api/v1/orders/refunds/quote', [...$input, 'lines' => [...$input['lines'], ...$input['lines']]])
            ->assertUnprocessable();
        $this->postJson('/api/v1/orders/refunds/quote', [...$input, 'refundMethod' => 'cash'])->assertUnprocessable();
        $quote = $this->postJson('/api/v1/orders/refunds/quote', $input)
            ->assertOk()->assertJsonPath('data.amountCents', 500)->assertJsonPath('data.sources.cash', 200)
            ->assertJsonPath('data.sources.card', 300)->json('data');
        $input['quoteId'] = $quote['quoteId'];
        $this->withHeader('Idempotency-Key', 'split-return')->postJson('/api/v1/orders/refunds', $input)->assertUnprocessable();
        $this->assertDatabaseCount('orders', 1);
        $input['expectedRegisterId'] = null;
        $this->postJson('/api/v1/orders/'.$sale['id'].'/card-return', ['kind' => 'refund', 'body' => $input])->assertCreated();
        $input['terminalConfirmed'] = true;
        $input['terminalReference'] = 'rf-1234';
        $this->postJson('/api/v1/orders/refunds', $input)->assertCreated()->assertJsonCount(2, 'data.payments');
        $this->postJson('/api/v1/orders/refunds', $input)->assertOk();
        $this->assertDatabaseHas('payments', ['terminal_reference' => 'rf-1234', 'amount' => -3]);
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 9]);
        $this->getJson('/api/v1/cash-sessions/'.$session['id'].'/stats')->assertJsonPath('data.expectedCash', 102);
    }

    public function test_one_cent_distributed_across_three_returns_never_pays_an_extra_cent(): void
    {
        [, , $token, $product] = $this->fixture();
        $session = $this->openSession($token);
        $product->update(['price' => .01]);
        $sale = $this->withToken($token)->withHeader('Idempotency-Key', 'cent')->postJson('/api/v1/orders', [
            'cashSessionId' => $session['id'],
            'items' => [['productId' => $product->id, 'quantity' => 3]],
            'orderDiscount' => ['type' => 'fixed', 'value' => .02, 'reasonCode' => 'promotion'],
            'payments' => [['method' => 'cash', 'amount' => .01, 'tenderedAmount' => .01, 'changeAmount' => 0]],
        ])->assertCreated()->json('data');
        $input = ['originalOrderId' => $sale['id'], 'cashSessionId' => $session['id'],
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']],
            'refundMethod' => 'original', 'reasonCode' => 'wrong_item', 'mode' => 'refund'];
        foreach ([0, 1, 0] as $i => $cent) {
            $preview = $this->postJson('/api/v1/orders/refunds/quote', $input)
                ->assertOk()->assertJsonPath('data.amountCents', $cent);
            $sources = $preview->getData()->data->sources;
            $this->assertIsObject($sources);
            $this->assertSame($cent ? ['cash' => 1] : [], (array) $sources);
            $this->withHeader('Idempotency-Key', 'cent-'.$i)->postJson('/api/v1/orders/refunds', $input + ['quoteId' => $preview->json('data.quoteId')])
                ->assertCreated()->assertJsonCount($cent, 'data.payments');
        }
        $this->assertDatabaseCount('payments', 2);
        $this->assertDatabaseHas('orders', ['id' => $sale['id'], 'refunded_amount' => .01, 'status' => 'refunded']);
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 10]);
    }

    public function test_a_missing_debt_charge_cannot_be_paid_out_as_collected_cash(): void
    {
        [$store, , $token, $product] = $this->fixture();
        $customer = $store->customers()->create(['name' => 'Sam', 'total_debt' => 0, 'active' => true]);
        $session = $this->openSession($token);
        $sale = $this->sale($token, $session['id'], $product, 'debt', 1, $customer->id);
        $customer->debtMovements()->where('order_id', $sale['id'])->delete();
        $input = ['originalOrderId' => $sale['id'], 'cashSessionId' => $session['id'],
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']],
            'refundMethod' => 'cash', 'reason' => 'Requested cash', 'reasonCode' => 'wrong_item', 'mode' => 'refund'];
        $this->postJson('/api/v1/orders/refunds/quote', $input)->assertUnprocessable();
        $this->assertDatabaseCount('orders', 1);
    }

    public function test_legacy_cash_sale_with_partial_credit_refund_has_unambiguous_remaining_cash(): void
    {
        [$store, , $token, $product] = $this->fixture();
        $customer = $store->customers()->create(['name' => 'Sam', 'total_debt' => 0, 'active' => true]);
        $session = $this->openSession($token);
        $sale = $this->sale($token, $session['id'], $product, 'cash', 2);
        $input = ['originalOrderId' => $sale['id'], 'cashSessionId' => $session['id'],
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']],
            'customerId' => $customer->id, 'refundMethod' => 'store_credit', 'reason' => 'Requested store credit',
            'reasonCode' => 'wrong_item', 'mode' => 'refund'];
        $refund = $this->withHeader('Idempotency-Key', 'legacy')->postJson('/api/v1/orders/refunds', $this->quotedRefund($input))
            ->assertCreated()->json('data');
        $store->orders()->whereKey($refund['id'])->update(['refund_sources' => null]);
        $input['refundMethod'] = 'original';
        $this->postJson('/api/v1/orders/refunds/quote', $input)->assertOk()->assertJsonPath('data.sources.cash', 900);
        $this->assertDatabaseHas('orders', ['id' => $refund['id'], 'refund_sources' => null]);
    }

    public function test_card_void_requires_a_terminal_reversal_and_preserves_the_audit_record(): void
    {
        [$store, , $token, $product] = $this->fixture();
        $session = $this->openSession($token);
        $sale = $this->sale($token, $session['id'], $product, 'card', 1);
        $target = '/api/v1/orders/'.$sale['id'].'/void';
        $reason = ['reason' => 'Duplicate ticket'];
        $this->postJson($target, $reason)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['terminalConfirmed']]]);
        $this->assertEquals(9, $product->refresh()->stock_qty);
        $reason['expectedRegisterId'] = null;
        $this->withHeader('Idempotency-Key', 'void-card')->postJson('/api/v1/orders/'.$sale['id'].'/card-return',
            ['kind' => 'void', 'body' => $reason])->assertCreated();
        $input = $reason + ['terminalConfirmed' => true, 'terminalReference' => 'C89'];
        $this->postJson($target, $input)->assertOk()->assertJsonPath('data.status', 'voided');
        $this->postJson($target, $input)->assertOk()->assertJsonPath('data.status', 'voided');
        $this->assertEquals(10, $product->refresh()->stock_qty);
        $audit = BusinessAuditLog::where('store_id', $store->id)->where('action', 'order.voided')->sole();
        $this->assertSame('C89', $audit->metadata['terminalReference']);
        $this->assertTrue($audit->metadata['terminalConfirmed']);
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.totalSales', 0)->assertJsonPath('data.summary.voidAmount', 8);
    }

    private function reserveRefund(array $input, string $key): array
    {
        $input['expectedRegisterId'] = null;
        $body = array_diff_key($input, array_flip(['terminalConfirmed', 'terminalReturns', 'terminalReference']));
        $claim = $this->withHeader('Idempotency-Key', $key)
            ->postJson('/api/v1/orders/'.$input['originalOrderId'].'/card-return', ['kind' => 'refund', 'body' => $body])
            ->assertCreated()->json('data');
        $this->assertGreaterThan(0, $claim['cardCents']);
        $this->assertNotEmpty($claim['cardDestinations']);

        return $input;
    }

    public function test_credit_and_partial_returns_consume_the_same_original_card_balances(): void
    {
        [$store, , $token, $product] = $this->fixture();
        [$sale, $input, $cards] = $this->twoCardSale($token, $product);
        $customer = $store->customers()->create(['name' => 'Buyer', 'total_debt' => 0, 'active' => true]);
        $credit = ['customerId' => $customer->id, 'refundMethod' => 'store_credit', 'reason' => 'Requested credit'] + $input;
        $preview = $this->postJson('/api/v1/orders/refunds/quote', $credit)->assertOk()
            ->assertJsonPath('data.sources.card', 1000)->assertJsonPath('data.cardDestinations', [])
            ->assertJsonPath('data.payments.0.method', 'store_credit')->json('data');
        $credit['quoteId'] = $preview['quoteId'];
        $this->withHeader('Idempotency-Key', 'credit')->postJson('/api/v1/orders/refunds', $credit + [
            'terminalConfirmed' => true, 'terminalReturns' => $this->proof($cards),
        ])->assertUnprocessable();
        $id = $this->postJson('/api/v1/orders/refunds', $credit)->assertCreated()->json('data.id');
        $this->assertSame($cards[0]['paymentId'], $store->orders()->findOrFail($id)->refund_sources['cardSources'][0]['paymentId']);

        $first = $cards[0]['amountCents'] - 1000;
        $cards[0]['amountCents'] = $first;
        $cards[1]['amountCents'] = 1000 - $first;
        $quote = $this->postJson('/api/v1/orders/refunds/quote', $input)->assertOk()
            ->assertJsonPath('data.payments', [['method' => 'card', 'amountCents' => 1000]])
            ->assertJsonPath('data.cardDestinations', $cards)->json('data');
        $proof = $this->proof($cards);
        $post = $input + ['quoteId' => $quote['quoteId'], 'terminalConfirmed' => true, 'terminalReturns' => $proof];
        $post = $this->reserveRefund($post, 'partial');
        $this->postJson('/api/v1/orders/refunds', ['terminalConfirmed' => false] + $post)->assertUnprocessable();
        $this->postJson('/api/v1/orders/refunds', ['terminalReference' => 'aggregate'] + $post)->assertUnprocessable();
        foreach ([[], [$proof[0]], array_reverse($proof), [$proof[0], $proof[0]],
            [['terminalConfirmed' => false] + $proof[0], $proof[1]],
            [['paymentId' => (string) str()->ulid()] + $proof[0], $proof[1]],
            [['amountCents' => $first + 1] + $proof[0], ['amountCents' => 999 - $first] + $proof[1]],
        ] as $invalid) {
            $this->postJson('/api/v1/orders/refunds', ['terminalReturns' => $invalid] + $post)->assertUnprocessable();
        }
        $this->assertDatabaseCount('orders', 2);
        $refund = $this->postJson('/api/v1/orders/refunds', $post)->assertCreated()->assertJsonCount(2, 'data.payments')->json('data');
        $this->postJson('/api/v1/orders/refunds', $post)->assertOk()->assertJsonPath('data.id', $refund['id']);
        $post['terminalReturns'][0]['terminalReference'] = 'different';
        $this->postJson('/api/v1/orders/refunds', $post)->assertUnprocessable();
        $sources = $store->orders()->findOrFail($refund['id'])->refund_sources;
        $this->assertSame(1000, $sources['card']);
        $this->assertCount(2, $sources['cardSources']);
        $audit = BusinessAuditLog::where('store_id', $store->id)->where('action', 'order.refunded')->where('target_id', $refund['id'])->sole();
        $this->assertEquals($proof, $audit->metadata['terminalReturns']);
        foreach ($sources['cardSources'] as $i => $source) {
            $this->assertSame($proof[$i]['paymentId'], $source['paymentId']);
            $this->assertDatabaseHas('payments', ['id' => $source['refundPaymentId'], 'order_id' => $refund['id'],
                'amount' => -$proof[$i]['amountCents'] / 100, 'terminal_reference' => $proof[$i]['terminalReference']]);
        }

        $last = [[...$cards[1], 'amountCents' => 1000]];
        $quote = $this->postJson('/api/v1/orders/refunds/quote', $input)->assertOk()
            ->assertJsonPath('data.cardDestinations', $last)->json('data');
        $post = $input + ['quoteId' => $quote['quoteId'], 'terminalConfirmed' => true];
        $post = $this->reserveRefund($post, 'last');
        $this->postJson('/api/v1/orders/refunds', $post)->assertUnprocessable();
        $this->postJson('/api/v1/orders/refunds', $post + ['terminalReturns' => $this->proof($last)])->assertCreated();
        $this->assertDatabaseHas('orders', ['id' => $sale['id'], 'status' => 'refunded', 'refunded_amount' => 30]);
    }

    public function test_equal_cards_without_references_remain_distinct_and_cash_is_returned_once(): void
    {
        [, , $token, $product] = $this->fixture();
        $session = $this->openSession($token);
        $card = ['method' => 'card', 'amount' => 4, 'terminalConfirmed' => true];
        $sale = $this->withHeader('Idempotency-Key', 'equal')->postJson('/api/v1/orders', [
            'cashSessionId' => $session['id'], 'items' => [['productId' => $product->id, 'quantity' => 1]],
            'payments' => [$card, ['method' => 'cash', 'amount' => 2, 'tenderedAmount' => 2], $card],
        ])->assertCreated()->json('data');
        $input = ['originalOrderId' => $sale['id'], 'cashSessionId' => $session['id'],
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']],
            'refundMethod' => 'original', 'reasonCode' => 'wrong_item', 'mode' => 'refund'];
        $quote = $this->postJson('/api/v1/orders/refunds/quote', $input)->assertOk()
            ->assertJsonPath('data.sources.cash', 200)->assertJsonPath('data.sources.card', 800)
            ->assertJsonCount(2, 'data.cardDestinations')->json('data');
        $ids = collect($sale['payments'])->where('method', 'card')->pluck('id')->sort()->values()->all();
        $this->assertSame($ids, array_column($quote['cardDestinations'], 'paymentId'));
        $proof = array_map(fn ($id) => ['paymentId' => $id, 'amountCents' => 400, 'terminalConfirmed' => true], $ids);
        $post = $input + ['quoteId' => $quote['quoteId'], 'terminalConfirmed' => true, 'terminalReturns' => $proof];
        $post = $this->reserveRefund($post, 'mixed');
        $this->postJson('/api/v1/orders/refunds', $post)
            ->assertCreated()->assertJsonCount(3, 'data.payments');
        $this->postJson('/api/v1/orders/refunds', $post)->assertOk();
        $this->getJson('/api/v1/cash-sessions/'.$session['id'].'/stats')->assertJsonPath('data.expectedCash', 100);
    }

    public function test_an_unattributed_or_corrupt_multi_card_return_blocks_the_next_quote(): void
    {
        [$store, , $token, $product] = $this->fixture();
        [, $input, $cards] = $this->twoCardSale($token, $product);
        $cards[0]['amountCents'] = 1000;
        $post = $this->quotedRefund($input) + ['terminalConfirmed' => true, 'terminalReturns' => $this->proof([$cards[0]])];
        $post = $this->reserveRefund($post, 'first');
        $id = $this->postJson('/api/v1/orders/refunds', $post)->assertCreated()->json('data.id');
        $refund = $store->orders()->findOrFail($id);
        $sources = $refund->refund_sources;
        $sources['cardSources'][0]['paymentId'] = (string) str()->ulid();
        foreach ([$sources, ['card' => 1000], null] as $snapshot) {
            $refund->update(['refund_sources' => $snapshot]);
            $this->postJson('/api/v1/orders/refunds/quote', $input)->assertUnprocessable()
                ->assertJsonStructure(['error' => ['fields' => ['originalOrderId']]]);
        }
    }

    public function test_void_and_supervisor_retry_require_the_exact_original_cards_and_proof(): void
    {
        [$store, $owner, $token, $product] = $this->fixture();
        [$sale, , $cards] = $this->twoCardSale($token, $product);
        $target = 'orders/'.$sale['id'].'/void';
        $this->getJson('/api/v1/orders/'.$sale['id'].'?forVoid=1')->assertOk()->assertJsonPath('data.cardDestinations', $cards);
        $body = ['reason' => 'Duplicate ticket', 'expectedRegisterId' => null];
        $this->withHeader('Idempotency-Key', 'void')->postJson('/api/v1/orders/'.$sale['id'].'/card-return', [
            'kind' => 'void', 'body' => $body,
        ])->assertCreated()->assertJsonPath('data.cardDestinations', $cards);
        $body['terminalConfirmed'] = true;
        $this->withHeader('Idempotency-Key', 'void')->postJson('/api/v1/'.$target, $body)->assertUnprocessable();
        $settle = fn (array $input) => $this->postJson('/api/v1/staff/settlements', [
            'approverUserId' => $owner->id, 'password' => 'password123', 'verified' => true, 'reason' => 'Checked terminal',
            'operation' => ['path' => $target, 'idempotencyKey' => 'void', 'body' => $input],
        ]);
        $settle($body + ['terminalReturns' => $this->proof([$cards[0]])])->assertUnprocessable();
        $this->assertEquals(7, $product->refresh()->stock_qty);
        $body['terminalReturns'] = $this->proof($cards);
        $claim = CardReturnClaim::pending($store)->sole();
        $snapshot = $claim->snapshot;
        $changed = $snapshot;
        $changed['cardDestinations'][0]['amountCents'] = (string) $changed['cardDestinations'][0]['amountCents'];
        $claim->update(['snapshot' => $changed]);
        $settle($body)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['cardReturn']]]);
        $snapshot['cardDestinations'][0] = array_reverse($snapshot['cardDestinations'][0], true);
        $claim->update(['snapshot' => $snapshot]);
        $settle($body)->assertOk()->assertJsonPath('data.status', 'voided');
        $this->postJson('/api/v1/'.$target, $body)->assertOk();
        $audit = BusinessAuditLog::where('store_id', $store->id)->where('action', 'order.voided')->sole();
        $this->assertEquals($body['terminalReturns'], $audit->metadata['terminalReturns']);
        $body['terminalReturns'][1]['terminalReference'] = 'changed';
        $this->postJson('/api/v1/'.$target, $body)->assertUnprocessable();
        $this->assertEquals(10, $product->refresh()->stock_qty);
    }

    private function twoCardSale(string $token, Product $product): array
    {
        $session = $this->openSession($token);
        $sale = $this->withHeader('Idempotency-Key', 'two-cards')->postJson('/api/v1/orders', [
            'cashSessionId' => $session['id'], 'items' => [['productId' => $product->id, 'quantity' => 3]],
            'payments' => [
                ['method' => 'card', 'amount' => 15.01, 'terminalConfirmed' => true, 'terminalReference' => 'original-a'],
                ['method' => 'card', 'amount' => 14.99, 'terminalConfirmed' => true, 'terminalReference' => 'original-b'],
            ],
        ])->assertCreated()->json('data');
        $input = ['originalOrderId' => $sale['id'], 'cashSessionId' => $session['id'],
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']],
            'refundMethod' => 'original', 'reasonCode' => 'wrong_item', 'mode' => 'refund'];
        $cards = collect($sale['payments'])->sortBy('id')->values()->map(fn ($payment) => [
            'paymentId' => $payment['id'], 'amountCents' => (int) round($payment['amount'] * 100),
            'terminalReference' => $payment['terminalReference'],
        ])->all();

        return [$sale, $input, $cards];
    }

    private function proof(array $cards): array
    {
        return array_map(fn ($part) => ['paymentId' => $part['paymentId'], 'amountCents' => $part['amountCents'],
            'terminalConfirmed' => true, 'terminalReference' => 'refund-'.$part['terminalReference']], $cards);
    }

    private function sale(string $token, string $sessionId, Product $product, string $method, int $quantity, ?string $customerId = null): array
    {
        $total = $quantity * 10 - 2;
        $payment = ['method' => $method, 'amount' => $total];
        if ($method === 'card') {
            $payment['terminalConfirmed'] = true;
        }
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
        return $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/cash-sessions', ['openingFloat' => 100])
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
