<?php

namespace Tests\Feature;

use App\Models\BusinessAuditLog;
use App\Models\Customer;
use App\Models\Product;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use App\Support\PlatformBillingService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

final class OwnerSettlementSaleTest extends TestCase
{
    use RefreshDatabase;

    private const SETTLE = '/api/v1/staff/settlements';

    private Store $store;

    private Product $product;

    private Customer $buyer;

    private User $owner;

    private User $cashier;

    private string $ownerToken;

    private string $cashierToken;

    private array $body;

    protected function setUp(): void
    {
        parent::setUp();
        $tenant = Tenant::create(['name' => 'Market', 'company_code' => 'market', 'owner_name' => 'Omar',
            'owner_email' => 'shop@example.test', 'plan' => 'pro', 'status' => 'trial']);
        $this->store = $tenant->stores()->create(['name' => 'Main', 'currency' => 'ILS']);
        $subscription = app(PlatformBillingService::class)->initialSubscription($tenant);
        foreach (['owner', 'cashier'] as $role) {
            $this->$role = $tenant->users()->create(['name' => $role, 'username' => $role, 'password' => 'example-test', 'active' => true]);
            $this->store->users()->attach($this->$role, ['role' => $role]);
        }
        $scope = 'store:'.$this->store->id;
        $this->ownerToken = $this->owner->createToken('owner', [$scope, 'pos.sell', 'users.manage'])->plainTextToken;
        $this->cashierToken = $this->cashier->createToken('till', [$scope, 'pos.sell'])->plainTextToken;
        $this->asToken($this->ownerToken);
        $drawer = $this->postJson('/api/v1/cash-sessions', ['openingFloat' => 0], ['Idempotency-Key' => 'drawer'])
            ->assertCreated()->json('data.id');
        $this->product = $this->store->products()->create(['name' => 'Coffee', 'name_ar' => 'قهوة', 'price' => 10,
            'unit' => 'piece', 'active' => true, 'track_stock' => true, 'stock_qty' => 4]);
        $this->buyer = $this->store->customers()->create(['name' => 'Aya', 'phone' => '0590000111', 'active' => true,
            'store_credit_balance' => 3, 'credit_limit' => 4, 'payment_terms_days' => 14]);
        $this->body = [
            'cashSessionId' => $drawer, 'expectedRegisterId' => null, 'customerId' => $this->buyer->id,
            'items' => [['productId' => $this->product->id, 'expectedUnitPrice' => 10, 'quantity' => 1]],
            'payments' => [
                ['method' => 'store_credit', 'amount' => 3, 'customerId' => $this->buyer->id],
                ['method' => 'debt', 'amount' => 4, 'customerId' => $this->buyer->id],
                ['method' => 'cash', 'amount' => 3, 'tenderedAmount' => 3, 'changeAmount' => 0],
            ],
        ];
        $this->asToken($this->cashierToken);
        $subscription->update(['status' => 'suspended', 'billing_status' => 'paused']);
    }

    private function asToken(string $token): void
    {
        Auth::forgetGuards();
        $this->flushHeaders()->withToken($token);
    }

    private function review(bool $local = false): array
    {
        $operation = ['path' => 'orders', 'body' => $this->body, 'idempotencyKey' => $local ? 'till.saved' : 'before-pause'];
        if (! $local) {
            $this->postJson('/api/v1/orders', $this->body, ['Idempotency-Key' => $operation['idempotencyKey']])
                ->assertConflict()->assertJsonPath('error.code', 'subscription_restricted');
        }
        $review = $this->postJson(self::SETTLE.'/review', compact('operation'))->assertOk()->json('data');
        $this->assertEqualsCanonicalizing(['reference', 'reviewId'], array_keys($review));
        $this->assertSame($this->cashier->id, BusinessAuditLog::where('action', 'payment.interrupted')->sole()->user_id);
        $this->asToken($this->ownerToken);
        $summary = $this->postJson(self::SETTLE.'/lookup', ['reference' => $review['reference']])
            ->assertOk()->assertJsonPath('data.reviewId', $review['reviewId'])->assertJsonPath('data.kind', 'sale')->json('data');

        return [compact('operation', 'review'), $summary];
    }

    private function approve(array $decision): void
    {
        $this->postJson(self::SETTLE.'/confirm', $decision['review'] + [
            'password' => 'example-test', 'verified' => true, 'reason' => 'طابقت الدفعة مع الفاتورة',
        ])->assertOk();
        $this->asToken($this->cashierToken);
        $this->assertUnposted();
    }

