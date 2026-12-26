<?php

namespace Tests\Feature;

use App\Models\PlatformAdmin;
use App\Models\PlatformPlan;
use App\Models\PlatformSetting;
use App\Models\PlatformSubscription;
use App\Models\Tenant;
use App\Support\PlatformBillingService;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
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

        return $this->postJson(self::ROOT.'tenants/'.$this->tenant->id.'/'.$operation, $dates + [
            'planId' => 'plan_pro', 'planRevision' => 1, 'rate' => $rate, 'billingInterval' => 'monthly',
            'revision' => $revision, 'reason' => 'Reviewed contract',
        ], ['Idempotency-Key' => $operation.'-'.$revision]);
    }

    private function invoice(string $start, string $end, int $rate = 99, array $changes = []): TestResponse
    {
        return $this->postJson(self::ROOT.'invoices', $changes + [
            'tenantId' => $this->tenant->id, 'subscriptionId' => $this->sub->id, 'termsVersion' => $this->sub->fresh()->revision,
            'billingInterval' => 'monthly', 'rate' => $rate, 'amount' => $rate, 'currency' => 'ILS',
            'periodStart' => $start, 'periodEnd' => $end, 'dueDate' => '2028-07-05',
        ], ['Idempotency-Key' => 'issue-'.$start.'-'.$rate]);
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
}
