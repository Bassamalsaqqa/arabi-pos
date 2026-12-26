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
