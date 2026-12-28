<?php

namespace Tests\Feature;

use App\Models\BusinessAuditLog;
use App\Models\PlatformSubscription;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use App\Support\OwnerSettlement;
use App\Support\PlatformBillingService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

final class OwnerSettlementTest extends TestCase
{
    use RefreshDatabase;

    private Store $store;

    private User $owner;

    private User $cashier;

    private PlatformSubscription $sub;

    private string $id;

    private array $sale;

    private string $ownerToken;

    private string $cashierToken;

    private const SETTLE = self::API.'staff/settlements';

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
            $this->store->users()->attach($this->$role, ['role' => $role, 'pin' => $role === 'owner' ? null : Hash::make('4321')]);
        }
        $category = $this->store->categories()->create(['name' => 'Food', 'active' => true]);
        $product = $this->store->products()->create(['category_id' => $category->id, 'name' => 'Coffee',
            'active' => true, 'price' => 10, 'cost' => 3, 'stock_qty' => 4, 'track_stock' => true]);
        $this->ownerToken = $this->signIn()['token'];
        $this->id = $this->postJson(self::API.'cash-sessions', ['openingFloat' => 0], ['Idempotency-Key' => 'drawer'])->assertCreated()->json('data.id');
        $this->sale = ['cashSessionId' => $this->id, 'items' => [['productId' => $product->id, 'quantity' => 1]],
            'payments' => [['method' => 'cash', 'amount' => 10, 'tenderedAmount' => 10]]];
    }

    private function signIn(string $role = 'owner'): array
    {
        Auth::forgetGuards();
        $this->flushHeaders();
        $data = $this->postJson(self::API.'auth/login', ['companyCode' => 'nablus', 'username' => $role, 'password' => 'example-test'])
            ->assertOk()->json('data');
        $this->withToken($data['token']);

        return $data;
    }

    private function pause(): void
    {
        $this->sub->update(['status' => 'suspended', 'billing_status' => 'paused']);
    }

    private function asToken(string $token): void
    {
        Auth::forgetGuards();
        $this->flushHeaders()->withToken($token);
    }

    private function block(bool $collection = false): array
    {
        $register = $this->store->registers()->create(['name' => 'Front', 'code' => 'R1', 'active' => true]);
        $this->cashierToken = $this->signIn('cashier')['token'];
        $this->postJson(self::API.'registers/select', ['registerId' => $register->id])->assertOk();
        $body = $this->sale;
        $path = 'orders';
        if ($collection) {
            $customer = $this->store->customers()->create(['name' => 'Buyer', 'active' => true, 'total_debt' => 30]);
            $body = ['method' => 'cash', 'amount' => 10, 'cashSessionId' => $this->id];
            $path = "customers/{$customer->id}/payments";
        }
        $body['expectedRegisterId'] = $register->id;
        $this->pause();
        $this->postJson(self::API.$path, $body, ['Idempotency-Key' => 'before-pause'])
            ->assertConflict()->assertJsonPath('error.code', 'subscription_restricted');

        return ['path' => $path, 'body' => $body, 'idempotencyKey' => 'before-pause'];
    }

    private function requestReview(array $operation): array
    {
        $response = $this->postJson(self::SETTLE.'/review', compact('operation'))->assertOk();
        $this->assertEqualsCanonicalizing(['reference', 'reviewId'], array_keys($response->json('data')));

        return $response->json('data');
    }

    private function confirm(array $review, string $password = 'example-test'): TestResponse
    {
        return $this->postJson(self::SETTLE.'/confirm', $review + [
            'password' => $password, 'reason' => 'Counted the received cash', 'verified' => true,
        ]);
    }

    private function approved(array $operation): array
    {
        $review = $this->requestReview($operation);
        $this->asToken($this->ownerToken);
        $this->postJson(self::SETTLE.'/lookup', ['reference' => $review['reference']])->assertOk()
            ->assertJsonPath('data.reviewId', $review['reviewId'])->assertJsonPath('data.cashier', 'cashier')
            ->assertJsonPath('data.register', 'Front')->assertJsonPath('data.payments.0.amount', 10)
            ->assertJsonPath('data.customer', $operation['path'] === 'orders' ? null : 'Buyer');
        $this->confirm($review)->assertOk()->assertExactJson(['data' => ['confirmed' => true]]);
        $this->asToken($this->cashierToken);

        return ['operation' => $operation, 'review' => $review];
    }

    public function test_owner_verifies_only_the_interrupted_cashier_sale_and_retries_cannot_double_post(): void
    {
        $operation = $this->block();
        $this->getJson(self::API.'staff/pin-users')->assertOk()->assertJsonCount(1, 'data')->assertJsonPath('data.0.role', 'cashier');
        $decision = $this->approved($operation);
        $response = $this->postJson(self::SETTLE, $decision)->assertCreated()->assertJsonPath('data.total', 10)
            ->assertJsonPath('data.cashierId', $this->cashier->id);
        $id = $response->json('data.id');
        $this->assertDatabaseHas('orders', ['id' => $id, 'cashier_id' => $this->cashier->id, 'idempotency_key' => 'before-pause']);
        $this->retryAndCheck($decision, $id, 'sale');
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('stock_movements', 1);
        $this->assertSame(3.0, (float) $this->store->products()->sole()->stock_qty);
    }

    public function test_owner_verifies_one_collection_for_the_original_customer_even_if_renewed_during_review(): void
    {
        $operation = $this->block(true);
        $decision = $this->approved($operation);
        $other = $this->store->customers()->create(['name' => 'Other', 'active' => true, 'total_debt' => 30]);
        $changed = ['path' => "customers/{$other->id}/payments"] + $operation;
        $this->postJson(self::SETTLE, ['operation' => $changed] + $decision)->assertUnprocessable();
        $this->sub->update(['status' => 'trialing', 'billing_status' => 'ok']);
        $id = $this->postJson(self::SETTLE, $decision)->assertCreated()
            ->assertJsonPath('data.createdByUserId', $this->cashier->id)->assertJsonPath('data.balanceAfter', 20)->json('data.id');
        $this->retryAndCheck($decision, $id, 'collection');
        $this->assertSame(30.0, (float) $other->fresh()->total_debt);
        $this->assertDatabaseCount('customer_debt_movements', 1);
        $this->assertDatabaseCount('stock_movements', 0);
    }

    #[TestWith([true])]
    #[TestWith([false])]
    public function test_late_approved_review_replays_the_ordinary_receipt_after_renewal_without_claiming_it(bool $collection): void
    {
        $operation = $this->block($collection);
        $decision = $this->approved($operation);
        $this->sub->update(['status' => 'trialing', 'billing_status' => 'ok']);
        $path = self::API.$operation['path'];
        $headers = ['Idempotency-Key' => $operation['idempotencyKey']];
        $id = $this->postJson($path, $operation['body'], $headers)->assertCreated()->json('data.id');
        $auditCount = BusinessAuditLog::count();

        $this->travel(75)->seconds();
        $receipt = $this->postJson(self::SETTLE, $decision)->assertOk()->assertJsonPath('data.id', $id)
            ->assertJsonPath($collection ? 'data.balanceAfter' : 'data.total', $collection ? 20 : 10)
            ->assertJsonPath($collection ? 'data.createdByUserId' : 'data.cashierId', $this->cashier->id)->json();
        // A lost reply must be safe to retry with the same review until its original expiry.
        $this->postJson(self::SETTLE, $decision)->assertOk()->assertExactJson($receipt);
        $changed = $decision;
        $changed['operation']['body']['note'] = 'Changed';
        $this->postJson(self::SETTLE, $changed)->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');
        $this->travel(60)->seconds();
        $this->postJson(self::SETTLE, $decision)->assertUnprocessable()->assertJsonValidationErrors('review', 'error.fields');
        $this->postJson($path, $operation['body'], $headers)->assertOk()->assertExactJson($receipt);

        $this->assertDatabaseCount('business_audit_logs', $auditCount);
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'settlement.recorded']);
        $this->assertDatabaseCount('cash_drawer_events', 2);
        $this->assertDatabaseHas('cash_drawer_events', ['cash_session_id' => $this->id, 'amount' => 10,
            'type' => $collection ? 'collection' : 'sale', 'register_id' => $operation['body']['expectedRegisterId'],
            'created_by_user_id' => $this->cashier->id]);
        $this->assertDatabaseCount('orders', $collection ? 0 : 1);
        $this->assertDatabaseCount('stock_movements', $collection ? 0 : 1);
        $this->assertDatabaseCount('customer_debt_movements', $collection ? 1 : 0);
        if ($collection) {
            $this->assertSame(20.0, (float) $this->store->customers()->sole()->total_debt);
        } else {
            $this->assertSame(3.0, (float) $this->store->products()->sole()->stock_qty);
        }
    }

    #[TestWith([false])]
    #[TestWith([true])]
    public function test_renewal_cannot_replace_a_frozen_collection_or_clear_its_drawer_hold(bool $supervised): void
    {
        $operation = $this->block(true);
        $this->approved($operation);
        $this->sub->update(['status' => 'trialing', 'billing_status' => 'ok']);
        $this->store->users()->updateExistingPivot($this->owner->id, ['pin' => Hash::make('4231')]);
        $headers = ['Idempotency-Key' => $operation['idempotencyKey']];
        $path = self::API.$operation['path'];
        $post = fn (array $body) => $supervised
            ? $this->postJson(self::SETTLE, ['operation' => ['body' => $body] + $operation,
                'approverUserId' => $this->owner->id, 'pin' => '4231', 'verified' => true, 'reason' => 'Recounted cash'])
            : $this->postJson($path, $body, $headers);

        $post(['amount' => 1] + $operation['body'])->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');
        $this->assertTrue(OwnerSettlement::pending($this->store, $this->id));
        $this->assertDatabaseCount('customer_debt_movements', 0);
        $this->assertDatabaseCount('cash_drawer_events', 1);
        $this->assertSame(30.0, (float) $this->store->customers()->sole()->total_debt);
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'settlement.recorded']);

        $receipt = $post($operation['body'])->assertCreated()->assertJsonPath('data.balanceAfter', 20)->json();
        $post($operation['body'])->assertOk()->assertExactJson($receipt);
        $this->postJson($path, $operation['body'], $headers)->assertOk()->assertExactJson($receipt);
        $this->assertFalse(OwnerSettlement::pending($this->store, $this->id));
        $this->assertDatabaseCount('customer_debt_movements', 1);
        $this->assertDatabaseCount('cash_drawer_events', 2);
        $this->assertDatabaseHas('cash_drawer_events', ['amount' => 10, 'type' => 'collection', 'cash_session_id' => $this->id]);
        $this->assertSame(20.0, (float) $this->store->customers()->sole()->total_debt);
        $this->assertSame((int) $supervised, BusinessAuditLog::where('action', 'settlement.recorded')->count());
    }

    public function test_ordinary_collection_wins_before_pin_settlement_without_a_false_supervisor_audit(): void
    {
        $operation = $this->block(true);
        $this->approved($operation);
        $this->sub->update(['status' => 'trialing', 'billing_status' => 'ok']);
        $receipt = $this->postJson(self::API.$operation['path'], $operation['body'], ['Idempotency-Key' => $operation['idempotencyKey']])
            ->assertCreated()->assertJsonPath('data.balanceAfter', 20)->json();
        $this->store->users()->updateExistingPivot($this->owner->id, ['pin' => Hash::make('4231')]);
        $payment = ['operation' => $operation, 'approverUserId' => $this->owner->id,
            'pin' => '4231', 'verified' => true, 'reason' => 'Recounted cash'];
        $this->postJson(self::SETTLE, $payment)->assertOk()->assertExactJson($receipt);
        $this->postJson(self::SETTLE, $payment)->assertOk()->assertExactJson($receipt);
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'settlement.recorded']);
        $this->assertDatabaseCount('customer_debt_movements', 1);
        $this->assertDatabaseCount('cash_drawer_events', 2);
        $this->assertSame(20.0, (float) $this->store->customers()->sole()->total_debt);
    }

    public function test_an_approved_review_cannot_recover_a_different_ordinary_collection_with_the_same_key(): void
    {
        $operation = $this->block(true);
        $decision = $this->approved($operation);
        $this->sub->update(['status' => 'trialing', 'billing_status' => 'ok']);
        // Simulate a conflicting receipt saved before ordinary posts checked the frozen fingerprint.
        $this->postJson(self::API.$operation['path'], ['amount' => 7] + $operation['body'], ['Idempotency-Key' => 'legacy'])
            ->assertCreated()->assertJsonPath('data.balanceAfter', 23);
        $this->store->customers()->sole()->debtMovements()->sole()->update(['idempotency_key' => $operation['idempotencyKey']]);

        $this->postJson(self::SETTLE, $decision)->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'settlement.recorded']);
        $this->assertDatabaseCount('customer_debt_movements', 1);
        $this->assertDatabaseCount('cash_drawer_events', 2);
        $this->assertSame(23.0, (float) $this->store->customers()->sole()->total_debt);
    }

    public function test_an_ordinary_receipt_does_not_replace_live_review_or_session_checks(): void
    {
        $operation = $this->block();
        $pending = $this->requestReview($operation);
        $decision = $this->approved($operation);
        $this->sub->update(['status' => 'trialing', 'billing_status' => 'ok']);
        $this->postJson(self::API.'orders', $operation['body'], ['Idempotency-Key' => $operation['idempotencyKey']])->assertCreated();
        $this->postJson(self::SETTLE, ['review' => $pending] + $decision)->assertUnprocessable()
            ->assertJsonValidationErrors('pending', 'error.fields');

        $this->asToken($this->cashier->createToken('other-device', ['pos.sell', 'store:'.$this->store->id])->plainTextToken);
        $this->postJson(self::API.'registers/select', ['registerId' => $operation['body']['expectedRegisterId']])->assertOk();
        $this->postJson(self::SETTLE, $decision)->assertUnprocessable()->assertJsonValidationErrors('review', 'error.fields');
        $this->asToken($this->ownerToken);
        $this->postJson(self::API.'auth/logout')->assertNoContent();
        $this->asToken($this->cashierToken);
        $this->postJson(self::SETTLE, $decision)->assertUnprocessable()->assertJsonValidationErrors('review', 'error.fields');
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'settlement.recorded']);
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('cash_drawer_events', 2);
    }

    private function retryAndCheck(array $decision, string $id, string $kind): void
    {
        $op = $decision['operation'];
        $path = self::API.$op['path'];
        $headers = ['Idempotency-Key' => $op['idempotencyKey']];
        $this->postJson(self::SETTLE, $decision)->assertOk()->assertJsonPath('data.id', $id);
        $this->postJson($path, $op['body'], $headers)->assertOk()->assertJsonPath('data.id', $id);
        $this->asToken($this->ownerToken);
        $this->postJson(self::SETTLE.'/lookup', $decision['review'])->assertUnprocessable();
        $this->asToken($this->cashierToken);
        $this->sub->update(['status' => 'trialing', 'billing_status' => 'ok']);
        $this->travel(15)->minutes();
        $this->postJson(self::SETTLE, $decision)->assertOk()->assertJsonPath('data.id', $id);
        $this->postJson($path, $op['body'], $headers)->assertOk()->assertJsonPath('data.id', $id);
        $this->postJson($path, ['note' => 'Changed'] + $op['body'], $headers)->assertUnprocessable();
        $this->assertDatabaseHas('cash_drawer_events', ['cash_session_id' => $this->id, 'amount' => 10,
            'type' => $kind, 'register_id' => $op['body']['expectedRegisterId'], 'created_by_user_id' => $this->cashier->id]);
        $this->assertDatabaseCount('cash_drawer_events', 2); // opening float + exactly one receipt
        $log = BusinessAuditLog::where('action', 'settlement.recorded')->sole();
        $this->assertSame($this->cashier->id, $log->user_id);
        $this->assertSame($this->owner->id, $log->metadata['approvedByUserId']);
        $this->assertSame($op['body']['expectedRegisterId'], $log->metadata['registerId']);
        $this->assertSame('Counted the received cash', $log->metadata['reason']);
        $this->assertSame($id, $log->target_id);
        $this->assertStringNotContainsString($decision['review']['reviewId'], json_encode($log->metadata));
        $this->assertDatabaseCount('approval_grants', 0);
        $this->assertDatabaseCount('personal_access_tokens', 2);
        $this->assertStringNotContainsString('example-test', json_encode(BusinessAuditLog::all()));
    }

    public function test_the_frozen_local_sale_can_be_presented_before_the_first_post_but_never_replaced(): void
    {
        $this->cashierToken = $this->signIn('cashier')['token'];
        $operation = ['path' => 'orders', 'idempotencyKey' => 'terminal.saved', 'body' => ['expectedRegisterId' => null] + $this->sale];
        $this->postJson(self::SETTLE.'/review', compact('operation'))->assertForbidden();
        $this->pause();
        $review = $this->requestReview($operation);
        $changed = $operation;
        $changed['body']['items'][0]['quantity'] = 2;
        $this->postJson(self::SETTLE.'/review', ['operation' => $changed])->assertUnprocessable();
        $this->asToken($this->ownerToken);
        $this->postJson(self::SETTLE.'/lookup', $review)->assertOk()->assertJsonPath('data.items.0.name', 'Coffee');
        $this->confirm($review)->assertOk();
        $this->asToken($this->cashierToken);
        $this->postJson(self::SETTLE, ['operation' => $changed, 'review' => $review])->assertUnprocessable();
        $this->postJson(self::SETTLE, compact('operation', 'review'))->assertCreated()->assertJsonPath('data.cashierId', $this->cashier->id);
        $this->assertDatabaseCount('orders', 1);
    }

    public function test_an_inactive_register_or_a_closed_drawer_blocks_an_already_confirmed_payment(): void
    {
        $decision = $this->approved($this->block());
        $register = $this->store->registers()->sole();
        $register->update(['active' => false]);
        $this->postJson(self::SETTLE, $decision)->assertUnprocessable();
        $register->update(['active' => true]);
        $this->store->cashSessions()->whereKey($this->id)->update(['status' => 'closed', 'open_key' => null]);
        $this->postJson(self::SETTLE, $decision)->assertUnprocessable();
        $this->assertDatabaseCount('orders', 0);
        $this->assertDatabaseCount('stock_movements', 0);
        $this->assertDatabaseCount('cash_drawer_events', 1);
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'settlement.recorded']);
    }

    public function test_a_spent_review_cannot_cover_a_different_pending_key_or_a_second_owner_decision(): void
    {
        $operation = $this->block();
        $decision = $this->approved($operation);
        $this->postJson(self::SETTLE, $decision)->assertCreated();
        $this->asToken($this->ownerToken);
        $this->confirm($decision['review'])->assertUnprocessable();
        $this->asToken($this->cashierToken);
        $this->postJson(self::API.'orders', $operation['body'], ['Idempotency-Key' => 'second'])->assertConflict();
        $decision['operation']['idempotencyKey'] = 'second';
        $this->postJson(self::SETTLE, $decision)->assertUnprocessable();
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('stock_movements', 1);
        $this->assertSame(1, BusinessAuditLog::where('action', 'settlement.recorded')->count());
    }

    public function test_received_sale_blocks_a_stale_close_until_the_cashier_posts_and_the_owner_recounts(): void
    {
        $drawer = self::API."cash-sessions/{$this->id}";
        $operation = $this->block();
        $this->asToken($this->ownerToken);
        $this->postJson(self::API.'registers/select', ['registerId' => $operation['body']['expectedRegisterId']])->assertOk();
        $count = ['review' => $this->drawerReview($this->id), 'closingAmount' => 0];

        $this->asToken($this->cashierToken);
        $before = $this->getJson($drawer.'/stats')->assertOk()->json();
        $review = $this->requestReview($operation);
        $this->getJson($drawer.'/stats')->assertOk()->assertExactJson($before);
        $this->postJson($drawer.'/close', $count)->assertUnprocessable()->assertJsonValidationErrors('paymentReview', 'error.fields');

        $this->asToken($this->ownerToken);
        $this->getJson($drawer.'/stats')->assertOk()->assertJsonPath('data.ownerReviewPending', true);
        $this->postJson($drawer.'/close', $count)->assertUnprocessable()->assertJsonValidationErrors('paymentReview', 'error.fields');
        $this->confirm($review)->assertOk();
        $this->postJson($drawer.'/close', $count)->assertUnprocessable()->assertJsonValidationErrors('paymentReview', 'error.fields');
        $this->assertDatabaseHas('cash_sessions', ['id' => $this->id, 'status' => 'open', 'closing_snapshot' => null]);
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'cash_session.closed']);

        $this->asToken($this->cashierToken);
        $this->postJson(self::SETTLE, compact('operation', 'review'))->assertCreated();
        $this->asToken($this->ownerToken);
        $this->postJson($drawer.'/close', $count)->assertUnprocessable()->assertJsonValidationErrors('review', 'error.fields');
        $fresh = $this->getJson($drawer.'/stats')->assertOk()->assertJsonMissingPath('data.ownerReviewPending')
            ->assertJsonPath('data.expectedCash', 10)->json('data.review');
        $count = ['review' => $fresh, 'closingAmount' => 10];
        $closed = $this->postJson($drawer.'/close', $count)->assertOk()->assertJsonPath('data.difference', 0)->json();
        $this->postJson($drawer.'/close', $count)->assertOk()->assertExactJson($closed);
        $this->assertSame(1, BusinessAuditLog::where('action', 'cash_session.closed')->count());
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('cash_drawer_events', 2);
    }

    #[TestWith([false, false])]
    #[TestWith([true, false])]
    #[TestWith([false, true])]
    #[TestWith([true, true])]
    public function test_pin_setup_after_renewal_keeps_the_drawer_hold_until_resolution_or_expiry(bool $collection, bool $expires): void
    {
        $this->freezeTime();
        $operation = $this->block($collection);
        $decision = $this->approved($operation);
        $this->sub->update(['status' => 'trialing', 'billing_status' => 'ok']);
        $this->store->users()->updateExistingPivot($this->owner->id, ['pin' => Hash::make('4231')]);
        $this->postJson(self::SETTLE, $decision)->assertUnprocessable()->assertJsonValidationErrors('review', 'error.fields');

        $this->asToken($this->ownerToken);
        $this->postJson(self::API.'registers/select', ['registerId' => $operation['body']['expectedRegisterId']])->assertOk();
        $drawer = self::API."cash-sessions/{$this->id}";
        $count = ['review' => $this->drawerReview($this->id), 'closingAmount' => 0];
        $this->travel(119)->seconds();
        $this->postJson($drawer.'/close', $count)->assertUnprocessable()->assertJsonValidationErrors('paymentReview', 'error.fields');
        $this->assertDatabaseHas('cash_sessions', ['id' => $this->id, 'status' => 'open', 'closing_snapshot' => null]);
        if ($expires) {
            $this->travel(2)->seconds();
        } else {
            $this->asToken($this->cashierToken);
            $this->postJson(self::SETTLE, ['operation' => $operation, 'approverUserId' => $this->owner->id,
                'verified' => true, 'pin' => '4231', 'reason' => 'Recounted cash'])->assertCreated();
            $this->asToken($this->ownerToken);
            $this->postJson($drawer.'/close', $count)->assertUnprocessable()->assertJsonValidationErrors('review', 'error.fields');
            $count = ['review' => $this->drawerReview($this->id), 'closingAmount' => 10];
        }
        $this->postJson($drawer.'/close', $count)->assertOk()->assertJsonPath('data.difference', 0);
        $this->assertDatabaseCount('cash_drawer_events', $expires ? 1 : 2);
        $this->assertDatabaseCount('orders', ! $expires && ! $collection ? 1 : 0);
        $this->assertDatabaseCount('customer_debt_movements', ! $expires && $collection ? 1 : 0);
    }

    public function test_resolving_one_of_two_payments_does_not_release_the_other_review(): void
    {
        $operation = $this->block();
        $other = ['idempotencyKey' => 'second.saved'] + $operation;
        $this->requestReview($other);
        $decision = $this->approved($operation);
        $this->postJson(self::SETTLE, $decision)->assertCreated();

        $this->asToken($this->ownerToken);
        $register = $operation['body']['expectedRegisterId'];
        $this->postJson(self::API.'registers/select', ['registerId' => $register])->assertOk();
        $drawer = self::API."cash-sessions/{$this->id}";
        $count = ['review' => $this->drawerReview($this->id), 'closingAmount' => 10];
        $this->postJson($drawer.'/close', $count)->assertUnprocessable()->assertJsonValidationErrors('paymentReview', 'error.fields');

        $identity = ['kind' => 'sale', 'key' => $other['idempotencyKey'], 'cashierId' => $this->cashier->id,
            'registerId' => $register, 'cashSessionId' => $this->id];
        $recover = self::API.'cash-sessions/recoveries';
        $proof = $this->postJson($recover.'/inspect', $identity)->assertOk()->assertJsonPath('data.status', 'unposted')->json('data.review');
        $this->postJson($recover, $identity + [
            'review' => $proof, 'status' => 'unposted', 'verified' => true, 'reason' => 'Checked and returned the second payment',
            'observed' => [['method' => 'cash', 'amount' => 10]],
        ], ['Idempotency-Key' => 'verified-return'])->assertOk();
        $this->getJson($drawer.'/stats')->assertOk()->assertJsonMissingPath('data.ownerReviewPending');
        $this->postJson($drawer.'/close', $count)->assertOk()->assertJsonPath('data.difference', 0);
        $this->assertDatabaseCount('orders', 1);
    }

    #[TestWith([false, 600])]
    #[TestWith([true, 120])]
    public function test_unavailable_cashier_cannot_block_close_past_the_review_deadline(bool $confirmed, int $seconds): void
    {
        $operation = $this->block(true);
        $review = $this->requestReview($operation);
        $this->asToken($this->ownerToken);
        $this->postJson(self::API.'registers/select', ['registerId' => $operation['body']['expectedRegisterId']])->assertOk();
        if ($confirmed) {
            $this->confirm($review)->assertOk();
        }
        $this->cashier->update(['active' => false]);
        $drawer = self::API."cash-sessions/{$this->id}";
        $count = ['review' => $this->drawerReview($this->id), 'closingAmount' => 0];
        $this->postJson($drawer.'/close', $count)->assertUnprocessable()->assertJsonValidationErrors('paymentReview', 'error.fields');
        $this->travel($seconds + 1)->seconds();
        $this->getJson($drawer.'/stats')->assertOk()->assertJsonMissingPath('data.ownerReviewPending');
        $this->postJson($drawer.'/close', $count)->assertOk();
        $this->assertDatabaseCount('customer_debt_movements', 0);
    }

    public function test_resumed_drawer_signals_only_live_owner_work_and_an_ordinary_retry_wins_once(): void
    {
        $stats = self::API."cash-sessions/{$this->id}/stats";
        $this->getJson($stats)->assertOk()->assertJsonMissingPath('data.ownerReviewPending');
        $operation = $this->block(true);
        $review = $this->requestReview($operation);
        $this->sub->update(['status' => 'trialing', 'billing_status' => 'ok']);
        $this->getJson($stats)->assertOk()->assertJsonMissingPath('data.ownerReviewPending');
        $this->postJson(self::SETTLE.'/review', compact('operation'))->assertForbidden();
        $identity = ['kind' => 'collection', 'key' => $operation['idempotencyKey'], 'cashierId' => $this->cashier->id,
            'registerId' => $operation['body']['expectedRegisterId'], 'cashSessionId' => $this->id, 'subjectId' => $this->store->customers()->sole()->id];
        $inspect = self::API.'cash-sessions/recoveries/inspect';
        $this->postJson($inspect, $identity + ['cashPayment' => ['note' => 'Changed'] + $operation['body']])
            ->assertOk()->assertJsonPath('data.cashConflict', true)->assertJsonMissingPath('data.review');
        $this->postJson($inspect, $identity + ['cashPayment' => $operation['body']])
            ->assertOk()->assertJsonMissingPath('data.cashConflict')->assertJsonPath('data.status', 'unposted');
        $this->asToken($this->ownerToken);
        $this->getJson($stats)->assertOk()->assertJsonPath('data.ownerReviewPending', true)
            ->assertJsonMissingPath('data.reference')->assertJsonMissingPath('data.reviewId');
        $this->postJson(self::SETTLE.'/lookup', $review)->assertOk()->assertJsonPath('data.customer', 'Buyer');
        $this->confirm($review)->assertOk();
        $this->asToken($this->cashierToken);
        $path = self::API.$operation['path'];
        $headers = ['Idempotency-Key' => $operation['idempotencyKey']];
        $receipt = $this->postJson($path, $operation['body'], $headers)->assertCreated()->assertJsonPath('data.balanceAfter', 20)->json();
        $this->postJson($path, $operation['body'], $headers)->assertOk()->assertExactJson($receipt);
        $this->asToken($this->ownerToken);
        $this->getJson($stats)->assertOk()->assertJsonMissingPath('data.ownerReviewPending');
        $this->confirm($review)->assertUnprocessable();
        $this->assertDatabaseCount('customer_debt_movements', 1);
        $this->assertDatabaseCount('cash_drawer_events', 2);
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'settlement.recorded']);
    }

    public function test_unseen_cash_collection_needs_its_own_live_inspection_and_the_first_command_is_final(): void
    {
        $customer = $this->store->customers()->create(['name' => 'Buyer', 'active' => true, 'total_debt' => 30]);
        $register = $this->store->registers()->create(['name' => 'Front', 'code' => 'R1', 'active' => true]);
        $this->cashierToken = $this->signIn('cashier')['token'];
        $this->postJson(self::API.'registers/select', ['registerId' => $register->id])->assertOk();
        $key = '616f236b-b761-423a-a0e1-63c66c07677a';
        $operation = ['idempotencyKey' => $key, 'path' => "customers/{$customer->id}/payments", 'body' => [
            'cashSessionId' => $this->id, 'expectedRegisterId' => $register->id, 'amount' => 10, 'method' => 'cash', 'note' => 'First part',
        ]];
        $this->pause();
        $identity = ['key' => $key, 'kind' => 'collection', 'cashierId' => $this->cashier->id,
            'registerId' => $register->id, 'cashSessionId' => $this->id, 'subjectId' => $customer->id];
        $inspection = $this->postJson(self::API.'cash-sessions/recoveries/inspect', $identity + ['cashPayment' => $operation['body']])->assertOk()
            ->assertJsonPath('data.status', 'unposted')->json('data.review');
        $url = self::SETTLE.'/review';
        $this->postJson($url, compact('operation'))->assertUnprocessable();
        $this->postJson($url, ['operation' => ['idempotencyKey' => 'other'] + $operation, 'inspection' => $inspection])->assertUnprocessable();
        $this->asToken($this->cashier->createToken('other-device', ['pos.sell', 'store:'.$this->store->id])->plainTextToken);
        $this->postJson(self::API.'registers/select', ['registerId' => $register->id])->assertOk();
        $this->postJson($url, compact('operation', 'inspection'))->assertUnprocessable();
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'payment.interrupted']);
        $this->asToken($this->cashierToken);
        $review = $this->postJson($url, compact('operation', 'inspection'))->assertOk()->json('data');
        $changed = $operation;
        $changed['body']['amount'] = 11;
        $this->postJson($url, ['operation' => $changed, 'inspection' => $inspection])->assertUnprocessable()
            ->assertJsonValidationErrors('review', 'error.fields');
        $this->postJson($url, ['operation' => $changed])->assertTooManyRequests();
        $this->travel(61)->seconds();
        $this->postJson($url, ['operation' => $changed])->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');
        $this->postJson(self::SETTLE, compact('operation', 'review'))->assertUnprocessable()->assertJsonValidationErrors('pending', 'error.fields');
        $this->asToken($this->ownerToken);
        $this->postJson(self::SETTLE.'/lookup', $review)->assertOk()->assertJsonPath('data.customer', 'Buyer')
            ->assertJsonPath('data.register', 'Front')->assertJsonPath('data.payments.0.amount', 10);
        $this->confirm($review)->assertOk();
        $this->asToken($this->cashierToken);
        $this->postJson(self::SETTLE, ['operation' => $changed, 'review' => $review])->assertUnprocessable();
        $id = $this->postJson(self::SETTLE, compact('operation', 'review'))->assertCreated()->assertJsonPath('data.balanceAfter', 20)->json('data.id');
        $this->postJson(self::SETTLE, compact('operation', 'review'))->assertOk()->assertJsonPath('data.id', $id);
        $this->assertDatabaseCount('customer_debt_movements', 1);
        $this->assertDatabaseHas('customer_debt_movements', ['id' => $id, 'customer_id' => $customer->id, 'idempotency_key' => $key, 'note' => 'First part']);
        $this->assertDatabaseCount('cash_drawer_events', 2);
        $this->assertDatabaseHas('cash_drawer_events', ['register_id' => $register->id, 'type' => 'collection', 'amount' => 10]);
    }

    public function test_lost_owner_confirmation_reply_recovers_only_the_same_decision_without_extending_it(): void
    {
        $decision = $this->approved($this->block(true));
        $review = $decision['review'];
        $this->asToken($this->ownerToken);
        $this->confirm($review, 'wrong')->assertUnprocessable()->assertJsonValidationErrors('password', 'error.fields');
        $this->confirm(['reason' => 'A different decision'] + $review)->assertUnprocessable();
        $this->confirm(['reviewId' => $this->id] + $review)->assertUnprocessable();
        $this->asToken($this->owner->createToken('second-device', ['users.manage', 'store:'.$this->store->id])->plainTextToken);
        $this->confirm($review)->assertUnprocessable();
        $this->asToken($this->ownerToken);
        $this->travel(90)->seconds();
        $this->confirm($review)->assertOk()->assertExactJson(['data' => ['confirmed' => true]]);
        $this->travel(31)->seconds();
        $this->confirm($review)->assertUnprocessable()->assertJsonValidationErrors('review', 'error.fields');
        $this->getJson(self::API."cash-sessions/{$this->id}/stats")->assertOk()->assertJsonMissingPath('data.ownerReviewPending');
        $this->asToken($this->cashierToken);
        $this->postJson(self::SETTLE, $decision)->assertUnprocessable();
        $this->assertDatabaseCount('customer_debt_movements', 0);
        $this->assertDatabaseCount('cash_drawer_events', 1);
    }

    public function test_confirmation_replay_rechecks_live_roles_registers_and_drawer(): void
    {
        $decision = $this->approved($this->block());
        $this->asToken($this->ownerToken);
        $register = $this->store->registers()->sole();
        $register->update(['active' => false]);
        $this->confirm($decision['review'])->assertUnprocessable();
        $register->update(['active' => true]);
        $this->cashier->update(['active' => false]);
        $this->confirm($decision['review'])->assertUnprocessable();
        $this->cashier->update(['active' => true]);
        $this->store->cashSessions()->whereKey($this->id)->update(['status' => 'closed', 'open_key' => null]);
        $this->confirm($decision['review'])->assertUnprocessable();
        $this->store->cashSessions()->whereKey($this->id)->update(['status' => 'open', 'open_key' => $this->store->id]);
        $this->postJson(self::API.'registers/select', ['registerId' => $register->id])->assertOk();
        $this->confirm($decision['review'])->assertUnprocessable();
        $this->asToken($this->cashierToken);
        $this->postJson(self::SETTLE, $decision)->assertUnprocessable();
        $this->assertDatabaseCount('orders', 0);
    }

    public function test_a_cashier_cannot_approve_use_the_owners_password_or_edit_staff(): void
    {
        $operation = $this->block();
        $review = $this->requestReview($operation);
        $this->postJson(self::SETTLE.'/lookup', $review)->assertForbidden();
        $this->confirm($review)->assertForbidden();
        $this->postJson(self::SETTLE, compact('operation', 'review'))->assertUnprocessable();
        $this->postJson(self::SETTLE, ['operation' => $operation, 'password' => 'example-test',
            'approverUserId' => $this->owner->id, 'verified' => true, 'reason' => 'Checked'])->assertUnprocessable();
        $this->asToken($this->ownerToken);
        $this->patchJson(self::API.'users/'.$this->owner->id, ['pin' => '4234'])->assertConflict();
        $this->confirm($review, 'wrong')->assertUnprocessable();
        $this->postJson(self::SETTLE.'/confirm', $review + ['password' => 'example-test'])->assertUnprocessable();
        $this->assertDatabaseCount('orders', 0);
    }

    public function test_replaying_a_different_body_before_review_cannot_replace_the_blocked_operation(): void
    {
        $operation = $this->block();
        $changed = $operation;
        $changed['body']['note'] = 'different';
        $this->postJson(self::API.'orders', $changed['body'], ['Idempotency-Key' => 'before-pause'])->assertConflict();
        $this->postJson(self::SETTLE.'/review', ['operation' => $changed])->assertUnprocessable();
        $this->postJson(self::SETTLE.'/review', ['operation' => ['path' => 'orders/refunds'] + $operation])->assertUnprocessable();
        $this->requestReview($operation);
    }

    public function test_changed_key_shift_tender_or_register_cannot_spend_the_same_proof(): void
    {
        $operation = $this->block();
        $decision = $this->approved($operation);
        $this->postJson(self::API.'orders', $operation['body'], ['Idempotency-Key' => 'other'])->assertConflict();
        $this->postJson(self::SETTLE, ['operation' => ['idempotencyKey' => 'other'] + $operation] + $decision)->assertUnprocessable();
        foreach (['cashSessionId' => $this->cashier->id, 'payments' => [['method' => 'cash', 'amount' => 9, 'tenderedAmount' => 9]]] as $field => $value) {
            $changed = $decision;
            $changed['operation']['body'][$field] = $value;
            $this->postJson(self::SETTLE, $changed)->assertUnprocessable();
        }
        $other = $this->store->registers()->create(['name' => 'Back', 'code' => 'R2', 'active' => true]);
        $this->postJson(self::API.'registers/select', ['registerId' => $other->id])->assertOk();
        $this->postJson(self::SETTLE, $decision)->assertUnprocessable();
        $this->assertDatabaseCount('orders', 0);
    }

    public function test_an_owner_who_loses_access_or_sets_a_pin_can_no_longer_supervise(): void
    {
        $decision = $this->approved($this->block());
        $this->owner->update(['active' => false]);
        $this->postJson(self::SETTLE, $decision)->assertUnprocessable();
        $this->owner->update(['active' => true]);
        $this->store->users()->updateExistingPivot($this->owner->id, ['role' => 'manager']);
        $this->postJson(self::SETTLE, $decision)->assertUnprocessable();
        $this->store->users()->updateExistingPivot($this->owner->id, ['role' => 'owner', 'pin' => Hash::make('1212')]);
        $this->postJson(self::SETTLE, $decision)->assertUnprocessable();
        $this->assertDatabaseCount('orders', 0);
    }

    public function test_approval_expires_and_another_cashier_cannot_use_the_reference(): void
    {
        $decision = $this->approved($this->block());
        $another = $this->store->tenant->users()->create(['name' => 'Other', 'username' => 'other', 'password' => 'example-test', 'active' => true]);
        $this->store->users()->attach($another, ['role' => 'cashier']);
        $this->signIn('other');
        $this->postJson(self::API.'registers/select', ['registerId' => $decision['operation']['body']['expectedRegisterId']])->assertOk();
        $this->postJson(self::SETTLE, $decision)->assertUnprocessable();
        $this->asToken($this->cashierToken);
        $this->travel(11)->minutes();
        $this->postJson(self::SETTLE, $decision)->assertUnprocessable();
        $this->assertDatabaseCount('orders', 0);
    }

    public function test_only_a_live_owner_in_the_original_branch_can_look_up_and_confirm_a_payment(): void
    {
        $operation = $this->block();
        $review = $this->requestReview($operation);
        $other = $this->store->tenant->stores()->create(['name' => 'Other', 'currency' => 'ILS']);
        $other->users()->attach($this->owner, ['role' => 'owner']);
        $this->asToken($this->owner->createToken('other', ['pos.sell', 'users.manage', 'store:'.$other->id])->plainTextToken);
        $this->postJson(self::SETTLE.'/lookup', $review)->assertUnprocessable();
        $this->confirm($review)->assertUnprocessable();
        $this->asToken($this->ownerToken);
        $this->confirm($review)->assertOk();
        $this->postJson(self::API.'auth/logout')->assertNoContent();
        $this->asToken($this->cashierToken);
        $this->postJson(self::SETTLE, compact('review', 'operation'))->assertUnprocessable();
        $this->assertDatabaseCount('orders', 0);
    }
}
