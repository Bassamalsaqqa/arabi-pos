<?php

namespace Tests\Feature;

use App\Models\BusinessAuditLog;
use App\Models\PlatformSubscription;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use App\Support\PlatformBillingService;
use App\Support\TicketRecovery;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

final class CardReturnClaimTest extends TestCase
{
    use RefreshDatabase;

    private Store $store;

    private User $owner;

    private User $cashier;

    private PlatformSubscription $sub;

    private string $id;

    private array $sale;

    private const API = '/api/v1/';

    protected function setUp(): void
    {
        parent::setUp();
        $tenant = Tenant::create(['name' => 'Nablus Market', 'company_code' => 'nablus', 'owner_name' => 'Omar',
            'owner_email' => 'shop@example.test', 'plan' => 'pro', 'status' => 'trial']);
        $this->store = $tenant->stores()->create(['name' => 'Main', 'currency' => 'ILS']);
        $this->sub = app(PlatformBillingService::class)->initialSubscription($tenant);
        foreach (['owner', 'cashier'] as $role) {
            $this->$role = $tenant->users()->create(['name' => $role, 'username' => $role, 'password' => 'example-test', 'active' => true]);
            $this->store->users()->attach($this->$role, ['role' => $role, 'pin' => Hash::make($role === 'owner' ? '1234' : '4321')]);
        }
        $category = $this->store->categories()->create(['name' => 'Food', 'active' => true]);
        $product = $this->store->products()->create(['category_id' => $category->id, 'name' => 'Coffee',
            'active' => true, 'price' => 10, 'cost' => 3, 'stock_qty' => 4, 'track_stock' => true]);
        $this->signIn();
        $this->id = $this->postJson(self::API.'cash-sessions', ['openingFloat' => 0], ['Idempotency-Key' => 'drawer'])->assertCreated()->json('data.id');
        $this->sale = ['cashSessionId' => $this->id, 'items' => [['productId' => $product->id, 'quantity' => 1]],
            'payments' => [['method' => 'cash', 'amount' => 10, 'tenderedAmount' => 10]]];
    }

    private function signIn(string $role = 'owner'): void
    {
        Auth::forgetGuards();
        $this->flushHeaders();
        $data = $this->postJson(self::API.'auth/login', ['companyCode' => 'nablus', 'username' => $role, 'password' => 'example-test'])
            ->assertOk()->json('data');
        $this->withToken($data['token']);
    }

    private function pause(): void
    {
        $this->sub->update(['status' => 'suspended', 'billing_status' => 'paused']);
    }

    private const PENDING = '/api/v1/cash-sessions/card-returns';

    private const KEY = ['Idempotency-Key' => 'device-a'];

    private const PROOF = ['terminalConfirmed' => true, 'terminalReference' => 'T123'];

    private function split(): array
    {
        return $this->postJson(self::API.'orders', ['payments' => [
            ['method' => 'card', 'amount' => 7, 'terminalConfirmed' => true],
            ['method' => 'cash', 'amount' => 3, 'tenderedAmount' => 3],
        ]] + $this->sale, ['Idempotency-Key' => 'sale'])->assertCreated()->json('data');
    }

    private function refund(array $sale): array
    {
        return $this->quotedRefund([
            'originalOrderId' => $sale['id'], 'cashSessionId' => $this->id, 'expectedRegisterId' => null,
            'mode' => 'refund', 'refundMethod' => 'original', 'reasonCode' => 'wrong_item',
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']],
        ]);
    }

