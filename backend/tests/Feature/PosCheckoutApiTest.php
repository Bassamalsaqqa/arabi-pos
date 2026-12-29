<?php

namespace Tests\Feature;

use App\Models\Category;
use App\Models\Customer;
use App\Models\Product;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\Fluent\AssertableJson;
use PHPUnit\Framework\Attributes\TestWith;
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

    public function test_codes_follow_the_sold_line_through_renaming_archiving_and_a_partial_return(): void
    {
        [, , $token, $product] = $this->fixture();
        $product->update(['sku' => 'MILK-01', 'barcode' => '000015']);
        $session = $this->openSession($token);
        $payload = $this->orderPayload($session['id'], $product, 'cash');
        $payload['items'][0] += ['sku' => 'Not from catalog', 'barcode' => 'wrong'];
        $order = $this->withToken($token)->withHeader('Idempotency-Key', 'old-code')->postJson('/api/v1/orders', $payload)
            ->assertCreated()->assertJsonPath('data.items.0.sku', 'MILK-01')->assertJsonPath('data.items.0.barcode', '000015')->json('data');
        $product->update(['name' => 'New milk', 'sku' => 'NEW', 'barcode' => '001234', 'active' => false]);
        $this->getJson('/api/v1/orders/'.$order['id'])->assertOk()
            ->assertJsonPath('data.items.0.sku', 'MILK-01')->assertJsonPath('data.items.0.barcode', '000015');
        $refund = $this->quotedRefund([
            'cashSessionId' => $session['id'], 'originalOrderId' => $order['id'],
            'lines' => [['orderItemId' => $order['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']],
            'mode' => 'refund', 'reasonCode' => 'changed_mind', 'refundMethod' => 'cash',
        ]);
        $this->withHeader('Idempotency-Key', 'return-old-code')->postJson('/api/v1/orders/refunds', $refund)
            ->assertCreated()->assertJsonPath('data.items.0.sku', 'MILK-01')
            ->assertJsonPath('data.items.0.barcode', '000015');
        $this->assertEquals(9, $product->fresh()->stock_qty);
    }

    public function test_checkout_stock_is_final_per_product_and_current_on_retry_and_recovery(): void
    {
        [$store, , $token, $product] = $this->fixture();
        $session = $this->openSession($token);
        $product->update(['stock_qty' => 2]);
        $group = $store->modifierGroups()->create(['name' => 'Serve', 'selection_type' => 'single', 'required' => false]);
        $option = $group->options()->create(['name' => 'Cold', 'price_delta' => 0]);
        $group->products()->attach($product->id);
        $body = $this->orderPayload($session['id'], $product, 'cash');
        $body['items'] = [
            ['productId' => $product->id, 'quantity' => 1, 'modifiers' => [['groupId' => $group->id, 'optionId' => $option->id]]],
            ['productId' => $product->id, 'quantity' => 1, 'modifiers' => []],
        ];
        $this->withHeader('Idempotency-Key', 'stock-retry')->withHeader('X-Checkout-Stock', '1');
        $receipt = $this->postJson('/api/v1/orders', $body)->assertCreated()
            ->assertJsonPath('stock', [['productId' => $product->id, 'trackStock' => true, 'stockQty' => 0, 'stockVersion' => 2]])
            ->assertJsonMissingPath('data.stock')->assertJsonPath('data.items.0.modifiers.0.name', 'Cold')->json('data');

        $this->getJson('/api/v1/products?till=1&active=active')->assertOk()
            ->assertJsonPath('data.0.stockVersion', 2)->assertJsonPath('data.0.stockQty', 0);
        $product->update(['track_stock' => false]);
        $this->postJson('/api/v1/orders', $body)->assertOk()
            ->assertJson(fn (AssertableJson $json) => $json->where('data', $receipt)->where('stock.0.trackStock', false)->etc());
        $product->update(['track_stock' => true]);
        $refund = $this->quotedRefund([
            'cashSessionId' => $session['id'], 'originalOrderId' => $receipt['id'],
            'lines' => [['orderItemId' => $receipt['items'][1]['id'], 'quantity' => 1, 'disposition' => 'restock']],
            'mode' => 'refund', 'reasonCode' => 'changed_mind', 'refundMethod' => 'cash',
        ]);
        $this->withHeader('Idempotency-Key', 'stock-return')->postJson('/api/v1/orders/refunds', $refund)->assertCreated();
        $current = [['productId' => $product->id, 'trackStock' => true, 'stockQty' => 1, 'stockVersion' => 3]];
        $this->withHeader('Idempotency-Key', 'stock-retry')->postJson('/api/v1/orders', $body)->assertOk()
            ->assertJsonPath('data.id', $receipt['id'])->assertJsonPath('stock', $current);
        $this->getJson('/api/v1/orders/checkout-result?cashSessionId='.$session['id'])->assertOk()
            ->assertJsonPath('data.id', $receipt['id'])->assertJsonPath('stock', $current);
        $this->getJson('/api/v1/orders/'.$receipt['id'])->assertOk()->assertJsonMissingPath('stock')
            ->assertJsonPath('data.items', $receipt['items']);
        $this->withoutHeader('X-Checkout-Stock')->postJson('/api/v1/orders', $body)->assertOk()->assertJsonMissingPath('stock');
        $this->assertDatabaseCount('stock_movements', 3);
        $this->assertDatabaseCount('orders', 2);
    }

    public function test_checkout_verification_matches_the_original_command_without_posting_or_repricing(): void
    {
        [$store, , $token, $product] = $this->fixture();
        $other = $product->replicate();
        $other->save();
        $session = $this->openSession($token);
        $body = $this->orderPayload($session['id'], $product, 'cash');
        $body['items'][0]['expectedUnitPrice'] = 10;
        $check = '/api/v1/orders/checkout-result';
        $this->withHeader('Idempotency-Key', 'lookup');
        $this->postJson($check, $body)->assertNotFound();
        $this->assertDatabaseCount('orders', 0);
        $id = $this->postJson('/api/v1/orders', $body)->assertCreated()->json('data.id');
        $conflict = $body;
        $conflict['items'][0]['productId'] = $other->id;
        $this->getJson($check.'?cashSessionId='.$session['id'])->assertOk()->assertJsonPath('data.id', $id);
        $this->postJson($check, $conflict)->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');
        $this->postJson($check, ['note' => 'A different command'] + $body)->assertUnprocessable();
        $this->postJson($check, ['cashSessionId' => 'another'] + $body)->assertForbidden();
        $product->update(['active' => false, 'price' => 11, 'stock_qty' => 0]);
        $this->postJson($check, $body)->assertOk()->assertExactJson(['data' => ['matchedOrderId' => $id]]);
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('payments', 1);
        $this->assertDatabaseCount('stock_movements', 1);
        $this->assertEquals(0, $product->fresh()->stock_qty);
        $this->assertEquals(10, $other->fresh()->stock_qty);
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'checkout.rejected']);
    }

    public function test_historical_verification_needs_the_original_hash_but_no_new_register_selection(): void
    {
        [, , $token, $product] = $this->fixture();
        $legacy = [
            'cashSessionId' => $this->openSession($token)['id'],
            'items' => [['productId' => $product->id, 'quantity' => 2, 'modifiers' => []]],
            'payments' => [['method' => 'cash', 'amount' => 20, 'tenderedAmount' => 50, 'changeAmount' => 30]],
        ];
        $this->withHeader('Idempotency-Key', 'legacy-counter');
        $id = $this->postJson('/api/v1/orders', $legacy)->assertCreated()->json('data.id');
        $receipt = DB::table('orders')->where('id', $id);
        $receipt->update(['seller_snapshot' => null, 'request_hash' => hash('sha256', json_encode($legacy, JSON_THROW_ON_ERROR))]);
        $this->postJson('/api/v1/registers', ['name' => 'Front', 'code' => 'F1'])->assertCreated();
        $this->postJson('/api/v1/orders/checkout-result', $legacy)->assertOk()->assertJsonPath('data.matchedOrderId', $id);
        $this->postJson('/api/v1/orders/checkout-result', ['note' => 'Changed'] + $legacy)->assertUnprocessable();
        $receipt->update(['request_hash' => '']);
        $this->postJson('/api/v1/orders/checkout-result', $legacy)->assertUnprocessable();
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('stock_movements', 1);
    }

    #[TestWith(['debt'])]
    #[TestWith(['store_credit'])]
    public function test_account_only_rejection_prevents_a_late_charge_after_restock(string $method): void
    {
        [$store, $user, $token, $product] = $this->fixture();
        $drawer = $this->openSession($token)['id'];
        $customer = $store->customers()->create(['name' => 'Buyer', 'total_debt' => 5, 'store_credit_balance' => 30]);
        $body = $this->orderPayload($drawer, $product, $method);
        $body['customerId'] = $body['payments'][0]['customerId'] = $customer->id;
        $this->withHeader('Idempotency-Key', 'delayed-account');
        $product->update(['stock_qty' => 0]);
        $retry = $this->postJson('/api/v1/orders', $body, ['X-Checkout-Recovery' => $store->id.'/'.$user->id])
            ->assertUnprocessable()->assertJsonValidationErrors('delta', 'error.fields');
        $product->update(['stock_qty' => 4]);
        $this->postJson('/api/v1/orders', $body)->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');
        $retry->assertJsonPath('error.code', 'checkout_rejected');
        $this->assertDatabaseCount('orders', 0);
        $this->assertDatabaseCount('stock_movements', 0);
        $this->assertDatabaseCount('customer_debt_movements', 0);
        $this->assertDatabaseCount('customer_store_credit_movements', 0);
        $this->assertDatabaseHas('customers', ['id' => $customer->id, 'total_debt' => 5, 'store_credit_balance' => 30]);
        $this->withHeader('Idempotency-Key', 'next')->postJson('/api/v1/orders', $body)->assertCreated();
        $this->assertDatabaseHas('customers', ['id' => $customer->id, 'total_debt' => $method === 'debt' ? 25 : 5,
            'store_credit_balance' => $method === 'store_credit' ? 10 : 30]);
    }

    public function test_rejected_retry_blocks_a_delayed_original_even_after_restock(): void
    {
        [$store, $user, $token, $product] = $this->fixture();
        $session = $this->openSession($token);
        $body = $this->orderPayload($session['id'], $product, 'cash');
        $this->withHeader('Idempotency-Key', 'delayed');
        // The first request is still upstream of Laravel when its browser disappears.
        $original = fn () => $this->postJson('/api/v1/orders', $body);
        $product->update(['stock_qty' => 0]);
        $this->getJson('/api/v1/orders/checkout-result?cashSessionId='.$session['id'])->assertOk()->assertJsonPath('data', null);
        $headers = ['X-Checkout-Recovery' => $store->id.'/'.$user->id];
        $retry = $this->postJson('/api/v1/orders', $body, $headers)
            ->assertUnprocessable()->assertJsonValidationErrors('delta', 'error.fields');
        $product->update(['stock_qty' => 6]);
        $original()->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');
        $retry->assertJsonPath('error.code', 'checkout_rejected')->assertJsonPath('error.fields.rejectedCheckout',
            ['delayed', $store->id, $user->id, '', $session['id']]);
        // Lost rejection reply. Recover only this actor's original payload.
        $this->postJson('/api/v1/orders', $body, $headers)->assertUnprocessable()->assertExactJson($retry->json());
        $changed = ['note' => 'Corrected'] + $body;
        $this->postJson('/api/v1/orders', $changed, $headers)->assertUnprocessable()
            ->assertJsonValidationErrors('idempotencyKey', 'error.fields')->assertJsonMissingPath('error.fields.rejectedCheckout');
        $this->assertDatabaseCount('orders', 0);
        $this->assertDatabaseCount('stock_movements', 0);
        $this->assertDatabaseCount('payments', 0);
        $this->assertSame(1, DB::table('business_audit_logs')->where('action', 'checkout.rejected')->count());

        $this->withHeader('Idempotency-Key', 'corrected')->postJson('/api/v1/orders', $changed)
            ->assertCreated()->assertJsonPath('data.receiptNumber', 'R-000001');
        $this->postJson('/api/v1/orders', $changed, $headers)->assertOk()->assertJsonPath('data.receiptNumber', 'R-000001');
        $this->withHeader('Idempotency-Key', 'independent')->postJson('/api/v1/orders', $body)->assertCreated();
        $this->withHeader('Idempotency-Key', 'delayed');
        $original()->assertUnprocessable();
        $this->assertDatabaseCount('orders', 2);
        $this->assertDatabaseCount('stock_movements', 2);
        $this->assertEquals(2, $product->fresh()->stock_qty);
        $this->getJson('/api/v1/cash-sessions/'.$session['id'].'/stats')->assertOk()
            ->assertJsonPath('data.totalSales', 40)->assertJsonPath('data.expectedCash', 140);
    }

    public function test_rejection_excludes_other_operators_without_disclosing_or_reopening_the_ticket(): void
    {
        [$store, $user, $token, $product] = $this->fixture();
        $drawer = $this->openSession($token)['id'];
        $body = $this->orderPayload($drawer, $product, 'cash');
        $product->update(['stock_qty' => 0]);
        $this->withHeader('Idempotency-Key', 'shared');
        $recover = ['X-Checkout-Recovery' => $store->id.'/'.$user->id];
        $this->postJson('/api/v1/orders', $body, $recover)->assertJsonPath('error.code', 'checkout_rejected');
        $product->update(['stock_qty' => 10]);
        $this->withHeader('Idempotency-Key', 'posted')->postJson('/api/v1/orders', $body)->assertCreated();
        $other = User::create(['tenant_id' => $store->tenant_id, 'name' => 'Second', 'username' => 'second', 'password' => 'password123', 'active' => true]);
        $other->stores()->attach($store->id, ['role' => 'cashier']);
        Auth::forgetGuards();
        $this->withToken($other->createToken('second', ['pos.sell', 'store:'.$store->id])->plainTextToken);
        $this->getJson('/api/v1/orders/checkout-result?cashSessionId='.$drawer)->assertForbidden();
        $this->postJson('/api/v1/orders/checkout-result', $body)->assertForbidden();
        $this->withHeader('Idempotency-Key', 'shared')->postJson('/api/v1/orders', $body, $recover)->assertForbidden();
        $this->postJson('/api/v1/orders', $body, ['X-Checkout-Recovery' => $store->id.'/'.$other->id])
            ->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields')
            ->assertJsonMissingPath('error.fields.rejectedCheckout');
        $this->postJson('/api/v1/orders', $body)->assertUnprocessable();
        $this->withHeader('Idempotency-Key', 'next')->postJson('/api/v1/orders', $body)->assertCreated();
        $this->assertDatabaseCount('orders', 2);
    }

    public function test_only_authorized_recovery_can_retire_a_key_and_only_in_that_store(): void
    {
        [$store, $user, $token, $product] = $this->fixture();
        $body = $this->orderPayload($this->openSession($token)['id'], $product, 'cash');
        $product->update(['stock_qty' => 0]);
        $headers = ['X-Checkout-Recovery' => $store->id.'/'.$user->id, 'Idempotency-Key' => 'same-key'];
        Auth::forgetGuards();
        $limited = $user->createToken('limited', ['inventory.read', 'store:'.$store->id])->plainTextToken;
        $this->withToken($limited)->postJson('/api/v1/orders', $body, $headers)->assertForbidden();
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'checkout.rejected']);
        Auth::forgetGuards();
        $this->withToken($token)->postJson('/api/v1/orders', $body, $headers)->assertJsonPath('error.code', 'checkout_rejected');
        $branch = Store::create(['tenant_id' => $store->tenant_id, 'name' => 'Branch', 'currency' => 'ILS']);
        $user->stores()->attach($branch->id, ['role' => 'owner']);
        $copy = $product->replicate()->fill(['store_id' => $branch->id, 'category_id' => null, 'stock_qty' => 5]);
        $copy->save();
        Auth::forgetGuards();
        $branchToken = $user->createToken('branch', ['pos.sell', 'store:'.$branch->id])->plainTextToken;
        $next = $this->orderPayload($this->openSession($branchToken)['id'], $copy, 'cash');
        $this->postJson('/api/v1/orders', $next, $headers)->assertForbidden();
        $this->postJson('/api/v1/orders', $next, ['Idempotency-Key' => 'same-key'])->assertCreated()
            ->assertJsonPath('data.storeId', $branch->id);
    }

    public function test_fixable_first_attempt_and_missing_approval_do_not_retire_the_key(): void
    {
        [$store, $user, $token, $product] = $this->fixture();
        $body = $this->orderPayload($this->openSession($token)['id'], $product, 'cash');
        $product->update(['stock_qty' => 0]);
        $this->withHeader('Idempotency-Key', 'fixable')->postJson('/api/v1/orders', $body)->assertUnprocessable();
        $product->update(['stock_qty' => 10]);
        $this->postJson('/api/v1/orders', $body)->assertCreated();
        $user->stores()->updateExistingPivot($store->id, ['role' => 'cashier']);
        Auth::forgetGuards();
        $this->withToken($user->createToken('cashier', ['pos.sell', 'store:'.$store->id])->plainTextToken);
        $this->withHeader('Idempotency-Key', 'discount');
        $discount = ['orderDiscount' => ['type' => 'fixed', 'value' => 4, 'reasonCode' => 'promotion']] + $body;
        $this->postJson('/api/v1/orders', $discount, ['X-Checkout-Recovery' => $store->id.'/'.$user->id])
            ->assertUnprocessable()->assertJsonValidationErrors('approval', 'error.fields');
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'checkout.rejected']);
    }

    public function test_duplicate_basket_key_replays_split_payment_but_rejects_a_second_cash_sale(): void
    {
        [, , $token, $product] = $this->fixture();
        $product->update(['price' => 7]);
        $session = $this->openSession($token);
        $payload = [
            'cashSessionId' => $session['id'],
            'items' => [['productId' => $product->id, 'quantity' => 1, 'modifiers' => []]],
            'payments' => [
                ['method' => 'card', 'amount' => 2, 'terminalConfirmed' => true, 'terminalReference' => 'TERMINAL-2'],
                ['method' => 'cash', 'amount' => 5, 'tenderedAmount' => 5, 'changeAmount' => 0],
            ],
        ];
        $key = (string) str()->uuid().'.'.(string) str()->uuid();
        $order = $this->withToken($token)->withHeader('Idempotency-Key', $key)->postJson('/api/v1/orders', $payload)->assertCreated()->json('data');
        $this->postJson('/api/v1/orders', $payload)->assertOk()->assertJsonPath('data.id', $order['id']);
        $payload['payments'] = [['method' => 'cash', 'amount' => 7, 'tenderedAmount' => 7, 'changeAmount' => 0]];
        $this->postJson('/api/v1/orders', $payload)->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('stock_movements', 1);
        $this->assertDatabaseCount('payments', 2);
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 9]);
        $this->getJson('/api/v1/cash-sessions/'.$session['id'].'/stats')->assertOk()
            ->assertJsonPath('data.totalSales', 7)->assertJsonPath('data.cardSales', 2)
            ->assertJsonPath('data.cashSales', 5)->assertJsonPath('data.expectedCash', 105);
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

    public function test_legacy_sale_retry_is_read_only_and_checks_the_original_register_when_recorded(): void
    {
        [, , $token, $product] = $this->fixture();
        $front = $this->withToken($token)->postJson('/api/v1/registers', ['name' => 'Front', 'code' => 'F1'])->assertCreated()->json('data.id');
        $other = $this->postJson('/api/v1/registers', ['name' => 'Other', 'code' => 'F2'])->assertCreated()->json('data.id');
        $this->postJson('/api/v1/registers/select', ['registerId' => $front])->assertOk();
        $sessionId = $this->openSession($token)['id'];

        foreach (['card', 'cash'] as $method) {
            $legacy = [
                'cashSessionId' => $sessionId, 'note' => 'سوق الخليل',
                'items' => [['productId' => $product->id, 'quantity' => 2, 'modifiers' => []]],
                'payments' => [$method === 'cash' ? ['method' => 'cash', 'amount' => 20, 'tenderedAmount' => 50, 'changeAmount' => 30] : ['method' => 'card', 'amount' => 20]],
            ];
            $current = $legacy;
            if ($method === 'card') {
                $current['payments'][0]['terminalConfirmed'] = true;
            }
            $this->withHeader('Idempotency-Key', 'legacy-'.$method);
            $id = $this->postJson('/api/v1/orders', $current)->assertCreated()->json('data.id');
            DB::table('orders')->where('id', $id)->update([
                'register_id' => null, 'seller_snapshot' => null,
                'request_hash' => hash('sha256', json_encode($legacy, JSON_THROW_ON_ERROR)),
            ]);

            $this->postJson('/api/v1/orders', $legacy)->assertOk()->assertJsonPath('data.id', $id);
            // The historical receipt lacks a register column. Keep the lookup scoped.
            $this->postJson('/api/v1/orders/checkout-result', $legacy)->assertForbidden();
            $this->postJson('/api/v1/orders', ['note' => 'Changed'] + $legacy)->assertUnprocessable();
            $this->postJson('/api/v1/orders', ['expectedRegisterId' => $front] + $legacy)->assertUnprocessable();
            $changed = $legacy;
            $changed['items'][0]['expectedUnitPrice'] = 10;
            $this->postJson('/api/v1/orders', $changed)->assertUnprocessable();
        }
        $this->postJson('/api/v1/registers/select', ['registerId' => $other])->assertOk();
        $this->withHeader('Idempotency-Key', 'legacy-cash')->postJson('/api/v1/orders', $legacy)->assertUnprocessable();
        $this->assertDatabaseCount('orders', 2);
        $this->assertDatabaseCount('stock_movements', 2);
        $this->assertEquals(6, $product->fresh()->stock_qty);
        $this->assertSame(1, DB::table('cash_drawer_events')->where('type', 'sale')->count());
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
        $this->withToken($token)->postJson('/api/v1/cash-sessions/'.$session['id'].'/close', ['review' => $this->drawerReview($session['id']), 'closingAmount' => 125])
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

    public function test_large_modified_ticket_uses_bounded_writes_and_preserves_item_order_and_discount_snapshots(): void
    {
        [$store, $actor, $token, $first] = $this->fixture();
        $session = $this->openSession($token);
        $group = $store->modifierGroups()->create(['name' => 'Size', 'selection_type' => 'single', 'required' => true]);
        $option = $group->options()->create(['name' => 'Large', 'name_ar' => 'كبير', 'price_delta' => 2]);
        $products = [$first];
        for ($i = 1; $i < 50; $i++) {
            $product = $first->replicate();
            $product->name = 'Coffee '.$i;
            $product->track_stock = $i !== 25;
            $product->stock_qty = $i === 25 ? 0 : 10;
            $product->save();
            $products[] = $product;
        }
        $group->products()->attach(array_column($products, 'id'));
        $items = array_map(fn (Product $p) => ['productId' => $p->id, 'quantity' => 1, 'modifiers' => [[
            'groupId' => $group->id, 'optionId' => $option->id, 'expectedDelta' => 2,
        ]]], array_reverse($products));
        $items[42]['discount'] = ['type' => 'fixed', 'value' => 0.50, 'reasonCode' => 'loyalty', 'reasonNote' => 'Stamp card'];
        $payload = [
            'cashSessionId' => $session['id'], 'items' => $items,
            'orderDiscount' => ['type' => 'fixed', 'value' => 1.05, 'reasonCode' => 'promotion'],
            'payments' => [['method' => 'cash', 'amount' => 598.45, 'tenderedAmount' => 600, 'changeAmount' => 1.55]],
        ];
        $statements = 0;
        DB::listen(function ($query) use (&$statements) {
            if (preg_match('/^\s*(insert|update|select).*?(products|stock_movements|order_items|order_item_modifiers)\b/is', $query->sql)) {
                $statements++;
            }
        });
        $reply = $this->withHeader('Idempotency-Key', 'batch')->postJson('/api/v1/orders', $payload)->assertCreated()
            ->assertJsonPath('data.items.0.stockTracked', true)->assertJsonPath('data.items.24.stockTracked', false)
            ->assertJsonPath('data.total', 598.45)->assertJsonPath('data.discount', 1.55)
            ->assertJsonPath('data.items.42.lineDiscount', 0.5)->assertJsonPath('data.items.42.discount.reasonNote', 'Stamp card')
            ->assertJsonPath('data.items.49.modifiers.0.nameAr', 'كبير')->json('data');
        $checkoutStatements = $statements;
        $this->assertSame(array_column($items, 'productId'), array_column($reply['items'], 'productId'));
        $this->assertSame(50, count(array_unique(array_column($reply['items'], 'id'))));
        $this->assertSame(155, array_sum(array_map(fn ($item) => (int) round($item['discountShare'] * 100), $reply['items'])));
        $this->assertSame(49, $store->products()->where('stock_qty', 9)->where('stock_version', 1)->count());
        $this->assertDatabaseCount('order_item_modifiers', 50);
        $this->assertDatabaseCount('stock_movements', 49);
        $this->assertDatabaseHas('stock_movements', ['store_id' => $store->id, 'created_by_user_id' => $actor->id, 'product_id' => $first->id,
            'reference_type' => 'order', 'reference_id' => $reply['id'], 'reason' => 'sale', 'delta' => -1, 'balance_after' => 9, 'unit_cost_snapshot' => 4]);
        $this->postJson('/api/v1/orders', $payload)->assertOk()
            ->assertJson(fn (AssertableJson $json) => $json->where('data', $reply)->etc());
        $this->assertDatabaseCount('stock_movements', 49);
        $this->assertLessThanOrEqual(15, $checkoutStatements, 'Avoid one product, line, modifier or inventory write per line.');
    }

    public function test_repeated_weighted_lines_keep_intermediate_balances_and_last_line_failure_rolls_back(): void
    {
        [$store, , $token, $product] = $this->fixture();
        $session = $this->openSession($token);
        $product->update(['unit' => 'kg', 'stock_qty' => 1.125]);
        $body = [
            'cashSessionId' => $session['id'],
            'items' => array_map(fn ($quantity) => ['productId' => $product->id, 'quantity' => $quantity], [0.125, 0.375, 0.626]),
            'payments' => [['method' => 'card', 'amount' => 11.26, 'terminalConfirmed' => true]],
        ];
        $this->withHeader('Idempotency-Key', 'three')->postJson('/api/v1/orders', $body)->assertUnprocessable();
        $this->assertDatabaseCount('order_items', 0);
        $this->assertDatabaseCount('stock_movements', 0);
        $this->assertDatabaseCount('store_receipt_sequences', 0);
        $this->assertEquals(1.125, $product->fresh()->stock_qty);
        $body['items'][2]['quantity'] = 0.625;
        $body['payments'][0]['amount'] = 11.25;
        $this->postJson('/api/v1/orders', $body)->assertCreated()->assertJsonPath('data.receiptNumber', 'R-000001');
        $this->postJson('/api/v1/orders', $body)->assertOk();
        $this->assertEquals([1, 0.625, 0], $product->stockMovements()->orderBy('id')->pluck('balance_after')->all());
        $this->assertDatabaseHas('products', ['store_id' => $store->id, 'id' => $product->id, 'stock_qty' => 0, 'stock_version' => 3]);
    }

    public function test_a_scanned_line_keeps_its_position_after_a_tapped_line_for_holds_and_sales(): void
    {
        [$store, , $token, $product] = $this->fixture();
        $session = $this->openSession($token);
        $other = $product->replicate();
        $other->name = 'Tea';
        $other->barcode = '012300';
        $other->save();
        $lines = [
            ['productId' => $product->id, 'quantity' => 1, 'expectedUnit' => 'piece', 'modifiers' => []],
            ['productId' => $other->id, 'quantity' => 1, 'expectedUnit' => 'piece', 'scannedCodes' => ['012300'], 'modifiers' => []],
        ];
        $data = ['items' => $lines, 'orderDiscount' => ['type' => 'fixed', 'value' => 0.01, 'reasonCode' => 'promotion']];
        foreach (['orders', 'held-orders'] as $endpoint) {
            $payload = $data + ($endpoint === 'orders' ? [
                'cashSessionId' => $session['id'], 'payments' => [['method' => 'cash', 'amount' => 19.99, 'tenderedAmount' => 20, 'changeAmount' => 0.01]],
            ] : ['paymentMethod' => 'cash']);
            $response = $this->withHeader('Idempotency-Key', 'mixed-'.$endpoint)->postJson('/api/v1/'.$endpoint, $payload)->assertCreated();
            $this->assertSame(['Coffee', 'Tea'], array_column($response->json('data.items'), 'name'));
            $response->assertJsonPath('data.items.0.orderDiscountShare', 0.01);
            unset($payload['items'][1]['expectedUnit'], $payload['items'][0]['expectedUnit']);
            $response = $this->withHeader('Idempotency-Key', 'legacy-mixed-'.$endpoint)->postJson('/api/v1/'.$endpoint, $payload)->assertCreated();
            $this->assertSame(['Coffee', 'Tea'], array_column($response->json('data.items'), 'name'));
            $response->assertJsonPath('data.items.0.orderDiscountShare', 0.01);
        }
    }

    public function test_the_largest_ticket_reconciles_across_multiple_item_balance_and_movement_batches(): void
    {
        [$store, , $token, $first] = $this->fixture();
        $session = $this->openSession($token);
        $products = [$first];
        for ($i = 1; $i < 101; $i++) {
            $next = $first->replicate();
            $next->save();
            $products[] = $next;
        }
        $items = array_map(fn ($i) => ['productId' => $products[$i % 101]->id, 'quantity' => 1], range(0, 199));
        $body = ['cashSessionId' => $session['id'], 'items' => $items, 'payments' => [['method' => 'card', 'amount' => 2000, 'terminalConfirmed' => true]]];
        $this->withHeader('Idempotency-Key', 'maximal')->postJson('/api/v1/orders', ['items' => [...$items, $items[0]]] + $body)->assertUnprocessable();
        $this->postJson('/api/v1/orders', $body)->assertCreated()->assertJsonCount(200, 'data.items')
            ->assertJsonPath('data.receiptNumber', 'R-000001')->assertJsonPath('data.items.199.productId', $products[98]->id);
        $this->assertSame(99, $store->products()->where('stock_qty', 8)->where('stock_version', 2)->count());
        $this->assertSame(2, $store->products()->where('stock_qty', 9)->where('stock_version', 1)->count());
        $this->assertDatabaseCount('stock_movements', 200);
        $this->assertDatabaseCount('order_items', 200);
    }

    public function test_optional_fields_are_checked_even_on_the_last_line_and_do_not_leave_partial_tickets(): void
    {
        [, , $token, $product] = $this->fixture();
        $session = $this->openSession($token);
        $base = ['productId' => $product->id, 'quantity' => 1];
        $payload = $this->orderPayload($session['id'], $product, 'cash');
        foreach ([
            ['productId' => null], ['quantity' => 0], ['expectedUnit' => null], ['expectedUnitPrice' => '0.001'],
            ['modifiers' => [null]], ['modifiers' => [[]]], ['modifiers' => [['optionId' => 'abc']]],
            ['chosenCodes' => [null]], ['scannedCodes' => ['']], ['scannedCodes' => ['1', '2', '3']],
            ['discount' => ['value' => 1]], ['discount' => ['type' => 'fixed', 'reasonCode' => 'promotion', 'value' => '0.001']],
        ] as $invalid) {
            $payload['items'] = [$base, $invalid + $base];
            $this->withHeader('Idempotency-Key', 'incomplete')->postJson('/api/v1/orders', $payload)->assertUnprocessable();
        }
        $this->assertDatabaseCount('orders', 0);
        $this->assertDatabaseCount('stock_movements', 0);
    }

    public function test_a_hold_needs_product_and_quantity_even_if_a_line_only_contains_an_attachment(): void
    {
        [, , $token] = $this->fixture();
        $this->call('POST', '/api/v1/held-orders', ['paymentMethod' => 'cash'], [],
            ['items' => [['attachment' => UploadedFile::fake()->create('note.txt')]]],
            ['HTTP_AUTHORIZATION' => 'Bearer '.$token, 'HTTP_ACCEPT' => 'application/json', 'HTTP_IDEMPOTENCY_KEY' => 'no-line'])
            ->assertUnprocessable()->assertJsonValidationErrors(['items.0.productId', 'items.0.quantity'], 'error.fields');
        $this->assertDatabaseCount('held_orders', 0);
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
