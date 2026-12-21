<?php

namespace Tests\Feature;

use App\Models\CashDrawerEvent;
use App\Models\Category;
use App\Models\Product;
use App\Models\Store;
use App\Models\SupplierBillPayment;
use App\Models\Tenant;
use App\Models\User;
use App\Support\StoreTime;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\Fluent\AssertableJson;
use RuntimeException;
use Tests\TestCase;

class DrawerAccountingTest extends TestCase
{
    use RefreshDatabase;

    public function test_only_one_till_can_prepare_a_collection_return_and_nothing_changes_until_confirmation(): void
    {
        [$store, $owner, $token, $product] = $this->fixture();
        $id = $this->openSession($token)['id'];
        $buyer = $store->customers()->create(['name' => 'Leen', 'active' => true]);
        $sale = $this->sale($token, $id, $product, 'debt', 2, $buyer->id);
        $account = "/api/v1/customers/{$buyer->id}";
        $paid = $this->postJson($account.'/payments', ['amount' => 18, 'method' => 'cash', 'cashSessionId' => $id],
            ['Idempotency-Key' => 'payment'])->assertCreated()->json('data.id');
        $path = "$account/payments/$paid";
        $drawer = "/api/v1/cash-sessions/$id";
        $first = ['Idempotency-Key' => 'one'];
        $other = ['Idempotency-Key' => 'two'];
        $input = ['reason' => 'Wrong collection', 'expectedRegisterId' => null];
        $this->postJson($path.'/reverse', $input, $other)->assertUnprocessable();
        $held = $this->postJson($path.'/reserve-return', $input, $first)->assertCreated()->assertJsonPath('data.amount', 18)
            ->assertJsonPath('data.method', 'cash')->assertJsonPath('data.movementId', $paid)->json('data.id');
        $this->postJson($path.'/reserve-return', $input, $first)->assertOk()->assertJsonPath('data.id', $held);
        $this->postJson($path.'/reserve-return', $input, $other)->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['returnClaim']]]);
        $this->getJson($account)->assertJsonPath('data.reversibleId', null)->assertJsonPath('data.returnPending', true);
        $this->getJson('/api/v1/cash-sessions/collection-returns')->assertOk()->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.number', $store->customers()->first()->debtMovements()->find($paid)->reference_number)
            ->assertJsonMissingPath('data.0.commandKey');
        $this->postJson($account.'/archive')->assertUnprocessable();
        $this->postJson($drawer.'/close', ['review' => $this->drawerReview($id), 'closingAmount' => 118])
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['returnClaim']]]);
        $this->postJson('/api/v1/orders', ['cashSessionId' => $id, 'customerId' => $buyer->id,
            'items' => [['productId' => $product->id, 'quantity' => 1]],
            'payments' => [['method' => 'debt', 'amount' => 10, 'customerId' => $buyer->id]],
        ], ['Idempotency-Key' => 'new-debt'])->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['returnClaim']]]);
        $this->postJson('/api/v1/orders/refunds/quote', [
            'originalOrderId' => $sale['id'], 'cashSessionId' => $id,
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']],
            'refundMethod' => 'store_credit', 'mode' => 'refund', 'reason' => 'Changed mind', 'reasonCode' => 'changed_mind',
        ])->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['returnClaim']]]);
        $this->assertEquals(0, $buyer->fresh()->total_debt);
        $this->assertEquals(8, $product->fresh()->stock_qty);
        $this->getJson($drawer.'/stats')->assertJsonPath('data.expectedCash', 118);
        $confirm = $input + ['claimId' => $held, 'fundsReturned' => true];
        $this->postJson($path.'/reverse', $confirm, $other)->assertUnprocessable();
        $this->postJson($path.'/reverse', ['reason' => 'Changed'] + $confirm, $first)->assertUnprocessable();
        $this->postJson($path.'/reverse', $input + ['claimId' => $held], $first)->assertUnprocessable();
        $this->postJson($path.'/reverse', $confirm, $first)->assertCreated()->assertJsonPath('data.balanceAfter', 18)->assertJsonPath('data.currency', 'ILS');
        $this->postJson($path.'/reverse', $confirm, $first)->assertOk();
        $this->postJson($path.'/reserve-return', $input, $first)->assertUnprocessable();
        $this->postJson($path.'/reserve-return', $input, $other)->assertUnprocessable();
        $this->getJson('/api/v1/cash-sessions/collection-returns')->assertJsonCount(0, 'data');
        $this->getJson($drawer.'/stats')->assertJsonPath('data.expectedCash', 100);
        $this->assertEquals(18, $buyer->fresh()->total_debt);
        $this->assertEquals(8, $product->fresh()->stock_qty);
        $this->assertDatabaseCount('customer_debt_movements', 3);
        $this->assertDatabaseCount('cash_drawer_events', 3);
    }

    public function test_a_missing_payout_is_never_released_by_timeout_or_a_stale_browser(): void
    {
        [$store, $owner, $token] = $this->fixture();
        $id = $this->openSession($token)['id'];
        $buyer = $store->customers()->create(['name' => 'Samer', 'active' => true, 'total_debt' => 25]);
        $payments = "/api/v1/customers/{$buyer->id}/payments";
        $paid = $this->postJson($payments, ['amount' => 10, 'method' => 'transfer'], ['Idempotency-Key' => 'paid'])
            ->assertCreated()->json('data.id');
        $path = "$payments/$paid";
        $first = ['Idempotency-Key' => 'original'];
        $input = ['reason' => 'Duplicate', 'expectedRegisterId' => null];
        $held = $this->postJson($path.'/reserve-return', $input, $first)->assertCreated()->json('data.id');
        $this->travel(12)->hours();
        $this->postJson($payments, ['amount' => 1, 'method' => 'transfer'], ['Idempotency-Key' => 'extra'])
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['returnClaim']]]);
        $this->postJson($path.'/reserve-return', $input, ['Idempotency-Key' => 'other'])->assertUnprocessable();
        $ticket = ['kind' => 'reversal', 'key' => 'original', 'registerId' => null, 'cashSessionId' => null,
            'subjectId' => $buyer->id, 'cashierId' => $owner->id];
        $lookup = '/api/v1/cash-sessions/recoveries';
        $proof = $this->postJson($lookup.'/inspect', $ticket)->assertOk()->assertJsonPath('data.returnClaimId', $held)->json('data.review');
        $this->postJson($lookup, $ticket + ['status' => 'unposted', 'verified' => true, 'reason' => 'Bypass', 'review' => $proof,
            'observed' => [['method' => 'transfer', 'amount' => 10]]], ['Idempotency-Key' => 'bypass'])->assertUnprocessable();
        $resolve = "/api/v1/cash-sessions/collection-returns/$held/resolve";
        $cancel = ['decision' => 'cancelled', 'reason' => 'Confirmed bank has no refund', 'verified' => true];
        $this->postJson($resolve, $cancel, ['Idempotency-Key' => 'cancel'])->assertUnprocessable();
        $cancel['stopped'] = true;
        $this->postJson($resolve, $cancel, ['Idempotency-Key' => 'cancel'])->assertOk();
        $this->postJson($resolve, $cancel, ['Idempotency-Key' => 'cancel'])->assertOk();
        $this->postJson($lookup.'/inspect', $ticket)->assertOk()->assertJsonPath('data.status', 'unposted')
            ->assertJsonPath('data.returnClaimId', null)->assertJsonStructure(['data' => ['resolutionId']]);
        $this->postJson($path.'/reverse', $input + ['claimId' => $held, 'fundsReturned' => true], $first)->assertUnprocessable();
        $this->postJson($path.'/reserve-return', $input, $first)->assertUnprocessable();
        $this->postJson($path.'/reserve-return', $input, ['Idempotency-Key' => 'fresh'])->assertCreated();
        $this->assertEquals(15, $buyer->fresh()->total_debt);
        $this->assertDatabaseCount('customer_debt_movements', 1);
        $this->assertDatabaseCount('cash_drawer_events', 1);
    }

    public function test_expense_history_and_reversal_both_observe_the_same_closed_period(): void
    {
        [$store, , $token] = $this->fixture();
        $this->freezeTime();
        $id = $this->openSession($token)['id'];
        $path = '/api/v1/expenses';
        $ids = [];
        foreach (['cash', 'card', 'transfer', 'other'] as $method) {
            $ids[$method] = $this->postJson($path, [
                'category' => $method, 'amount' => 2.75, 'paymentMethod' => $method, 'cashSessionId' => $id, 'reference' => 'E-1',
            ], ['Idempotency-Key' => $method])->assertCreated()->json('data.id');
        }
        $current = $this->getJson($path.'?today=1')->assertOk()->json('data');
        $this->assertSame([true, true, true, true], array_column($current, 'canReverse'));
        $this->postJson("/api/v1/cash-sessions/$id/close", ['review' => $this->drawerReview($id), 'closingAmount' => 97.25])
            ->assertOk()->assertJsonPath('data.difference', 0);
        $closed = $this->getJson($path.'?today=1')->assertOk()->json('data');
        $this->assertSame([false, false, false, false], array_column($closed, 'canReverse'));
        foreach ($ids as $expenseId) {
            $this->deleteJson($path.'/'.$expenseId, ['reason' => 'Recheck after close'])
                ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['expensePeriod']]]);
        }
        // A new expense after closing may share the same second in MySQL.
        $after = $this->postJson($path, [
            'category' => 'New delivery', 'amount' => 2.75, 'paymentMethod' => 'card', 'reference' => 'E-2',
        ], ['Idempotency-Key' => 'after'])->assertCreated()->assertJsonPath('data.canReverse', true)->json('data.id');
        $this->travel(1)->day();
        $this->getJson($path)->assertOk()->assertJsonPath('data.0.id', $after)->assertJsonPath('data.0.canReverse', false);
        $this->deleteJson($path.'/'.$after, ['reason' => 'Previous day'])->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['expensePeriod']]]);
        $this->assertSame(5, $store->expenses()->count());
        $this->assertDatabaseCount('cash_drawer_events', 2);
    }

    public function test_an_interrupted_manual_movement_can_be_verified_once_even_after_close(): void
    {
        [$store, $owner, $token] = $this->fixture();
        $id = $this->openSession($token)['id'];
        $path = "/api/v1/cash-sessions/$id";
        $recovery = '/api/v1/cash-sessions/recoveries';
        $identity = ['kind' => 'movement', 'key' => 'drop-8', 'registerId' => null, 'cashSessionId' => $id,
            'cashierId' => $owner->id, 'movementType' => 'safe_drop', 'movementAmount' => -8];
        $command = ['type' => 'safe_drop', 'amount' => 8, 'reasonCode' => 'Safe', 'reasonNote' => 'M1', 'expectedRegisterId' => null];
        $this->postJson($path.'/events', ['expectedRegisterId' => (string) str()->ulid()] + $command, ['Idempotency-Key' => 'other-desk'])
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['register']]]);
        $prior = $this->postJson($recovery.'/inspect', $identity)->assertOk()->assertJsonPath('data.status', 'unposted')->json('data.review');
        $event = $this->postJson($path.'/events', $command, ['Idempotency-Key' => 'drop-8'])->assertCreated()->json('data.id');
        $decision = ['observed' => [['method' => 'cash', 'amount' => -8]], 'reason' => 'Cash counted', 'verified' => true, 'status' => 'unposted'];
        $this->postJson($recovery, $identity + $decision + ['review' => $prior], ['Idempotency-Key' => 'late'])->assertUnprocessable();
        $this->postJson($recovery.'/inspect', ['movementAmount' => 8] + $identity)->assertStatus(403);
        $this->postJson($recovery.'/inspect', ['movementType' => 'pay_out'] + $identity)->assertForbidden();
        $this->postJson($recovery.'/inspect', $identity)->assertOk()->assertJsonPath('data.status', 'posted')
            ->assertJsonPath('data.total', -8)->assertJsonPath('data.resolutionId', $event)
            ->assertJsonMissingPath('data.expectedCash')->assertJsonMissingPath('data.reasonNote');
        $this->getJson($path.'/events?manual=1')->assertOk()->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.amount', -8)->assertJsonPath('data.0.createdByName', 'Owner');
        $store->update(['settings' => ['cashControl' => ['blindClose' => true]]]);
        $this->getJson($path.'/events?manual=1')->assertForbidden();
        $this->postJson($recovery.'/inspect', $identity)->assertOk()->assertJsonPath('data.total', -8)->assertJsonMissingPath('data.movementCount');
        $this->postJson($path.'/close', ['review' => $this->drawerReview($id), 'closingAmount' => 92])->assertOk();
        $this->postJson($path.'/events', $command, ['Idempotency-Key' => 'drop-8'])->assertOk()->assertJsonPath('data.id', $event);
        $this->postJson($recovery.'/inspect', $identity)->assertOk()->assertJsonPath('data.resolutionId', $event);
        $this->assertDatabaseCount('cash_drawer_events', 2);
    }

    public function test_a_missing_manual_movement_requires_supervisor_review_and_rejects_a_late_post(): void
    {
        [$store, $owner, $token] = $this->fixture();
        $id = $this->openSession($token)['id'];
        $path = '/api/v1/cash-sessions/recoveries';
        $identity = ['kind' => 'movement', 'key' => 'out-7', 'registerId' => null, 'cashSessionId' => $id,
            'cashierId' => $owner->id, 'movementType' => 'pay_out', 'movementAmount' => -7];
        $review = $this->postJson($path.'/inspect', $identity)->assertOk()->assertJsonPath('data.status', 'unposted')->json('data.review');
        $decision = $identity + ['observed' => [['method' => 'cash', 'amount' => -7]], 'verified' => true, 'reason' => 'Cash was not removed', 'status' => 'unposted'];
        $this->postJson($path, $decision, ['Idempotency-Key' => 'save'])->assertUnprocessable();
        $this->postJson($path, ['observed' => [['method' => 'cash', 'amount' => 7]], 'review' => $review] + $decision, ['Idempotency-Key' => 'save'])->assertUnprocessable();
        $result = $this->postJson($path, $decision + ['review' => $review], ['Idempotency-Key' => 'save'])->assertOk()->json('data.resolutionId');
        $this->postJson("/api/v1/cash-sessions/$id/events", ['type' => 'pay_out', 'amount' => 7, 'reasonCode' => 'Safe'], ['Idempotency-Key' => 'out-7'])
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['reconciled']]]);
        $this->postJson($path.'/inspect', $identity)->assertOk()->assertJsonPath('data.resolutionId', $result);
        $this->assertDatabaseCount('cash_drawer_events', 1);
        $this->assertSame('open', $store->cashSessions()->sole()->status);
    }

    public function test_close_must_match_the_reviewed_cash_and_policy_even_below_threshold(): void
    {
        [$store, , $token] = $this->fixture();
        $id = $this->openSession($token)['id'];
        $path = "/api/v1/cash-sessions/$id";
        $count = ['denominations' => [['value' => 50, 'count' => 2]]];
        $review = $this->getJson($path.'/stats')->assertOk()->json('data.review');
        $customer = $store->customers()->create(['name' => 'Sameh', 'active' => true, 'total_debt' => 3]);
        $this->withHeader('Idempotency-Key', 'later-collection')->postJson("/api/v1/customers/{$customer->id}/payments", [
            'amount' => 3, 'method' => 'cash', 'cashSessionId' => $id,
        ])->assertCreated();
        $this->postJson($path.'/close', $count + ['review' => $review])->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['review']]]);
        $this->assertSame('open', $store->cashSessions()->sole()->status);
        $this->postJson($path.'/close', $count)->assertUnprocessable();
        $after = $this->getJson($path.'/stats')->assertOk()->assertJsonPath('data.expectedCash', 103)->json('data.review');
        $this->assertNotSame($review, $after);
        $store->update(['settings' => ['cashControl' => ['blindClose' => true]]]);
        $this->postJson($path.'/close', $count + ['review' => $after])->assertUnprocessable();
        $blind = $this->getJson($path.'/stats')->assertOk()->assertJsonPath('data.expectedCash', null)
            ->assertJsonPath('data.movementCount', null)->json('data.review');
        $this->assertMatchesRegularExpression('/^[0-9a-f]{64}$/', $blind);
        $this->postJson($path.'/close', $count + ['review' => $blind])->assertOk()->assertJsonPath('data.difference', -3);
        $this->getJson($path.'/report')->assertOk()->assertJsonMissingPath('data.stats.review');
    }

    public function test_mixed_day_reconciles_each_tender_once_and_closes_at_zero_next_shift(): void
    {
        [$store, $owner, $token, $product] = $this->fixture();
        $customer = $store->customers()->create(['name' => 'Sam', 'store_credit_balance' => 15, 'total_debt' => 0, 'active' => true]);
        $session = $this->openSession($token)['id'];
        $path = '/api/v1/cash-sessions/'.$session;
        $sale = $this->withHeader('Idempotency-Key', 'mixed')->postJson('/api/v1/orders', [
            'cashSessionId' => $session, 'customerId' => $customer->id,
            'items' => [['productId' => $product->id, 'quantity' => 10, 'modifiers' => []]],
            'payments' => [
                ['method' => 'cash', 'amount' => 40, 'tenderedAmount' => 50, 'changeAmount' => 10],
                ['method' => 'card', 'amount' => 25, 'terminalConfirmed' => true],
                ['method' => 'store_credit', 'amount' => 15, 'customerId' => $customer->id],
                ['method' => 'debt', 'amount' => 20, 'customerId' => $customer->id],
            ],
        ])->assertCreated()->assertJsonPath('data.total', 100)->json('data');
        $this->getJson($path.'/stats')->assertOk()->assertJsonPath('data.expectedCash', 140);
        $this->assertDatabaseHas('customers', ['id' => $customer->id, 'total_debt' => 20, 'store_credit_balance' => 0]);
        $refund = $this->quotedRefund([
            'originalOrderId' => $sale['id'], 'cashSessionId' => $session,
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']],
            'refundMethod' => 'card', 'expectedRegisterId' => null, 'reason' => 'Customer requested card', 'mode' => 'refund', 'reasonCode' => 'changed_mind',
        ]);
        $this->withHeader('Idempotency-Key', 'mixed-return')->postJson('/api/v1/orders/'.$sale['id'].'/card-return',
            ['kind' => 'refund', 'body' => $refund])->assertCreated();
        $this->postJson('/api/v1/orders/refunds', $refund + ['terminalConfirmed' => true])
            ->assertCreated()->assertJsonPath('data.total', -10);
        $this->getJson($path.'/stats')->assertJsonPath('data.expectedCash', 140);
        $collect = ['amount' => 20, 'method' => 'cash', 'cashSessionId' => $session];
        $url = "/api/v1/customers/{$customer->id}/payments";
        $first = $this->withHeader('Idempotency-Key', 'collect')->postJson($url, $collect)->assertCreated()->json('data');
        $this->postJson($url, $collect)->assertOk()->assertJsonPath('data.id', $first['id']);
        $this->assertDatabaseHas('customers', ['id' => $customer->id, 'total_debt' => 0]);
        $this->withHeader('Idempotency-Key', 'expense')->postJson('/api/v1/expenses', [
            'category' => 'Electricity', 'paymentMethod' => 'cash', 'cashSessionId' => $session, 'amount' => 7, 'reference' => 'E-7',
        ])->assertCreated();
        $supplier = $store->suppliers()->create(['name' => 'Goods']);
        $bill = $this->withHeader('Idempotency-Key', 'bill')->postJson('/api/v1/supplier-bills', [
            'supplierId' => $supplier->id, 'totalAmount' => 20, 'invoiceNumber' => 'INV-20',
        ])->assertCreated()->json('data');
        $this->withHeader('Idempotency-Key', 'settle')->postJson('/api/v1/supplier-bills/'.$bill['id'].'/payments', [
            'method' => 'cash', 'amount' => 10, 'cashSessionId' => $session,
        ])->assertCreated()->assertJsonPath('data.remainingAmount', 10);
        $drop = ['type' => 'safe_drop', 'amount' => 8, 'reasonCode' => 'safe'];
        $this->withHeader('Idempotency-Key', 'drop')->postJson($path.'/events', $drop)->assertCreated();
        $this->postJson($path.'/events', $drop)->assertOk();
        $stats = $this->getJson($path.'/stats')->assertOk()->json('data');
        $this->assertSame(135, $stats['expectedCash']);
        $this->assertSame(7, $stats['expenses']);
        $this->assertSame(1, $stats['orders']);
        $this->assertSame(1, $stats['refunds']);
        $this->assertSame(90, $stats['totalSales']);
        $this->assertSame([40, 15, 15, 20], [$stats['cashSales'], $stats['cardSales'], $stats['storeCreditSales'], $stats['debtSales']]);
        $this->assertSame([20, 10, 8], [$stats['collections'], $stats['supplierPayments'], $stats['safeDrops']]);
        $this->assertSame(6, $stats['movementCount']);
        $day = StoreTime::today($store);
        $range = "from=$day&to=$day";
        $result = $this->getJson('/api/v1/reports/range?'.$range)->assertOk()->json('data');
        $this->assertSame(['cash' => 40, 'card' => 15, 'debt' => 20, 'store_credit' => 15], array_column($result['payments'], 'amount', 'method'));
        $this->assertSame(90, array_sum(array_column($result['payments'], 'amount')));
        $summary = $result['summary'];
        foreach (['cashReceived' => 40, 'debtAdded' => 20, 'creditRedeemed' => 15, 'creditIssued' => 0, 'collections' => 20, 'cashCollected' => 20,
            'supplierPayments' => 10, 'expenseAmount' => 7, 'grossSales' => 100, 'netSales' => 90, 'refundAmount' => 10,
            'orderCount' => 1, 'refundCount' => 1, 'averageOrderValue' => 100] as $metric => $value) {
            $this->assertSame($value, $summary[$metric], $metric);
        }
        $this->assertSame(10, $result['current']['outstandingBills']);
        $this->assertSame(0, $result['current']['customerDebt']);
        $this->getJson('/api/v1/reports/daily?date='.$day)->assertOk()->assertJsonPath('data.totalSales', 90)
            ->assertJsonPath('data.current.outstandingBills', 10)->assertJsonPath('data.totalCredit', 15)->assertJsonPath('data.summary', $summary);
        $csv = $this->getJson('/api/v1/reports/range.csv?'.$range)->assertOk()->json('data.content');
        foreach (['store_credit,15.00', 'netSales,90.00,', 'supplierPayments,10.00,', 'expenseAmount,7.00,', 'cashCollected,20.00,'] as $row) {
            $this->assertStringContainsString($row, $csv);
        }
        $this->assertStringContainsString('totalCredit,15.00', $this->getJson('/api/v1/reports/daily.csv?date='.$day)->assertOk()->json('data.content'));
        foreach (['expense' => [7, 'Electricity'], 'collection' => [20, 'Sam'], 'supplier' => [10, 'Goods']] as $type => [$amount,$label]) {
            $this->getJson('/api/v1/reports/entries?'.$range.'&type='.$type)->assertOk()
                ->assertJsonCount(1, 'data.rows')->assertJsonPath('data.rows.0.amount', $amount)->assertJsonPath('data.rows.0.label', $label)
                ->assertJsonPath('data.rows.0.method', 'cash')->assertJsonPath('data.nextCursor', null);
        }
        $this->getJson('/api/v1/reports/entries?'.$range.'&type=unrelated')->assertUnprocessable();
        $export = '/api/v1/reports/accountant.csv?'.$range;
        $file = $this->getJson($export)->assertOk()
            ->assertJsonPath("data.controlTotalsCents.ILS.$day.sale.cash", 4000)
            ->assertJsonPath("data.controlTotalsCents.ILS.$day.return.card", -1000)
            ->assertJsonPath("data.controlTotalsCents.ILS.$day.collection.cash", 2000)
            ->json('data.content');
        $this->assertSame($file, $this->getJson($export)->assertOk()->json('data.content'));
        $checks = $this->getJson($export.'&controls=1')->assertOk()->json('data.content');
        $this->assertStringContainsString("$day,ILS,sale,cash,40.00", $checks);
        $this->assertStringContainsString("$day,ILS,return,card,-10.00", $checks);
        $this->assertStringNotContainsString($sale['id'], $checks);
        $rows = collect(explode("\r\n", trim(substr($file, 3))))->map(fn ($line) => str_getcsv($line, ',', '"', ''));
        $keys = $rows->shift();
        $entries = $rows->map(fn ($row) => array_combine($keys, $row));
        $this->assertCount(9, $entries);
        $this->assertSame(9, $entries->pluck('entryKey')->unique()->count());
        $this->assertSame(['card' => '25.00', 'cash' => '40.00', 'debt' => '20.00', 'store_credit' => '15.00'], $entries->where('documentId', $sale['id'])->pluck('amount', 'method')->sortKeys()->all());
        $this->assertSame($sale['id'], $entries->firstWhere('type', 'return')['originalDocumentId']);
        $this->assertSame('-8.00', $entries->firstWhere('type', 'safe_drop')['amount']);
        $this->assertSame('20.00', $entries->firstWhere('type', 'collection')['amount']);
        $this->assertSame('-10.00', $entries->firstWhere('type', 'supplier_payment')['amount']);
        $this->assertSame('-7.00', $entries->firstWhere('type', 'expense')['amount']);
        $this->assertSame(35.0, (float) $entries->where('method', 'cash')->sum('amount'));
        $this->assertSame(90.0, (float) $entries->whereIn('type', ['sale', 'return'])->sum('amount'));
        $this->assertStringNotContainsString('Sam', $file);
        $close = ['review' => $stats['review'], 'closingAmount' => 134.50, 'varianceReason' => 'Counted twice'];
        $this->withHeader('Idempotency-Key', 'count')->postJson($path.'/close', $close)
            ->assertOk()->assertJsonPath('data.difference', -0.5)->assertJsonPath('data.expectedCash', 135);
        $this->postJson($path.'/close', $close)->assertOk()->assertJsonPath('data.difference', -0.5);
        $this->postJson($path.'/close', ['review' => $stats['review'], 'closingAmount' => 135])->assertUnprocessable();
        $this->assertDatabaseCount('cash_drawer_events', 6);
        $this->assertSame(1, $store->cashSessions()->where('status', 'closed')->count());
        $zero = $this->withHeader('Idempotency-Key', 'zero-shift')->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated()->json('data.id');
        $this->postJson("/api/v1/cash-sessions/$zero/close", ['review' => $this->drawerReview($zero), 'closingAmount' => null])->assertUnprocessable();
        $this->postJson("/api/v1/cash-sessions/$zero/close", ['review' => $this->drawerReview($zero), 'closingAmount' => 0])->assertOk()->assertJsonPath('data.difference', 0);
        unset($stats['review']);
        $this->getJson($path.'/report')->assertOk()
            ->assertJson(fn (AssertableJson $json) => $json->where('data.stats', $stats)->etc());
    }

    public function test_blind_open_drawer_does_not_disclose_totals_or_event_rows(): void
    {
        [$store, , $token, $product] = $this->fixture();
        $store->update(['settings' => ['cashControl' => ['blindClose' => true]]]);
        $session = $this->openSession($token);
        $this->sale($token, $session['id'], $product, 'cash', 1);
        $path = '/api/v1/cash-sessions/'.$session['id'];
        $this->getJson($path.'/stats')->assertOk()->assertJsonPath('data.blindClose', true)
            ->assertJsonPath('data.expectedCash', null)->assertJsonPath('data.cashSales', null);
        $this->getJson($path.'/report')->assertForbidden();
        $this->getJson($path.'/events')->assertForbidden();
        $this->getJson('/api/v1/reports/accountant.csv')->assertForbidden();
        $this->postJson($path.'/close', ['review' => $this->drawerReview($session['id']), 'closingAmount' => 108])->assertOk();
        $this->getJson($path.'/report')->assertOk()->assertJsonPath('data.stats.expectedCash', 108);
    }

    public function test_opening_balance_collection_and_reversal_are_distinct_from_sales_and_credit(): void
    {
        [$store, , $token] = $this->fixture();
        $customer = $store->customers()->create(['name' => 'Salma', 'active' => true, 'total_debt' => 0, 'store_credit_balance' => 12]);
        $path = "/api/v1/customers/{$customer->id}";
        $opening = ['amount' => 30, 'effectiveDate' => '2026-01-10', 'note' => 'Signed opening sheet'];
        $this->withToken($token)->withHeader('Idempotency-Key', 'opening')->postJson($path.'/opening-balance', $opening)
            ->assertCreated()->assertJsonPath('data.source', 'opening')->assertJsonPath('data.effectiveDate', '2026-01-10');
        $this->postJson($path.'/opening-balance', $opening)->assertOk();
        $this->withHeader('Idempotency-Key', 'different')->postJson($path.'/opening-balance', $opening)->assertUnprocessable();
        $payment = ['amount' => 12.45];
        $this->postJson($path.'/payments', $payment)->assertUnprocessable();
        $this->postJson($path.'/payments', $payment + ['method' => 'cash'])->assertUnprocessable();
        $this->postJson($path.'/payments', $payment + ['method' => 'card'])->assertUnprocessable();
        $session = $this->openSession($token)['id'];
        $payload = $payment + ['method' => 'cash', 'cashSessionId' => $session];
        $receipt = $this->withHeader('Idempotency-Key', 'pay')->postJson($path.'/payments', $payload)
            ->assertCreated()->assertJsonPath('data.method', 'cash')->assertJsonPath('data.balanceAfter', 17.55)->json('data');
        $this->postJson($path.'/payments', ['amount' => 1] + $payload)->assertUnprocessable();
        $this->getJson("/api/v1/cash-sessions/$session/stats")->assertJsonPath('data.expectedCash', 112.45);
        $reverse = $path.'/payments/'.$receipt['id'].'/reverse';
        $reason = ['reason' => 'Wrong customer'];
        $this->withHeader('Idempotency-Key', 'undo')->postJson($reverse, [])->assertUnprocessable();
        $claim = $this->postJson($path.'/payments/'.$receipt['id'].'/reserve-return', $reason + ['expectedRegisterId' => null])
            ->assertCreated()->json('data.id');
        $reason += ['claimId' => $claim, 'fundsReturned' => true];
        $this->postJson($reverse, $reason)->assertCreated()->assertJsonPath('data.reversalOfId', $receipt['id']);
        $this->postJson($reverse, $reason)->assertOk();
        $this->withHeader('Idempotency-Key', 'twice')->postJson($reverse, $reason)->assertUnprocessable();
        $this->getJson("/api/v1/cash-sessions/$session/stats")->assertJsonPath('data.expectedCash', 100)->assertJsonPath('data.collections', 0);
        $documents = $this->getJson('/api/v1/reports/entries?type=collection')->assertOk()->assertJsonCount(2, 'data.rows')->json('data.rows');
        $this->assertEqualsCanonicalizing([-12.45, 12.45], array_column($documents, 'amount'));
        $this->withHeader('Idempotency-Key', 'bank')->postJson($path.'/payments', ['method' => 'transfer', 'amount' => 10])->assertCreated();
        $this->getJson($path)->assertJsonPath('data.customer.totalDebt', 20)->assertJsonPath('data.customer.storeCreditBalance', 12)->assertJsonCount(4, 'data.movements');
        $this->assertDatabaseCount('orders', 0);
        $this->assertDatabaseCount('cash_drawer_events', 3);
        $this->getJson('/api/v1/customers/balances')->assertJsonPath('data.debt', 20)->assertJsonPath('data.credit', 12);
    }

    public function test_upgrade_blocks_unmatched_void_and_deleted_expense_entries_instead_of_guessing_the_drawer(): void
    {
        [, , $token, $product] = $this->fixture();
        $session = $this->openSession($token)['id'];
        $sale = $this->sale($token, $session, $product, 'cash', 1);
        $this->withHeader('Idempotency-Key', 'cancel-sale')->postJson('/api/v1/orders/'.$sale['id'].'/void', ['reason' => 'Mistake'])->assertOk();
        $expense = $this->withHeader('Idempotency-Key', 'expense')->postJson('/api/v1/expenses', [
            'paymentMethod' => 'cash', 'cashSessionId' => $session, 'category' => 'Power', 'amount' => 3,
        ])->assertCreated()->json('data.id');
        $this->deleteJson('/api/v1/expenses/'.$expense, ['reason' => 'Duplicate'])->assertOk();
        $migration = require database_path('migrations/2026_12_20_110300_backfill_missing_drawer_sources.php');
        $migration->up();
        foreach (['payment_void', 'payment', 'expense_reversal', 'expense'] as $source) {
            $event = DB::table('cash_drawer_events')->where('source_type', $source)->sole();
            DB::table('cash_drawer_events')->where('id', $event->id)->delete();
            try {
                $migration->up();
            } catch (RuntimeException $error) {
                $this->assertStringContainsString('reversal', $error->getMessage());
                DB::table('cash_drawer_events')->insert((array) $event);

                continue;
            }
            $this->fail('Unexpected acceptance of a missing '.$source);
        }
        $this->assertDatabaseCount('cash_drawer_events', 5);
        $this->assertEquals(100, DB::table('cash_drawer_events')->sum('amount'));
    }

    public function test_upgrade_imports_only_dated_drawer_documents_and_replays_without_duplicates(): void
    {
        [, , $token, $product] = $this->fixture();
        $session = $this->openSession($token)['id'];
        $this->sale($token, $session, $product, 'cash', 1);
        $migration = require database_path('migrations/2026_12_20_110300_backfill_missing_drawer_sources.php');
        DB::table('cash_drawer_events')->delete();
        DB::table('orders')->update(['created_at' => null]);
        try {
            $migration->up();
            $this->fail('A missing posting date must not be replaced by the migration date.');
        } catch (RuntimeException $error) {
            $this->assertStringContainsString('date', $error->getMessage());
        }
        $this->assertDatabaseCount('cash_drawer_events', 0);
        DB::table('orders')->update(['created_at' => '2025-05-01 08:00:00']);
        $migration->up();
        $migration->up();
        $this->assertDatabaseCount('cash_drawer_events', 2);
        $this->assertDatabaseHas('cash_drawer_events', ['source_type' => 'payment', 'created_at' => '2025-05-01 08:00:00']);
        $this->assertEquals(108, DB::table('cash_drawer_events')->sum('amount'));
    }

    public function test_retry_safe_expense_reversal_and_supplier_references(): void
    {
        [$store, , $token] = $this->fixture();
        $session = $this->openSession($token)['id'];
        $expense = ['paymentMethod' => 'cash', 'cashSessionId' => $session, 'category' => 'Power', 'reference' => 'E1', 'amount' => 12.45];
        $this->withoutHeader('Idempotency-Key')->postJson('/api/v1/expenses', $expense)->assertUnprocessable();
        $id = $this->withHeader('Idempotency-Key', 'expense')->postJson('/api/v1/expenses', $expense)->assertCreated()->json('data.id');
        $this->postJson('/api/v1/expenses', $expense)->assertOk()->assertJsonPath('data.id', $id);
        $this->postJson('/api/v1/expenses', ['amount' => 1] + $expense)->assertUnprocessable();
        $this->deleteJson("/api/v1/expenses/$id")->assertUnprocessable();
        $this->deleteJson("/api/v1/expenses/$id", ['reason' => 'Duplicate entry'])->assertOk();
        $this->deleteJson("/api/v1/expenses/$id", ['reason' => 'Duplicate entry'])->assertOk();
        $documents = $this->getJson('/api/v1/reports/entries?type=expense')->assertOk()
            ->assertJsonCount(2, 'data.rows')->json('data.rows');
        $this->assertEqualsCanonicalizing([-12.45, 12.45], array_column($documents, 'amount'));
        $this->assertCount(2, array_unique(array_column($documents, 'id')));
        $this->getJson('/api/v1/reports/range')->assertJsonPath('data.summary.expenseCount', 2)->assertJsonPath('data.summary.expenseAmount', 0);
        $this->getJson('/api/v1/expenses?includeReversed=1')->assertJsonPath('data.0.reversalReason', 'Duplicate entry');
        $this->getJson("/api/v1/cash-sessions/$session/stats")->assertJsonPath('data.expenses', 0)->assertJsonPath('data.expectedCash', 100);
        $supplier = $store->suppliers()->create(['name' => 'Vendor']);
        $bill = ['supplierId' => $supplier->id, 'totalAmount' => 30, 'invoiceNumber' => '0'];
        $first = $this->withHeader('Idempotency-Key', 'bill')->postJson('/api/v1/supplier-bills', $bill)->assertCreated()->json('data.id');
        $this->postJson('/api/v1/supplier-bills', $bill)->assertOk()->assertJsonPath('data.id', $first);
        $this->withHeader('Idempotency-Key', 'duplicate')->postJson('/api/v1/supplier-bills', $bill)->assertUnprocessable();
        $this->getJson('/api/v1/supplier-bills/totals?supplierId=none')->assertJsonPath('data.outstanding', 30);
        $this->assertDatabaseCount('cash_drawer_events', 3);
    }

    public function test_count_rejects_ambiguous_or_oversized_denominations_and_duplicate_opening(): void
    {
        [, , $token] = $this->fixture();
        $this->withToken($token)->withHeader('Idempotency-Key', 'start');
        $id = $this->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated()->json('data.id');
        $this->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertOk()->assertJsonPath('data.id', $id);
        $path = "/api/v1/cash-sessions/$id/close";
        $review = $this->drawerReview($id);
        $this->postJson($path, ['review' => $review, 'closingAmount' => 0, 'denominations' => [['value' => 1, 'count' => 0]]])->assertUnprocessable();
        $this->postJson($path, ['review' => $review, 'denominations' => [['value' => '1.123', 'count' => 1]]])->assertUnprocessable();
        $this->postJson($path, ['review' => $review, 'denominations' => [['value' => 1, 'count' => 1], ['value' => '1.00', 'count' => 2]]])->assertUnprocessable();
        $this->postJson($path, ['review' => $review, 'denominations' => [['value' => 100000, 'count' => 1000000]]])->assertUnprocessable();
        $this->postJson($path, ['review' => $review, 'denominations' => [['value' => 1, 'count' => 0]]])->assertOk()->assertJsonPath('data.difference', 0);
    }

    public function test_a_collection_cannot_be_paid_back_twice_after_a_cash_or_credit_return(): void
    {
        [$store, , $token, $product] = $this->fixture();
        $session = $this->openSession($token)['id'];
        $expected = 100;
        foreach (['cash', 'store_credit'] as $method) {
            $customer = $store->customers()->create(['name' => 'Nour', 'active' => true]);
            $sale = $this->withHeader('Idempotency-Key', 'sale-'.$method)->postJson('/api/v1/orders', [
                'cashSessionId' => $session, 'customerId' => $customer->id,
                'items' => [['productId' => $product->id, 'quantity' => 2]],
                'payments' => [['method' => 'debt', 'amount' => 20, 'customerId' => $customer->id]],
            ])->assertCreated()->json('data');
            $url = "/api/v1/customers/{$customer->id}/payments";
            $payment = $this->withHeader('Idempotency-Key', 'collect-'.$method)->postJson($url, [
                'method' => 'cash', 'amount' => 20, 'cashSessionId' => $session,
            ])->assertCreated()->json('data.id');
            $refund = $this->quotedRefund([
                'originalOrderId' => $sale['id'], 'cashSessionId' => $session,
                'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => $method === 'cash' ? 2 : 1, 'disposition' => 'restock']],
                'refundMethod' => $method, 'mode' => 'refund', 'reason' => 'Customer paid debt', 'reasonCode' => 'changed_mind',
            ]);
            $this->withHeader('Idempotency-Key', 'refund-'.$method)->postJson('/api/v1/orders/refunds', $refund)->assertCreated();
            $this->withHeader('Idempotency-Key', 'second-'.$method)->postJson($url.'/'.$payment.'/reserve-return', [
                'reason' => 'Delayed correction', 'expectedRegisterId' => null,
            ])->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['movement']]]);
            $this->postJson($url.'/'.$payment.'/reverse', ['reason' => 'Delayed correction'])->assertUnprocessable();
            $expected += $method === 'cash' ? 0 : 20;
            $this->getJson("/api/v1/cash-sessions/$session/stats")->assertJsonPath('data.expectedCash', $expected);
            $this->assertDatabaseHas('customers', ['id' => $customer->id, 'total_debt' => 0, 'store_credit_balance' => $method === 'cash' ? 0 : 10]);
            $this->assertSame(2, $customer->debtMovements()->count());
        }
    }

    public function test_receipt_identity_survives_renames_and_a_tender_disabled_after_collection(): void
    {
        [$store, $owner, $token] = $this->fixture();
        $customer = $store->customers()->create(['name' => 'Sam', 'active' => true, 'total_debt' => 20]);
        $session = $this->openSession($token)['id'];
        $url = "/api/v1/customers/{$customer->id}/payments";
        $payload = ['method' => 'cash', 'amount' => 10, 'cashSessionId' => $session];
        $receipt = $this->withHeader('Idempotency-Key', 'cash-receipt')->postJson($url, $payload)->assertCreated()->json('data');
        $customer->update(['name' => 'Mona']);
        $owner->update(['name' => 'Ali']);
        $store->update(['name' => 'New', 'settings' => ['payments' => ['cardEnabled' => false, 'cashEnabled' => false]]]);
        $this->postJson($url, $payload)->assertOk()->assertJsonPath('data.customerName', 'Sam')->assertJsonPath('data.operatorName', 'Owner')
            ->assertJsonPath('data.branchNameAr', null)->assertJsonPath('data.branchTimezone', StoreTime::DEFAULT_TIMEZONE)
            ->assertJsonPath('data.branchName', 'Store')->assertJsonPath('data.id', $receipt['id']);
        $this->postJson($url.'/'.$receipt['id'].'/reprints')->assertOk();
        $this->assertDatabaseHas('business_audit_logs', ['action' => 'customer_debt.reprint_requested', 'target_id' => $receipt['id']]);
        $this->withHeader('Idempotency-Key', 'disabled-cash')->postJson($url, $payload)->assertUnprocessable();
        $this->withHeader('Idempotency-Key', 'disabled-card')->postJson($url, ['method' => 'card', 'terminalConfirmed' => true, 'amount' => 10])->assertUnprocessable();
        $this->assertSame(1, $customer->debtMovements()->count());
        $this->assertDatabaseCount('cash_drawer_events', 2);
    }

    public function test_collection_and_reversal_each_keep_the_branch_names_and_timezone_at_posting(): void
    {
        [$store, , $token] = $this->fixture();
        $customer = $store->customers()->create(['name' => 'Sam', 'active' => true, 'total_debt' => 20]);
        $account = "/api/v1/customers/{$customer->id}";
        $session = $this->openSession($token)['id'];
        $store->update(['name_ar' => 'المتجر', 'settings' => ['localization' => ['timezone' => 'Asia/Hebron']]]);
        $payment = ['method' => 'cash', 'amount' => 6.25, 'cashSessionId' => $session];
        $payKey = ['Idempotency-Key' => 'receipt-payment'];
        $paid = $this->postJson($account.'/payments', $payment, $payKey)->assertCreated()
            ->assertJsonPath('data.branchName', 'Store')->assertJsonPath('data.branchNameAr', 'المتجر')
            ->assertJsonPath('data.branchTimezone', 'Asia/Hebron')->assertJsonPath('data.balanceAfter', 13.75)->json('data');

        $store->update(['name' => 'Market', 'name_ar' => 'السوق', 'settings' => ['localization' => ['timezone' => 'Asia/Dubai']]]);
        $path = $account.'/payments/'.$paid['id'];
        $reverseKey = ['Idempotency-Key' => 'receipt-return'];
        $reason = ['reason' => 'Wrong customer', 'expectedRegisterId' => null];
        $claim = $this->postJson($path.'/reserve-return', $reason, $reverseKey)->assertCreated()->json('data.id');
        $confirmation = $reason + ['claimId' => $claim, 'fundsReturned' => true];
        $reversed = $this->postJson($path.'/reverse', $confirmation, $reverseKey)->assertCreated()
            ->assertJsonPath('data.branchName', 'Market')->assertJsonPath('data.branchNameAr', 'السوق')
            ->assertJsonPath('data.branchTimezone', 'Asia/Dubai')->assertJsonPath('data.originalReference', $paid['referenceNumber'])
            ->assertJsonPath('data.amount', 6.25)->assertJsonPath('data.balanceAfter', 20)->json('data');

        $store->update(['name' => 'New', 'name_ar' => 'الجديد', 'settings' => ['localization' => ['timezone' => 'UTC']]]);
        $this->postJson($account.'/payments', $payment, $payKey)->assertOk()->assertJson(['data' => $paid]);
        $this->postJson($path.'/reverse', $confirmation, $reverseKey)->assertOk()->assertJson(['data' => $reversed]);
        $history = collect($this->getJson($account)->assertOk()->assertJsonCount(2, 'data.movements')->json('data.movements'))->keyBy('id');
        $this->assertSame($paid, $history[$paid['id']]);
        $this->assertSame($reversed, $history[$reversed['id']]);
        $this->assertDatabaseCount('cash_drawer_events', 3);
    }

    public function test_older_collection_snapshot_does_not_borrow_current_branch_details(): void
    {
        [$store, , $token] = $this->fixture();
        $store->update(['name_ar' => 'السوق', 'settings' => ['localization' => ['timezone' => 'Asia/Dubai']]]);
        $customer = $store->customers()->create(['name' => 'Mona', 'active' => true]);
        $customer->debtMovements()->create([
            'store_id' => $store->id, 'source' => 'collection', 'type' => 'payment', 'method' => 'transfer',
            'amount' => 10, 'balance_after' => 0, 'reference_number' => 'CP-000001',
            'receipt_snapshot' => ['customerName' => 'Sam', 'operatorName' => 'Owner', 'branchName' => 'Old store', 'invoices' => []],
        ]);

        $this->withToken($token)->getJson("/api/v1/customers/{$customer->id}/debts")->assertOk()
            ->assertJsonPath('data.0.customerName', 'Sam')->assertJsonPath('data.0.branchName', 'Old store')
            ->assertJsonPath('data.0.branchNameAr', null)->assertJsonPath('data.0.branchTimezone', null)
            ->assertJsonPath('data.0.historicalIdentity', false);
    }

    public function test_replaying_an_opening_after_close_never_reopens_the_drawer(): void
    {
        [, , $token] = $this->fixture();
        $path = '/api/v1/cash-sessions';
        $this->withToken($token)->postJson($path, ['openingFloat' => 0])->assertUnprocessable();
        $id = $this->withHeader('Idempotency-Key', 'single-opening')->postJson($path, ['openingFloat' => 0])->assertCreated()->json('data.id');
        $this->postJson($path.'/'.$id.'/close', ['review' => $this->drawerReview($id), 'closingAmount' => 0])->assertOk();
        $this->postJson($path, ['openingFloat' => 0])->assertOk()->assertJsonPath('data.status', 'closed');
        $this->assertDatabaseCount('cash_sessions', 1);
    }

    public function test_retries_recover_pre_upgrade_cash_documents_for_the_same_operator(): void
    {
        [$store, , $token] = $this->fixture();
        $session = $this->openSession($token)['id'];
        $data = ['type' => 'pay_in', 'amount' => 1.05, 'reasonCode' => 'change'];
        $url = "/api/v1/cash-sessions/$session/events";
        $event = $this->withHeader('Idempotency-Key', 'old-event')->postJson($url, $data)->assertCreated()->json('data.id');
        CashDrawerEvent::whereKey($event)->update(['request_hash' => hash('sha256', json_encode($data))]);
        $this->postJson($url, $data)->assertOk()->assertJsonPath('data.id', $event);
        $this->postJson($url, ['amount' => 2] + $data)->assertUnprocessable();
        $this->postJson('/api/v1/cash-sessions/other/events', $data)->assertUnprocessable();

        $supplier = $store->suppliers()->create(['name' => 'Bakery']);
        $bill = $this->withHeader('Idempotency-Key', 'bill')->postJson('/api/v1/supplier-bills', [
            'supplierId' => $supplier->id, 'totalAmount' => 20,
        ])->assertCreated()->json('data.id');
        $pay = ['amount' => 10, 'method' => 'cash', 'cashSessionId' => $session];
        $url = "/api/v1/supplier-bills/$bill/payments";
        $payment = $this->withHeader('Idempotency-Key', 'old-payment')->postJson($url, $pay)->assertCreated()->json('data.payments.0.id');
        SupplierBillPayment::whereKey($payment)->update(['request_hash' => hash('sha256', json_encode($pay))]);
        $this->postJson($url, $pay)->assertOk()->assertJsonCount(1, 'data.payments')->assertJsonPath('data.remainingAmount', 10);
        $this->assertDatabaseCount('cash_drawer_events', 3);
    }

    public function test_debt_totals_cover_archived_and_later_pages_regardless_of_search(): void
    {
        [$store, , $token] = $this->fixture();
        foreach (range(1, 45) as $n) {
            $store->customers()->create(['name' => 'Ada', 'active' => true, 'total_debt' => 1, 'store_credit_balance' => .50]);
        }
        $store->customers()->create(['name' => 'Tariq', 'active' => true, 'total_debt' => 5, 'store_credit_balance' => 1]);
        $store->customers()->create(['name' => 'Old', 'active' => false, 'total_debt' => 0, 'store_credit_balance' => 0]);
        $url = '/api/v1/customers?page=1&search=Ada';
        $page = $this->withToken($token)->getJson($url)->assertOk()->assertJsonCount(40, 'data.rows')->json('data');
        $next = $this->getJson($url.'&cursor='.$page['nextCursor'])->assertOk()
            ->assertJsonCount(5, 'data.rows')->assertJsonPath('data.nextCursor', null)->json('data.rows');
        $this->assertCount(45, array_unique(array_column([...$page['rows'], ...$next], 'id')));
        $this->getJson($url.'&cursor=bad')->assertUnprocessable();
        $this->getJson('/api/v1/customers/balances?search=Ada')->assertOk()->assertJsonPath('data.debt', 50)
            ->assertJsonPath('data.credit', 23.50)->assertJsonPath('data.customers', 47)->assertJsonPath('data.debtors', 46);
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
