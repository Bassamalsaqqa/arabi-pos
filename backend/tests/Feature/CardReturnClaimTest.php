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
        $this->assertDatabaseHas('approval_grants', ['used_at' => null]);
        $this->postJson(self::API.$path, $body + self::PROOF, self::KEY)->assertUnprocessable();
        $this->postJson(self::API.$path, $body + self::PROOF, $headers)->assertOk();
        $this->postJson(self::API.$path, $body + self::PROOF, self::KEY)->assertOk();
        $this->assertSame(1, BusinessAuditLog::where('action', 'approval.used')->count());
        $this->assertDatabaseHas('card_return_claims', ['id' => $claim, 'active' => null, 'document_id' => $id]);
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
}