    #[TestWith([false])]
    #[TestWith([true])]
    public function test_reserved_credit_and_card_refund_survives_settings_edits_and_posts_once(bool $supervisor): void
    {
        $customer = $this->store->customers()->create(['name' => 'Rana', 'active' => true, 'store_credit_balance' => 4]);
        $sale = $this->postJson(self::API.'orders', [
            'customerId' => $customer->id,
            'payments' => [['method' => 'card', 'amount' => 6, 'terminalConfirmed' => true],
                ['method' => 'store_credit', 'amount' => 4, 'customerId' => $customer->id]],
        ] + $this->sale, ['Idempotency-Key' => 'mixed'])->assertCreated()->json('data');
        $path = self::API.'store/settings?editor=1';
        $form = $this->getJson($path)->assertOk()->assertJsonPath('data.paymentLocks.storeCreditEnabled', false)->json('data');
        $body = $this->refund($sale);
        $claim = $this->postJson(self::API.'orders/'.$sale['id'].'/card-return', ['kind' => 'refund', 'body' => $body], self::KEY)
            ->assertCreated()->assertJsonPath('data.cardCents', 600)->json('data.id');
        $this->getJson($path)->assertOk()->assertJsonPath('data.paymentLocks.storeCreditEnabled', true)
            ->assertJsonPath('data.paymentLocks.cashEnabled', false);
        $form['settings']['payments']['storeCreditEnabled'] = false;
        $this->patchJson($path, $form)->assertUnprocessable()->assertJsonValidationErrors('settings.payments.storeCreditEnabled', 'error.fields');
        $this->patchJson(self::API.'store/settings', ['settings' => $form['settings']])->assertUnprocessable()
            ->assertJsonValidationErrors('settings.payments.storeCreditEnabled', 'error.fields');
        $form['settings']['payments']['storeCreditEnabled'] = true;
        $form['settings']['payments']['debtEnabled'] = false;
        $form = $this->patchJson($path, $form)->assertOk()->assertJsonPath('data.paymentLocks.storeCreditEnabled', true)->json('data');

        if ($supervisor) {
            $url = self::PENDING."/$claim/resolve";
            $review = ['decision' => 'returned', 'reason' => 'Terminal checked', 'verified' => true, 'stopped' => true,
                'cashCents' => 0, 'cardCents' => 600] + self::PROOF;
            $headers = ['Idempotency-Key' => 'verified'];
            $this->postJson($url, $review, $headers)->assertOk();
            $this->postJson($url, $review, $headers)->assertOk();
        } else {
            $this->postJson(self::API.'orders/refunds', $body + self::PROOF, self::KEY)->assertCreated();
            $this->postJson(self::API.'orders/refunds', $body + self::PROOF, self::KEY)->assertOk();
        }
        $this->assertDatabaseCount('orders', 2);
        $this->assertDatabaseCount('payments', 4);
        $this->assertDatabaseHas('payments', ['amount' => -6, 'method' => 'card', 'terminal_reference' => 'T123']);
        $this->assertDatabaseHas('payments', ['amount' => -4, 'method' => 'store_credit']);
        $this->assertEquals(4, $customer->fresh()->store_credit_balance);
        $form['settings']['payments']['storeCreditEnabled'] = false;
        $this->patchJson($path, $form)->assertOk()->assertJsonPath('data.paymentLocks.storeCreditEnabled', false);
    }

    public function test_reserved_alternate_cash_refund_keeps_cash_available_for_collected_debt(): void
    {
        $customer = $this->store->customers()->create(['name' => 'Nour', 'active' => true]);
        $sale = $this->postJson(self::API.'orders', [
            'customerId' => $customer->id,
            'payments' => [['method' => 'card', 'amount' => 6, 'terminalConfirmed' => true],
                ['method' => 'debt', 'amount' => 4, 'customerId' => $customer->id]],
        ] + $this->sale, ['Idempotency-Key' => 'mixed'])->assertCreated()->json('data');
        $this->postJson(self::API."customers/{$customer->id}/payments", [
            'method' => 'cash', 'amount' => 4, 'cashSessionId' => $this->id,
        ], ['Idempotency-Key' => 'collect'])->assertCreated();
        $body = $this->quotedRefund([
            'originalOrderId' => $sale['id'], 'cashSessionId' => $this->id, 'expectedRegisterId' => null,
            'mode' => 'refund', 'refundMethod' => 'cash', 'reasonCode' => 'wrong_item', 'reason' => 'Balance paid',
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']],
        ]);
        $this->postJson(self::API.'orders/'.$sale['id'].'/card-return', ['kind' => 'refund', 'body' => $body], self::KEY)
            ->assertCreated()->assertJsonPath('data.cashCents', 400);
        $path = self::API.'store/settings?editor=1';
        $form = $this->getJson($path)->assertOk()->assertJsonPath('data.paymentLocks.cashEnabled', true)
            ->assertJsonPath('data.paymentLocks.storeCreditEnabled', false)->json('data');
        $form['settings']['payments']['cashEnabled'] = false;
        $this->patchJson($path, $form)->assertUnprocessable()->assertJsonValidationErrors('settings.payments.cashEnabled', 'error.fields');
        $this->postJson(self::API.'orders/refunds', $body + self::PROOF, self::KEY)->assertCreated();
        $this->patchJson($path, $form)->assertOk();
    }

