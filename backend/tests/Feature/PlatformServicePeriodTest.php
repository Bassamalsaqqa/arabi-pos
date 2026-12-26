<?php

namespace Tests\Feature;

use App\Models\PlatformAdmin;
use App\Models\PlatformAuditLog;
use App\Models\PlatformPlan;
use App\Models\PlatformSetting;
use App\Models\PlatformSubscription;
use App\Models\Tenant;
use App\Support\PlatformBillingService;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

final class PlatformServicePeriodTest extends TestCase
{
    use RefreshDatabase;

    private const ROOT = '/api/v1/admin/';

    private PlatformSubscription $sub;

    private Tenant $tenant;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo(CarbonImmutable::parse('2028-03-01 07:00 UTC'));
        $this->withToken(PlatformAdmin::create(['name' => 'Ops', 'email' => 'ops@example.test', 'active' => true, 'password' => 'test-pass'])
            ->createToken('test', ['admin.tenants.manage', 'admin.billing.manage'])->plainTextToken);
        PlatformSetting::updateOrCreate(['key' => 'billing.trial'], ['value' => ['durationDays' => 31]]);
        $this->tenant = Tenant::create(['name' => 'Shop', 'owner_name' => 'Owner', 'owner_email' => 'owner@example.test',
            'company_code' => 'first-period', 'plan' => 'pro', 'status' => 'trial']);
        $this->sub = app(PlatformBillingService::class)->initialSubscription($this->tenant);
    }

    private function change(string $operation, int $rate, array $dates = []): TestResponse
    {
        $revision = $this->sub->fresh()->revision;

        $path = in_array($operation, ['cancel', 'extend'], true)
            ? 'subscriptions/'.$this->sub->id : 'tenants/'.$this->tenant->id;

        return $this->postJson(self::ROOT.$path.'/'.$operation, $dates + [
            'planId' => 'plan_pro', 'planRevision' => 1, 'rate' => $rate, 'billingInterval' => 'monthly',
            'revision' => $revision, 'reason' => 'Reviewed contract',
        ], ['Idempotency-Key' => $operation.'-'.$revision]);
    }

    private function invoice(string $start, string $end, int $rate = 99, array $changes = [], string $key = ''): TestResponse
    {
        return $this->postJson(self::ROOT.'invoices', $changes + [
            'tenantId' => $this->tenant->id, 'subscriptionId' => $this->sub->id, 'termsVersion' => $this->sub->fresh()->revision,
            'billingInterval' => 'monthly', 'rate' => $rate, 'amount' => $rate, 'currency' => 'ILS',
            'periodStart' => $start, 'periodEnd' => $end, 'dueDate' => '2028-07-05',
        ], ['Idempotency-Key' => $key ?: 'issue-'.$start.'-'.$rate]);
    }

    private function activate(): void
    {
        $this->assertSame('trialing', $this->sub->status);
        $this->travelTo(CarbonImmutable::parse('2028-04-01 07:00 UTC'));
        $this->change('renew', 99, ['expectedPeriodStart' => '2028-04-01', 'expectedPeriodEnd' => '2028-05-01',
            'expectedEarly' => false])->assertOk();
    }

    public function test_a_priced_trial_is_still_free_and_an_override_cannot_reach_back_into_it(): void
    {
        $this->activate();
        $this->invoice('2028-03-01', '2028-04-01')->assertUnprocessable();
        $this->invoice('2028-03-31', '2028-04-02', 99, ['overrideReason' => 'Partial'])->assertUnprocessable();
        $this->assertDatabaseCount('platform_invoices', 0);
        $this->assertDatabaseCount('platform_invoice_events', 0);
        $this->assertDatabaseCount('platform_invoice_sequences', 0);
        $this->assertDatabaseCount('platform_audit_logs', 1);
        $id = $this->invoice('2028-04-01', '2028-05-01')->assertCreated()->assertJsonPath('data.invoiceNumber', 'INV-2028-0001')->json('data.id');
        $this->invoice('2028-04-01', '2028-05-01')->assertCreated()->assertJsonPath('data.id', $id);
        $this->invoice('2028-03-15', '2028-04-15', 99, ['overrideReason' => 'Override', 'replacesInvoiceId' => $id,
            'replacesRevision' => 1, 'correctionReason' => 'New dates'])->assertUnprocessable();
        $this->assertDatabaseHas('platform_invoices', ['id' => $id, 'status' => 'issued']);
        $this->assertDatabaseCount('platform_invoice_events', 1);
    }

    public function test_a_prior_paid_term_retains_its_own_price_after_renewal_and_does_not_fill_a_service_gap(): void
    {
        $this->activate();
        $this->travelTo(CarbonImmutable::parse('2028-06-01 07:00 UTC'));
        $this->invoice('2028-05-01', '2028-06-01')->assertUnprocessable();
        PlatformPlan::findOrFail('plan_pro')->update(['monthly_price' => 115]);
        $this->change('renew', 115, ['expectedPeriodStart' => '2028-06-01', 'expectedPeriodEnd' => '2028-07-01',
            'expectedEarly' => false])->assertOk();
        $this->invoice('2028-05-01', '2028-06-01', 115)->assertUnprocessable();
        $this->invoice('2028-04-01', '2028-05-01', 115)->assertUnprocessable();
        $this->invoice('2028-04-01', '2028-05-01')->assertCreated()->assertJsonPath('data.rate', 99);
        $this->invoice('2028-06-01', '2028-07-01', 115)->assertCreated()->assertJsonPath('data.rate', 115);
        $this->invoice('2028-07-01', '2028-08-01', 115)->assertCreated();
        $this->assertDatabaseCount('platform_invoice_events', 3);
    }

    public function test_a_same_price_confirmation_does_not_erase_the_start_of_an_active_due_term(): void
    {
        $this->activate();
        $this->travelTo(CarbonImmutable::parse('2028-04-10 07:00 UTC'));
        $this->sub->fresh()->update(['status' => 'past_due', 'billing_status' => 'due']);
        $this->change('change-plan', 99)->assertOk()->assertJsonPath('data.access.reason', 'due');
        $this->invoice('2028-04-01', '2028-05-01')->assertCreated()->assertJsonPath('data.rate', 99);
    }

    public function test_a_new_rate_cannot_be_backdated_to_the_start_of_a_free_active_period(): void
    {
        PlatformPlan::findOrFail('plan_pro')->update(['monthly_price' => 0]);
        $this->change('renew', 0, ['expectedPeriodStart' => '2028-03-01', 'expectedPeriodEnd' => '2028-04-01',
            'expectedEarly' => false])->assertOk();
        $this->travelTo(CarbonImmutable::parse('2028-03-20 07:00 UTC'));
        PlatformPlan::findOrFail('plan_pro')->update(['monthly_price' => 99]);
        $this->change('change-plan', 99)->assertOk();
        $this->invoice('2028-03-01', '2028-04-01', 99, ['overrideReason' => 'New price'])->assertUnprocessable();
        $this->invoice('2028-03-20', '2028-04-01', 99, ['amount' => 35, 'overrideReason' => 'Agreed partial month'])
            ->assertCreated()->assertJsonPath('data.rate', 99)->assertJsonPath('data.amount', 35);
    }

    private function ledger(): array
    {
        $overview = $this->getJson(self::ROOT.'overview')->assertOk()->json('data');

        return [
            DB::table('platform_invoices')->orderBy('id')->get()->toArray(),
            DB::table('platform_invoice_events')->orderBy('id')->get()->toArray(),
            DB::table('platform_invoice_sequences')->get()->toArray(),
            PlatformAuditLog::count(), $overview['issued'], $overview['overdue'], $overview['collected'],
        ];
    }

    private function denyPeriod(string $start, string $end, int $rate = 99, array $changes = []): void
    {
        $before = $this->ledger();
        $this->invoice($start, $end, $rate, $changes, (string) Str::uuid())
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['servicePeriod']]]);
        $this->assertEquals($before, $this->ledger());
    }

    private function bookAhead(): void
    {
        $this->activate();
        $this->travelTo(CarbonImmutable::parse('2028-04-02 07:00 UTC'));
        $this->change('renew', 99, ['expectedPeriodStart' => '2028-05-01', 'expectedPeriodEnd' => '2028-06-01',
            'expectedEarly' => true])->assertOk();
        $this->travelTo(CarbonImmutable::parse('2028-04-03 07:00 UTC'));
        $this->change('renew', 99, ['expectedPeriodStart' => '2028-06-01', 'expectedPeriodEnd' => '2028-07-01',
            'expectedEarly' => true])->assertOk();
    }

    private function restart(int $rate): TestResponse
    {
        $this->travelTo(CarbonImmutable::parse('2028-07-02 07:00 UTC'));

        return $this->change('renew', $rate, ['expectedPeriodStart' => '2028-07-02', 'expectedPeriodEnd' => '2028-08-02',
            'expectedEarly' => false])->assertOk();
    }

    public function test_late_extension_keeps_the_completed_month_but_never_fills_the_gap_or_voids_a_valid_bill(): void
    {
        $this->activate();
        $this->travelTo(CarbonImmutable::parse('2028-06-02 07:00 UTC'));
        $this->denyPeriod('2028-05-01', '2028-06-01');
        $this->change('extend', 99, ['currentPeriodEndsAt' => '2028-07-01'])->assertOk()
            ->assertJsonPath('data.billableFrom', '2028-06-02')->assertJsonCount(1, 'data.priorPeriods')
            ->assertJsonPath('data.priorPeriods.0.periodEnd', '2028-05-01');
        $this->denyPeriod('2028-05-01', '2028-06-01');
        $this->denyPeriod('2028-04-01', '2028-07-01', 99, ['overrideReason' => 'Include the gap']);
        $id = $this->invoice('2028-04-01', '2028-05-01')->assertCreated()->assertJsonPath('data.invoiceNumber', 'INV-2028-0001')->json('data.id');
        $replace = ['replacesInvoiceId' => $id, 'replacesRevision' => 1, 'correctionReason' => 'Correct dates'];
        $this->denyPeriod('2028-05-20', '2028-06-12', 99, $replace + ['overrideReason' => 'Partial']);
        $correct = $replace + ['amount' => 90, 'overrideReason' => 'Agreed discount'];
        $new = $this->invoice('2028-04-01', '2028-05-01', 99, $correct, 'correct')->assertCreated()
            ->assertJsonPath('data.invoiceNumber', 'INV-2028-0002')->json('data.id');
        $this->invoice('2028-04-01', '2028-05-01', 99, $correct, 'correct')->assertCreated()->assertJsonPath('data.id', $new);
        $this->invoice('2028-06-02', '2028-07-01', 99, ['amount' => 80, 'overrideReason' => 'Shorter period'])->assertCreated();
        $this->invoice('2028-07-01', '2028-08-01')->assertCreated()->assertJsonPath('data.invoiceNumber', 'INV-2028-0004');
        $this->restart(99)->assertJsonCount(1, 'data.priorPeriods');
        $this->denyPeriod('2028-05-01', '2028-06-01');
        $this->denyPeriod('2028-04-01', '2028-07-01', 99, ['overrideReason' => 'Stretched window']);
    }

    public function test_cancellation_cuts_off_even_prebooked_periods(): void
    {
        $this->bookAhead();
        $this->travelTo(CarbonImmutable::parse('2028-04-10 07:00 UTC'));
        $this->change('cancel', 99)->assertOk();
        $this->restart(99)->assertJsonPath('data.priorPeriods', []);
        $this->denyPeriod('2028-04-01', '2028-05-01');
        $this->denyPeriod('2028-05-01', '2028-06-01');
        $id = $this->invoice('2028-07-02', '2028-08-02')->assertCreated()->json('data.id');
        $this->denyPeriod('2028-05-01', '2028-06-01', 99, ['overrideReason' => 'Replace',
            'replacesInvoiceId' => $id, 'replacesRevision' => 1, 'correctionReason' => 'Shift dates']);
    }

    public function test_only_an_explicit_uninterrupted_snapshot_survives_an_immediate_reprice(): void
    {
        $this->bookAhead();
        $this->travelTo(CarbonImmutable::parse('2028-04-10 07:00 UTC'));
        PlatformPlan::findOrFail('plan_pro')->update(['monthly_price' => 115]);
        $this->change('change-plan', 115)->assertOk()->assertJsonPath('data.billableFrom', '2028-04-10');
        $this->restart(115)->assertJsonCount(1, 'data.priorPeriods')
            ->assertJsonPath('data.priorPeriods.0.periodStart', '2028-06-01')->assertJsonPath('data.priorPeriods.0.rate', 115);
        $this->denyPeriod('2028-04-01', '2028-05-01');
        $this->denyPeriod('2028-05-01', '2028-06-01');
        $this->denyPeriod('2028-05-01', '2028-06-01', 115, ['overrideReason' => 'No confirmed month']);
        $this->invoice('2028-06-01', '2028-07-01', 115)->assertCreated()->assertJsonPath('data.rate', 115);
    }

    public function test_imported_cancellation_timestamp_alone_disqualifies_pending_service(): void
    {
        $this->bookAhead();
        // An import retained the cancellation instant but still says active.
        $this->sub->fresh()->update(['cancelled_at' => '2028-04-10 07:00:00']);
        $this->restart(99)->assertJsonPath('data.priorPeriods', []);
        $this->denyPeriod('2028-05-01', '2028-06-01');
        $this->denyPeriod('2028-06-01', '2028-07-01');
    }

    public function test_cancellation_does_not_remove_earlier_completed_renewals(): void
    {
        $this->bookAhead();
        $this->travelTo(CarbonImmutable::parse('2028-06-05 07:00 UTC'));
        $this->change('cancel', 99)->assertOk();
        $this->restart(99)->assertJsonCount(2, 'data.priorPeriods');
        $this->denyPeriod('2028-06-01', '2028-07-01');
        $this->invoice('2028-04-01', '2028-05-01')->assertCreated();
        $this->invoice('2028-05-01', '2028-06-01')->assertCreated();
    }

    public function test_same_instant_cancellation_and_reactivation_keep_the_confirmed_current_month(): void
    {
        $this->activate();
        $this->change('cancel', 99)->assertOk();
        $this->change('renew', 99, ['expectedPeriodStart' => '2028-04-01', 'expectedPeriodEnd' => '2028-05-01',
            'expectedEarly' => false])->assertOk()->assertJsonPath('data.billableFrom', '2028-04-01')
            ->assertJsonPath('data.priorPeriods', []);
        $this->invoice('2028-04-01', '2028-05-01')->assertCreated()->assertJsonPath('data.rate', 99);
    }

    public function test_reverse_sorted_same_instant_legacy_switch_never_proves_a_placeholder(): void
    {
        $this->travelTo(CarbonImmutable::parse('2028-01-31 07:00 UTC'));
        $this->tenant->update(['status' => 'active']);
        $this->sub->update(['revision' => 3, 'status' => 'active', 'trial_ends_at' => null,
            'starts_at' => '2027-04-01', 'anchor_date' => '2028-01-31', 'current_period_starts_at' => now(),
            'current_period_ends_at' => '2028-02-29 07:00:00', 'renews_at' => '2028-02-29 07:00:00']);
        $event = ['platform_admin_id' => PlatformAdmin::sole()->id, 'tenant_id' => $this->tenant->id,
            'target_type' => 'subscription', 'target_id' => $this->sub->id];
        $priced = ['status' => 'active', 'planId' => 'plan_pro', 'billingInterval' => 'monthly', 'currency' => 'ILS', 'rate' => 99];
        $old = $priced + ['periodStart' => '2027-04-01', 'periodEnd' => '2027-05-01'];
        PlatformAuditLog::forceCreate($event + ['id' => str_pad('2', 26, '0', STR_PAD_LEFT), 'action' => 'plan.changed',
            'before_json' => ['billingInterval' => null, 'rate' => null, 'currency' => null] + $old, 'after_json' => $old]);
        PlatformAuditLog::forceCreate($event + ['id' => str_pad('1', 26, '0', STR_PAD_LEFT), 'action' => 'subscription.renewed',
            'before_json' => $old, 'after_json' => $priced + ['periodStart' => '2028-01-31', 'periodEnd' => '2028-02-29']]);
        $this->travelTo(CarbonImmutable::parse('2028-03-01 07:00 UTC'));
        $this->change('renew', 99, ['expectedPeriodStart' => '2028-03-01', 'expectedPeriodEnd' => '2028-04-01',
            'expectedEarly' => false])->assertOk()->assertJsonCount(1, 'data.priorPeriods')
            ->assertJsonPath('data.priorPeriods.0.periodStart', '2028-01-31');
        $this->denyPeriod('2027-04-01', '2027-05-01', 99, ['overrideReason' => 'Placeholder']);
        $this->invoice('2028-01-31', '2028-02-29')->assertCreated();
        $this->invoice('2028-03-01', '2028-04-01')->assertCreated();
    }
}