    private function assertUnposted(): void
    {
        $this->assertDatabaseCount('orders', 0);
        $this->assertDatabaseCount('cash_drawer_events', 1);
        $this->assertDatabaseCount('stock_movements', 0);
        $this->assertDatabaseCount('customer_debt_movements', 0);
        $this->assertDatabaseCount('customer_store_credit_movements', 0);
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'settlement.recorded']);
    }

    private function postOnce(array $decision): array
    {
        $receipt = $this->postJson(self::SETTLE, $decision)->assertCreated()
            ->assertJsonPath('data.cashierId', $this->cashier->id)->json('data');
        $this->postJson(self::SETTLE, $decision)->assertOk()->assertJsonPath('data.id', $receipt['id']);
        $log = BusinessAuditLog::where('action', 'settlement.recorded')->sole();
        $this->assertSame($receipt['id'], $log->target_id);
        $this->assertSame($this->cashier->id, $log->user_id);
        $this->assertSame($this->owner->id, $log->metadata['approvedByUserId']);
        $this->assertSame('طابقت الدفعة مع الفاتورة', $log->metadata['reason']);
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('approval_grants', 0);

        return $receipt;
    }

    private function discountedSale(): array
    {
        unset($this->body['customerId']);
        $this->body['orderDiscount'] = ['type' => 'percentage', 'value' => 20, 'reasonCode' => 'promotion'];
        $this->body['payments'] = [['method' => 'cash', 'amount' => 8, 'tenderedAmount' => 10, 'changeAmount' => 2]];
        [$decision, $summary] = $this->review(local: true);
        $this->assertTrue($summary['discountApprovalRequired']);

        return $decision;
    }

    private function resumeTrading(): void
    {
        $this->store->tenant->subscription->update(['status' => 'trialing', 'billing_status' => 'ok']);
    }

    public function test_after_renewal_only_the_original_live_sale_decision_can_be_recovered_without_posting(): void
    {
        $decision = $this->discountedSale();
        $this->approve($decision);
        $this->resumeTrading();
        $operation = $decision['operation'];
        $url = self::SETTLE.'/resume';
        $this->postJson(self::SETTLE.'/review', compact('operation'))->assertForbidden();
        $this->postJson('/api/v1/orders', $this->body, ['Idempotency-Key' => $operation['idempotencyKey']])
            ->assertUnprocessable()->assertJsonValidationErrors('approval', 'error.fields');
        $this->postJson($url, ['operation' => ['idempotencyKey' => 'another.sale'] + $operation])
            ->assertOk()->assertExactJson(['data' => ['state' => 'none']]);
        $changed = $operation;
        $changed['body']['orderDiscount']['reasonCode'] = 'other';
        $this->postJson($url, ['operation' => $changed])->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');

        $this->asToken($this->ownerToken);
        $this->postJson($url, compact('operation'))->assertForbidden();
        $this->asToken($this->cashier->createToken('another', ['store:'.$this->store->id, 'pos.sell'])->plainTextToken);
        $this->postJson($url, compact('operation'))->assertOk()->assertExactJson(['data' => ['state' => 'unavailable']]);
        $this->asToken($this->cashierToken);
        $found = $this->postJson($url, compact('operation'))->assertOk()
            ->assertExactJson(['data' => ['state' => 'approved', 'review' => $decision['review']]]);
        $this->assertStringContainsString('no-store', $found->headers->get('Cache-Control'));
        $this->assertSame(1, BusinessAuditLog::where('action', 'payment.interrupted')->count());
        $this->assertUnposted();
        $receipt = $this->postOnce(['operation' => $operation, 'review' => $found->json('data.review')]);
        $this->assertSame($this->owner->id, $receipt['discountApprovedByUserId']);
        $this->assertSame(8, $receipt['total']);
        $this->assertDatabaseCount('stock_movements', 1);
        $this->assertDatabaseCount('cash_drawer_events', 2);
        $this->postJson($url, compact('operation'))->assertOk()->assertExactJson(['data' => ['state' => 'unavailable']]);
    }

    public function test_a_waiting_review_can_be_confirmed_after_renewal_but_resume_does_not_extend_the_decision(): void
    {
        $decision = $this->discountedSale();
        $operation = $decision['operation'];
        $this->resumeTrading();
        $url = self::SETTLE.'/resume';
        $this->asToken($this->cashierToken);
        $this->postJson($url, compact('operation'))->assertOk()
            ->assertExactJson(['data' => ['state' => 'waiting', 'review' => $decision['review']]]);
        $this->postJson(self::SETTLE, $decision)->assertUnprocessable()->assertJsonValidationErrors('pending', 'error.fields');
        $this->asToken($this->ownerToken);
        $this->approve($decision);
        $this->travel(100)->seconds();
        $this->postJson($url, compact('operation'))->assertOk()->assertJsonPath('data.state', 'approved');
        $this->travel(21)->seconds();
        $this->postJson($url, compact('operation'))->assertOk()->assertExactJson(['data' => ['state' => 'unavailable']]);
        $this->postJson(self::SETTLE, $decision)->assertUnprocessable()->assertJsonValidationErrors('review', 'error.fields');
        $this->postJson(self::SETTLE.'/review', compact('operation'))->assertForbidden();
        $this->assertUnposted();
    }

    private function supervisorPayment(array $decision): array
    {
        $this->approve($decision);
        $this->resumeTrading();
        $this->travel(121)->seconds();
        $manager = $this->store->tenant->users()->create(['name' => 'Layla', 'username' => 'lead', 'password' => 'example-test', 'active' => true]);
        $this->store->users()->attach($manager, ['role' => 'manager', 'pin' => bcrypt('4231')]);
        $operation = $decision['operation'];
        $this->postJson(self::SETTLE.'/resume', compact('operation'))->assertOk()->assertExactJson(['data' => ['state' => 'unavailable']]);
        $this->postJson(self::SETTLE, $decision)->assertUnprocessable()->assertJsonValidationErrors('review', 'error.fields');

        return ['operation' => $operation, 'approverUserId' => $manager->id, 'pin' => '4231', 'verified' => true, 'reason' => 'Counted the cash'];
    }

    public function test_ordinary_sale_after_renewal_cannot_double_the_frozen_quantity_and_cash(): void
    {
        $this->body['payments'] = [['method' => 'cash', 'amount' => 10, 'tenderedAmount' => 10]];
        [$decision] = $this->review();
        $this->approve($decision);
        $this->resumeTrading();
        $headers = ['Idempotency-Key' => $decision['operation']['idempotencyKey']];
        $changed = $this->body;
        $changed['items'][0]['quantity'] = 2;
        $changed['payments'] = [['method' => 'cash', 'amount' => 20, 'tenderedAmount' => 20]];
        $this->postJson('/api/v1/orders', $changed, $headers)->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');
        $this->assertUnposted();
        $receipt = $this->postJson('/api/v1/orders', $this->body, $headers)->assertCreated()->assertJsonPath('data.total', 10)->json();
        $this->postJson('/api/v1/orders', $this->body, $headers)->assertOk()->assertExactJson($receipt);
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('stock_movements', 1);
        $this->assertSame(3.0, (float) $this->product->fresh()->stock_qty);
        $this->assertDatabaseCount('cash_drawer_events', 2);
        $this->assertDatabaseHas('cash_drawer_events', ['type' => 'sale', 'amount' => 10]);
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'settlement.recorded']);
    }

    public function test_renewed_cashier_needs_fresh_supervisor_verification_of_the_exact_interrupted_sale(): void
    {
        $payment = $this->supervisorPayment($this->discountedSale());
        $this->postJson(self::SETTLE, ['verified' => false] + $payment)->assertUnprocessable()->assertJsonValidationErrors('verified', 'error.fields');
        $this->postJson(self::SETTLE, ['pin' => '9999'] + $payment)->assertUnprocessable()->assertJsonValidationErrors('pin', 'error.fields');
        $withoutDiscount = $payment['operation']['body'];
        unset($withoutDiscount['orderDiscount']);
        $withoutDiscount['payments'] = [['method' => 'cash', 'amount' => 10, 'tenderedAmount' => 10]];
        $this->postJson('/api/v1/orders', $withoutDiscount, ['Idempotency-Key' => $payment['operation']['idempotencyKey']])
            ->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');
        $changed = $payment;
        $changed['operation']['body']['orderDiscount']['reasonCode'] = 'loyalty';
        $this->postJson(self::SETTLE, $changed)->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');
        $this->assertUnposted();
        $id = $this->postJson(self::SETTLE, $payment)->assertCreated()
            ->assertJsonPath('data.discountApprovedByUserId', $payment['approverUserId'])->assertJsonPath('data.total', 8)->json('data.id');
        $this->travel(61)->seconds(); // Retry outside the settlement throttle window.
        $this->postJson(self::SETTLE, $payment)->assertOk()->assertJsonPath('data.id', $id);
        $audit = BusinessAuditLog::where('action', 'settlement.recorded')->sole();
        $this->assertSame($id, $audit->target_id);
        $this->assertSame($payment['approverUserId'], $audit->metadata['approvedByUserId']);
        $this->assertSame($payment['reason'], $audit->metadata['reason']);
        $this->assertArrayNotHasKey('reviewHash', $audit->metadata);
        $this->assertDatabaseCount('approval_grants', 0);
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('stock_movements', 1);
        $this->assertDatabaseCount('cash_drawer_events', 2);
    }

    public function test_ordinary_sale_wins_before_pin_settlement_without_a_false_supervisor_audit(): void
    {
        [$decision] = $this->review();
        $payment = $this->supervisorPayment($decision);
        $id = $this->postJson('/api/v1/orders', $this->body, ['Idempotency-Key' => $payment['operation']['idempotencyKey']])
            ->assertCreated()->json('data.id');
        $this->postJson(self::SETTLE, $payment)->assertOk()->assertJsonPath('data.id', $id);
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'settlement.recorded']);
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('cash_drawer_events', 2);
        $this->assertDatabaseCount('stock_movements', 1);
        $this->assertDatabaseCount('customer_debt_movements', 1);
        $this->assertDatabaseCount('customer_store_credit_movements', 1);
    }

    public function test_resume_cannot_refresh_an_unconfirmed_reference(): void
    {
        $decision = $this->discountedSale();
        $operation = $decision['operation'];
        $this->resumeTrading();
        $this->asToken($this->cashierToken);
        $this->travel(590)->seconds();
        $this->postJson(self::SETTLE.'/resume', compact('operation'))->assertOk()->assertJsonPath('data.state', 'waiting');
        $this->travel(11)->seconds();
        $this->postJson(self::SETTLE.'/resume', compact('operation'))->assertOk()->assertExactJson(['data' => ['state' => 'unavailable']]);
        $this->asToken($this->ownerToken);
        $this->postJson(self::SETTLE.'/lookup', $decision['review'])->assertUnprocessable();
        $this->assertUnposted();
    }

    public function test_resuming_an_active_sale_cannot_start_a_review_or_restore_a_signed_out_owners_decision(): void
    {
        $decision = $this->discountedSale();
        $this->approve($decision);
        $this->resumeTrading();
        $this->owner->tokens()->delete();
        $operation = $decision['operation'];
        $this->postJson(self::SETTLE.'/resume', compact('operation'))->assertOk()->assertExactJson(['data' => ['state' => 'unavailable']]);
        $this->postJson(self::SETTLE.'/resume', ['operation' => ['path' => 'orders/refunds'] + $operation])->assertUnprocessable();
        $new = ['idempotencyKey' => 'other.sale'] + $operation;
        $this->postJson(self::SETTLE.'/resume', ['operation' => $new])->assertOk()->assertExactJson(['data' => ['state' => 'none']]);
        $this->postJson(self::SETTLE.'/review', ['operation' => $new])->assertForbidden();
        $this->assertSame(1, BusinessAuditLog::where('action', 'payment.interrupted')->count());
        $this->assertUnposted();
    }

    public function test_an_ordinary_active_receipt_wins_even_after_the_cashier_resumes_a_live_decision(): void
    {
        [$decision] = $this->review();
        $this->approve($decision);
        $this->resumeTrading();
        $operation = $decision['operation'];
        $review = $this->postJson(self::SETTLE.'/resume', compact('operation'))->assertOk()
            ->assertJsonPath('data.state', 'approved')->json('data.review');
        $id = $this->postJson('/api/v1/orders', $this->body, ['Idempotency-Key' => $operation['idempotencyKey']])
            ->assertCreated()->json('data.id');
        $this->postJson(self::SETTLE, compact('operation', 'review'))->assertOk()->assertJsonPath('data.id', $id);
        $this->postJson(self::SETTLE.'/resume', compact('operation'))->assertOk()->assertExactJson(['data' => ['state' => 'unavailable']]);
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'settlement.recorded']);
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('cash_drawer_events', 2);
        $this->assertDatabaseCount('stock_movements', 1);
    }

    #[TestWith(['cash'])]
    #[TestWith(['card'])]
    public function test_original_received_part_and_both_account_tenders_post_together_only_once(string $method): void
    {
        if ($method === 'card') {
            $this->body['payments'][2] = ['method' => 'card', 'amount' => 3, 'terminalConfirmed' => true, 'terminalReference' => 'OK-3'];
        }
        [$decision, $summary] = $this->review();
        $this->assertSame('Aya', $summary['customer']);
        $this->assertSame('0111', $summary['customerLabel']['phoneEnding']);
        $this->assertSame(10, $summary['total']);
        $this->assertSame(['store_credit', 'debt', $method], array_column($summary['payments'], 'method'));
        $this->assertSame([3, 4, 3], array_column($summary['payments'], 'amount'));
        if ($method === 'card') {
            $this->assertSame('OK-3', $summary['payments'][2]['terminalReference']);
        }
        $this->approve($decision);
        $changed = $decision;
        $changed['operation']['body']['payments'][1]['amount'] = 3;
        $changed['operation']['body']['payments'][2]['amount'] = 4;
        if ($method === 'cash') {
            $changed['operation']['body']['payments'][2]['tenderedAmount'] = 4;
        }
        $this->postJson(self::SETTLE, $changed)->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');
        $this->assertUnposted();
        $receipt = $this->postOnce($decision);
        $this->assertSame($this->buyer->id, $receipt['customerId']);
        $this->assertDatabaseCount('payments', 3);
        $this->assertDatabaseCount('stock_movements', 1);
        $this->assertDatabaseCount('cash_drawer_events', $method === 'cash' ? 2 : 1);
        if ($method === 'cash') {
            $this->assertDatabaseHas('cash_drawer_events', ['type' => 'sale', 'amount' => 3, 'created_by_user_id' => $this->cashier->id]);
        }
        $this->assertDatabaseHas('customers', ['id' => $this->buyer->id, 'total_debt' => 4, 'store_credit_balance' => 0]);
        $this->assertDatabaseCount('customer_debt_movements', 1);
        $this->assertDatabaseCount('customer_store_credit_movements', 1);
        $this->assertDatabaseHas('customer_debt_movements', ['order_id' => $receipt['id'], 'type' => 'charge', 'amount' => 4]);
        $this->assertDatabaseHas('customer_store_credit_movements', ['order_id' => $receipt['id'], 'type' => 'redeem', 'amount' => 3]);
    }

    #[TestWith(['credit_limit', 3.99])]
    #[TestWith(['store_credit_balance', 2.99])]
    public function test_owner_approval_cannot_override_a_later_account_limit_or_balance_change(string $field, float $value): void
    {
        [$decision] = $this->review();
        $this->approve($decision);
        $this->buyer->update([$field => $value]);
        $this->postJson(self::SETTLE, $decision)->assertUnprocessable()
            ->assertJsonValidationErrors($field === 'credit_limit' ? 'customerId' : 'payments', 'error.fields');
        $this->assertUnposted();
        $this->assertSame(4.0, $this->product->fresh()->stock_qty);
    }

    #[TestWith([null])]
    #[TestWith([['method' => 'cash', 'amount' => 0, 'tenderedAmount' => 0]])]
    #[TestWith([['method' => 'cash', 'amount' => 3, 'tenderedAmount' => 2]])]
    #[TestWith([['method' => 'card', 'amount' => 3, 'terminalConfirmed' => false]])]
    public function test_an_account_sale_without_received_cash_or_confirmed_card_cannot_get_a_local_reference(?array $part): void
    {
        $this->buyer->update(['credit_limit' => 7]);
        if ($part === null || ! $part['amount']) {
            $this->body['payments'][1]['amount'] = 7;
        }
        array_pop($this->body['payments']);
        if ($part !== null) {
            $this->body['payments'][] = $part;
        }
        $operation = ['path' => 'orders', 'body' => $this->body, 'idempotencyKey' => 'till.saved'];
        $this->postJson(self::SETTLE.'/review', compact('operation'))->assertUnprocessable();
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'payment.interrupted']);
        $this->assertUnposted();
    }

    public function test_local_mix_must_match_the_customer_and_the_server_total_before_review(): void
    {
        $other = $this->store->customers()->create(['name' => 'Aya', 'active' => true, 'store_credit_balance' => 3]);
        $operation = ['path' => 'orders', 'body' => $this->body, 'idempotencyKey' => 'till.saved'];
        $operation['body']['payments'][0]['customerId'] = $other->id;
        $this->postJson(self::SETTLE.'/review', compact('operation'))->assertUnprocessable();
        $operation['body'] = $this->body;
        $operation['body']['payments'][1]['amount'] = 3.99;
        $this->postJson(self::SETTLE.'/review', compact('operation'))->assertUnprocessable();
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'payment.interrupted']);
        $this->assertUnposted();
    }

    public function test_modified_discounted_local_sale_is_reviewed_at_checkout_precision_and_matches_the_receipt(): void
    {
        $group = $this->store->modifierGroups()->create(['name' => 'Size', 'selection_type' => 'single', 'required' => true]);
        $option = $group->options()->create(['name' => 'Large', 'name_ar' => 'كبير', 'price_delta' => 1.25]);
        $group->products()->attach($this->product->id);
        $beans = $this->store->products()->create(['name' => 'Beans', 'unit' => 'kg', 'price' => 1, 'active' => true, 'track_stock' => false]);
        unset($this->body['customerId']);
        $this->body['items'] = [
            ['productId' => $this->product->id, 'quantity' => 2, 'expectedUnitPrice' => 10, 'name' => 'Ignored', 'lineTotal' => 99,
                'modifiers' => [['groupId' => $group->id, 'optionId' => $option->id, 'expectedDelta' => 1.25, 'name' => 'Ignored']],
                'discount' => ['type' => 'fixed', 'value' => 2.5, 'reasonCode' => 'other', 'reasonNote' => 'تأخر الطلب']],
            ['productId' => $beans->id, 'quantity' => 0.125, 'expectedUnit' => 'kg'],
        ];
        $this->body['orderDiscount'] = ['type' => 'percentage', 'value' => 12.5, 'reasonCode' => 'loyalty', 'reasonNote' => 'Stamp card'];
        $this->body['payments'] = [['method' => 'cash', 'amount' => 17.61, 'tenderedAmount' => 25, 'changeAmount' => 7.39]];
        [$decision, $summary] = $this->review(local: true);
        $this->assertSame([22.63, 5.02, 17.61], [$summary['subtotal'], $summary['discount'], $summary['total']]);
        $this->assertTrue($summary['discountApprovalRequired']);
        $this->assertEquals($this->body['orderDiscount'] + ['amount' => 2.52], $summary['orderDiscount']);
        $this->assertEquals($this->body['payments'], $summary['payments']);
        $line = $summary['items'][0];
        $this->assertSame(['Coffee', 'قهوة', 2, 10, 22.5], [$line['name'], $line['nameAr'], $line['quantity'], $line['unitPrice'], $line['lineTotal']]);
        $this->assertEquals([['name' => 'Large', 'nameAr' => 'كبير', 'priceDelta' => 1.25]], $line['modifiers']);
        $this->assertEquals($this->body['items'][0]['discount'] + ['amount' => 2.5], $line['discount']);
        $this->assertSame([2.5, 0.02], array_column($summary['items'], 'orderDiscountShare'));
        $this->assertSame([17.5, 0.11], array_column($summary['items'], 'netTotal'));
        $this->assertSame(0.125, $summary['items'][1]['quantity']);
        $this->assertSame(0.13, $summary['items'][1]['lineTotal']);
        $this->assertStringNotContainsString('cost', strtolower(json_encode($summary)));
        $this->assertStringNotContainsString('Ignored', json_encode($summary));
        $this->approve($decision);
        $changed = $decision;
        $changed['operation']['body']['items'][0]['discount']['reasonNote'] = 'Other reason';
        $this->postJson(self::SETTLE, $changed)->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');
        $option->update(['price_delta' => 2]);
        $this->postJson(self::SETTLE, $decision)->assertUnprocessable()->assertJsonValidationErrors('items.0.modifiers', 'error.fields');
        $this->assertUnposted();
        $option->update(['price_delta' => 1.25]);
        $receipt = $this->postOnce($decision);
        $this->assertSame($this->owner->id, $receipt['discountApprovedByUserId']);
        foreach (['subtotal', 'discount', 'total'] as $key) {
            $this->assertSame($summary[$key], $receipt[$key]);
        }
        $this->assertSame($line['discount']['reasonNote'], $receipt['items'][0]['discount']['reasonNote']);
        $this->assertSame($summary['orderDiscount']['reasonNote'], $receipt['orderDiscount']['reasonNote']);
        $this->assertSame(array_column($summary['items'], 'orderDiscountShare'), array_column($receipt['items'], 'orderDiscountShare'));
        $this->assertDatabaseHas('cash_drawer_events', ['type' => 'sale', 'amount' => 17.61]);
        $this->assertDatabaseCount('cash_drawer_events', 2);
    }
}
