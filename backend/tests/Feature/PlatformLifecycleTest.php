<?php

namespace Tests\Feature;

use App\Models\PlatformAdmin;
use App\Models\PlatformAuditLog;
use App\Models\PlatformPlan;
use App\Models\PlatformSubscription;
use App\Models\Store;
use App\Models\Tenant;
use App\Support\PlatformBillingService;
use App\Support\SubscriptionAccess;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Testing\TestResponse;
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
        $input = $this->paid() + ['revision' => 1];
        $this->change('renew', $input, 'confirmed')->assertOk();
        $this->change('renew', $input, 'confirmed')->assertOk()->assertJsonPath('data.revision', 2);
        $this->change('renew', $input, 'another-tab')->assertUnprocessable();
        $this->assertDatabaseCount('platform_audit_logs', 1);
        $this->sub->delete();
        $this->assertSame('restricted', $this->state()['mode']);
        $this->withToken($this->token)->getJson(self::ROOT.'tenants/'.$this->tenant->id.'/subscription')->assertNotFound();
        $this->assertDatabaseCount('platform_subscriptions', 0);
        $response = $this->withToken($this->token)->postJson(self::ROOT.'tenants/'.$this->tenant->id.'/renew',
            $this->paid() + ['revision' => 0, 'reason' => 'Confirmed existing subscription'],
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
