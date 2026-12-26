<?php

namespace Tests\Feature;

use App\Models\BusinessAuditLog;
use App\Models\CashDrawerEvent;
use App\Models\Store;
use App\Models\SupplierBill;
use App\Models\SupplierBillPayment;
use App\Models\Tenant;
use App\Models\User;
use App\Support\Posting;
use App\Support\RoleAbilities;
use App\Support\SupplierCredits;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

final class SupplierPaymentReversalApiTest extends TestCase
{
    use RefreshDatabase;

    private const INPUT = ['reason' => 'Supplier was not paid', 'confirmedUnpaid' => true, 'expectedRemainingAmount' => 30];

    private const BILLS = '/api/v1/supplier-bills';

    private Store $store;

    private User $owner;

    private SupplierBill $bill;

    private string $payments;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo(now('UTC')->setDate(2026, 1, 10)->setTime(12, 0));
        $tenant = Tenant::create(['company_code' => 'corrections', 'name' => 'Shop', 'owner_name' => 'Owner',
            'owner_email' => 'owner@shop.test', 'plan' => 'trial', 'status' => 'active']);
        $this->store = $tenant->stores()->create(['name' => 'Main', 'currency' => 'ILS']);
        $this->owner = $this->signIn('owner');
        $supplier = $this->store->suppliers()->create(['name' => 'Coffee']);
        $this->postJson(self::BILLS, ['supplierId' => $supplier->id, 'totalAmount' => 40], ['Idempotency-Key' => 'invoice'])->assertCreated();
        $this->bill = $this->store->supplierBills()->sole();
        $this->payments = self::BILLS.'/'.$this->bill->id.'/payments';
    }

    public function test_cash_correction_keeps_the_original_and_reopens_the_payable_once(): void
    {
        $session = $this->openDrawer();
        $payment = ['amount' => 10, 'method' => 'cash', 'cashSessionId' => $session];
        $this->postJson($this->payments, $payment, ['Idempotency-Key' => 'pay'])->assertCreated()
            ->assertJsonPath('data.remainingAmount', 30)->assertJsonPath('data.payments.0.canReverse', true);
        $original = $this->bill->payments()->sole();
        $stats = "/api/v1/cash-sessions/$session/stats";
        $this->getJson($stats)->assertOk()->assertJsonPath('data.expectedCash', 90);
        $manager = $this->signIn('manager');
        $this->travel(2)->seconds();
        $result = $this->reverse($original, 'fix', ['reason' => '  Supplier was not paid  '] + self::INPUT)
            ->assertCreated()->assertJsonPath('data.remainingAmount', 40)->assertJsonPath('data.paidAmount', 0)
            ->assertJsonPath('data.status', 'unpaid')->assertJsonCount(2, 'data.payments')->json('data.payments');
        $this->assertSame([false, false], array_column($result, 'canReverse'));
        $entry = collect($result)->sole('reversalOfId', $original->id);
        $this->assertSame($manager->id, $entry['createdByUserId']);
        $this->assertSame($original->getAttributes(), $original->fresh()->getAttributes());
        $this->assertDatabaseHas('supplier_bill_payments', [
            'id' => $entry['id'], 'amount' => -10, 'method' => 'cash', 'currency' => 'ILS', 'cash_session_id' => $session,
            'reversal_of_id' => $original->id, 'note' => self::INPUT['reason'], 'idempotency_key' => 'fix',
        ]);
        $this->assertDatabaseHas('cash_drawer_events', [
            'cash_session_id' => $session, 'type' => 'supplier_payment_reversal', 'amount' => 10, 'created_by_user_id' => $manager->id,
            'source_type' => 'supplier_bill_reversal', 'source_id' => $entry['id'], 'reason_code' => 'supplier_payment_reversal',
            'reason_note' => self::INPUT['reason'], 'currency' => 'ILS',
        ]);
        $this->getJson($stats)->assertOk()->assertJsonPath('data.expectedCash', 100)
            ->assertJsonPath('data.supplierPayments', 0)->assertJsonPath('data.movementCount', 3);
        $this->closeDrawer($session, 100);
        $this->reverse($original)->assertOk()->assertJsonCount(2, 'data.payments');
        $this->reverse($original, 'different')->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['supplierPayment']]]);
        $this->reverse(SupplierBillPayment::findOrFail($entry['id']), 'undo-fix')->assertUnprocessable();
        $log = BusinessAuditLog::where('action', 'supplier_bill.payment_reversed')->sole();
        $this->assertSame($manager->id, $log->user_id);
        $this->assertSame($this->bill->id, $log->target_id);
        $this->assertSame($original->id, $log->metadata['reversalOfId']);
        $this->assertSame($entry['id'], $log->metadata['paymentId']);
        $this->assertTrue($log->metadata['confirmedUnpaid']);
        $this->assertSame('manager', $log->metadata['actorRole']);
        $this->assertSame(self::INPUT['reason'], $log->metadata['reason']);
        $this->assertEquals(30, $log->metadata['before']['remainingAmount']);
        $this->assertEquals(40, $log->metadata['after']['remainingAmount']);
        $this->signIn('owner');
        $this->reverse($original)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['idempotencyKey']]]);
        $this->postJson($this->payments, $payment, ['Idempotency-Key' => 'pay'])->assertOk()->assertJsonPath('data.paidAmount', 0);
        $this->assertDatabaseCount('supplier_bill_payments', 2);
        $this->assertDatabaseCount('cash_drawer_events', 3);
    }

    public function test_balance_reviews_only_the_selected_payment_and_refreshes_after_correction_or_close(): void
    {
        $session = $this->openDrawer();
        $cash = $this->pay('cash', 'cash', $session);
        $path = self::BILLS.'/'.$this->bill->id.'/balance?paymentId=';
        $this->getJson($path.$cash->id)->assertOk()->assertJsonPath('data.remainingAmount', 30)
            ->assertJsonPath('data.canReverse', true)->assertJsonMissingPath('data.payments');
        foreach (['', 'invalid', (string) str()->ulid()] as $invalid) {
            $this->getJson($path.$invalid)->assertOk()->assertJsonPath('data.canReverse', false);
        }
        $this->getJson(self::BILLS.'/'.$this->bill->id.'/balance?paymentId[]='.$cash->id)->assertOk()->assertJsonPath('data.canReverse', false);

        $this->signIn('manager');
        $this->reverse($cash)->assertCreated();
        $this->getJson($path.$cash->id)->assertOk()->assertJsonPath('data.remainingAmount', 40)->assertJsonPath('data.canReverse', false);
        $this->postJson($this->payments, ['amount' => 10, 'method' => 'card', 'expectedRemainingAmount' => 30],
            ['Idempotency-Key' => 'before-correction'])->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['amount']]]);
        $reversal = $this->bill->payments()->where('reversal_of_id', $cash->id)->sole();
        $other = $this->pay('cash', 'another', $session);
        $this->signIn('owner');
        foreach ([$cash, $reversal] as $row) {
            $this->getJson($path.$row->id)->assertOk()->assertJsonPath('data.remainingAmount', 30)->assertJsonPath('data.canReverse', false);
        }
        $this->getJson($path.$other->id)->assertOk()->assertJsonPath('data.canReverse', true);
        $this->closeDrawer($session, 90);
        $this->getJson($path.$other->id)->assertOk()->assertJsonPath('data.remainingAmount', 30)->assertJsonPath('data.canReverse', false);

        $this->signIn('cashier');
        $this->getJson($path.$other->id)->assertForbidden();
        $this->signIn('manager', $this->store->tenant->stores()->create(['name' => 'Other', 'currency' => 'ILS']));
        $this->getJson($path.$other->id.'&storeId='.$this->store->id)->assertNotFound();
    }

    public function test_correction_requires_the_reviewed_balance_after_another_till_pays_and_replays_once(): void
    {
        $session = $this->openDrawer();
        $cash = $this->pay('cash', 'cash', $session);
        $path = self::BILLS.'/'.$this->bill->id.'/balance?paymentId='.$cash->id;
        $this->getJson($path)->assertOk()->assertJsonPath('data.remainingAmount', 30)->assertJsonPath('data.canReverse', true);
        $this->signIn('manager');
        $this->pay('transfer', 'elsewhere', amount: 5);
        $this->signIn('owner');

        $this->reverse($cash)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['expectedRemainingAmount']]]);
        $this->getJson($path)->assertOk()->assertJsonPath('data.remainingAmount', 25)->assertJsonPath('data.canReverse', true);
        foreach ([[], ['expectedRemainingAmount' => '25.001']] as $invalid) {
            $this->reverse($cash, 'fix', $invalid + ['reason' => 'Duplicate', 'confirmedUnpaid' => true])
                ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['expectedRemainingAmount']]]);
        }
        $this->assertDatabaseCount('supplier_bill_payments', 2);
        $this->assertDatabaseCount('cash_drawer_events', 2);
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'supplier_bill.payment_reversed']);

        $reviewed = ['expectedRemainingAmount' => 25] + self::INPUT;
        $this->reverse($cash, 'fix', $reviewed)->assertCreated()->assertJsonPath('data.remainingAmount', 35)->assertJsonPath('data.paidAmount', 5);
        $this->reverse($cash, 'fix', $reviewed)->assertOk()->assertJsonPath('data.remainingAmount', 35);
        $this->reverse($cash)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['idempotencyKey']]]);
        $this->assertDatabaseCount('supplier_bill_payments', 3);
        $this->assertDatabaseCount('cash_drawer_events', 3);
        $this->assertSame(1, BusinessAuditLog::where('action', 'supplier_bill.payment_reversed')->count());
    }

    public function test_pre_upgrade_correction_can_only_replay_its_original_request(): void
    {
        $payment = $this->pay('card', 'card');
        $this->reverse($payment)->assertCreated();
        $input = ['reason' => self::INPUT['reason'], 'confirmedUnpaid' => true];
        $request = Request::create("$this->payments/$payment->id/reverse", 'POST', $input);
        $request->setUserResolver(fn () => $this->owner);
        $log = BusinessAuditLog::where('action', 'supplier_bill.payment_reversed')->sole();
        $log->update(['request_hash' => Posting::hash($request, $log->action.'/'.$request->path(), $input)]);

        $this->reverse($payment, body: $input)->assertOk()->assertJsonPath('data.remainingAmount', 40);
        $this->reverse($payment)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['idempotencyKey']]]);
        $this->assertDatabaseCount('supplier_bill_payments', 2);
    }

    public function test_only_payment_previews_read_history_in_one_transaction_with_bounded_queries(): void
    {
        $session = $this->openDrawer();
        $cash = $this->pay('cash', 'first', $session);
        $this->pay('cash', 'second', $session);
        $otherBill = $this->postJson(self::BILLS, ['supplierId' => $this->bill->supplier_id, 'totalAmount' => 15],
            ['Idempotency-Key' => 'other-bill'])->assertCreated()->json('data.id');
        $this->getJson(self::BILLS."/$otherBill/balance?paymentId=$cash->id")->assertOk()
            ->assertJsonPath('data.remainingAmount', 15)->assertJsonPath('data.canReverse', false);

        $path = self::BILLS.'/'.$this->bill->id.'/balance';
        $level = DB::transactionLevel();
        $reads = [];
        $tables = ['supplier_bills', 'supplier_bill_payments', 'supplier_credit_applications', 'cash_drawer_events', 'cash_sessions'];
        DB::listen(function ($event) use (&$reads, $tables): void {
            foreach ($tables as $table) {
                if (str_contains($event->sql, $table)) {
                    $reads[$table][] = $event->connection->transactionLevel();
                }
            }
        });
        $this->getJson($path)->assertOk()->assertJsonMissingPath('data.canReverse');
        $this->assertSame(['supplier_bills' => [$level]], $reads);

        $reads = [];
        $this->getJson($path.'?paymentId='.$cash->id)->assertOk()->assertJsonPath('data.canReverse', true);
        foreach ($tables as $table) {
            $this->assertSame([$level + 1], $reads[$table] ?? [], $table);
        }
    }

    public function test_fresh_partial_payment_requires_the_displayed_balance_but_an_exact_retry_survives_close(): void
    {
        $session = $this->openDrawer();
        $this->pay('card', 'elsewhere', amount: 0.01);
        $payment = ['amount' => 10, 'method' => 'cash', 'cashSessionId' => $session];
        $headers = ['Idempotency-Key' => 'partial'];
        $this->postJson($this->payments, $payment + ['expectedRemainingAmount' => '39.999'], $headers)
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['expectedRemainingAmount']]]);
        $this->postJson($this->payments, $payment + ['expectedRemainingAmount' => 40], $headers)
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['amount']]]);
        $this->assertDatabaseCount('supplier_bill_payments', 1);
        $this->assertDatabaseCount('cash_drawer_events', 1);
        $this->assertSame(39.99, $this->bill->fresh()->remaining_amount);

        $confirmed = $payment + ['expectedRemainingAmount' => '39.99'];
        $this->postJson($this->payments, $confirmed, $headers)->assertCreated()->assertJsonPath('data.remainingAmount', 29.99);
        $this->closeDrawer($session, 90);
        $this->postJson($this->payments, $confirmed, $headers)->assertOk()->assertJsonPath('data.remainingAmount', 29.99);
        $this->postJson($this->payments, $payment + ['expectedRemainingAmount' => '29.99'], $headers)
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['idempotencyKey']]]);
        $this->assertDatabaseCount('supplier_bill_payments', 2);
        $this->assertDatabaseCount('cash_drawer_events', 2);
    }

    public function test_legacy_payment_replays_only_with_the_original_payload(): void
    {
        $payment = ['amount' => 10, 'method' => 'card'];
        $headers = ['Idempotency-Key' => 'old-payment'];
        $original = $this->pay('card', 'old-payment');
        $original->update(['request_hash' => hash('sha256', json_encode($payment, JSON_THROW_ON_ERROR))]);
        $this->postJson($this->payments, $payment, $headers)->assertOk()->assertJsonPath('data.remainingAmount', 30);
        $this->postJson($this->payments, $payment + ['expectedRemainingAmount' => 30], $headers)
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['idempotencyKey']]]);
        $this->assertDatabaseCount('supplier_bill_payments', 1);
    }

    public function test_cash_payment_must_be_between_opening_and_now_inclusive(): void
    {
        $cash = $this->pay('cash', 'cash', $this->openDrawer());
        $path = self::BILLS.'/'.$this->bill->id.'/balance?paymentId='.$cash->id;
        foreach ([now()->subSecond(), now()->addSecond()] as $impossible) {
            $cash->update(['paid_at' => $impossible]);
            $this->assertSame([false], $this->flags([$cash]));
            $this->getJson($path)->assertOk()->assertJsonPath('data.canReverse', false);
            $this->reverse($cash)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['paymentPeriod']]]);
            $this->assertDatabaseCount('supplier_bill_payments', 1);
            $this->assertDatabaseCount('cash_drawer_events', 2);
            $this->assertSame(30.0, $this->bill->fresh()->remaining_amount);
        }
        $cash->update(['paid_at' => now()]);
        $this->getJson($path)->assertOk()->assertJsonPath('data.canReverse', true);
    }

    public function test_bill_creation_and_correction_cannot_reuse_each_others_keys_in_this_store(): void
    {
        $session = $this->openDrawer();
        $cash = $this->pay('cash', 'cash', $session);
        $invoice = ['supplierId' => $this->bill->supplier_id, 'totalAmount' => 40];
        $this->reverse($cash, 'invoice')->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['idempotencyKey']]]);
        $this->assertDatabaseCount('supplier_bill_payments', 1);
        $this->assertDatabaseCount('cash_drawer_events', 2);
        $this->postJson(self::BILLS, $invoice, ['Idempotency-Key' => 'invoice'])->assertOk()->assertJsonPath('data.id', $this->bill->id);
        $this->reverse($cash)->assertCreated();
        $this->postJson(self::BILLS, $invoice, ['Idempotency-Key' => 'fix'])->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['idempotencyKey']]]);
        $this->closeDrawer($session, 100);
        $this->reverse($cash)->assertOk();
        $this->assertDatabaseCount('supplier_bills', 1);
        $this->assertDatabaseCount('supplier_bill_payments', 2);
        $this->assertDatabaseCount('cash_drawer_events', 3);
        $this->assertSame(1, BusinessAuditLog::where('action', 'supplier_bill.payment_reversed')->count());

        $branch = $this->store->tenant->stores()->create(['name' => 'Other', 'currency' => 'ILS']);
        $this->signIn('manager', $branch);
        $invoice['supplierId'] = $branch->suppliers()->create(['name' => 'Coffee'])->id;
        $bill = $this->postJson(self::BILLS, $invoice, ['Idempotency-Key' => 'fix'])->assertCreated()->json('data.id');
        $path = self::BILLS."/$bill/payments";
        $id = $this->postJson($path, ['amount' => 5, 'method' => 'card'], ['Idempotency-Key' => 'payment'])->assertCreated()->json('data.payments.0.id');
        $this->postJson("$path/$id/reverse", ['expectedRemainingAmount' => 35] + self::INPUT, ['Idempotency-Key' => 'invoice'])->assertCreated();
    }

    public function test_confirmation_reason_actor_branch_and_command_identity_are_enforced(): void
    {
        $first = $this->pay('card', 'pay');
        $other = $this->pay('transfer', 'other');
        $input = ['expectedRemainingAmount' => 20] + self::INPUT;
        $this->postJson("$this->payments/$first->id/reverse", $input)->assertUnprocessable();
        foreach ([['reason' => '   '], ['reason' => str_repeat('x', 501)], ['confirmedUnpaid' => false],
            ['confirmedUnpaid' => 'true'], ['confirmedUnpaid' => null], ['amount' => 1], ['method' => 'cash']] as $invalid) {
            $this->reverse($first, 'fix', $invalid + $input)->assertUnprocessable();
        }
        $this->signIn('cashier');
        $this->reverse($first, body: $input)->assertForbidden();
        $this->signIn('manager', $this->store->tenant->stores()->create(['name' => 'Other', 'currency' => 'ILS']));
        $this->reverse($first, body: $input)->assertNotFound();
        $this->signIn('owner');
        $this->reverse($first, 'pay', $input)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['idempotencyKey']]]);
        $this->reverse($first, body: $input)->assertCreated()->assertJsonPath('data.status', 'partial')->assertJsonPath('data.paidAmount', 10);
        $this->reverse($first, 'fix', ['reason' => 'Changed'] + $input)->assertUnprocessable();
        $this->reverse($other)->assertUnprocessable();
        $this->postJson($this->payments, ['amount' => 10, 'method' => 'card'], ['Idempotency-Key' => 'fix'])->assertUnprocessable();
        $register = $this->store->registers()->create(['code' => 'R1', 'name' => 'Front', 'active' => true]);
        $this->owner->tokens()->update(['register_id' => $register->id]);
        Auth::forgetGuards();
        $this->reverse($first, body: $input)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['idempotencyKey']]]);
        $this->assertDatabaseCount('supplier_bill_payments', 3);
        $this->assertDatabaseCount('cash_drawer_events', 0);
    }

    public function test_close_order_and_legacy_evidence_are_checked_even_with_second_precision(): void
    {
        $session = $this->openDrawer();
        $cash = $this->pay('cash', 'drawer', $session);
        $card = $this->pay('card', 'bank');
        $this->closeDrawer($session, 90);
        $this->openDrawer();
        foreach ([$cash, $card] as $row) {
            $this->reverse($row)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['paymentPeriod']]]);
        }
        $after = $this->pay('transfer', 'after');
        $this->assertSame(1, $after->closed_sessions_at_posting);
        $this->assertSame([false, false, true], $this->flags([$cash, $card, $after]));
        $this->reverse($after, body: ['expectedRemainingAmount' => 10] + self::INPUT)->assertCreated();
        $ambiguous = $this->pay('card', 'ambiguous');
        $ambiguous->update(['closed_sessions_at_posting' => null]);
        $this->reverse($ambiguous, 'ambiguous-fix')->assertUnprocessable();
        $this->travel(1)->second();
        $legacy = $this->pay('transfer', 'legacy');
        $legacy->update(['closed_sessions_at_posting' => null]);
        $this->assertSame([false, true], $this->flags([$ambiguous, $legacy]));
        $this->reverse($legacy, 'legacy-fix', ['expectedRemainingAmount' => 0] + self::INPUT)->assertCreated();
        $this->assertDatabaseCount('cash_drawer_events', 3);
    }

    public function test_noncash_uses_branch_midnight_and_replays_only_the_completed_command(): void
    {
        $this->travelTo(now('UTC')->setTime(21, 59));
        $card = $this->pay('card', 'card');
        $transfer = $this->pay('transfer', 'transfer');
        $input = ['expectedRemainingAmount' => 20] + self::INPUT;
        $this->reverse($card, body: $input)->assertCreated();
        $this->travel(2)->minutes();
        $this->assertSame([false], $this->flags([$transfer]));
        $this->reverse($transfer, 'late')->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['paymentPeriod']]]);
        $this->reverse($card, body: $input)->assertOk();
        $this->assertDatabaseCount('supplier_bill_payments', 3);
    }

    public function test_inconsistent_cash_history_amounts_or_currencies_disable_both_list_and_write(): void
    {
        $cash = $this->pay('cash', 'cash', $this->openDrawer());
        $event = CashDrawerEvent::where('source_id', $cash->id)->sole();
        foreach ([['amount' => -9], ['type' => 'sale'], ['currency' => 'USD'], ['created_by_user_id' => null], ['source_type' => 'manual']] as $change) {
            $event->update($change);
            $this->assertSame([false], $this->flags([$cash]));
            $this->reverse($cash)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['supplierPayment']]]);
            $event->update(['amount' => -10, 'type' => 'supplier_payment', 'currency' => null,
                'created_by_user_id' => $this->owner->id, 'source_type' => 'supplier_bill_payment']);
        }
        $this->assertSame([true], $this->flags([$cash]));
        $card = $this->pay('card', 'card');
        $card->update(['currency' => 'USD']);
        $this->reverse($cash)->assertUnprocessable();
        $card->update(['currency' => 'ILS']);
        $this->bill->refresh()->update(['paid_amount' => 19, 'remaining_amount' => 21]);
        $this->assertSame([false, false], $this->flags([$cash, $card]));
        $this->reverse($cash)->assertUnprocessable();
        $this->assertDatabaseCount('supplier_bill_payments', 2);
        $this->assertDatabaseCount('cash_drawer_events', 2);
    }

    public function test_correction_preserves_applied_credit_and_unverified_purchase_returns_block_changes(): void
    {
        $order = $this->store->purchaseOrders()->create([
            'supplier_id' => $this->bill->supplier_id, 'supplier_name' => 'Coffee',
            'order_number' => 'PO-1', 'created_by_user_id' => $this->owner->id,
        ]);
        $this->bill->update(['purchase_order_id' => $order->id]);
        $return = $order->returns()->create([
            'store_id' => $this->store->id, 'created_by_user_id' => $this->owner->id, 'idempotency_key' => 'return',
            'request_hash' => str_repeat('a', 64), 'reason' => 'Quality', 'returned_at' => now(),
        ]);
        SupplierCredits::issue($this->store, $return, $this->bill, 25, $this->owner);
        $this->postJson($this->payments, ['amount' => 10, 'method' => 'card', 'expectedRemainingAmount' => 40],
            ['Idempotency-Key' => 'before-credit'])->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['amount']]]);
        $payment = $this->pay('card', 'settle', amount: 39.75);
        $this->assertSame('paid', $this->bill->fresh()->status);
        $this->reverse($payment, body: ['expectedRemainingAmount' => 0] + self::INPUT)->assertCreated()->assertJsonPath('data.status', 'partial')->assertJsonPath('data.paidAmount', 0)
            ->assertJsonPath('data.creditedAmount', 0.25)->assertJsonPath('data.remainingAmount', 39.75)->assertJsonCount(1, 'data.credits');
        $later = $this->pay('transfer', 'later');
        $product = $this->store->products()->create(['name' => 'Beans', 'price' => 1, 'unit' => 'piece', 'stock_qty' => 4]);
        $line = $order->items()->create(['product_id' => $product->id, 'product_name' => 'Beans', 'unit' => 'piece',
            'ordered_quantity' => 4, 'estimated_unit_cost' => 1]);
        $return->items()->create(['purchase_order_item_id' => $line->id, 'product_id' => $product->id, 'quantity' => 1, 'unit_cost' => 1]);
        $this->getJson(self::BILLS)->assertOk()->assertJsonPath('data.0.needsReview', true);
        $this->assertSame([false], $this->flags([$later]));
        $this->getJson(self::BILLS.'/'.$this->bill->id.'/balance?paymentId='.$later->id)->assertOk()
            ->assertJsonPath('data.needsReview', true)->assertJsonPath('data.canReverse', false);
        $this->reverse($later, 'blocked')->assertUnprocessable();
        $this->assertEquals(4, $product->fresh()->stock_qty);
        $this->assertDatabaseCount('supplier_credit_applications', 1);
    }

    public function test_list_checks_drawer_evidence_in_bulk_across_bills(): void
    {
        $session = $this->openDrawer();
        $this->pay('cash', 'first', $session);
        $this->pay('cash', 'second', $session);
        $bill = $this->postJson(self::BILLS, ['supplierId' => $this->bill->supplier_id, 'totalAmount' => 10],
            ['Idempotency-Key' => 'other-bill'])->assertCreated()->json('data.id');
        $this->postJson(self::BILLS."/$bill/payments", ['amount' => 5, 'method' => 'cash', 'cashSessionId' => $session],
            ['Idempotency-Key' => 'third'])->assertCreated();
        DB::enableQueryLog();
        DB::flushQueryLog();
        $bills = $this->getJson(self::BILLS)->assertOk()->assertJsonCount(2, 'data')->json('data');
        $queries = collect(DB::getQueryLog())->pluck('query');
        DB::disableQueryLog();
        $this->assertSame([true, true, true], collect($bills)->pluck('payments')->collapse()->pluck('canReverse')->all());
        foreach (['cash_drawer_events', 'cash_sessions'] as $table) {
            $this->assertCount(1, $queries->filter(fn ($query) => str_contains($query, $table)));
        }
    }

    private function signIn(string $role, ?Store $store = null): User
    {
        $store ??= $this->store;
        $user = $store->tenant->users()->firstOrCreate(['username' => $role], ['name' => $role, 'password' => 'example-test', 'active' => true]);
        $store->users()->syncWithoutDetaching([$user->id => ['role' => $role]]);
        Auth::forgetGuards();
        $this->flushHeaders()->withToken($user->createToken('counter', [...RoleAbilities::for($role), 'store:'.$store->id])->plainTextToken);

        return $user;
    }

    private function openDrawer(): string
    {
        return $this->postJson('/api/v1/cash-sessions', ['openingFloat' => 100], ['Idempotency-Key' => (string) str()->ulid()])
            ->assertCreated()->json('data.id');
    }

    private function closeDrawer(string $session, int $amount): void
    {
        $this->postJson("/api/v1/cash-sessions/$session/close", ['closingAmount' => $amount, 'review' => $this->drawerReview($session)])
            ->assertOk()->assertJsonPath('data.difference', 0);
    }

    private function pay(string $method, string $key, ?string $session = null, float $amount = 10): SupplierBillPayment
    {
        $this->postJson($this->payments, ['amount' => $amount, 'method' => $method, 'cashSessionId' => $session],
            ['Idempotency-Key' => $key])->assertCreated();

        return $this->bill->payments()->where('idempotency_key', $key)->sole();
    }

    private function reverse(SupplierBillPayment $payment, string $key = 'fix', array $body = self::INPUT): TestResponse
    {
        return $this->postJson("$this->payments/$payment->id/reverse", $body, ['Idempotency-Key' => $key]);
    }

    private function flags(array $payments): array
    {
        $rows = collect($this->getJson(self::BILLS)->assertOk()->json('data.0.payments'))->keyBy('id');

        return array_map(fn ($payment) => $rows[$payment->id]['canReverse'], $payments);
    }
}