    public function test_card_proof_alone_cannot_post_a_new_void_even_through_settlement(): void
    {
        $id = $this->split()['id'];
        $path = "orders/$id/void";
        $body = ['reason' => 'Wrong item', 'expectedRegisterId' => null] + self::PROOF;
        $this->postJson(self::API.$path, $body, self::KEY)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['cardReturn']]]);
        $this->postJson(self::API.'staff/settlements', [
            'approverUserId' => $this->owner->id, 'pin' => '1234', 'verified' => true,
            'reason' => 'Checked', 'returnedCashCents' => 300,
            'operation' => ['path' => $path, 'idempotencyKey' => 'device-a', 'body' => $body],
        ])->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['cardReturn']]]);
        $this->assertSame('completed', $this->store->orders()->sole()->status);
    }

    public function test_one_receipt_winner_survives_lost_reply_then_posts_only_once(): void
    {
        $sale = $this->split();
        $id = $sale['id'];
        $path = self::API."orders/$id/card-return";
        $refund = self::API.'orders/refunds';
        $body = $this->refund($sale);
        $reserve = ['kind' => 'refund', 'body' => $body];
        $void = ['kind' => 'void', 'body' => ['reason' => 'Wrong item', 'expectedRegisterId' => null]];
        $other = ['Idempotency-Key' => 'device-b'];
        $this->postJson($refund, $body + self::PROOF, self::KEY)->assertUnprocessable();
        $this->postJson($path, ['body' => ['quoteId' => str_repeat('0', 64)] + $body] + $reserve, self::KEY)
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['quoteId']]]);
        $this->postJson($path, ['body' => $body + self::PROOF] + $reserve, self::KEY)->assertUnprocessable();
        $claim = $this->postJson($path, $reserve, self::KEY)->assertCreated()
            ->assertJsonPath('data.replayed', false)->assertJsonPath('data.cardCents', 700)->assertJsonPath('data.cashCents', 300)->json('data.id');
        $this->postJson($path, $reserve, self::KEY)->assertOk()->assertJsonPath('data.replayed', true)->assertJsonPath('data.id', $claim);
        $this->postJson($path, ['body' => $body + ['note' => 'changed']] + $reserve, self::KEY)->assertUnprocessable();
        $this->signIn();
        $this->postJson($path, $void, $other)->assertUnprocessable();
        $this->postJson($path, $reserve, $other)->assertUnprocessable();
        $this->postJson($refund, $body + self::PROOF, $other)->assertUnprocessable();
        $this->postJson(self::API."orders/$id/void", $void['body'] + self::PROOF, $other)->assertUnprocessable();
        $this->postJson(self::API."cash-sessions/$this->id/close", ['review' => $this->drawerReview($this->id), 'closingAmount' => 3])
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['cardReturn']]]);
        $this->postJson(self::API.'orders', $this->sale, self::KEY)->assertUnprocessable();
        $this->postJson($refund, $body + ['note' => 'changed'] + self::PROOF, self::KEY)->assertUnprocessable();
        $doc = $this->postJson($refund, $body + self::PROOF, self::KEY)->assertCreated()->json('data.id');
        $this->postJson($refund, $body + self::PROOF, self::KEY)->assertOk()->assertJsonPath('data.id', $doc);
        $this->postJson($path, $reserve, self::KEY)->assertUnprocessable();
        $this->getJson(self::PENDING)->assertOk()->assertJsonCount(0, 'data');
        $this->assertDatabaseCount('orders', 2);
        $this->getJson(self::API."cash-sessions/$this->id/stats")->assertJsonPath('data.expectedCash', 0);
        $this->assertSame(4.0, (float) $this->store->products()->sole()->stock_qty);
    }

    public function test_resume_checks_only_the_exact_live_claim_and_never_reserves_or_posts(): void
    {
        $sale = $this->split();
        $id = $sale['id'];
        $path = self::API."orders/$id/card-return";
        $input = ['kind' => 'refund', 'body' => $this->refund($sale)];
        $this->postJson("$path/$id/check", $input, self::KEY)->assertUnprocessable();
        $this->assertDatabaseCount('card_return_claims', 0);
        $claim = $this->postJson($path, $input, self::KEY)->assertCreated()->json('data.id');
        $check = "$path/$claim/check";
        $this->postJson($check, $input, self::KEY)->assertOk()->assertJsonPath('data.id', $claim)
            ->assertJsonPath('data.operatorId', $this->owner->id)->assertJsonPath('data.storeId', $this->store->id)
            ->assertJsonPath('data.cashSessionId', $this->id)->assertJsonPath('data.cardCents', 700)
            ->assertJsonMissingPath('data.command_key')->assertJsonMissingPath('data.body');
        $this->postJson("$path/$id/check", $input, self::KEY)->assertUnprocessable();
        $this->postJson($check, $input, ['Idempotency-Key' => 'other'])->assertUnprocessable();
        $this->postJson($check, ['body' => $input['body'] + ['note' => 'Changed']] + $input, self::KEY)->assertUnprocessable();
        $this->postJson($check, ['body' => $input['body'] + self::PROOF] + $input, self::KEY)->assertUnprocessable();
        $this->store->orders()->whereKey($id)->update(['status' => 'voided']);
        $this->postJson($check, $input, self::KEY)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['originalOrderId']]]);
        $this->store->orders()->whereKey($id)->update(['status' => 'completed']);
        $this->store->cashSessions()->whereKey($this->id)->update(['status' => 'closed']);
        $this->postJson($check, $input, self::KEY)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['cashSessionId']]]);
        $this->assertDatabaseCount('card_return_claims', 1);
        $this->assertDatabaseHas('card_return_claims', ['id' => $claim, 'active' => true, 'document_id' => null]);
        $this->assertSame(1, BusinessAuditLog::where('action', 'card_return.reserved')->count());
        $this->assertSame(1, $this->store->orders()->count());
    }

    public function test_only_matching_approval_can_reserve_and_it_is_consumed_at_posting(): void
    {
        $id = $this->split()['id'];
        $this->signIn('cashier');
        $path = "orders/$id/void";
        $reserve = self::API."orders/$id/card-return";
        $body = ['reason' => 'Duplicate', 'expectedRegisterId' => null];
        $input = ['kind' => 'void', 'body' => $body];
        $this->postJson($reserve, $input, self::KEY)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['approval']]]);
        $grant = $this->postJson(self::API.'staff/approvals', [
            'approverUserId' => $this->owner->id, 'pin' => '1234', 'action' => 'pos.void',
            'operation' => ['path' => $path, 'body' => $body],
        ])->assertCreated()->json('data.token');
        $headers = self::KEY + ['X-Approval-Token' => $grant];
        $this->postJson($reserve, ['body' => ['reason' => 'different'] + $body] + $input, $headers)->assertUnprocessable();
        $claim = $this->postJson($reserve, $input, $headers)->assertCreated()->json('data.id');
        $this->postJson($reserve, $input, self::KEY)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['approval']]]);
        $this->postJson($reserve, $input, $headers)->assertOk()->assertJsonPath('data.id', $claim);
        $this->postJson("$reserve/$claim/check", $input, self::KEY)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['approval']]]);
        $this->postJson("$reserve/$claim/check", $input, $headers)->assertOk()->assertJsonPath('data.operatorId', $this->cashier->id);
        $this->signIn();
        $this->postJson("$reserve/$claim/check", $input, self::KEY)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['cardReturn']]]);
        $this->signIn('cashier');
        $this->assertDatabaseHas('approval_grants', ['used_at' => null]);
        $this->postJson(self::API.$path, $body + self::PROOF, self::KEY)->assertUnprocessable();
        $this->postJson(self::API.$path, $body + self::PROOF, $headers)->assertOk();
        $this->postJson(self::API.$path, $body + self::PROOF, self::KEY)->assertOk();
        $this->assertSame(1, BusinessAuditLog::where('action', 'approval.used')->count());
        $this->assertDatabaseHas('card_return_claims', ['id' => $claim, 'active' => null, 'document_id' => $id]);
        $this->signIn();
        $this->postJson("$reserve/$claim/check", $input, self::KEY)->assertUnprocessable();
    }

    public function test_only_a_verified_zero_payout_fences_a_late_post_and_releases_the_receipt(): void
    {
        $id = $this->split()['id'];
        $reserve = self::API."orders/$id/card-return";
        $body = ['reason' => 'Duplicate', 'expectedRegisterId' => null];
        $input = ['kind' => 'void', 'body' => $body];
        $claim = $this->postJson($reserve, $input, self::KEY)->assertCreated()->json('data.id');
        $lookup = self::API.'cash-sessions/recoveries';
        $ticket = ['kind' => 'void', 'key' => 'device-a', 'subjectId' => $id, 'cashierId' => $this->owner->id,
            'registerId' => null, 'cashSessionId' => $this->id];
        $this->travel(3)->hours();
        $review = $this->postJson($lookup.'/inspect', $ticket)->assertOk()->assertJsonPath('data.cardReturnId', $claim)->json('data.review');
        $this->postJson($lookup, $ticket + ['review' => $review, 'status' => 'unposted', 'verified' => true,
            'observed' => [['method' => 'card', 'amount' => 7]], 'reason' => 'Checked'], ['Idempotency-Key' => 'generic'])
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['cardReturn']]]);
        $resolve = self::PENDING."/$claim/resolve";
        $data = ['decision' => 'cancelled', 'reason' => 'Terminal and till checked', 'verified' => true,
            'stopped' => true, 'cashCents' => 0, 'cardCents' => 0];
        $headers = ['Idempotency-Key' => 'review'];
        $this->signIn('cashier');
        $this->getJson(self::PENDING)->assertForbidden();
        $this->postJson($resolve, $data, $headers)->assertForbidden();
        $this->signIn();
        $this->getJson(self::PENDING)->assertJsonCount(1, 'data')->assertJsonMissing(['command_key' => 'device-a']);
        $this->postJson($resolve, ['stopped' => false] + $data, $headers)->assertUnprocessable();
        $this->postJson($resolve, ['cashCents' => 300] + $data, $headers)->assertUnprocessable();
        $audit = $this->postJson($resolve, $data, $headers)->assertOk()->json('data.resolutionId');
        $this->postJson($resolve, $data, $headers)->assertOk()->assertJsonPath('data.resolutionId', $audit);
        $this->postJson($lookup.'/inspect', $ticket)->assertJsonPath('data.status', 'unposted')->assertJsonPath('data.cardReturnId', null)
            ->assertJsonMissing(['resolutionId' => null]);
        $this->postJson(self::API."orders/$id/void", $body + self::PROOF, self::KEY)->assertUnprocessable();
        $this->postJson($reserve, $input, self::KEY)->assertUnprocessable();
        $this->postJson("$reserve/$claim/check", $input, self::KEY)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['cardReturn']]]);
        $this->postJson($reserve, $input, ['Idempotency-Key' => 'fresh'])->assertCreated();
        $this->assertSame('completed', $this->store->orders()->sole()->status);
    }

    public function test_supervisor_records_a_stopped_cashiers_exact_split_after_expiry_without_repeating_payout(): void
    {
        $sale = $this->split();
        $id = $sale['id'];
        $this->signIn('cashier');
        $body = $this->refund($sale);
        $grant = $this->postJson(self::API.'staff/approvals', [
            'approverUserId' => $this->owner->id, 'pin' => '1234', 'action' => 'pos.refund',
            'operation' => ['path' => 'orders/refunds', 'body' => $body],
        ])->assertCreated()->json('data.token');
        $path = self::API."orders/$id/card-return";
        $input = ['kind' => 'refund', 'body' => $body];
        $claim = $this->postJson($path, $input, self::KEY + ['X-Approval-Token' => $grant])->assertCreated()->json('data.id');
        $this->travel(10)->minutes();
        $expired = self::KEY + ['X-Approval-Token' => $grant];
        $this->postJson("$path/$claim/check", $input, $expired)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['approval']]]);
        $this->postJson($path, $input, $expired)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['approval']]]);
        $this->postJson(self::API.'orders/refunds', $body + self::PROOF, self::KEY + ['X-Approval-Token' => $grant])->assertUnprocessable();
        $this->pause();
        $this->postJson($path, $input, $expired)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['approval']]]);
        $this->postJson($path, $input, ['Idempotency-Key' => 'new'])->assertConflict();
        $this->signIn();
        $this->postJson($path, $input, self::KEY)->assertUnprocessable();
        $resolve = self::PENDING."/$claim/resolve";
        $headers = ['Idempotency-Key' => 'verified'];
        $data = ['decision' => 'returned', 'reason' => 'Checked', 'verified' => true, 'stopped' => true, 'cashCents' => 300, 'cardCents' => 700];
        $this->postJson($resolve, $data, $headers)->assertUnprocessable();
        $this->postJson($resolve, ['cashCents' => 0] + $data + self::PROOF, $headers)->assertUnprocessable();
        $this->postJson($resolve, $data + self::PROOF, $headers)->assertOk();
        $this->postJson($resolve, $data + self::PROOF, $headers)->assertOk();
        $this->postJson(self::API.'cash-sessions/recoveries/inspect', [
            'kind' => 'refund', 'key' => 'device-a', 'subjectId' => $id, 'cashierId' => $this->cashier->id,
            'registerId' => null, 'cashSessionId' => $this->id,
        ])->assertOk()->assertJsonPath('data.status', 'posted')->assertJsonPath('data.total', 10);
        $this->assertDatabaseCount('orders', 2);
        $this->assertDatabaseHas('payments', ['amount' => -7, 'terminal_reference' => 'T123']);
        $this->getJson(self::API."cash-sessions/$this->id/stats")->assertJsonPath('data.expectedCash', 0);
    }

    public function test_pending_void_blocks_cash_only_partial_refund_and_supervisor_keeps_the_original_register(): void
    {
        $first = $this->store->registers()->create(['name' => 'First', 'code' => 'A', 'active' => true]);
        $second = $this->store->registers()->create(['name' => 'Second', 'code' => 'B', 'active' => true]);
        $this->postJson(self::API.'registers/select', ['registerId' => $first->id])->assertOk();
        $this->store->products()->sole()->update(['unit' => 'kg']);
        $sale = $this->split();
        $id = $sale['id'];
        $cash = $this->quotedRefund([
            'originalOrderId' => $id, 'cashSessionId' => $this->id, 'expectedRegisterId' => $first->id,
            'mode' => 'refund', 'refundMethod' => 'cash', 'reasonCode' => 'wrong_item',
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 0.2, 'disposition' => 'restock']],
        ]);
        $reserve = self::API."orders/$id/card-return";
        $this->postJson($reserve, ['kind' => 'refund', 'body' => $cash], self::KEY)->assertUnprocessable();
        $body = ['reason' => 'Wrong receipt', 'expectedRegisterId' => $first->id];
        $input = ['kind' => 'void', 'body' => $body];
        $claim = $this->postJson($reserve, $input, self::KEY)->assertCreated()->json('data.id');
        $this->postJson(self::API.'orders/refunds', $cash, ['Idempotency-Key' => 'cash'])->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['cardReturn']]]);
        $this->signIn();
        $this->postJson(self::API.'registers/select', ['registerId' => $second->id])->assertOk();
        $this->postJson("$reserve/$claim/check", $input, self::KEY)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['register']]]);
        $this->postJson($reserve, $input, self::KEY)->assertUnprocessable();
        $this->postJson(self::API."orders/$id/void", ['expectedRegisterId' => $second->id] + $body + self::PROOF, self::KEY)->assertUnprocessable();
        $this->postJson(self::PENDING."/$claim/resolve", [
            'decision' => 'returned', 'reason' => 'Verified receipt', 'verified' => true, 'stopped' => true,
            'cashCents' => 300, 'cardCents' => 700,
        ] + self::PROOF, ['Idempotency-Key' => 'review'])->assertOk();
        $this->assertDatabaseHas('cash_drawer_events', ['register_id' => $first->id, 'type' => 'void', 'amount' => -3]);
        $this->assertSame($second->id, BusinessAuditLog::where('action', 'card_return.resolved')->sole()->metadata['reviewRegisterId']);
    }

    public function test_another_branch_cannot_list_reserve_or_clear_the_claim(): void
    {
        $id = $this->split()['id'];
        $path = self::API."orders/$id/card-return";
        $input = ['kind' => 'void', 'body' => ['reason' => 'Duplicate', 'expectedRegisterId' => null]];
        $claim = $this->postJson($path, $input, self::KEY)->assertCreated()->json('data.id');
        $other = $this->store->tenant->stores()->create(['name' => 'Other', 'currency' => 'ILS']);
        $other->users()->attach($this->owner, ['role' => 'owner']);
        $token = $this->postJson(self::API.'auth/select-store', ['storeId' => $other->id])->assertOk()->json('data.token');
        Auth::forgetGuards();
        $this->withToken($token);
        $this->getJson(self::PENDING)->assertOk()->assertJsonCount(0, 'data');
        $this->postJson($path, $input, self::KEY)->assertNotFound();
        $this->postJson("$path/$claim/check", $input, self::KEY)->assertUnprocessable();
        $this->postJson(self::PENDING."/$claim/resolve", [
            'decision' => 'cancelled', 'reason' => 'Check', 'verified' => true, 'stopped' => true,
            'cashCents' => 0, 'cardCents' => 0,
        ], ['Idempotency-Key' => 'other'])->assertNotFound();
        $this->assertDatabaseHas('card_return_claims', ['id' => $claim, 'active' => true]);
    }

    public function test_a_pre_claim_posted_card_void_can_be_verified_without_a_new_payout(): void
    {
        $id = $this->split()['id'];
        $body = ['reason' => 'Duplicate', 'expectedRegisterId' => null] + self::PROOF;
        $this->store->orders()->findOrFail($id)->update(['status' => 'voided', 'voided_by_user_id' => $this->owner->id,
            'void_reason' => $body['reason'], 'voided_at' => now()]);
        BusinessAuditLog::create(['store_id' => $this->store->id, 'user_id' => $this->owner->id,
            'action' => 'order.voided', 'target_type' => 'order', 'target_id' => $id,
            'reconciled_ticket' => TicketRecovery::key('void', $this->owner->id, 'device-a'),
            'metadata' => ['registerId' => null, 'subjectId' => $id, 'cashSessionId' => $this->id, 'result' => 'posted'] + self::PROOF]);
        $request = [
            'approverUserId' => $this->owner->id, 'pin' => '1234', 'verified' => true,
            'reason' => 'Matched the old posting', 'returnedCashCents' => 300,
            'operation' => ['path' => "orders/$id/void", 'idempotencyKey' => 'device-a', 'body' => $body],
        ];
        $this->postJson(self::API.'staff/settlements', $request)->assertOk()->assertJsonPath('data.id', $id);
        $this->postJson(self::API.'staff/settlements', $request)->assertOk();
        $this->assertDatabaseCount('card_return_claims', 0);
        $this->assertSame(1, BusinessAuditLog::where('action', 'settlement.recorded')->count());
        $this->assertDatabaseMissing('cash_drawer_events', ['type' => 'void']);
    }

    private function legacyWeighedReturn(bool $tracked = true): array
    {
        $product = $this->store->products()->sole();
        $product->update(['unit' => 'kg', 'price' => 8, 'track_stock' => $tracked, 'stock_qty' => $tracked ? 4 : 0]);
        $sale = $this->postJson(self::API.'orders', [
            'cashSessionId' => $this->id, 'items' => [['productId' => $product->id, 'quantity' => .375]],
            'payments' => [['method' => 'card', 'amount' => 3, 'terminalConfirmed' => true]],
        ], ['Idempotency-Key' => 'weighed'])->assertCreated()->json('data');
        $order = $this->store->orders()->findOrFail($sale['id']);
        $order->items()->update(['stock_tracked' => null, 'unit' => null]);
        $body = [
            'originalOrderId' => $order->id, 'cashSessionId' => $this->id, 'expectedRegisterId' => null,
            'mode' => 'refund', 'refundMethod' => 'original', 'reasonCode' => 'wrong_item',
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => .125, 'disposition' => 'restock']],
        ];
        if ($tracked) {
            $this->assertDatabaseHas('stock_movements', ['reference_id' => $order->id, 'product_id' => $product->id, 'reason' => 'sale', 'delta' => -.375]);
        }

        return [$order, $product->refresh(), $body];
    }

    public function test_legacy_piece_restock_fails_before_payout_but_an_explicit_non_restock_posts_once(): void
    {
        [$order, $product, $body] = $this->legacyWeighedReturn();
        $product->update(['unit' => 'piece']);
        $path = self::API.'orders/refunds';
        $this->postJson($path.'/quote', $body)->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['restock']]])->assertJsonMissingPath('data');
        $body['lines'][0]['disposition'] = 'no_restock';
        $body = $this->quotedRefund($body);
        $this->postJson(self::API."orders/$order->id/card-return", ['kind' => 'refund', 'body' => $body], self::KEY)
            ->assertCreated()->assertJsonPath('data.cardCents', 100);
        $id = $this->postJson($path, $body + self::PROOF, self::KEY)->assertCreated()
            ->assertJsonPath('data.total', -1)->assertJsonPath('data.items.0.returnDisposition', 'no_restock')->json('data.id');
        $this->postJson($path, $body + self::PROOF, self::KEY)->assertOk()->assertJsonPath('data.id', $id);
        $this->assertSame(3.625, $product->refresh()->stock_qty);
        $this->assertDatabaseMissing('stock_movements', ['reason' => 'return']);
        $this->assertDatabaseCount('orders', 2);
        $this->getJson(self::PENDING)->assertOk()->assertJsonCount(0, 'data');
    }

    public function test_a_valid_legacy_quote_cannot_reserve_after_the_restock_becomes_impossible(): void
    {
        [$order, $product, $body] = $this->legacyWeighedReturn();
        $reserve = ['kind' => 'refund', 'body' => $this->quotedRefund($body)];
        $product->update(['unit' => 'piece']);
        $this->postJson(self::API."orders/$order->id/card-return", $reserve, self::KEY)->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['restock']]])->assertJsonMissingPath('data');
        $this->assertDatabaseCount('card_return_claims', 0);
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'card_return.reserved']);
        $this->assertSame('completed', $order->refresh()->status);
        $this->assertDatabaseCount('stock_movements', 1);
    }

    public function test_full_void_checks_legacy_stock_on_preview_and_locked_reservation(): void
    {
        [$order, $product] = $this->legacyWeighedReturn();
        $path = self::API."orders/$order->id";
        $this->getJson($path.'?forVoid=1')->assertOk();
        $product->update(['unit' => 'piece']);
        $this->getJson($path)->assertOk();
        $this->getJson($path.'?forVoid=1')->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['restock']]]);
        $void = ['kind' => 'void', 'body' => ['reason' => 'Duplicate', 'expectedRegisterId' => null]];
        $this->postJson($path.'/card-return', $void, self::KEY)->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['restock']]])->assertJsonMissingPath('data');
        $this->assertDatabaseCount('card_return_claims', 0);
        $this->assertDatabaseCount('stock_movements', 1);
        $this->assertSame('completed', $order->refresh()->status);
    }

    public function test_an_explicit_untracked_snapshot_wins_even_with_a_sale_movement_for_the_product(): void
    {
        [$order, $product, $body] = $this->legacyWeighedReturn();
        $order->items()->update(['stock_tracked' => false]);
        $product->update(['unit' => 'piece']);
        $this->postJson(self::API.'orders/refunds/quote', $body)->assertOk()->assertJsonPath('data.amountCents', 100);
        $path = self::API."orders/$order->id";
        $void = ['reason' => 'Duplicate', 'expectedRegisterId' => null];
        $this->getJson($path.'?forVoid=1')->assertOk();
        $this->postJson($path.'/card-return', ['kind' => 'void', 'body' => $void], self::KEY)->assertCreated();
        $this->postJson($path.'/void', $void + self::PROOF, self::KEY)->assertOk()->assertJsonPath('data.status', 'voided');
        $this->assertDatabaseCount('stock_movements', 1);
        $this->assertSame(3.625, $product->refresh()->stock_qty);
    }

    public function test_another_receipts_sale_movement_does_not_turn_an_untracked_legacy_line_into_a_restock(): void
    {
        [$order, $product, $body] = $this->legacyWeighedReturn(tracked: false);
        $product->update(['track_stock' => true, 'stock_qty' => 4]);
        $this->postJson(self::API.'orders', [
            'cashSessionId' => $this->id, 'items' => [['productId' => $product->id, 'quantity' => 1]],
            'payments' => [['method' => 'card', 'amount' => 8, 'terminalConfirmed' => true]],
        ], ['Idempotency-Key' => 'other-sale'])->assertCreated();
        $product->update(['unit' => 'piece']);
        $body = $this->quotedRefund($body);
        $this->postJson(self::API."orders/$order->id/card-return", ['kind' => 'refund', 'body' => $body], self::KEY)->assertCreated();
        $this->postJson(self::API.'orders/refunds', $body + self::PROOF, self::KEY)->assertCreated();
        $this->assertDatabaseMissing('stock_movements', ['reason' => 'return']);
        $this->assertSame(3.0, $product->refresh()->stock_qty);
    }

    public function test_a_tracked_line_without_a_local_product_cannot_reserve_stock_from_another_store(): void
    {
        [$order, , $body] = $this->legacyWeighedReturn();
        $reserve = ['kind' => 'refund', 'body' => $this->quotedRefund($body)];
        $branch = $this->store->tenant->stores()->create(['name' => 'Other', 'currency' => 'ILS']);
        $other = $branch->products()->create(['name' => 'Coffee', 'price' => 8, 'unit' => 'kg', 'track_stock' => true, 'stock_qty' => 2]);
        $order->items()->update(['product_id' => $other->id, 'stock_tracked' => true]);
        $this->postJson(self::API.'orders/refunds/quote', $body)->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['restock']]]);
        $this->postJson(self::API."orders/$order->id/card-return", $reserve, self::KEY)->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['restock']]]);
        $this->assertDatabaseCount('card_return_claims', 0);
        $this->assertSame(2.0, $other->refresh()->stock_qty);
    }

    public function test_replaying_an_older_claim_rechecks_stock_and_preserves_the_claim_for_review(): void
    {
        [$order, $product, $body] = $this->legacyWeighedReturn();
        $path = self::API."orders/$order->id/card-return";
        $reserve = ['kind' => 'refund', 'body' => $this->quotedRefund($body)];
        $claim = $this->postJson($path, $reserve, self::KEY)->assertCreated()->json('data.id');
        // Simulate a claim admitted by an older release against incompatible inventory.
        $product->update(['unit' => 'piece']);
        $this->postJson($path, $reserve, self::KEY)->assertUnprocessable()->assertJsonMissingPath('data');
        $this->assertDatabaseHas('card_return_claims', ['id' => $claim, 'active' => true, 'document_id' => null]);
        $this->assertDatabaseCount('stock_movements', 1);
        $product->update(['unit' => 'kg']);
        $product->delete();
        $this->postJson($path, $reserve, self::KEY)->assertOk()->assertJsonPath('data.id', $claim)->assertJsonPath('data.replayed', true);
        $refund = self::API.'orders/refunds';
        $id = $this->postJson($refund, $reserve['body'] + self::PROOF, self::KEY)->assertCreated()->json('data.id');
        $this->postJson($refund, $reserve['body'] + self::PROOF, self::KEY)->assertOk()->assertJsonPath('data.id', $id);
        $this->assertSoftDeleted($product);
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 3.75]);
        $this->assertDatabaseCount('stock_movements', 2);
    }

    public function test_restock_checks_snapshotted_unit_even_when_both_units_allow_fractions(): void
    {
        [$order, $product, $body] = $this->legacyWeighedReturn();
        $order->items()->update(['stock_tracked' => true, 'unit' => 'kg']);
        $product->update(['unit' => 'liter']);
        $this->postJson(self::API.'orders/refunds/quote', $body)->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['restock']]]);
        $this->getJson(self::API."orders/$order->id?forVoid=1")->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['restock']]]);
    }

    public function test_repeated_product_lines_share_one_stock_limit_and_only_restocked_lines_consume_it(): void
    {
        $item = $this->sale['items'][0];
        $sale = $this->postJson(self::API.'orders', [
            'cashSessionId' => $this->id, 'items' => [$item, $item],
            'payments' => [['method' => 'card', 'amount' => 20, 'terminalConfirmed' => true]],
        ], ['Idempotency-Key' => 'two-lines'])->assertCreated()->json('data');
        $id = $sale['id'];
        $body = $this->refund($sale);
        $body['lines'][] = ['orderItemId' => $sale['items'][1]['id'], 'quantity' => 1, 'disposition' => 'restock'];
        $quoted = $this->quotedRefund($body);
        $product = $this->store->products()->sole();
        $product->update(['stock_qty' => 999999998]);
        $path = self::API."orders/$id/card-return";
        $this->postJson(self::API.'orders/refunds/quote', $body)->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['restock']]]);
        $this->getJson(self::API."orders/$id?forVoid=1")->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['restock']]]);
        $this->postJson($path, ['kind' => 'refund', 'body' => $quoted], self::KEY)->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['restock']]]);
        $this->assertDatabaseCount('card_return_claims', 0);
        $body['lines'][1]['disposition'] = 'damaged';
        $body = $this->quotedRefund($body);
        $this->postJson($path, ['kind' => 'refund', 'body' => $body], self::KEY)->assertCreated();
        $refund = self::API.'orders/refunds';
        $posted = $this->postJson($refund, $body + self::PROOF, self::KEY)->assertCreated()->json('data.id');
        $this->postJson($refund, $body + self::PROOF, self::KEY)->assertOk()->assertJsonPath('data.id', $posted);
        $this->assertSame(999999999.0, $product->refresh()->stock_qty);
        $this->assertDatabaseCount('stock_movements', 3);
    }

    public function test_another_reservation_or_stock_adjustment_cannot_take_space_needed_for_a_pending_void(): void
    {
        $first = $this->split()['id'];
        $second = $this->postJson(self::API.'orders', ['payments' => [
            ['method' => 'card', 'amount' => 10, 'terminalConfirmed' => true],
        ]] + $this->sale, ['Idempotency-Key' => 'second-sale'])->assertCreated()->json('data');
        $product = $this->store->products()->sole();
        $product->update(['stock_qty' => 999999998]);
        $other = ['kind' => 'refund', 'body' => $this->refund($second)];
        $void = ['reason' => 'Duplicate', 'expectedRegisterId' => null];
        $this->postJson(self::API."orders/$first/card-return", ['kind' => 'void', 'body' => $void], self::KEY)->assertCreated();
        $this->postJson(self::API.'orders/'.$second['id'].'/card-return', $other, ['Idempotency-Key' => 'device-b'])
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['restock']]]);
        $this->postJson(self::API."products/$product->id/stock-movements", ['reason' => 'restock', 'delta' => 1],
            ['Idempotency-Key' => 'stock'])->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['cardReturn']]]);
        $this->assertDatabaseCount('card_return_claims', 1);
        $this->assertSame(999999998.0, $product->refresh()->stock_qty);
        $this->postJson(self::API."orders/$first/void", $void + self::PROOF, self::KEY)->assertOk();
        $this->postJson(self::API."orders/$first/void", $void + self::PROOF, self::KEY)->assertOk();
        $this->assertSame(999999999.0, $product->refresh()->stock_qty);
        $this->assertDatabaseCount('stock_movements', 3);
    }
}
