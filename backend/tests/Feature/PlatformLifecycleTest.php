<?php

namespace Tests\Feature;

use App\Models\PlatformAdmin;
use App\Models\PlatformAuditLog;
use App\Models\PlatformPlan;
use App\Models\PlatformSubscription;
use App\Models\Store;
use App\Models\Tenant;
use App\Support\BillingCalendar;
use App\Support\PlanEntitlements;
use App\Support\PlatformBillingService;
use App\Support\SubscriptionAccess;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class PlatformLifecycleTest extends TestCase
{
    use RefreshDatabase;

    private Tenant $tenant;

    private PlatformSubscription $sub;

    private string $token;

    private const ROOT = '/api/v1/admin/';

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo(CarbonImmutable::parse('2028-01-31 07:00 UTC'));
        $this->token = PlatformAdmin::create(['name' => 'Ops', 'email' => 'ops@company.test', 'active' => true, 'password' => 'pass-test'])
            ->createToken('test', ['admin.tenants.manage', 'admin.billing.manage'])->plainTextToken;
        $this->tenant = Tenant::create(['name' => 'Shop', 'owner_name' => 'Owner', 'owner_email' => 'shop@company.test',
            'company_code' => 'shop', 'plan' => 'trial', 'status' => 'trial']);
        $this->sub = app(PlatformBillingService::class)->initialSubscription($this->tenant);
    }

    private function change(string $op, array $data = [], string $key = ''): TestResponse
    {
        $path = in_array($op, ['change-plan', 'renew'], true)
            ? 'tenants/'.$this->tenant->id.'/'.$op : 'subscriptions/'.$this->sub->id.($op === 'edit' ? '' : '/'.$op);
        $body = $data + ['revision' => $this->sub->fresh()->revision, 'reason' => 'Owner request'];
        if ($op === 'renew' && ! array_key_exists('expectedPeriodStart', $data)) {
            $sub = $this->sub->fresh();
            $early = in_array($sub->status, ['active', 'past_due'], true) && ! $sub->legacy_manual_access
                && $sub->current_period_ends_at->isFuture();
            $start = $early ? BillingCalendar::day(BillingCalendar::date($sub->current_period_ends_at)) : BillingCalendar::today();
            $body += [
                'expectedPeriodStart' => $start->toDateString(), 'expectedEarly' => $early,
                'expectedPeriodEnd' => BillingCalendar::next($start, $data['billingInterval'], $early ? $sub->anchor_date : null)->toDateString(),
            ];
        }
        $headers = ['Idempotency-Key' => $key ?: $op.'-'.$body['revision']];
        $this->withToken($this->token);

        return $op === 'edit' ? $this->patchJson(self::ROOT.$path, $body, $headers) : $this->postJson(self::ROOT.$path, $body, $headers);
    }

    public function test_new_terms_cannot_use_an_outdated_plan_even_when_its_price_is_unchanged(): void
    {
        $plan = PlatformPlan::findOrFail('plan_pro');
        $revision = $plan->revision;
        $plan->update(['revision' => $revision + 1, 'capabilities' => ['onlineMenu' => false]]);
        $this->change('renew', ['planRevision' => $revision] + $this->paid())->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['planRevision']]]);
        $this->assertSame('trialing', $this->sub->fresh()->status);
        $this->change('renew', ['planRevision' => $revision + 1] + $this->paid())->assertOk();
        $this->assertSame('active', $this->sub->fresh()->status);
    }

    public function test_renewal_requires_all_three_reviewed_values_and_immediate_changes_reject_each_one(): void
    {
        $url = self::ROOT.'tenants/'.$this->tenant->id;
        $today = ['expectedPeriodStart' => '2028-01-31', 'expectedPeriodEnd' => '2028-02-29', 'expectedEarly' => false];
        foreach ([[], ...array_map(fn ($key) => array_diff_key($today, [$key => true]), array_keys($today))] as $index => $partial) {
            $this->withToken($this->token)->postJson($url.'/renew',
                $this->paid() + $partial + ['planRevision' => 1, 'revision' => 1, 'reason' => 'Activate'],
                ['Idempotency-Key' => 'incomplete-'.$index])->assertUnprocessable();
        }
        $this->assertDatabaseCount('platform_audit_logs', 0);
        $this->change('renew', $this->paid() + $today)->assertOk();
        $this->travelTo(CarbonImmutable::parse('2028-02-10 07:00 UTC'));
        $next = ['expectedPeriodStart' => '2028-02-29', 'expectedPeriodEnd' => '2028-03-31', 'expectedEarly' => true];
        $basic = ['planId' => 'plan_basic', 'planRevision' => 1, 'rate' => 49, 'billingInterval' => 'monthly'];
        foreach ([$next, ['expectedEarly' => false], ['expectedPeriodStart' => null], ['expectedPeriodEnd' => '2028-03-31']] as $index => $dates) {
            $this->change('change-plan', $basic + $dates, 'future-'.$index)->assertUnprocessable();
        }
        $this->assertDatabaseCount('platform_audit_logs', 1);
        $this->assertTrue(PlanEntitlements::onlineMenu($this->tenant->fresh()));
        $this->assertSame('full', $this->state()['mode']);
        $this->assertSame('plan_pro', $this->sub->fresh()->plan_id);
        $this->change('renew', $this->paid() + $next)->assertOk()->assertJsonPath('data.periodEnd', '2028-03-31');
        $this->change('change-plan', $basic)->assertOk()->assertJsonPath('data.planId', 'plan_basic');
        $this->assertFalse(PlanEntitlements::onlineMenu($this->tenant->fresh()));
    }

    public function test_renewal_reconfirms_local_dates_after_midnight_or_crossing_the_service_boundary(): void
    {
        $day = ['expectedPeriodStart' => '2028-01-31', 'expectedPeriodEnd' => '2028-02-29', 'expectedEarly' => false];
        $this->travelTo(CarbonImmutable::parse('2028-01-31 22:01 UTC'));
        $this->change('renew', $this->paid() + $day)->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['expectedPeriodStart']]]);
        $this->assertSame('trialing', $this->sub->fresh()->status);
        $this->change('renew', $this->paid() + ['expectedPeriodStart' => '2028-02-01',
            'expectedPeriodEnd' => '2028-03-01', 'expectedEarly' => false])->assertOk();
        $this->travelTo($this->sub->fresh()->current_period_ends_at->addMinutes(10));
        $this->change('renew', $this->paid() + ['expectedPeriodStart' => '2028-03-01',
            'expectedPeriodEnd' => '2028-04-01', 'expectedEarly' => true])->assertUnprocessable();
    }

    public function test_unpaid_fees_are_not_reconciled_by_early_renewal_or_reactivation(): void
    {
        $this->change('renew', $this->paid())->assertOk();
        $this->change('edit', ['billingStatus' => 'overdue'])->assertOk();
        $this->change('renew', $this->paid())->assertOk()->assertJsonPath('data.billingStatus', 'overdue')
            ->assertJsonPath('data.access.reason', 'due');
        $this->change('pause')->assertOk();
        $this->change('cancel')->assertOk();
        $this->change('renew', $this->paid())->assertOk()->assertJsonPath('data.billingStatus', 'overdue');
        $this->change('edit', ['billingStatus' => 'ok', 'reason' => 'Transfer reconciled'])->assertOk()->assertJsonPath('data.access.mode', 'full');
    }

    public function test_unlocking_a_paused_trial_preserves_its_original_status_and_deadline(): void
    {
        $until = $this->sub->trial_ends_at->toISOString();
        $this->change('pause')->assertOk();
        $account = fn ($status) => $this->withToken($this->token)->patchJson(self::ROOT.'tenants/'.$this->tenant->id,
            ['status' => $status, 'reason' => 'Owner verification']);
        $account('suspended')->assertOk();
        $account('active')->assertOk()->assertJsonPath('data.status', 'trial');
        $this->change('resume')->assertOk()->assertJsonPath('data.status', 'trialing')->assertJsonPath('data.trialEndsAt', $until);
        $this->assertSame('trial', $this->tenant->fresh()->status);
    }

    public function test_a_legacy_payment_pause_allows_explicit_resume_but_not_a_silent_renewal(): void
    {
        $this->change('renew', $this->paid())->assertOk();
        $this->sub->fresh()->update(['billing_status' => 'paused']);
        $this->change('renew', $this->paid())->assertUnprocessable();
        $this->change('resume')->assertOk()->assertJsonPath('data.status', 'active')->assertJsonPath('data.billingStatus', 'ok');
    }

    public function test_grace_cannot_claim_to_reopen_a_manually_expired_subscription(): void
    {
        $this->change('renew', $this->paid())->assertOk();
        $this->sub->fresh()->update(['status' => 'expired']);
        $this->travelTo(CarbonImmutable::parse('2028-03-02'));
        $this->change('edit', ['graceEndsAt' => '2028-04-01'])->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['graceEndsAt']]]);
        $this->assertSame('restricted', $this->state()['mode']);
        $this->change('extend', ['currentPeriodEndsAt' => '2028-04-01'])->assertOk()->assertJsonPath('data.access.mode', 'full');
    }

    private function paid(): array
    {
        return ['planId' => 'plan_pro', 'rate' => 99, 'billingInterval' => 'monthly'];
    }

    private function state(): array
    {
        return SubscriptionAccess::for($this->tenant->fresh());
    }

    public function test_trial_due_grace_expiry_renewal_and_cancellation_are_independent_of_contact_edits(): void
    {
        $this->assertSame('full', $this->state()['mode']);
        $this->travelTo($this->sub->trial_ends_at->copy()->subDays(7));
        $this->assertSame('trial_ending', $this->state()['reason']);
        $this->change('edit', ['status' => 'active'])->assertUnprocessable();
        $this->change('edit', ['graceEndsAt' => '2028-02-11'])->assertUnprocessable();
        $this->change('edit', ['graceEndsAt' => '2028-02-16', 'billingStatus' => 'due'])->assertOk()
            ->assertJsonPath('data.billingStatus', 'due');
        $this->travelTo($this->sub->trial_ends_at);
        $this->assertSame('grace', $this->state()['mode']);
        $this->travelTo($this->sub->fresh()->grace_ends_at);
        $this->assertSame('restricted', $this->state()['mode']);
        $this->change('renew', $this->paid())->assertOk()->assertJsonPath('data.planId', 'plan_pro')
            ->assertJsonPath('data.status', 'active')->assertJsonPath('data.rate', 99)
            ->assertJsonPath('data.billingInterval', 'monthly')->assertJsonPath('data.access.reason', 'due');
        $this->change('edit', ['billingStatus' => 'ok', 'reason' => 'Reviewed outstanding fees'])->assertOk()
            ->assertJsonPath('data.access.mode', 'full');
        $this->assertSame('active', $this->tenant->fresh()->status);
        $this->change('cancel', ['reason' => ''])->assertUnprocessable();
        $this->change('cancel')->assertOk()->assertJsonPath('data.status', 'cancelled')->assertJsonPath('data.renewsAt', null);
        $this->change('resume')->assertUnprocessable();
        $this->change('change-plan', $this->paid())->assertUnprocessable();
        $this->change('extend', ['currentPeriodEndsAt' => '2028-08-15'])->assertUnprocessable();
        $this->assertSame('cancelled', $this->state()['reason']);
        $this->change('renew', $this->paid())->assertOk()->assertJsonPath('data.status', 'active')
            ->assertJsonPath('data.cancelledAt', null);
        $this->assertDatabaseCount('platform_subscriptions', 1);
    }

    public function test_early_renewal_clamps_each_anniversary_and_preserves_issued_terms(): void
    {
        $this->change('renew', $this->paid())->assertOk()->assertJsonPath('data.periodEnd', '2028-02-29');
        $this->change('renew', $this->paid())->assertOk()->assertJsonPath('data.periodEnd', '2028-03-31');
        $this->change('extend', ['currentPeriodEndsAt' => '2028-03-30'])->assertUnprocessable();
        $this->change('extend', ['currentPeriodEndsAt' => '2028-04-15'])->assertOk()->assertJsonPath('data.periodEnd', '2028-04-15');
        $this->change('edit', ['billingStatus' => 'due'])->assertOk();
        $this->change('pause')->assertOk()->assertJsonPath('data.access.mode', 'restricted');
        $this->change('resume')->assertOk()->assertJsonPath('data.billingStatus', 'due');
        $this->assertSame('warning', $this->state()['mode']);
    }

    public function test_plan_downgrade_preserves_records_rejects_stale_rates_and_explains_advisory_limits(): void
    {
        foreach (['Main', 'Annex'] as $name) {
            Store::create(['tenant_id' => $this->tenant->id, 'name' => $name, 'currency' => 'ILS']);
        }
        $this->change('change-plan', $this->paid())->assertOk()->assertJsonPath('data.status', 'trialing');
        $before = $this->sub->fresh();
        $update = fn (array $data) => $this->withToken($this->token)->patchJson(self::ROOT.'plans/plan_basic',
            $data + ['revision' => 1, 'reason' => 'Annual tariff'], ['Idempotency-Key' => 'pricing-'.count($data)]);
        $update(['currency' => 'USD'])->assertUnprocessable();
        $update(['monthlyPrice' => 8.215])->assertUnprocessable();
        $update(['monthlyPrice' => 51.25])->assertOk()->assertJsonPath('data.monthlyPrice', 51.25)
            ->assertJsonPath('data.limitsPolicy', 'advisory')->assertJsonPath('data.revision', 2);
        $update(['monthlyPrice' => 49, 'yearlyPrice' => 490])->assertUnprocessable();
        $basic = ['planId' => 'plan_basic', 'billingInterval' => 'monthly', 'rate' => 49];
        $this->change('change-plan', $basic)->assertUnprocessable();
        $this->change('change-plan', [...$basic, 'rate' => '51.25'])->assertOk()->assertJsonPath('data.rate', 51.25);
        $this->assertTrue($before->current_period_ends_at->equalTo($this->sub->fresh()->current_period_ends_at));
        $this->assertSame(2, $this->tenant->stores()->count());
        $this->withToken($this->token)->getJson(self::ROOT.'tenants/'.$this->tenant->id)->assertOk()
            ->assertJsonPath('data.tenant.storesCount', 2)->assertJsonPath('data.tenant.plan', 'basic');
        PlatformPlan::findOrFail('plan_pro')->update(['active' => false]);
        $this->change('change-plan', $this->paid())->assertUnprocessable();
        $this->assertSame('basic', $this->tenant->fresh()->plan);
    }

    public function test_stale_tabs_lost_replies_and_missing_subscriptions_require_explicit_action(): void
    {
        $input = $this->paid() + ['revision' => 1, 'expectedPeriodStart' => '2028-01-31',
            'expectedPeriodEnd' => '2028-02-29', 'expectedEarly' => false];
        $this->change('renew', $input, 'confirmed')->assertOk();
        $this->change('renew', $input, 'confirmed')->assertOk()->assertJsonPath('data.revision', 2);
        $this->change('renew', $input, 'another-tab')->assertUnprocessable();
        $this->assertDatabaseCount('platform_audit_logs', 1);
        $this->sub->delete();
        $this->assertSame('restricted', $this->state()['mode']);
        $this->withToken($this->token)->getJson(self::ROOT.'tenants/'.$this->tenant->id.'/subscription')->assertNotFound();
        $this->assertDatabaseCount('platform_subscriptions', 0);
        $response = $this->withToken($this->token)->postJson(self::ROOT.'tenants/'.$this->tenant->id.'/renew',
            ['revision' => 0, 'reason' => 'Confirmed existing subscription'] + $input,
            ['Idempotency-Key' => 'repair'])->assertOk();
        $this->assertSame('full', $response->json('data.access.mode'));
        $this->assertDatabaseCount('platform_subscriptions', 1);
    }

    public function test_renewal_cannot_replace_unexpired_billing_terms_or_skip_a_pause(): void
    {
        $this->change('renew', $this->paid())->assertOk();
        $this->travelTo(CarbonImmutable::parse('2028-02-10 07:00 UTC'));
        $this->change('renew', ['planId' => 'plan_basic', 'billingInterval' => 'monthly', 'rate' => 49])->assertUnprocessable();
        $this->change('renew', ['planId' => 'plan_pro', 'billingInterval' => 'yearly', 'rate' => 990])->assertUnprocessable();
        PlatformPlan::findOrFail('plan_pro')->update(['monthly_price' => 115]);
        $this->change('renew', ['rate' => 115] + $this->paid())->assertUnprocessable();
        $this->assertSame('pro', $this->tenant->fresh()->plan);
        $this->assertSame('99.00', $this->sub->fresh()->rate);
        $this->travelTo($this->sub->fresh()->current_period_ends_at);
        $this->change('renew', ['rate' => 115] + $this->paid())->assertOk();
    }

    public function test_a_paused_annual_subscription_cannot_be_shortened_by_a_new_monthly_renewal(): void
    {
        $this->change('renew', ['planId' => 'plan_pro', 'billingInterval' => 'yearly', 'rate' => 990])->assertOk();
        $this->change('pause')->assertOk();
        $this->change('renew', $this->paid())->assertUnprocessable();
        $this->change('change-plan', $this->paid())->assertUnprocessable();
        $this->change('resume')->assertOk()->assertJsonPath('data.periodEnd', '2029-01-31');
    }

    public function test_extension_preserves_a_later_grace_deadline(): void
    {
        $this->change('edit', ['graceEndsAt' => '2028-03-01'])->assertOk();
        $this->change('extend', ['currentPeriodEndsAt' => '2028-02-18'])->assertOk()->assertJsonPath('data.graceDate', '2028-03-01');
        $this->travelTo(CarbonImmutable::parse('2028-02-20'));
        $this->assertSame('grace', $this->state()['mode']);
        $this->change('extend', ['currentPeriodEndsAt' => '2028-04-01'])->assertOk()->assertJsonPath('data.graceDate', null);
    }

    private function legacyPeriod(): void
    {
        $this->tenant->update(['status' => 'active', 'plan' => 'pro']);
        $this->sub->update([
            'plan_id' => 'plan_pro', 'status' => 'active', 'trial_ends_at' => null,
            'billing_interval' => null, 'rate' => null, 'currency' => null, 'anchor_date' => null,
            'starts_at' => '2027-07-01', 'current_period_starts_at' => '2027-07-01',
            'current_period_ends_at' => '2027-07-31', 'renews_at' => '2027-07-31',
        ]);
    }

    private function snapshotManualAccess(): void
    {
        $migration = require database_path('migrations/2026_12_20_170300_preserve_platform_terms_and_collections.php');
        $migration->markManualAccess();
    }

    public function test_only_the_upgrade_snapshot_can_preserve_manual_access_and_it_never_posts_money(): void
    {
        $this->legacyPeriod();
        // Even a damaged managed subscription with all terms missing has no exemption by default.
        $this->assertSame('expired', $this->state()['reason']);
        $before = $this->sub->fresh()->getRawOriginal();
        $this->snapshotManualAccess();
        $recorded = $this->sub->fresh();
        $this->assertTrue($recorded->legacy_manual_access);
        unset($before['legacy_manual_access']);
        $this->assertSame($before, array_diff_key($recorded->getRawOriginal(), ['legacy_manual_access' => true]));
        $this->assertSame('pro', $this->tenant->fresh()->plan);
        $this->assertTrue((bool) $this->tenant->fresh()->billing_managed);
        $this->withToken($this->token)->getJson(self::ROOT.'tenants/'.$this->tenant->id.'/subscription')
            ->assertOk()->assertJsonPath('data.access.mode', 'review')->assertJsonPath('data.access.reason', 'legacy_terms')
            ->assertJsonPath('data.access.endsAt', null)->assertJsonPath('data.graceEndsAt', null)
            ->assertJsonPath('data.currentPeriodEndsAt', $recorded->current_period_ends_at->toISOString())
            ->assertJsonPath('data.billingInterval', null)->assertJsonPath('data.rate', null);
        $this->getJson(self::ROOT.'overview')->assertOk()
            ->assertJsonPath('data.incomplete', true)->assertJsonPath('data.unconfirmedSubscriptions', 1)
            ->assertJsonPath('data.activeSubscriptions', 0)->assertJsonPath('data.monthlyEstimate', 0)
            ->assertJsonPath('data.attention.0.reasons', ['legacy_terms'])->assertJsonPath('data.attention.0.access', 'review')
            ->assertJsonPath('data.attention.0.deadline', null);
        $this->change('edit', ['billingStatus' => 'ok', 'manualNote' => 'Contact owner'])->assertOk()
            ->assertJsonPath('data.access.mode', 'review');
        $this->change('renew', ['rate' => 1] + $this->paid())->assertUnprocessable();
        $this->assertSame('review', $this->state()['mode']);
        $this->change('renew', $this->paid())->assertOk()->assertJsonPath('data.access.mode', 'full')
            ->assertJsonPath('data.periodStart', '2028-01-31')->assertJsonPath('data.periodEnd', '2028-02-29');
        $this->assertFalse($this->sub->fresh()->legacy_manual_access);
        $this->travelTo($this->sub->fresh()->current_period_ends_at);
        $this->assertSame('expired', $this->state()['reason']);
        $this->assertDatabaseCount('platform_invoices', 0);
        $this->assertDatabaseCount('platform_invoice_events', 0);
    }

    public function test_renewal_starts_now_even_if_the_manual_access_window_ends_tomorrow(): void
    {
        $this->legacyPeriod();
        $this->sub->update(['trial_ends_at' => '2027-07-15']);
        $this->travelTo(CarbonImmutable::parse('2027-07-30 07:00 UTC'));
        $terms = ['planId' => 'plan_basic', 'billingInterval' => 'monthly', 'rate' => 49,
            'expectedPeriodStart' => '2027-07-30', 'expectedPeriodEnd' => '2027-08-30', 'expectedEarly' => false];

        // Missing pricing alone cannot displace an existing deadline.
        $this->change('renew', $terms, 'unmarked')->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['planId']]]);
        $this->snapshotManualAccess();
        $this->assertSame('review', $this->state()['mode']);
        $this->assertNull($this->state()['endsAt']);
        $this->change('renew', ['expectedEarly' => true] + $terms, 'stale')->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['expectedPeriodStart']]]);
        $this->change('renew', $terms)->assertOk()->assertJsonPath('data.access.mode', 'full')
            ->assertJsonPath('data.periodStart', '2027-07-30')->assertJsonPath('data.periodEnd', '2027-08-30')
            ->assertJsonPath('data.anchorDate', '2027-07-30')->assertJsonPath('data.trialEndsAt', null)
            ->assertJsonPath('data.planId', 'plan_basic')->assertJsonPath('data.rate', 49);
        $this->assertFalse($this->sub->fresh()->legacy_manual_access);
        $this->change('renew', $this->paid())->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['planId']]]);
        $this->assertDatabaseCount('platform_invoices', 0);
        $this->assertDatabaseCount('platform_invoice_events', 0);
    }

    public function test_a_retired_plan_keeps_its_access_cutoff_but_only_a_real_deadline_delays_renewal(): void
    {
        $this->legacyPeriod();
        $this->travelTo(CarbonImmutable::parse('2027-07-30 07:00 UTC'));
        $plan = PlatformPlan::findOrFail('plan_pro');
        $read = fn () => $this->withToken($this->token)->getJson(self::ROOT.'tenants/'.$this->tenant->id.'/subscription')->assertOk();
        $terms = ['planId' => 'plan_basic', 'planRevision' => 1, 'billingInterval' => 'monthly', 'rate' => 49];
        $today = ['expectedPeriodStart' => '2027-07-30', 'expectedPeriodEnd' => '2027-08-30', 'expectedEarly' => false];

        $plan->update(['active' => false]);
        $unmarked = $read();
        $this->change('renew', $terms + $today, 'unmarked')->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['planId']]]);
        $plan->update(['active' => true]);
        $this->snapshotManualAccess();
        $this->assertTrue($this->sub->fresh()->legacy_manual_access);
        $plan->update(['active' => false]);
        $marked = $read()->assertJsonPath('data.access.reason', 'renewal')
            ->assertJsonPath('data.access.endsAt', $this->sub->current_period_ends_at->toISOString())
            ->assertJsonMissingPath('data.legacy_manual_access')->assertJsonMissingPath('data.legacyManualAccess');
        $this->assertFalse(PlanEntitlements::onlineMenu($this->tenant->fresh()));
        $this->change('change-plan', $terms)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['servicePeriod']]]);
        $this->change('renew', $this->paid() + $today, 'retired')->assertUnprocessable();
        $this->change('renew', $terms + ['expectedEarly' => true] + $today, 'stale')->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['expectedPeriodStart']]]);
        $this->assertDatabaseCount('platform_audit_logs', 0);
        $this->change('renew', $terms + $today)->assertOk()->assertJsonPath('data.planId', 'plan_basic')
            ->assertJsonPath('data.periodStart', '2027-07-30')->assertJsonPath('data.renewalPeriodEnd', '2027-08-30')
            ->assertJsonPath('data.access.mode', 'full')->assertJsonPath('data.rate', 49);
        $unmarked->assertJsonPath('data.renewalPeriodEnd', '2027-07-31');
        $marked->assertJsonStructure(['data' => ['renewalPeriodEnd']])->assertJsonPath('data.renewalPeriodEnd', null);
        $this->assertFalse($this->sub->fresh()->legacy_manual_access);
        $this->assertDatabaseCount('platform_invoices', 0);
        $this->assertDatabaseCount('platform_invoice_events', 0);
    }

    public function test_manual_access_never_masks_an_explicit_restriction_or_a_missing_managed_row(): void
    {
        $this->legacyPeriod();
        $this->snapshotManualAccess();
        foreach ([
            [['status' => 'expired'], 'expired'], [['status' => 'cancelled'], 'cancelled'],
            [['cancelled_at' => now()], 'cancelled'], [['status' => 'suspended'], 'paused'],
            [['billing_status' => 'paused'], 'paused'], [['billing_status' => 'overdue'], 'expired'],
            [['status' => 'past_due'], 'expired'], [['billing_status' => 'due', 'current_period_ends_at' => now()->addDay()], 'due'],
            [['status' => 'trialing', 'trial_ends_at' => now()], 'trial_expired'],
            [['trial_ends_at' => now()], 'expired'], [['grace_ends_at' => now()->addDay()], 'grace'],
            [['grace_ends_at' => now()], 'expired'], [['billing_interval' => 'monthly'], 'expired'],
            [['rate' => 0], 'expired'], [['plan_id' => 'plan_trial'], 'expired'],
        ] as [$fields, $reason]) {
            $shop = $this->tenant->fresh();
            $shop->subscription->fill($fields);
            $this->assertSame($reason, SubscriptionAccess::for($shop)['reason'], implode(',', array_keys($fields)));
        }
        $this->tenant->update(['status' => 'suspended']);
        $this->assertSame('account_locked', $this->state()['reason']);
        $this->tenant->update(['status' => 'active']);
        PlatformPlan::findOrFail('plan_pro')->update(['active' => false]);
        $this->assertSame('expired', $this->state()['reason']);
        $this->sub->delete();
        $this->assertSame('missing_subscription', $this->state()['reason']);
        $this->assertDatabaseCount('platform_subscriptions', 0);
    }

    public function test_ineligible_legacy_subscriptions_cannot_gain_manual_access_after_the_upgrade(): void
    {
        $this->legacyPeriod();
        foreach ([
            ['status' => 'expired'], ['status' => 'cancelled'], ['status' => 'trialing'], ['status' => 'suspended'],
            ['cancelled_at' => now()], ['trial_ends_at' => now()], ['billing_status' => 'due'],
            ['renews_at' => null], ['current_period_starts_at' => '2027-07-15'], ['starts_at' => '2027-05-01'],
            ['billing_status' => 'overdue'], ['billing_status' => 'paused'], ['grace_ends_at' => now()],
            ['billing_interval' => 'monthly'], ['rate' => 0], ['plan_id' => 'plan_trial'],
        ] as $fields) {
            $clean = $this->sub->fresh();
            $this->sub->update($fields);
            $this->snapshotManualAccess();
            $this->assertFalse($this->sub->fresh()->legacy_manual_access);
            $this->sub->update($clean->only(array_keys($fields)));
        }
        PlatformAuditLog::create(['platform_admin_id' => PlatformAdmin::sole()->id, 'action' => 'subscription.extended',
            'target_type' => 'subscription', 'target_id' => $this->sub->id]);
        $this->snapshotManualAccess();
        $this->assertSame('expired', $this->state()['reason']);
    }

    public function test_an_admin_extension_enforces_its_deadline_even_before_pricing_is_confirmed(): void
    {
        $this->legacyPeriod();
        $this->snapshotManualAccess();
        $this->change('pause')->assertOk()->assertJsonPath('data.access.reason', 'paused');
        $this->change('resume')->assertOk()->assertJsonPath('data.access.mode', 'review');
        $this->change('extend', ['currentPeriodEndsAt' => '2028-03-01'])->assertOk();
        $this->assertFalse($this->sub->fresh()->legacy_manual_access);
        $this->travelTo($this->sub->fresh()->current_period_ends_at);
        $this->assertSame('expired', $this->state()['reason']);
    }

    public function test_a_payment_edit_cannot_turn_tomorrows_placeholder_into_a_sales_or_menu_cutoff(): void
    {
        $this->legacyPeriod();
        $this->travelTo(CarbonImmutable::parse('2027-07-30 07:00 UTC'));
        $this->snapshotManualAccess();
        $this->change('edit', ['manualNote' => 'Call owner'])->assertOk()->assertJsonPath('data.access.endsAt', null);
        $terms = $this->paid() + ['expectedPeriodStart' => '2027-07-30', 'expectedPeriodEnd' => '2027-08-30', 'expectedEarly' => false];
        foreach (['2027-07-30', '2027-07-31'] as $date) {
            $this->travelTo(CarbonImmutable::parse($date.' 07:00 UTC'));
            foreach ([['billingStatus' => 'due'], ['billingStatus' => 'overdue'], ['graceEndsAt' => '2027-08-05']] as $index => $edit) {
                $this->change('edit', $edit, 'hold-'.$date.'-'.$index)->assertUnprocessable();
            }
            $this->change('change-plan', $this->paid(), 'plan-'.$date)->assertUnprocessable();
            $this->assertSame('review', $this->state()['mode']);
            $this->assertNull($this->state()['endsAt']);
            $this->assertTrue(PlanEntitlements::onlineMenu($this->tenant->fresh()));
        }
        $this->change('renew', $terms)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['expectedPeriodStart']]]);
        $this->assertDatabaseCount('platform_audit_logs', 1);
        $this->assertTrue($this->sub->fresh()->legacy_manual_access);
        $this->change('renew', $this->paid())->assertOk()->assertJsonPath('data.periodStart', '2027-07-31');
        $this->change('edit', ['billingStatus' => 'due'])->assertOk()->assertJsonPath('data.access.reason', 'due');
        $this->change('edit', ['graceEndsAt' => '2027-09-02'])->assertOk();
        $this->travelTo($this->sub->fresh()->current_period_ends_at);
        $this->assertSame('grace', $this->state()['mode']);
        $this->change('edit', ['billingStatus' => 'ok', 'graceEndsAt' => null])->assertOk()->assertJsonPath('data.access.reason', 'expired');
    }

    public function test_an_exact_month_placeholder_cannot_be_invoiced_even_after_a_price_is_chosen(): void
    {
        $this->legacyPeriod();
        $this->sub->update(['starts_at' => '2027-04-01', 'current_period_starts_at' => '2027-04-01',
            'current_period_ends_at' => '2027-05-01', 'renews_at' => '2027-05-01']);
        $this->snapshotManualAccess();
        $this->change('change-plan', $this->paid())->assertUnprocessable();
        $this->assertSame('review', $this->state()['mode']);
        $this->assertNull($this->sub->fresh()->anchor_date);
        $this->assertDatabaseCount('platform_audit_logs', 0);
        $invoice = fn (array $dates, string $key) => $this->withToken($this->token)->postJson(self::ROOT.'invoices', $dates + [
            'tenantId' => $this->tenant->id, 'subscriptionId' => $this->sub->id, 'termsVersion' => $this->sub->fresh()->revision,
            'billingInterval' => 'monthly', 'rate' => 99, 'amount' => 99, 'currency' => 'ILS', 'dueDate' => '2028-02-05',
        ], ['Idempotency-Key' => $key]);
        $old = ['periodStart' => '2027-04-01', 'periodEnd' => '2027-05-01', 'overrideReason' => 'Exact anniversary'];
        $invoice($old, 'manual')->assertUnprocessable();
        $this->change('renew', $this->paid())->assertOk()->assertJsonPath('data.periodStart', '2028-01-31');
        $invoice($old, 'historical')->assertUnprocessable();
        $this->assertDatabaseCount('platform_invoice_events', 0);
        $this->assertDatabaseCount('platform_invoice_sequences', 0);
        $this->getJson(self::ROOT.'overview')->assertOk()->assertJsonPath('data.issued', 0)->assertJsonPath('data.overdue', 0);
        $real = ['periodStart' => '2028-01-31', 'periodEnd' => '2028-02-29'];
        $invoice($real, 'confirmed')->assertCreated()->assertJsonPath('data.invoiceNumber', 'INV-2028-0001');
        $invoice($real, 'confirmed')->assertCreated();
        $this->assertDatabaseCount('platform_invoice_events', 1);
    }

    public function test_a_legacy_plan_switch_that_already_filled_the_anchor_needs_a_real_renewal(): void
    {
        $this->legacyPeriod();
        $this->sub->update(['billing_interval' => 'monthly', 'anchor_date' => '2027-07-01',
            'rate' => 99, 'currency' => 'ILS', 'revision' => 2]);
        PlatformAuditLog::create(['platform_admin_id' => PlatformAdmin::sole()->id, 'action' => 'plan.changed',
            'tenant_id' => $this->tenant->id, 'target_type' => 'subscription', 'target_id' => $this->sub->id,
            'before_json' => ['status' => 'active', 'rate' => null, 'billingInterval' => null, 'currency' => null],
            'after_json' => ['status' => 'active', 'rate' => 99, 'billingInterval' => 'monthly', 'currency' => 'ILS']]);
        $this->withToken($this->token)->getJson(self::ROOT.'tenants/'.$this->tenant->id.'/subscription')
            ->assertOk()->assertJsonStructure(['data' => ['billableFrom']])->assertJsonPath('data.billableFrom', null);
        $this->postJson(self::ROOT.'invoices', [
            'tenantId' => $this->tenant->id, 'subscriptionId' => $this->sub->id, 'termsVersion' => 2,
            'periodStart' => '2028-01-31', 'periodEnd' => '2028-02-29', 'dueDate' => '2028-02-05',
            'rate' => 99, 'amount' => 99, 'currency' => 'ILS', 'billingInterval' => 'monthly',
        ], ['Idempotency-Key' => 'before-review'])->assertUnprocessable();
        $this->assertDatabaseCount('platform_invoice_sequences', 0);
        $this->change('renew', $this->paid())->assertOk()->assertJsonPath('data.billableFrom', '2028-01-31')
            ->assertJsonPath('data.priorPeriods', []);
    }

    public function test_unbilled_february_keeps_its_march_anniversary_after_an_april_price_change(): void
    {
        $this->change('renew', $this->paid())->assertOk();
        $this->change('renew', $this->paid())->assertOk()->assertJsonPath('data.periodEnd', '2028-03-31');
        $this->travelTo(CarbonImmutable::parse('2028-04-01 07:00 UTC'));
        PlatformPlan::findOrFail('plan_pro')->update(['monthly_price' => 115]);
        $this->change('renew', ['rate' => 115] + $this->paid())->assertOk();
        $this->postJson(self::ROOT.'invoices', [
            'tenantId' => $this->tenant->id, 'subscriptionId' => $this->sub->id, 'termsVersion' => 4,
            'periodStart' => '2028-02-29', 'periodEnd' => '2028-03-31', 'dueDate' => '2028-04-05',
            'rate' => 99, 'amount' => 99, 'currency' => 'ILS', 'billingInterval' => 'monthly',
        ], ['Idempotency-Key' => 'february'])->assertCreated()->assertJsonPath('data.rate', 99);
    }

    private function legacyPause(array $changes = []): void
    {
        $this->travelTo(CarbonImmutable::parse('2028-01-20 07:00 UTC'));
        $this->tenant->update(['plan' => 'pro']);
        $this->sub->update($changes + [
            'plan_id' => 'plan_pro', 'status' => 'suspended', 'billing_status' => 'paused', 'paused_from' => null,
            'starts_at' => '2028-01-01', 'current_period_starts_at' => '2028-01-01', 'trial_ends_at' => '2028-01-15',
            'current_period_ends_at' => '2028-02-15', 'renews_at' => '2028-02-15',
            'billing_interval' => null, 'rate' => null, 'anchor_date' => null, 'currency' => null,
        ]);
    }

    private function extensionEvent(array $changes = []): void
    {
        PlatformAuditLog::create($changes + ['platform_admin_id' => PlatformAdmin::sole()->id,
            'tenant_id' => $this->tenant->id, 'target_type' => 'subscription', 'target_id' => $this->sub->id,
            'action' => 'subscription.extended']);
    }

    public static function unverifiedTrialEnds(): array
    {
        return [
            'generated 30 days' => [['current_period_ends_at' => '2028-01-31', 'renews_at' => '2028-01-31'], null],
            'different subscription' => [[], ['target_id' => 'another-subscription']],
            'different tenant' => [[], ['tenant_id' => 'another-tenant']],
            'unlinked event' => [[], ['tenant_id' => null]],
            'different resource' => [[], ['target_type' => 'invoice']],
            'different action' => [[], ['action' => 'subscription.updated']],
            'different renewal' => [['renews_at' => '2028-02-16'], []],
            'contradictory renewal snapshot' => [[], ['after_json' => ['renewsAt' => '2028-02-16T00:00:00Z']]],
            'earlier documented end' => [[], ['after_json' => ['currentPeriodEndsAt' => '2028-02-01T00:00:00Z']]],
            'current pause' => [['paused_from' => ['status' => 'trialing', 'billing_status' => 'ok']], []],
        ];
    }

    #[DataProvider('unverifiedTrialEnds')]
    public function test_resume_never_substitutes_an_unverified_period_for_a_trial_deadline(array $changes, ?array $event): void
    {
        $this->legacyPause($changes);
        if ($event !== null) {
            $this->extensionEvent($event);
        }
        $this->change('resume')->assertOk()->assertJsonPath('data.status', 'trialing')
            ->assertJsonPath('data.trialEndsAt', $this->sub->trial_ends_at->toISOString())
            ->assertJsonPath('data.access.reason', 'trial_expired');
        $this->assertNull($this->sub->fresh()->original_trial_end);
    }

    public function test_a_legacy_extension_without_a_snapshot_can_expire_while_paused_and_never_restarts(): void
    {
        $this->legacyPause();
        $this->extensionEvent();
        $this->travelTo($this->sub->current_period_ends_at);
        $this->change('resume')->assertOk()->assertJsonPath('data.access.reason', 'trial_expired')
            ->assertJsonPath('data.trialEndsAt', $this->sub->current_period_ends_at->toISOString());
        $this->change('pause')->assertOk();
        $this->change('resume')->assertOk()->assertJsonPath('data.access.reason', 'trial_expired');
        $this->assertDatabaseHas('platform_subscriptions', ['id' => $this->sub->id,
            'original_trial_end' => $this->sub->trial_ends_at, 'trial_ends_at' => $this->sub->current_period_ends_at]);
    }

    public function test_unlock_preserves_the_account_before_a_legacy_pause_and_never_turns_a_converted_shop_into_a_trial(): void
    {
        $this->legacyPause();
        $this->tenant->update(['status' => 'active']);
        $this->extensionEvent();
        $account = fn ($status) => $this->withToken($this->token)->patchJson(self::ROOT.'tenants/'.$this->tenant->id,
            ['status' => $status, 'reason' => 'Account verification']);
        $account('suspended')->assertOk();
        $account('active')->assertOk()->assertJsonPath('data.status', 'active');
        $this->change('resume')->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['pauseReview']]]);
        $this->assertSame('paused', $this->state()['reason']);
        $this->assertDatabaseHas('platform_subscriptions', ['id' => $this->sub->id, 'revision' => 1,
            'original_trial_end' => null, 'trial_ends_at' => $this->sub->trial_ends_at]);
        $this->assertDatabaseMissing('platform_audit_logs', ['action' => 'subscription.resumed']);
    }

    public function test_a_paid_extension_snapshot_conflicting_with_the_trial_account_requires_review(): void
    {
        $this->legacyPause();
        $this->extensionEvent(['after_json' => ['status' => 'active']]);
        $this->change('resume')->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['pauseReview']]]);
        $this->assertSame('paused', $this->state()['reason']);
        $this->assertSame(1, $this->sub->fresh()->revision);
    }

    public function test_unlocking_an_imported_paused_trial_preserves_the_account_and_the_pause(): void
    {
        $this->legacyPause();
        $this->extensionEvent();
        $account = fn ($status) => $this->withToken($this->token)->patchJson(self::ROOT.'tenants/'.$this->tenant->id,
            ['status' => $status, 'reason' => 'Account verification']);
        $account('suspended')->assertOk();
        $this->change('resume')->assertUnprocessable();
        $account('active')->assertOk()->assertJsonPath('data.status', 'trial');
        $this->assertSame('paused', $this->state()['reason']);
        $this->change('resume')->assertOk()->assertJsonPath('data.status', 'trialing')
            ->assertJsonPath('data.trialEndsAt', $this->sub->current_period_ends_at->toISOString());
    }

    public function test_explicit_paid_pause_and_billing_only_pause_keep_their_paid_status_despite_a_stale_trial_date(): void
    {
        $this->legacyPause(['status' => 'active']);
        $this->tenant->update(['status' => 'active']);
        $this->extensionEvent();
        $this->change('resume')->assertOk()->assertJsonPath('data.status', 'active');
        $this->change('pause')->assertOk();
        $this->change('resume')->assertOk()->assertJsonPath('data.status', 'active');
        $this->assertSame('active', $this->tenant->fresh()->status);
        $this->assertNull($this->sub->fresh()->original_trial_end);
        $this->assertTrue($this->sub->fresh()->trial_ends_at->eq($this->sub->trial_ends_at));
    }

    public function test_resumed_free_trial_is_never_manual_or_billed_as_a_prior_paid_period(): void
    {
        $this->legacyPause();
        $this->extensionEvent();
        $this->change('renew', $this->paid())->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['status']]]);
        $this->change('resume')->assertOk()->assertJsonPath('data.status', 'trialing')
            ->assertJsonPath('data.access.endsAt', $this->sub->current_period_ends_at->toISOString())
            ->assertJsonPath('data.periodEnd', '2028-02-15')->assertJsonPath('data.billableFrom', null);
        $this->assertFalse($this->sub->fresh()->legacy_manual_access);

        $this->change('renew', $this->paid() + ['expectedEarly' => false, 'expectedPeriodStart' => '2028-01-20',
            'expectedPeriodEnd' => '2028-02-20'])->assertOk()->assertJsonPath('data.trialEndsAt', null)
            ->assertJsonPath('data.billableFrom', '2028-01-20')->assertJsonPath('data.priorPeriods', []);
        $this->assertDatabaseHas('platform_subscriptions', ['id' => $this->sub->id, 'original_trial_end' => $this->sub->trial_ends_at]);
        $this->assertDatabaseCount('platform_invoices', 0);
    }

    public function test_billing_only_pause_after_manual_renewal_cannot_restore_manual_access_or_reset_the_anniversary(): void
    {
        $this->legacyPeriod();
        $this->snapshotManualAccess();
        $this->assertTrue($this->sub->fresh()->legacy_manual_access);
        $this->change('renew', $this->paid())->assertOk()->assertJsonPath('data.periodEnd', '2028-02-29');
        $paid = $this->sub->fresh();
        $paid->update(['status' => 'past_due', 'billing_status' => 'paused']);
        $this->travelTo($paid->current_period_ends_at->toImmutable()->subSecond());
        $this->assertSame('paused', $this->state()['reason']);
        $this->change('resume')->assertOk()->assertJsonPath('data.status', 'past_due')
            ->assertJsonPath('data.billingStatus', 'overdue')->assertJsonPath('data.access.reason', 'due')
            ->assertJsonPath('data.access.endsAt', $paid->current_period_ends_at->toISOString());
        $this->assertFalse($paid->fresh()->legacy_manual_access);
        $this->change('renew', $this->paid() + ['expectedEarly' => true, 'expectedPeriodStart' => '2028-02-29',
            'expectedPeriodEnd' => '2028-03-31'])->assertOk()->assertJsonPath('data.billingStatus', 'overdue')
            ->assertJsonPath('data.periodEnd', '2028-03-31')->assertJsonPath('data.billableFrom', '2028-01-31');
        $this->travelTo($paid->fresh()->current_period_ends_at);
        $this->assertSame('expired', $this->state()['reason']);
    }

    public function test_upgrade_preserves_audited_trial_extensions_without_inventing_an_extra_month(): void
    {
        $this->sub->update(['rate' => null, 'billing_interval' => null, 'current_period_ends_at' => '2028-03-01', 'renews_at' => '2028-03-01']);
        $migration = require database_path('migrations/2026_12_20_170300_preserve_platform_terms_and_collections.php');
        $migration->reconcileTrials();
        $this->travelTo(CarbonImmutable::parse('2028-02-20'));
        $this->assertSame('restricted', $this->state()['mode']);
        PlatformAuditLog::create(['platform_admin_id' => PlatformAdmin::sole()->id, 'action' => 'subscription.extended',
            'target_type' => 'subscription', 'target_id' => $this->sub->id]);
        $this->sub->update(['current_period_ends_at' => '2028-03-10', 'renews_at' => '2028-03-10']);
        $migration->reconcileTrials();
        $this->assertSame('review', $this->state()['mode']);
        $this->assertSame('2028-03-10', $this->sub->fresh()->trial_ends_at->toDateString());
        $this->assertDatabaseHas('platform_subscriptions', ['id' => $this->sub->id, 'original_trial_end' => $this->sub->trial_ends_at]);
    }
}
