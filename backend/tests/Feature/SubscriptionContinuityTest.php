<?php

namespace Tests\Feature;

use App\Http\Controllers\Api\CollectionReturnController;
use App\Http\Controllers\Api\CustomerPaymentController;
use App\Models\BusinessAuditLog;
use App\Models\PlatformAdmin;
use App\Models\PlatformAuditLog;
use App\Models\PlatformSubscription;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use App\Support\PlatformBillingService;
use App\Support\TicketRecovery;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Illuminate\Testing\TestResponse;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Tests\TestCase;

final class SubscriptionContinuityTest extends TestCase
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

    public function test_a_suspended_legacy_pro_trial_restores_only_its_audited_time_for_trade_and_menu(): void
    {
        $this->travelTo(CarbonImmutable::parse('2028-01-20 07:00 UTC'));
        $original = CarbonImmutable::parse('2028-01-15 10:15:30 UTC');
        $until = CarbonImmutable::parse('2028-02-15 10:15:30 UTC');
        $this->sub->update([
            'status' => 'suspended', 'billing_status' => 'paused', 'paused_from' => null,
            'billing_interval' => null, 'currency' => null, 'rate' => null, 'anchor_date' => null,
            'starts_at' => '2028-01-01', 'current_period_starts_at' => '2028-01-01',
            'trial_ends_at' => $original, 'current_period_ends_at' => $until, 'renews_at' => $until,
        ]);
        $admin = PlatformAdmin::create(['name' => 'Ops', 'email' => 'ops@example.test', 'active' => true, 'password' => 'example-test']);
        PlatformAuditLog::create(['platform_admin_id' => $admin->id, 'tenant_id' => $this->sub->tenant_id,
            'action' => 'subscription.extended', 'target_type' => 'subscription', 'target_id' => $this->sub->id,
            'after_json' => ['status' => 'trialing', 'currentPeriodEndsAt' => $until->toISOString(), 'renewsAt' => $until->toISOString()]]);
        $menu = $this->store->onlineMenu()->create(['slug' => 'trial-shop', 'enabled' => true,
            'published_at' => now()->subDays(10), 'service_modes' => ['pickup'], 'availability_override' => 'open']);
        $path = self::API.'public/menu/trial-shop';
        $basket = ['lines' => [['key' => $this->sale['items'][0]['productId'], 'quantity' => 1]]];
        $sale = fn (string $key) => $this->postJson(self::API.'orders', $this->sale, ['Idempotency-Key' => $key]);

        $migration = require database_path('migrations/2026_12_20_170300_preserve_platform_terms_and_collections.php');
        $migration->reconcileTrials();
        $this->getJson(self::API.'auth/me')->assertOk()->assertJsonPath('data.access.reason', 'paused');
        $sale('while-paused')->assertConflict()->assertJsonPath('error.access.reason', 'paused');
        $this->getJson($path)->assertNotFound();
        $this->postJson($path.'/check', $basket)->assertNotFound();
        $this->assertDatabaseHas('platform_subscriptions', ['id' => $this->sub->id, 'status' => 'suspended',
            'billing_status' => 'paused', 'trial_ends_at' => $original, 'original_trial_end' => null, 'revision' => 1]);

        Auth::forgetGuards();
        $this->withToken($admin->createToken('ops', ['admin.tenants.manage', 'admin.billing.manage'])->plainTextToken);
        $resume = fn () => $this->postJson(self::API.'admin/subscriptions/'.$this->sub->id.'/resume',
            ['revision' => 1, 'reason' => 'Resume original trial'], ['Idempotency-Key' => 'resume-trial']);
        $resume()->assertOk()->assertJsonPath('data.status', 'trialing')->assertJsonPath('data.access.mode', 'review')
            ->assertJsonPath('data.access.endsAt', $until->toISOString())->assertJsonPath('data.trialEndsAt', $until->toISOString());
        $resume()->assertOk()->assertJsonPath('data.revision', 2);
        $event = PlatformAuditLog::where('action', 'subscription.resumed')->sole();
        $this->assertSame($original->toISOString(), $event->before_json['trialEndsAt']);
        $this->assertSame($until->toISOString(), $event->after_json['trialEndsAt']);
        $this->assertDatabaseHas('platform_subscriptions', ['id' => $this->sub->id, 'original_trial_end' => $original,
            'trial_ends_at' => $until, 'current_period_ends_at' => $until, 'renews_at' => $until, 'billing_status' => 'ok']);
        $this->assertSame('trial', $this->store->tenant->fresh()->status);
        $this->assertSame('review', $this->signIn()['access']['mode']);
        $this->getJson($path)->assertOk();

        $this->travelTo($until->subSecond());
        $this->getJson(self::API.'auth/me')->assertOk()->assertJsonPath('data.access.reason', 'trial_ending')
            ->assertJsonPath('data.access.endsAt', $until->toISOString());
        $sale('just-before')->assertCreated();
        $this->assertSame('trial_ending', $this->signIn('cashier')['access']['reason']);
        $this->getJson($path)->assertOk();
        $this->postJson($path.'/check', $basket)->assertOk()->assertJsonPath('data.unavailable', []);

        $this->travelTo($until);
        $this->getJson(self::API.'auth/me')->assertOk()->assertJsonPath('data.access.reason', 'trial_expired');
        $sale('at-cutoff')->assertConflict()->assertJsonPath('error.access.reason', 'trial_expired');
        $this->getJson($path)->assertNotFound();
        $this->postJson($path.'/check', $basket)->assertNotFound();
        $this->assertTrue($menu->fresh()->enabled);
        $this->assertDatabaseCount('orders', 1);
    }

    public function test_an_open_shift_and_published_pro_menu_survive_review_but_honor_a_new_pause(): void
    {
        $this->store->tenant->update(['status' => 'active']);
        // The old conversion to Pro left the original trial end on the active subscription.
        $this->sub->update([
            'status' => 'active', 'trial_ends_at' => now()->subDays(136), 'billing_interval' => null,
            'rate' => null, 'currency' => null, 'anchor_date' => null,
            'starts_at' => now()->subDays(150), 'current_period_starts_at' => now()->subDays(150),
            'current_period_ends_at' => now()->subDays(120), 'renews_at' => now()->subDays(120),
        ]);
        $menu = $this->store->onlineMenu()->create(['slug' => 'market', 'enabled' => true,
            'published_at' => now()->subDays(130), 'service_modes' => ['pickup'], 'availability_override' => 'open']);
        $migration = require database_path('migrations/2026_12_20_170300_preserve_platform_terms_and_collections.php');
        $migration->markManualAccess();
        $this->getJson(self::API.'auth/me')->assertOk()->assertJsonPath('data.access.mode', 'review')
            ->assertJsonPath('data.access.endsAt', null);
        $this->getJson(self::API.'cash-sessions/current')->assertOk()->assertJsonPath('data.id', $this->id);
        $this->postJson(self::API.'orders', $this->sale, ['Idempotency-Key' => 'review-sale'])->assertCreated();
        $path = self::API.'public/menu/market';
        $basket = ['lines' => [['key' => $this->sale['items'][0]['productId'], 'quantity' => 1]]];
        $this->getJson($path)->assertOk()->assertJsonPath('data.slug', 'market');
        $this->postJson($path.'/check', $basket)->assertOk()->assertJsonPath('data.unavailable', []);
        $this->pause();
        $this->postJson(self::API.'orders', $this->sale, ['Idempotency-Key' => 'paused-sale'])->assertConflict();
        $this->getJson($path)->assertNotFound();
        $this->postJson($path.'/check', $basket)->assertNotFound();
        $this->assertTrue($menu->fresh()->enabled);
        $this->assertDatabaseCount('orders', 1);
    }

    public function test_exact_expiry_warns_all_sessions_then_stops_new_trading_without_logging_out_or_losing_history(): void
    {
        $expires = now()->addMinutes(2);
        $this->sub->update(['trial_ends_at' => $expires, 'grace_ends_at' => $expires->copy()->addMinute()]);
        $this->assertSame('warning', $this->signIn()['access']['mode']);
        $this->travelTo($expires);
        $this->getJson(self::API.'auth/me')->assertOk()->assertJsonPath('data.access.mode', 'grace');
        $this->postJson(self::API.'orders', $this->sale, ['Idempotency-Key' => 'one'])->assertCreated();
        $this->travelTo($this->sub->grace_ends_at);
        $this->getJson(self::API.'auth/me')->assertOk()->assertJsonPath('data.access.reason', 'trial_expired');
        foreach (['cash-sessions', 'cash-sessions/'.$this->id.'/events', 'orders', 'orders/refunds', 'held-orders',
            'staff/approvals', 'expenses', 'users', 'customers', 'products', 'inventory-transfers', 'purchase-orders',
            'products/import/apply', 'supplier-bills', 'stock-counts'] as $path) {
            $this->postJson(self::API.$path, $this->sale, ['Idempotency-Key' => 'two'])->assertConflict()
                ->assertJsonPath('error.code', 'subscription_restricted')->assertJsonPath('error.access.mode', 'restricted');
        }
        $this->patchJson(self::API.'store', ['name' => 'Changed'])->assertConflict();
        $this->deleteJson(self::API.'categories/'.$this->store->categories()->first()->id)->assertConflict();
        $this->getJson(self::API.'orders')->assertOk();
        $this->getJson(self::API.'orders.csv')->assertOk();
        $this->getJson(self::API.'reports/daily')->assertOk();
        $this->getJson(self::API.'cash-sessions/current')->assertOk()->assertJsonPath('data.id', $this->id);
        $this->getJson(self::API.'orders/checkout-result?cashSessionId='.$this->id, ['Idempotency-Key' => 'one'])->assertOk()->assertJsonPath('data.total', 10);
        $this->postJson(self::API.'cash-sessions/'.$this->id.'/close', ['review' => $this->drawerReview($this->id), 'closingAmount' => 10])->assertOk();
        $this->postJson(self::API.'orders/checkout-result', $this->sale, ['Idempotency-Key' => 'one'])->assertOk()
            ->assertJsonPath('data.matchedOrderId', $this->store->orders()->sole()->id);
        $this->postJson(self::API.'orders/checkout-result', $this->sale, ['Idempotency-Key' => 'missing'])->assertNotFound();
        $this->assertDatabaseCount('orders', 1);
        $this->assertSame(3.0, (float) $this->store->products()->sole()->stock_qty);
        $this->sub->update(['trial_ends_at' => now()->addMonth()]);
        $this->postJson(self::API.'cash-sessions', ['openingFloat' => 0], ['Idempotency-Key' => 'fresh'])->assertCreated();
    }

    public function test_lost_replies_replay_only_saved_documents_and_holds_can_be_released_and_closed(): void
    {
        $post = fn (string $path, array $body, string $id) => $this->postJson(self::API.$path, $body, ['Idempotency-Key' => $id]);
        $order = $post('orders', $this->sale, 'one')->assertCreated()->json('data.id');
        $hold = ['items' => $this->sale['items'], 'paymentMethod' => 'cash'];
        $ticket = $post('held-orders', $hold, 'save')->assertCreated()->json('data.id');
        $claimPath = 'held-orders/'.$ticket.'/claim';
        $claim = $post($claimPath, [], 'claim')->assertOk()->json('data.claim.id');
        $post('categories', ['name' => 'Produce'], 'category')->assertCreated();
        $this->pause();
        $post('cash-sessions', ['openingFloat' => 0], 'drawer')->assertOk();
        $post('orders', $this->sale, 'one')->assertOk()->assertJsonPath('data.id', $order);
        $post('orders', ['note' => 'other'] + $this->sale, 'one')->assertUnprocessable();
        $post('orders', $this->sale, 'save')->assertConflict();
        $post('held-orders', $hold, 'save')->assertOk()->assertJsonPath('data.id', $ticket);
        $post('held-orders', $hold, 'save-new')->assertConflict();
        $post($claimPath, [], 'claim')->assertOk();
        $post('categories', ['name' => 'Produce'], 'category')->assertOk();
        $post('categories', ['name' => 'Drinks'], 'category')->assertConflict();
        $post('held-orders/'.$ticket.'/release', ['claimId' => $claim, 'claimKey' => 'claim', 'confirmedUnpaid' => true], 'release')->assertOk();
        $post($claimPath, [], 'claim-fresh')->assertConflict();
        $post('held-orders/'.$ticket.'/cancel', [], 'cancel')->assertOk();
        $this->postJson(self::API.'cash-sessions/'.$this->id.'/close', ['review' => $this->drawerReview($this->id), 'closingAmount' => 10])->assertOk();
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('held_orders', 1);
        $this->assertDatabaseCount('categories', 2);
    }

    public function test_verified_pending_tender_requires_one_exact_manager_decision_and_never_collects_twice(): void
    {
        $this->pause();
        $this->assertSame('paused', $this->signIn('cashier')['access']['reason']);
        $path = self::API.'staff/settlements';
        $op = ['path' => 'orders', 'idempotencyKey' => 'paid-before-cutoff', 'body' => $this->sale];
        $approval = ['action' => 'pos.settlement', 'approverUserId' => $this->owner->id, 'pin' => '1234', 'operation' => $op];
        $this->postJson($path, $approval)->assertUnprocessable();
        $approval += ['verified' => true, 'reason' => 'Counted the cash already received'];
        $this->postJson($path, ['operation' => ['path' => 'products'] + $op] + $approval)->assertUnprocessable();
        $this->postJson($path, ['approverUserId' => $this->cashier->id, 'pin' => '4321'] + $approval)->assertUnprocessable();
        $posted = $this->postJson($path, $approval)->assertCreated()->assertJsonPath('data.total', 10);
        $this->postJson($path, $approval)->assertOk()->assertJsonPath('data.id', $posted->json('data.id'));
        $headers = ['Idempotency-Key' => 'paid-before-cutoff'];
        $this->postJson(self::API.'orders', ['note' => 'New'] + $this->sale, $headers)->assertUnprocessable();
        $this->postJson(self::API.'orders', $this->sale, $headers)->assertOk();
        $this->postJson(self::API.'orders', $this->sale, ['Idempotency-Key' => 'new'])->assertConflict();
        $this->assertSame($approval['reason'], BusinessAuditLog::where('action', 'settlement.recorded')->sole()->metadata['reason']);
        $this->assertDatabaseCount('orders', 1);
        $this->assertSame(3.0, (float) $this->store->products()->sole()->stock_qty);
    }

    public function test_a_supervisor_can_confirm_returned_tender_and_fence_replay_after_renewal(): void
    {
        $this->pause();
        $path = self::API.'cash-sessions/recoveries';
        $ticket = ['cashierId' => $this->cashier->id, 'registerId' => null, 'key' => 'unposted', 'kind' => 'sale', 'cashSessionId' => $this->id];
        $review = $this->postJson($path.'/inspect', $ticket)->assertOk()->assertJsonPath('data.status', 'unposted')->json('data.review');
        $this->sub->update(['status' => 'trialing', 'billing_status' => 'ok']);
        $this->postJson($path, $ticket + ['status' => 'unposted', 'verified' => true, 'reason' => 'Returned', 'observed' => []],
            ['Idempotency-Key' => 'no-review'])->assertUnprocessable();
        $ticket['review'] = $review;
        $this->postJson($path, $ticket + ['status' => 'unposted', 'verified' => true, 'reason' => 'Returned to customer',
            'observed' => [['method' => 'cash', 'amount' => 10]]], ['Idempotency-Key' => 'fence'])->assertOk();
        $this->postJson(self::API.'cash-sessions/'.$this->id.'/close', ['review' => $this->drawerReview($this->id), 'closingAmount' => 0])->assertOk();
        $this->sub->update(['status' => 'trialing', 'billing_status' => 'ok']);
        $this->signIn('cashier');
        $this->postJson(self::API.'orders', $this->sale, ['Idempotency-Key' => 'unposted'])->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['reconciled']]]);
        $this->assertDatabaseCount('orders', 0);
    }

    public function test_only_owner_can_restore_the_last_register_to_close_a_zero_drawer(): void
    {
        $register = $this->store->registers()->create(['name' => 'Desk', 'code' => 'D1', 'active' => false]);
        $path = self::API.'registers/'.$register->id;
        $this->pause();
        $this->signIn('cashier');
        $this->patchJson($path, ['active' => true])->assertForbidden();
        $this->signIn();
        $this->patchJson($path, ['active' => true, 'name' => 'Other'])->assertConflict();
        $this->patchJson($path, ['active' => true])->assertOk();
        $this->postJson(self::API.'registers/select', ['registerId' => $register->id])->assertOk();
        $this->postJson(self::API.'cash-sessions/'.$this->id.'/close', ['review' => $this->drawerReview($this->id), 'closingAmount' => 0])->assertOk();
        $this->patchJson($path, ['active' => false])->assertConflict();
    }

    private function verify(string $path, array $body, string $key, ?string $password = null, ?int $returned = null): TestResponse
    {
        return $this->postJson(self::API.'staff/settlements', [
            'approverUserId' => $this->owner->id, ...($password === null ? ['pin' => '1234'] : ['password' => $password]),
            'verified' => true, 'reason' => 'Checked against the drawer or terminal',
            ...($returned === null ? [] : ['returnedCashCents' => $returned]),
            'operation' => ['path' => $path, 'idempotencyKey' => $key, 'body' => $body],
        ]);
    }

    public function test_new_owner_without_pin_can_verify_a_sale_once_even_if_renewed_during_review(): void
    {
        $this->store->users()->updateExistingPivot($this->owner->id, ['pin' => null]);
        $this->pause();
        $this->verify('orders', $this->sale, 'paid', 'incorrect')->assertUnprocessable();
        $this->verify('orders', $this->sale, 'paid')->assertUnprocessable();
        $this->sub->update(['status' => 'trialing', 'billing_status' => 'ok']);
        $this->verify('orders', $this->sale, 'paid', 'example-test')->assertCreated();
        $this->verify('orders', $this->sale, 'paid', 'example-test')->assertOk();
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('approval_grants', 0);
        $this->assertStringNotContainsString('example-test', json_encode(BusinessAuditLog::all()));
    }

    public function test_a_restricted_cash_collection_uses_the_same_open_drawer_and_exact_replay(): void
    {
        $customer = $this->store->customers()->create(['name' => 'Customer', 'active' => true, 'total_debt' => 0]);
        $path = "customers/{$customer->id}";
        $this->postJson(self::API.$path.'/opening-balance', ['amount' => 32, 'effectiveDate' => now()->toDateString(), 'note' => 'Opening'],
            ['Idempotency-Key' => 'debt'])->assertCreated();
        $this->pause();
        $pay = ['amount' => 20, 'method' => 'cash', 'cashSessionId' => $this->id];
        $this->verify($path.'/payments', $pay, 'saved')->assertCreated()->assertJsonPath('data.balanceAfter', 12);
        $this->verify($path.'/payments', $pay, 'saved')->assertOk();
        $this->postJson(self::API.'cash-sessions/'.$this->id.'/close', ['review' => $this->drawerReview($this->id), 'closingAmount' => 20])->assertOk()->assertJsonPath('data.difference', 0);
        $this->verify($path.'/payments', ['amount' => 10] + $pay, 'other')->assertUnprocessable();
        $this->assertSame(1, BusinessAuditLog::where('action', 'settlement.recorded')->count());
    }

    public function test_a_supervisor_who_was_demoted_while_waiting_cannot_cancel_a_pending_return(): void
    {
        $buyer = $this->store->customers()->create(['name' => 'Customer', 'active' => true, 'total_debt' => 25]);
        $path = self::API."customers/{$buyer->id}/payments";
        $paid = $this->postJson($path, ['amount' => 5, 'method' => 'transfer'], ['Idempotency-Key' => 'paid'])->assertCreated()->json('data.id');
        $input = ['reason' => 'Wrong account', 'expectedRegisterId' => null];
        $claim = $this->postJson("$path/$paid/reserve-return", $input, ['Idempotency-Key' => 'started'])->assertCreated()->json('data.id');

        // The request passed middleware before an owner changed the employee's branch role.
        $this->cashier->stores()->updateExistingPivot($this->store->id, ['role' => 'manager']);
        $actor = $this->cashier;
        $actor->withAccessToken($actor->createToken('till', ['expenses.write', 'store:'.$this->store->id])->accessToken->refresh());
        $request = Request::create(self::API."cash-sessions/collection-returns/$claim/resolve", 'POST', [
            'decision' => 'cancelled', 'reason' => 'No refund', 'verified' => true, 'stopped' => true,
        ]);
        $request->setUserResolver(fn () => $actor);
        $request->headers->set('Idempotency-Key', 'waited');
        $actor->stores()->updateExistingPivot($this->store->id, ['role' => 'cashier']);
        $actor->tokens()->delete();
        try {
            app(CollectionReturnController::class)->resolve(
                $request, $this->store, $claim, app(CustomerPaymentController::class));
            $this->fail('A demoted supervisor cancelled a pending return.');
        } catch (HttpException $error) {
            $this->assertContains($error->getStatusCode(), [401, 403]);
        }
        $this->assertDatabaseHas('collection_return_claims', ['id' => $claim, 'active' => true]);
    }

    public function test_recovery_preserves_the_original_drawer_register_and_identifies_the_reviewing_till(): void
    {
        $first = $this->store->registers()->create(['name' => 'Till one', 'code' => 'A', 'active' => true]);
        $second = $this->store->registers()->create(['name' => 'Till two', 'code' => 'B', 'active' => true]);
        $this->postJson(self::API.'registers/select', ['registerId' => $first->id])->assertOk();
        $buyer = $this->store->customers()->create(['name' => 'Customer', 'active' => true, 'total_debt' => 25]);
        $path = self::API."customers/{$buyer->id}/payments";
        $paid = $this->postJson($path, ['amount' => 12.35, 'method' => 'cash', 'cashSessionId' => $this->id],
            ['Idempotency-Key' => 'paid'])->assertCreated()->json('data.id');
        $input = ['reason' => 'Wrong account', 'expectedRegisterId' => $first->id];
        $claim = $this->postJson("$path/$paid/reserve-return", $input, ['Idempotency-Key' => 'started'])->assertCreated()->json('data.id');
        $this->signIn();
        $this->postJson(self::API.'registers/select', ['registerId' => $second->id])->assertOk();
        $this->postJson(self::API."cash-sessions/collection-returns/$claim/resolve", [
            'reason' => 'Checked till one', 'stopped' => true, 'verified' => true, 'decision' => 'returned',
        ], ['Idempotency-Key' => 'resolved'])->assertOk();
        $this->assertDatabaseHas('cash_drawer_events', ['register_id' => $first->id, 'type' => 'collection_reversal', 'amount' => -12.35]);
        $review = BusinessAuditLog::where('action', 'collection_return.resolved')->sole();
        $this->assertSame($second->id, $review->metadata['reviewRegisterId']);
        $this->assertSame($this->owner->id, $review->user_id);
        $this->assertEquals(25, $buyer->fresh()->total_debt);
    }

    public function test_another_supervisor_can_record_a_verified_payout_after_the_operator_loses_access(): void
    {
        $this->cashier->stores()->updateExistingPivot($this->store->id, ['role' => 'manager']);
        $this->signIn('cashier');
        $buyer = $this->store->customers()->create(['name' => 'Customer', 'active' => true, 'total_debt' => 25]);
        $path = self::API."customers/{$buyer->id}/payments";
        $paid = $this->postJson($path, ['amount' => 12.35, 'method' => 'card', 'terminalConfirmed' => true],
            ['Idempotency-Key' => 'paid'])->assertCreated()->json('data.id');
        $input = ['reason' => 'Wrong account', 'expectedRegisterId' => null];
        $held = $this->postJson("$path/$paid/reserve-return", $input, ['Idempotency-Key' => 'started'])->assertCreated()->json('data.id');
        $this->cashier->stores()->updateExistingPivot($this->store->id, ['role' => 'cashier']);
        $this->signIn('cashier');
        $open = self::API.'cash-sessions/collection-returns';
        $resolve = "$open/$held/resolve";
        $this->getJson($open)->assertForbidden();
        $this->postJson($resolve, [])->assertForbidden();
        $this->postJson("$path/$paid/reserve-return", $input, ['Idempotency-Key' => 'again'])->assertForbidden();
        $this->cashier->update(['active' => false]);
        $this->signIn();
        $this->pause();
        $this->getJson($open)->assertOk()->assertJsonPath('data.0.operator', 'cashier');
        $this->postJson(self::API.'cash-sessions/'.$this->id.'/close', ['review' => $this->drawerReview($this->id), 'closingAmount' => 0])->assertOk();
        $this->store->registers()->create(['name' => 'Old counter', 'code' => 'OLD', 'active' => false]);
        $decision = ['stopped' => true, 'verified' => true, 'reason' => 'Matched with processor ledger', 'decision' => 'returned'];
        $confirm = ['Idempotency-Key' => 'verified'];
        $this->postJson($resolve, $decision, $confirm)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['terminalConfirmed']]]);
        $decision += ['terminalConfirmed' => true, 'terminalReference' => 'BANK-300'];
        $this->postJson($resolve, $decision, $confirm)->assertOk();
        $this->postJson($resolve, $decision, $confirm)->assertOk();
        $this->postJson($resolve, $decision, ['Idempotency-Key' => 'late'])->assertUnprocessable();
        $this->getJson($open)->assertJsonCount(0, 'data');
        $this->assertEquals(25, $buyer->fresh()->total_debt);
        $this->assertDatabaseCount('customer_debt_movements', 2);
        $this->assertDatabaseHas('customer_debt_movements', ['reversal_of_id' => $paid, 'terminal_reference' => 'BANK-300',
            'created_by_user_id' => $this->owner->id, 'amount' => 12.35]);
        $this->postJson(self::API.'cash-sessions/recoveries/inspect', [
            'kind' => 'reversal', 'key' => 'started', 'subjectId' => $buyer->id,
            'registerId' => null, 'cashierId' => $this->cashier->id, 'cashSessionId' => null,
        ])->assertOk()->assertJsonPath('data.status', 'posted')->assertJsonPath('data.total', 12.35);
        $this->assertSame(1, BusinessAuditLog::where('action', 'collection_return.resolved')->count());
        $this->assertDatabaseCount('cash_drawer_events', 1);
    }

    public function test_a_terminal_collection_and_a_reversal_match_the_verified_evidence_and_are_replayable(): void
    {
        $customer = $this->store->customers()->create(['name' => 'Customer', 'active' => true, 'total_debt' => 0]);
        $path = "customers/{$customer->id}";
        $this->postJson(self::API.$path.'/opening-balance', ['amount' => 32, 'effectiveDate' => now()->toDateString(), 'note' => 'Opening'],
            ['Idempotency-Key' => 'debt'])->assertCreated();
        $this->pause();
        $path .= '/payments';
        $pay = ['amount' => 12.35, 'method' => 'card', 'terminalConfirmed' => true, 'terminalReference' => '1001'];
        $this->postJson(self::API.$path, $pay, ['Idempotency-Key' => 'new'])->assertConflict();
        $id = $this->verify($path, $pay, 'pay')->assertCreated()->assertJsonPath('data.balanceAfter', 19.65)->json('data.id');
        $this->verify($path, ['terminalReference' => 'changed'] + $pay, 'pay')->assertUnprocessable();
        $this->postJson(self::API.$path, $pay, ['Idempotency-Key' => 'pay'])->assertOk()->assertJsonPath('data.id', $id);
        $reserve = self::API.$path.'/'.$id.'/reserve-return';
        $input = ['reason' => 'Wrong account', 'expectedRegisterId' => null];
        $this->postJson($reserve, $input, ['Idempotency-Key' => 'correct'])->assertConflict();
        $this->sub->update(['status' => 'trialing', 'billing_status' => 'ok']);
        $held = $this->postJson($reserve, $input, ['Idempotency-Key' => 'correct'])->assertCreated()->json('data.id');
        $this->pause();
        $path .= '/'.$id.'/reverse';
        $correction = ['terminalConfirmed' => true, 'terminalReference' => '1002', 'reason' => 'Wrong account',
            'fundsReturned' => true, 'claimId' => $held];
        $this->verify($path, $correction, 'correct')
            ->assertCreated()->assertJsonPath('data.balanceAfter', 32);
        $this->postJson(self::API.$path, $correction, ['Idempotency-Key' => 'correct'])->assertOk();
        $this->postJson(self::API.'cash-sessions/recoveries/inspect', [
            'kind' => 'reversal', 'key' => 'correct', 'registerId' => null, 'cashSessionId' => null,
            'subjectId' => $customer->id, 'cashierId' => $this->owner->id,
        ])->assertOk()->assertJsonPath('data.number', 'CR-000003')->assertJsonPath('data.status', 'posted');
        $this->assertDatabaseCount('customer_debt_movements', 3);
        $this->assertDatabaseCount('orders', 0);
        $this->assertSame(2, BusinessAuditLog::where('action', 'settlement.recorded')->count());
    }

    public function test_verified_cash_payouts_match_the_exact_receipt_amount_and_cannot_be_posted_twice(): void
    {
        $cases = [];
        foreach (['void', 'refund'] as $kind) {
            $sale = $this->postJson(self::API.'orders', $this->sale, ['Idempotency-Key' => 'sale-'.$kind])->assertCreated()->json('data');
            if ($kind === 'void') {
                $cases[$kind] = ['orders/'.$sale['id'].'/void', ['reason' => 'Incorrect ticket']];
            } else {
                $refund = ['originalOrderId' => $sale['id'], 'cashSessionId' => $this->id, 'mode' => 'refund', 'refundMethod' => 'original', 'reasonCode' => 'wrong_item',
                    'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']]];
                $refund['quoteId'] = $this->postJson(self::API.'orders/refunds/quote', $refund)->assertOk()->json('data.quoteId');
                $cases[$kind] = ['orders/refunds', $refund];
            }
        }
        $this->pause();
        foreach ($cases as $key => [$path, $body]) {
            $this->verify($path, $body, $key)->assertUnprocessable();
            $this->verify($path, $body, $key, returned: 999)->assertUnprocessable();
            $this->verify($path, ['terminalConfirmed' => true] + $body, $key, returned: 1000)->assertUnprocessable();
            $this->travel(61)->seconds();
            $document = $this->verify($path, $body, $key, returned: 1000)->assertSuccessful()->json('data.id');
            $this->verify($path, $body, $key, returned: 1000)->assertOk()->assertJsonPath('data.id', $document);
            $this->travel(61)->seconds();
            $this->verify($path, $body, $key, returned: 1001)->assertUnprocessable();
        }
        $this->getJson(self::API.'cash-sessions/'.$this->id.'/stats')->assertOk()->assertJsonPath('data.expectedCash', 0);
        $this->assertSame([1000, 1000], BusinessAuditLog::where('action', 'settlement.recorded')->get()->pluck('metadata.returnedCashCents')->all());
        $this->assertDatabaseCount('orders', 3);
        $this->assertSame(4.0, (float) $this->store->products()->sole()->stock_qty);
    }

    public function test_a_split_receipt_requires_both_terminal_confirmation_and_the_exact_cash_component(): void
    {
        $sale = ['payments' => [
            ['method' => 'cash', 'amount' => 3.05, 'tenderedAmount' => 5, 'changeAmount' => 1.95],
            ['method' => 'card', 'amount' => 6.95, 'terminalConfirmed' => true],
        ]] + $this->sale;
        $id = $this->postJson(self::API.'orders', $sale, ['Idempotency-Key' => 'split'])->assertCreated()->json('data.id');
        $body = ['reason' => 'Incorrect ticket', 'expectedRegisterId' => null];
        $this->postJson(self::API."orders/$id/card-return", ['kind' => 'void', 'body' => $body], ['Idempotency-Key' => 'payout'])->assertCreated();
        $this->pause();
        $path = 'orders/'.$id.'/void';
        $proof = $body + ['terminalConfirmed' => true, 'terminalReference' => 'T1'];
        $this->verify($path, $proof, 'payout')->assertUnprocessable();
        $this->verify($path, $proof, 'payout', returned: 500)->assertUnprocessable();
        $this->verify($path, ['reason' => 'Incorrect ticket'], 'payout', returned: 305)->assertUnprocessable();
        $this->getJson(self::API.'cash-sessions/'.$this->id.'/stats')->assertOk()->assertJsonPath('data.expectedCash', 3.05);
        $this->verify($path, $proof, 'payout', returned: 305)->assertOk()->assertJsonPath('data.status', 'voided');
        $this->getJson(self::API.'cash-sessions/'.$this->id.'/stats')->assertOk()->assertJsonPath('data.expectedCash', 0);
    }

    public function test_a_verified_card_reversal_must_match_the_original_tender_and_document(): void
    {
        $card = ['payments' => [['method' => 'card', 'amount' => 10, 'terminalConfirmed' => true, 'terminalReference' => 'A1']]] + $this->sale;
        $cashId = $this->postJson(self::API.'orders', $this->sale, ['Idempotency-Key' => 'cash'])->assertCreated()->json('data.id');
        $cardId = $this->postJson(self::API.'orders', $card, ['Idempotency-Key' => 'card'])->assertCreated()->json('data.id');
        $body = ['reason' => 'Mistake', 'expectedRegisterId' => null];
        $headers = ['Idempotency-Key' => 'card-void'];
        $this->postJson(self::API."orders/$cardId/card-return", ['kind' => 'void', 'body' => $body], $headers)->assertCreated();
        $this->pause();
        $cash = 'orders/'.$cashId.'/void';
        $path = 'orders/'.$cardId.'/void';
        $input = $body + ['terminalConfirmed' => true, 'terminalReference' => 'R1'];
        $this->verify($cash, $input, 'cash-void')->assertUnprocessable();
        $this->verify($path, $input, 'card-void')->assertOk()->assertJsonPath('data.status', 'voided');
        $this->postJson(self::API.$path, $input, $headers)->assertOk();
        $this->postJson(self::API.$path, ['reason' => 'Changed'] + $input, $headers)->assertUnprocessable();
        $this->getJson(self::API.'cash-sessions/'.$this->id.'/stats')->assertOk()->assertJsonPath('data.expectedCash', 10);
        $this->assertSame($cardId, BusinessAuditLog::where('action', 'settlement.recorded')->sole()->target_id);
    }

    public function test_a_paused_cashier_can_check_only_their_approved_drawer_move_without_changing_it(): void
    {
        $this->signIn('cashier');
        $path = 'cash-sessions/'.$this->id.'/events';
        $body = ['type' => 'pay_in', 'amount' => 4.35, 'expectedRegisterId' => null, 'reasonCode' => 'Change'];
        $approval = ['approverUserId' => $this->owner->id, 'pin' => '1234', 'action' => 'cash.adjust',
            'operation' => ['path' => $path, 'body' => $body]];
        $grant = $this->postJson(self::API.'staff/approvals', $approval)->assertCreated()->json('data.token');
        $event = $this->postJson(self::API.$path, $body, ['X-Approval-Token' => $grant, 'Idempotency-Key' => 'change'])
            ->assertCreated()->json('data.id');
        $this->pause();
        $lookup = self::API.'cash-sessions/recoveries';
        $ticket = ['key' => 'change', 'kind' => 'movement', 'cashierId' => $this->cashier->id,
            'registerId' => null, 'cashSessionId' => $this->id, 'movementType' => 'pay_in', 'movementAmount' => 4.35];
        $this->postJson($lookup.'/inspect', $ticket)->assertOk()->assertJsonPath('data.resolutionId', $event);
        $this->postJson($lookup.'/inspect', ['cashierId' => $this->owner->id] + $ticket)->assertForbidden();
        $this->postJson($lookup, $ticket)->assertForbidden();
        $this->getJson(self::API.$path.'?manual=1')->assertOk()->assertJsonPath('data.0.approvedByName', 'owner');
        $this->postJson(self::API.$path, $body, ['Idempotency-Key' => 'change'])->assertOk()->assertJsonPath('data.id', $event);
        $this->postJson(self::API.$path, $body, ['Idempotency-Key' => 'new'])->assertConflict()->assertJsonPath('error.code', 'subscription_restricted');
        $this->postJson(self::API.'staff/approvals', $approval)->assertConflict()->assertJsonPath('error.code', 'subscription_restricted');
        $this->signIn();
        $this->postJson($lookup.'/inspect', $ticket)->assertOk()->assertJsonPath('data.resolutionId', $event);
        $this->assertDatabaseCount('cash_drawer_events', 2);
    }

    public function test_a_cashier_can_get_a_close_approval_during_a_pause_without_seeing_the_blind_count(): void
    {
        $this->store->update(['settings' => ['cashControl' => ['blindClose' => true, 'varianceApprovalThreshold' => 0]]]);
        $this->pause();
        $this->signIn('cashier');
        $path = 'cash-sessions/'.$this->id.'/close';
        $input = ['review' => $this->drawerReview($this->id), 'closingAmount' => 3, 'varianceReason' => 'Overage'];
        $this->getJson(self::API.'cash-sessions/'.$this->id.'/stats')->assertOk()->assertJsonPath('data.expectedCash', null);
        $this->postJson(self::API.$path, $input)->assertUnprocessable();
        $grant = $this->postJson(self::API.'staff/approvals', [
            'approverUserId' => $this->owner->id, 'pin' => '1234', 'action' => 'cash.adjust',
            'operation' => ['path' => $path, 'body' => $input],
        ])->assertCreated()->assertJsonMissingPath('data.expectedCash')->json('data.token');
        $this->postJson(self::API.$path, $input, ['X-Approval-Token' => $grant])->assertOk()->assertJsonPath('data.difference', 3);
        $this->postJson(self::API.$path, $input)->assertOk();
    }

    public function test_a_prior_inspection_cannot_discard_a_sale_posted_during_the_review(): void
    {
        $this->pause();
        $path = self::API.'cash-sessions/recoveries';
        $ticket = ['cashierId' => $this->owner->id, 'registerId' => null, 'key' => 'old', 'kind' => 'sale', 'cashSessionId' => $this->id];
        $proof = $this->postJson($path.'/inspect', $ticket)->assertOk()->json('data.review');
        $this->sub->update(['status' => 'trialing', 'billing_status' => 'ok']);
        $review = ['status' => 'unposted', 'reason' => 'Verified', 'verified' => true, 'observed' => [], 'review' => $proof];
        $this->postJson($path, ['key' => 'other'] + $ticket + $review, ['Idempotency-Key' => 'other'])->assertUnprocessable();
        $this->postJson(self::API.'orders', $this->sale, ['Idempotency-Key' => 'old'])->assertCreated();
        $this->postJson($path, $ticket + $review, ['Idempotency-Key' => 'posted'])->assertUnprocessable();
        $this->assertSame(0, BusinessAuditLog::where('action', 'ticket.reconciled')->count());
        $this->assertDatabaseCount('orders', 1);
    }

    public function test_lookup_finds_interrupted_collections_without_writing_and_only_for_the_right_employee_and_account(): void
    {
        $customer = $this->store->customers()->create(['name' => 'Private name', 'active' => true, 'total_debt' => 50]);
        $path = self::API."customers/{$customer->id}/payments";
        $lookup = self::API.'cash-sessions/recoveries/inspect';
        $ticket = ['key' => 'card-p', 'kind' => 'collection', 'registerId' => null, 'cashSessionId' => null, 'cashierId' => $this->cashier->id, 'subjectId' => $customer->id];
        $this->signIn('cashier');
        $this->postJson($lookup, $ticket)->assertOk()->assertJsonPath('data.status', 'unposted');
        $this->postJson($lookup, ['cashierId' => $this->owner->id] + $ticket)->assertForbidden();
        $this->postJson($lookup, ['kind' => 'sale', 'cashSessionId' => $this->id] + $ticket)->assertForbidden();
        $pay = ['amount' => 15.30, 'method' => 'card', 'terminalConfirmed' => true, 'terminalReference' => 'a11'];
        $this->postJson($path, $pay, ['Idempotency-Key' => 'card-p'])->assertCreated();
        $this->pause();
        $found = $this->postJson($lookup, $ticket)->assertOk()->assertJsonPath('data.status', 'posted')
            ->assertJsonPath('data.number', 'CP-000001')->assertJsonPath('data.total', 15.3)->assertDontSee('Private name');
        $this->assertNotEmpty($found->json('data.resolutionId'));
        $this->postJson($lookup, ['subjectId' => $this->store->id] + $ticket)->assertForbidden();
        $this->postJson($lookup, ['cashSessionId' => $this->id] + $ticket)->assertForbidden();
        $this->assertSame(34.7, (float) $customer->refresh()->total_debt);
        $this->assertDatabaseCount('customer_debt_movements', 1);
    }

    public function test_a_supervisor_can_reconcile_an_unposted_collection_and_reject_late_delivery_even_after_renewal(): void
    {
        $customer = $this->store->customers()->create(['name' => 'A', 'active' => true, 'total_debt' => 50]);
        $path = "customers/{$customer->id}/payments";
        $ticket = ['key' => 'cash-c', 'kind' => 'collection', 'registerId' => null, 'cashSessionId' => $this->id, 'cashierId' => $this->cashier->id, 'subjectId' => $customer->id];
        $save = self::API.'cash-sessions/recoveries';
        $review = $this->postJson($save.'/inspect', $ticket)->assertOk()->assertJsonPath('data.status', 'unposted')->json('data.review');
        $ticket += ['status' => 'unposted', 'verified' => true, 'observed' => [['method' => 'cash', 'amount' => 5]], 'reason' => 'Returned 5'];
        $this->postJson($save, $ticket, ['Idempotency-Key' => 'blind'])->assertUnprocessable();
        $this->signIn('cashier');
        $this->postJson($save, $ticket + ['review' => $review], ['Idempotency-Key' => 'cashier'])->assertForbidden();
        $this->signIn();
        $this->postJson($save, $ticket + ['review' => $review], ['Idempotency-Key' => 'fix'])->assertOk();
        $this->signIn('cashier');
        $pay = ['method' => 'cash', 'amount' => 5, 'cashSessionId' => $this->id];
        $this->postJson(self::API.$path, $pay, ['Idempotency-Key' => 'cash-c'])->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['reconciled']]]);
        $this->verify($path, $pay, 'cash-c')->assertUnprocessable();
        $this->assertSame(50.0, (float) $customer->refresh()->total_debt);
        $this->assertDatabaseCount('customer_debt_movements', 0);
    }

    public function test_void_and_refund_results_are_readable_after_the_browser_loses_the_terminal_reply(): void
    {
        $card = ['payments' => [['method' => 'card', 'amount' => 10, 'terminalConfirmed' => true]]] + $this->sale;
        $lookup = self::API.'cash-sessions/recoveries/inspect';
        foreach (['void', 'refund'] as $kind) {
            $sale = $this->postJson(self::API.'orders', $card, ['Idempotency-Key' => 'order-'.$kind])->assertCreated()->json('data');
            $ticket = ['key' => 'result-'.$kind, 'kind' => $kind, 'cashierId' => $this->owner->id, 'subjectId' => $sale['id'], 'registerId' => null, 'cashSessionId' => $this->id];
            $headers = ['Idempotency-Key' => $ticket['key']];
            $this->postJson($lookup, $ticket)->assertOk()->assertJsonPath('data.status', 'unposted');
            $body = ['reason' => 'Incorrect item', 'expectedRegisterId' => null];
            $proof = ['terminalConfirmed' => true, 'terminalReference' => 'test-'.$kind];
            $reserve = self::API.'orders/'.$sale['id'].'/card-return';
            if ($kind === 'void') {
                $this->postJson($reserve, compact('kind', 'body'), $headers)->assertCreated();
                $this->postJson(self::API.'orders/'.$sale['id'].'/void', $proof + $body, $headers)->assertOk();
            } else {
                $refund = ['originalOrderId' => $sale['id'], 'cashSessionId' => $this->id, 'mode' => 'refund', 'refundMethod' => 'original', 'reasonCode' => 'wrong_item',
                    'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']]];
                $refund['quoteId'] = $this->postJson(self::API.'orders/refunds/quote', $refund)->assertOk()->json('data.quoteId');
                $body += $refund;
                $this->postJson($reserve, compact('kind', 'body'), $headers)->assertCreated();
                $this->postJson(self::API.'orders/refunds', $proof + $body, $headers)->assertCreated();
            }
            $this->postJson($lookup, $ticket)->assertOk()->assertJsonPath('data.status', 'posted')->assertJsonPath('data.total', 10);
        }
        $this->assertDatabaseCount('orders', 3);
        $this->assertSame(4.0, (float) $this->store->products()->sole()->stock_qty);
    }

    public function test_refund_and_void_cannot_arrive_late_once_a_supervisor_has_corrected_the_terminal(): void
    {
        $card = ['payments' => [['method' => 'card', 'amount' => 10, 'terminalConfirmed' => true]]] + $this->sale;
        $lookup = self::API.'cash-sessions/recoveries';
        $sale = $this->postJson(self::API.'orders', $card, ['Idempotency-Key' => 'sale'])->assertCreated()->json('data');
        $refund = ['originalOrderId' => $sale['id'], 'cashSessionId' => $this->id, 'mode' => 'refund', 'refundMethod' => 'original', 'reasonCode' => 'wrong_item',
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']]];
        $refund['quoteId'] = $this->postJson(self::API.'orders/refunds/quote', $refund)->assertOk()->json('data.quoteId');
        $proof = ['reason' => 'Incorrect item', 'terminalConfirmed' => true, 'terminalReference' => 'test-terminal'];
        foreach (['void', 'refund'] as $kind) {
            $ticket = ['key' => 'result-'.$kind, 'kind' => $kind, 'cashierId' => $this->owner->id, 'subjectId' => $sale['id'], 'registerId' => null, 'cashSessionId' => $this->id];
            $review = $this->postJson($lookup.'/inspect', $ticket)->assertOk()->assertJsonPath('data.status', 'unposted')->json('data.review');
            $this->postJson($lookup, $ticket + ['review' => $review, 'status' => 'unposted', 'verified' => true, 'observed' => [['method' => 'card', 'amount' => 10]], 'reason' => 'Reconciled before retry'],
                ['Idempotency-Key' => 'review-'.$kind])->assertOk();
            $command = $kind === 'void' ? 'orders/'.$sale['id'].'/void' : 'orders/refunds';
            $this->postJson(self::API.$command, $proof + $refund, ['Idempotency-Key' => $ticket['key']])->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['reconciled']]]);
            $this->verify($command, $proof + $refund, $ticket['key'])->assertUnprocessable();
        }
        $this->assertDatabaseCount('orders', 1);
        $this->assertSame('completed', $this->store->orders()->sole()->status);
    }

    public function test_the_scoped_documents_win_when_a_pre_upgrade_post_has_no_recovery_marker(): void
    {
        $customer = $this->store->customers()->create(['name' => 'Customer', 'active' => true, 'total_debt' => 21]);
        $pay = ['method' => 'card', 'amount' => 5, 'terminalConfirmed' => true];
        $path = self::API."customers/{$customer->id}/payments";
        $this->postJson($path, $pay, ['Idempotency-Key' => 'bank'])->assertCreated();
        $sale = $this->postJson(self::API.'orders', $this->sale, ['Idempotency-Key' => 'sale'])->assertCreated()->json('data');
        $refund = ['originalOrderId' => $sale['id'], 'cashSessionId' => $this->id, 'mode' => 'refund', 'refundMethod' => 'original', 'reasonCode' => 'wrong_item',
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']]];
        $refund['quoteId'] = $this->postJson(self::API.'orders/refunds/quote', $refund)->assertOk()->json('data.quoteId');
        $this->postJson(self::API.'orders/refunds', $refund, ['Idempotency-Key' => 'return'])->assertCreated();
        BusinessAuditLog::whereNotNull('reconciled_ticket')->update(['reconciled_ticket' => null]);
        $this->pause();
        $tickets = [
            ['key' => 'return', 'kind' => 'refund', 'subjectId' => $sale['id'], 'cashSessionId' => $this->id],
            ['key' => 'bank', 'kind' => 'collection', 'subjectId' => $customer->id, 'cashSessionId' => null],
        ];
        foreach ($tickets as $ticket) {
            $ticket += ['cashierId' => $this->owner->id, 'registerId' => null];
            $lookup = self::API.'cash-sessions/recoveries';
            $this->postJson($lookup.'/inspect', $ticket)->assertOk()->assertJsonPath('data.status', 'posted');
            $this->postJson($lookup, $ticket + ['status' => 'unposted', 'reason' => 'Check', 'verified' => true, 'observed' => [['amount' => 5, 'method' => 'card']]],
                ['Idempotency-Key' => 'correction-'.$ticket['kind']])->assertUnprocessable();
        }
        $this->postJson($path, $pay, ['Idempotency-Key' => 'bank'])->assertOk();
        $this->postJson(self::API.'orders/refunds', $refund, ['Idempotency-Key' => 'return'])->assertOk();
    }

    public function test_competing_cash_void_review_retires_only_the_losing_key_even_after_a_lost_response(): void
    {
        $sale = $this->postJson(self::API.'orders', $this->sale, ['Idempotency-Key' => 'sale'])->assertCreated()->json('data');
        $lookup = self::API.'cash-sessions/recoveries';
        $ticket = ['kind' => 'void', 'key' => 'lost', 'cashierId' => $this->owner->id, 'registerId' => null,
            'cashSessionId' => $this->id, 'subjectId' => $sale['id']];
        $before = $this->postJson($lookup.'/inspect', $ticket)->assertOk()->assertJsonPath('data.status', 'unposted')->json('data.review');
        $path = 'orders/'.$sale['id'].'/void';
        $body = ['reason' => 'Incorrect ticket', 'expectedRegisterId' => null];
        $this->postJson(self::API.$path, $body, ['Idempotency-Key' => 'winner'])->assertOk();
        $winner = BusinessAuditLog::where('action', 'order.voided')->sole();
        $this->postJson(self::API.$path, $body, ['Idempotency-Key' => 'lost'])->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['competingVoid', 'idempotencyKey']]]);
        $this->pause();
        $review = $this->postJson($lookup.'/inspect', $ticket)->assertOk()->assertJsonPath('data.status', 'voided_elsewhere')
            ->assertJsonPath('data.resolutionId', null)->assertJsonPath('data.documentId', $sale['id'])
            ->assertJsonPath('data.number', $sale['receiptNumber'])->assertJsonPath('data.total', 10)->json('data.review');
        $this->assertNotEmpty($review);
        $decision = $ticket + ['status' => 'voided_elsewhere', 'review' => $review, 'reason' => 'Drawer and receipt match one payout',
            'verified' => true, 'cashVerified' => true, 'observed' => [['method' => 'cash', 'amount' => 10]]];
        $headers = ['Idempotency-Key' => 'review-lost'];
        // A stale client only knows the old "no payout" checkbox.
        $legacy = $decision;
        unset($legacy['cashVerified']);
        $this->postJson($lookup, $legacy, $headers)->assertUnprocessable();
        foreach ([
            ['review' => $before, 'status' => 'unposted'], ['review' => $before], ['verified' => false], ['cashVerified' => false], ['reason' => ''],
            ['key' => 'different'], ['key' => 'winner'], ['cashierId' => $this->cashier->id], ['status' => 'posted'],
            ['observed' => [['method' => 'card', 'amount' => 10]]], ['observed' => [['method' => 'cash', 'amount' => 9.99]]],
        ] as $change) {
            $this->postJson($lookup, $change + $decision, $headers)->assertUnprocessable();
        }
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'ticket.reconciled']);
        $id = $this->postJson($lookup, $decision, $headers)->assertOk()->json('data.resolutionId');
        $this->assertNotSame($winner->id, $id);
        $this->postJson($lookup, $decision, $headers)->assertOk()->assertJsonPath('data.resolutionId', $id);
        $this->postJson($lookup, ['reason' => 'Changed'] + $decision, $headers)->assertUnprocessable();
        $this->postJson($lookup, $decision, ['Idempotency-Key' => 'second-review'])->assertUnprocessable();
        $this->postJson($lookup.'/inspect', $ticket)->assertOk()->assertJsonPath('data.status', 'voided_elsewhere')
            ->assertJsonPath('data.resolutionId', $id)->assertJsonPath('data.total', 10)->assertJsonMissingPath('data.review');
        $this->postJson($lookup.'/inspect', ['key' => 'winner'] + $ticket)->assertOk()
            ->assertJsonPath('data.status', 'posted')->assertJsonPath('data.resolutionId', $winner->id);
        $this->postJson($lookup.'/inspect', ['key' => 'different'] + $ticket)->assertOk()->assertJsonPath('data.resolutionId', null);
        $this->postJson(self::API.$path, $body, ['Idempotency-Key' => 'lost'])->assertUnprocessable();
        $this->verify($path, $body, 'lost', returned: 1000)->assertUnprocessable();
        $this->postJson(self::API.$path, $body, ['Idempotency-Key' => 'winner'])->assertOk();
        $audit = BusinessAuditLog::where('action', 'ticket.reconciled')->sole();
        $this->assertSame($id, $audit->id);
        $this->assertSame($this->owner->id, $audit->user_id);
        $this->assertSame(TicketRecovery::key('void', $this->owner->id, 'lost'), $audit->reconciled_ticket);
        $this->assertSame('voided_elsewhere', $audit->metadata['result']);
        $this->assertSame($winner->id, $audit->metadata['postedVoidId']);
        $this->assertTrue($audit->metadata['cashVerified']);
        $this->assertEquals($decision['observed'], $audit->metadata['observed']);
        $this->assertSame(1, BusinessAuditLog::where('action', 'order.voided')->count());
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'settlement.recorded']);
        $event = $this->store->cashSessions()->findOrFail($this->id)->drawerEvents()->where('type', 'void')->sole();
        $this->assertSame($sale['payments'][0]['id'], $event->source_id);
        $this->assertSame(-10.0, $event->amount);
        $product = $this->store->products()->sole();
        $this->assertSame(4.0, (float) $product->stock_qty);
        $this->assertSame(1.0, $product->stockMovements()->where('reference_type', 'order_void')->where('reference_id', $sale['id'])->sole()->delta);
        $this->postJson(self::API.'cash-sessions/'.$this->id.'/close', ['review' => $this->drawerReview($this->id), 'closingAmount' => 0])
            ->assertOk()->assertJsonPath('data.difference', 0);
    }

    public function test_competing_cash_void_preserves_staff_branch_register_drawer_and_review_identity(): void
    {
        $sale = $this->postJson(self::API.'orders', $this->sale, ['Idempotency-Key' => 'sale'])->assertCreated()->json('data.id');
        $this->signIn('cashier');
        $path = "orders/$sale/void";
        $body = ['reason' => 'Duplicate receipt', 'expectedRegisterId' => null];
        $grant = $this->postJson(self::API.'staff/approvals', [
            'action' => 'pos.void', 'approverUserId' => $this->owner->id, 'pin' => '1234',
            'operation' => ['path' => $path, 'body' => $body],
        ])->assertCreated()->json('data.token');
        $this->postJson(self::API.$path, $body, ['Idempotency-Key' => 'winner', 'X-Approval-Token' => $grant])->assertOk();
        $lookup = self::API.'cash-sessions/recoveries';
        $ticket = ['kind' => 'void', 'key' => 'lost', 'cashierId' => $this->cashier->id, 'registerId' => null,
            'cashSessionId' => $this->id, 'subjectId' => $sale];
        $cashierReview = $this->postJson($lookup.'/inspect', $ticket)->assertOk()->assertJsonPath('data.status', 'voided_elsewhere')->json('data.review');
        $decision = $ticket + ['status' => 'voided_elsewhere', 'review' => $cashierReview, 'reason' => 'Counted drawer',
            'verified' => true, 'cashVerified' => true, 'observed' => [['method' => 'cash', 'amount' => 10]]];
        $headers = ['Idempotency-Key' => 'manager-review'];
        $this->postJson($lookup, $decision, $headers)->assertForbidden();
        $this->postJson($lookup.'/inspect', ['cashierId' => $this->owner->id] + $ticket)->assertForbidden();
        $this->signIn();
        $this->postJson($lookup, $decision, $headers)->assertUnprocessable();
        $register = $this->store->registers()->create(['name' => 'Other', 'code' => 'B', 'active' => true]);
        foreach ([['cashierId' => $this->owner->id], ['registerId' => $register->id], ['cashSessionId' => $sale]] as $change) {
            $this->postJson($lookup.'/inspect', $change + $ticket)->assertForbidden();
        }
        $this->postJson($lookup.'/inspect', ['key' => ''] + $ticket)->assertUnprocessable();
        $review = $this->postJson($lookup.'/inspect', $ticket)->assertOk()->json('data.review');
        $this->postJson($lookup, ['review' => $review] + $decision, $headers)->assertOk();
        $audit = BusinessAuditLog::where('action', 'ticket.reconciled')->sole();
        $this->assertSame($this->cashier->id, $audit->target_id);
        $this->assertSame($this->owner->id, $audit->user_id);
        $this->postJson($lookup.'/inspect', ['subjectId' => $this->id] + $ticket)->assertForbidden();
        $this->postJson($lookup.'/inspect', ['registerId' => $register->id] + $ticket)->assertForbidden();

        $other = $this->store->tenant->stores()->create(['name' => 'Other', 'currency' => 'ILS']);
        $other->users()->attach($this->owner, ['role' => 'owner']);
        $other->users()->attach($this->cashier, ['role' => 'cashier']);
        $token = $this->postJson(self::API.'auth/select-store', ['storeId' => $other->id])->assertOk()->json('data.token');
        Auth::forgetGuards();
        $this->withToken($token)->postJson($lookup.'/inspect', $ticket)->assertNotFound();
        $this->postJson($lookup, ['review' => $review] + $decision, $headers)->assertUnprocessable();
        $this->assertSame(1, BusinessAuditLog::where('action', 'ticket.reconciled')->count());
    }

    public function test_competing_cash_void_requires_the_posted_cash_evidence_at_confirmation(): void
    {
        $id = $this->postJson(self::API.'orders', $this->sale, ['Idempotency-Key' => 'sale'])->assertCreated()->json('data.id');
        $this->postJson(self::API."orders/$id/void", ['reason' => 'Duplicate'], ['Idempotency-Key' => 'winner'])->assertOk();
        $ticket = ['kind' => 'void', 'key' => 'lost', 'cashierId' => $this->owner->id, 'registerId' => null,
            'cashSessionId' => $this->id, 'subjectId' => $id];
        $lookup = self::API.'cash-sessions/recoveries';
        $review = $this->postJson($lookup.'/inspect', $ticket)->assertOk()->json('data.review');
        $this->store->cashSessions()->findOrFail($this->id)->drawerEvents()->where('type', 'void')->update(['amount' => -9]);
        $this->postJson($lookup, $ticket + ['status' => 'voided_elsewhere', 'review' => $review, 'reason' => 'Counted drawer',
            'verified' => true, 'cashVerified' => true, 'observed' => [['method' => 'cash', 'amount' => 10]]],
            ['Idempotency-Key' => 'correction'])->assertForbidden();
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'ticket.reconciled']);
    }

    public function test_competing_cash_void_does_not_accept_a_card_or_mixed_receipt(): void
    {
        $input = ['payments' => [['method' => 'card', 'amount' => 7, 'terminalConfirmed' => true],
            ['method' => 'cash', 'amount' => 3, 'tenderedAmount' => 3]]] + $this->sale;
        $id = $this->postJson(self::API.'orders', $input, ['Idempotency-Key' => 'sale'])->assertCreated()->json('data.id');
        $body = ['reason' => 'Duplicate receipt', 'expectedRegisterId' => null];
        $headers = ['Idempotency-Key' => 'winner'];
        $this->postJson(self::API."orders/$id/card-return", ['kind' => 'void', 'body' => $body], $headers)->assertCreated();
        $this->postJson(self::API."orders/$id/void", ['terminalConfirmed' => true, 'terminalReference' => 'T1'] + $body, $headers)->assertOk();
        $ticket = ['kind' => 'void', 'key' => 'lost', 'cashierId' => $this->owner->id, 'registerId' => null,
            'cashSessionId' => $this->id, 'subjectId' => $id];
        $this->postJson(self::API.'cash-sessions/recoveries/inspect', $ticket)->assertForbidden();
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'ticket.reconciled']);
    }

    public function test_a_legacy_keyless_void_can_never_be_declared_unposted_or_rebound_to_a_new_command(): void
    {
        $card = ['payments' => [['method' => 'card', 'amount' => 10, 'terminalConfirmed' => true]]] + $this->sale;
        $sale = $this->postJson(self::API.'orders', $card, ['Idempotency-Key' => 'first'])->assertCreated()->json('data.id');
        $path = "orders/$sale/void";
        $proof = ['reason' => 'Wrong basket', 'terminalConfirmed' => true];
        $this->postJson(self::API.$path, ['expectedRegisterId' => null] + $proof)->assertUnprocessable();
        $this->postJson(self::API.$path, $proof)->assertUnprocessable();
        // Seed a pre-reservation keyless void. New card voids require a claim.
        $this->store->orders()->findOrFail($sale)->update(['status' => 'voided', 'voided_by_user_id' => $this->owner->id,
            'void_reason' => $proof['reason'], 'voided_at' => now()]);
        BusinessAuditLog::create(['store_id' => $this->store->id, 'user_id' => $this->owner->id,
            'action' => 'order.voided', 'target_type' => 'order', 'target_id' => $sale, 'metadata' => $proof]);
        $this->pause();
        $ticket = ['kind' => 'void', 'cashierId' => $this->owner->id, 'subjectId' => $sale, 'cashSessionId' => $this->id, 'registerId' => null, 'key' => 'later'];
        $this->postJson(self::API.'cash-sessions/recoveries/inspect', $ticket)->assertOk()->assertJsonPath('data.status', 'posted');
        $this->verify($path, $proof, 'later')->assertUnprocessable();
        $this->postJson(self::API.$path, $proof)->assertOk();
        $this->assertSame(0, BusinessAuditLog::where('action', 'settlement.recorded')->count());
    }

    public function test_recorded_money_is_bound_to_the_selected_active_register_including_manager_recovery(): void
    {
        $customer = $this->store->customers()->create(['name' => 'Customer', 'active' => true, 'total_debt' => 15]);
        $card = ['payments' => [['method' => 'card', 'amount' => 10, 'terminalConfirmed' => true]]] + $this->sale;
        $sale = $this->postJson(self::API.'orders', $card, ['Idempotency-Key' => 'orig'])->assertCreated()->json('data');
        $a = $this->store->registers()->create(['name' => 'A', 'code' => 'A', 'active' => true]);
        $b = $this->store->registers()->create(['name' => 'B', 'code' => 'B', 'active' => true]);
        $this->signIn();
        $this->postJson(self::API.'registers/select', ['registerId' => $b->id])->assertOk();
        Auth::forgetGuards();
        $stale = ['expectedRegisterId' => $a->id, 'terminalConfirmed' => true];
        $pay = ['method' => 'card', 'amount' => 5] + $stale;
        $path = "customers/{$customer->id}/payments";
        $void = 'orders/'.$sale['id'].'/void';
        $reverse = ['reason' => 'Missed item'] + $stale;
        $refund = ['originalOrderId' => $sale['id'], 'cashSessionId' => $this->id, 'mode' => 'refund', 'refundMethod' => 'original', 'reasonCode' => 'wrong_item',
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']]];
        $refund['quoteId'] = $this->postJson(self::API.'orders/refunds/quote', $refund)->assertOk()->json('data.quoteId');
        foreach ([$path => $pay, $void => $reverse, 'orders/refunds' => $refund + $stale] as $url => $body) {
            $this->postJson(self::API.$url, $body, ['Idempotency-Key' => 'misdirected'])->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['register']]]);
            $this->verify($url, $body, 'supervised')->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['register']]]);
        }
        $pay['expectedRegisterId'] = $b->id;
        $this->postJson(self::API.$path, $pay, ['Idempotency-Key' => 'ok'])->assertCreated();
        $b->update(['active' => false]);
        $this->postJson(self::API.$path, $pay, ['Idempotency-Key' => 'ok'])->assertOk();
        $this->postJson(self::API.$path, $pay, ['Idempotency-Key' => 'inactive'])->assertUnprocessable();
        $this->assertSame(10.0, (float) $customer->fresh()->total_debt);
        $this->assertSame('completed', $this->store->orders()->sole()->status);
    }

    public function test_a_transfer_can_be_checked_and_a_corrected_transfer_is_not_delivered_late(): void
    {
        $customer = $this->store->customers()->create(['name' => 'Customer', 'active' => true, 'total_debt' => 15]);
        $ticket = ['kind' => 'collection', 'cashierId' => $this->owner->id, 'subjectId' => $customer->id, 'cashSessionId' => null, 'registerId' => null, 'key' => 'bank'];
        $path = self::API.'cash-sessions/recoveries';
        $review = $this->postJson($path.'/inspect', $ticket)->assertOk()->json('data.review');
        $this->postJson($path, $ticket + ['review' => $review, 'status' => 'unposted', 'verified' => true, 'reason' => 'Bank rejected',
            'observed' => [['method' => 'transfer', 'amount' => 9]]], ['Idempotency-Key' => 'checked-bank'])->assertOk();
        $this->postJson(self::API."customers/{$customer->id}/payments", ['method' => 'transfer', 'amount' => 9],
            ['Idempotency-Key' => 'bank'])->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['reconciled']]]);
        $this->assertSame(15.0, (float) $customer->fresh()->total_debt);
    }
}
