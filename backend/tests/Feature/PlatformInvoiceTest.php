<?php

namespace Tests\Feature;

use App\Models\PlatformAdmin;
use App\Models\PlatformInvoice;
use App\Models\PlatformInvoiceEvent;
use App\Models\PlatformPlan;
use App\Models\PlatformSubscription;
use App\Models\Tenant;
use App\Support\PlatformBillingService;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use RuntimeException;
use Tests\TestCase;

class PlatformInvoiceTest extends TestCase
{
    use RefreshDatabase;

    private string $token;

    private Tenant $shop;

    private PlatformSubscription $terms;

    private const API = '/api/v1/admin/';

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo(CarbonImmutable::parse('2028-01-31 08:00:00 UTC'));
        $admin = PlatformAdmin::create(['name' => 'Billing', 'email' => 'billing@shop.test', 'password' => 'test-password', 'active' => true]);
        $this->token = $admin->createToken('platform-admin', ['admin.tenants.manage', 'admin.billing.manage'])->plainTextToken;
        $this->shop = $this->company('pro');
        $this->terms = app(PlatformBillingService::class)->initialSubscription($this->shop);
    }

    private function company(string $plan): Tenant
    {
        return Tenant::create(['name' => 'Ramallah Market', 'company_code' => 'shop-'.$plan, 'owner_name' => 'Owner',
            'owner_email' => $plan.'@shop.test', 'plan' => $plan, 'status' => 'active']);
    }

    private function write(string $key, string $path, array $data): TestResponse
    {
        return $this->withToken($this->token)->postJson(self::API.$path, $data, ['Idempotency-Key' => $key]);
    }

    private function invoice(array $change = [], string $key = 'invoice-1'): TestResponse
    {
        return $this->write($key, 'invoices', [
            'tenantId' => $this->shop->id, 'subscriptionId' => $this->terms->id, 'termsVersion' => 1,
            'billingInterval' => 'monthly', 'rate' => '99.00', 'amount' => '99.00', 'currency' => 'ILS',
            'periodStart' => '2028-01-31', 'periodEnd' => '2028-02-29', 'dueDate' => '2028-02-05', 'note' => 'First month',
            ...$change,
        ]);
    }

    private function pay(string $id, array $change = [], string $key = 'payment-1'): TestResponse
    {
        return $this->write($key, "invoices/{$id}/pay", [
            'revision' => 1, 'amount' => '99.00', 'paymentMethod' => 'bank',
            'paymentReference' => 'BANK-2028-12', 'paidAt' => '2028-01-31', ...$change,
        ]);
    }

    public function test_issue_replays_once_blocks_overlaps_and_preserves_month_end_and_plan_rate(): void
    {
        $first = $this->invoice()->assertCreated()->assertJsonPath('data.invoiceNumber', 'INV-2028-0001')
            ->assertJsonPath('data.periodEnd', '2028-02-29')->assertJsonPath('data.dueDate', '2028-02-05')
            ->assertJsonPath('data.billingInterval', 'monthly')->assertJsonPath('data.rate', 99)
            ->assertJsonPath('data.revision', 1)->json('data');
        $this->invoice()->assertCreated()->assertJsonPath('data.id', $first['id']);
        $this->invoice(['note' => 'another'])->assertUnprocessable();
        $this->invoice([], 'different-command')->assertUnprocessable();
        $this->invoice(['periodStart' => '2028-02-28', 'periodEnd' => '2028-03-28', 'overrideReason' => 'Period change'], 'overlap')->assertUnprocessable();
        PlatformPlan::findOrFail('plan_pro')->update(['monthly_price' => 115]);
        $this->invoice(['periodStart' => '2028-02-29', 'periodEnd' => '2028-03-31'], 'next-month')
            ->assertCreated()->assertJsonPath('data.invoiceNumber', 'INV-2028-0002')->assertJsonPath('data.rate', 99);
        $this->assertDatabaseCount('platform_invoices', 2);
        $this->assertDatabaseCount('platform_invoice_events', 2);
        $this->withToken($this->token)->getJson(self::API.'audit-logs?tenantId='.$this->shop->id)
            ->assertJsonCount(2, 'data')->assertJsonPath('data.0.action', 'invoice.created');
    }

    public function test_billing_pause_stops_new_and_replacement_invoices_but_preserves_receipts_and_corrections(): void
    {
        $id = $this->invoice()->assertCreated()->json('data.id');
        $original = PlatformInvoice::findOrFail($id)->getRawOriginal();
        $this->terms->update(['billing_status' => 'paused']);
        $paused = $this->withToken($this->token)->getJson(self::API.'tenants/'.$this->shop->id.'/subscription')
            ->assertOk()->assertJsonPath('data.access.reason', 'paused');
        $this->invoice()->assertCreated()->assertJsonPath('data.id', $id);
        foreach ([
            'advance' => ['periodStart' => '2028-02-29', 'periodEnd' => '2028-03-31'],
            'replace' => ['replacesInvoiceId' => $id, 'replacesRevision' => 1, 'correctionReason' => 'Correct note'],
        ] as $key => $data) {
            $this->invoice($data, $key)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['subscriptionId']]]);
            $this->assertSame($original, PlatformInvoice::findOrFail($id)->getRawOriginal());
            $this->assertDatabaseCount('platform_invoices', 1);
            $this->assertDatabaseCount('platform_invoice_events', 1);
            $this->assertDatabaseCount('platform_audit_logs', 1);
            $this->assertDatabaseHas('platform_invoice_sequences', ['year' => 2028, 'next_number' => 2]);
            $this->getJson(self::API.'overview')->assertOk()->assertJsonPath('data.issued', 99)->assertJsonPath('data.collected', 0);
        }
        $paused->assertJsonPath('data.billableFrom', null)->assertJsonPath('data.priorPeriods', []);
        $this->pay($id)->assertOk()->assertJsonPath('data.status', 'paid');
        $this->write('reverse', "invoices/{$id}/reverse-payment", ['revision' => 2, 'reason' => 'Wrong reference'])
            ->assertOk()->assertJsonPath('data.status', 'issued');
        $this->write('resume', 'subscriptions/'.$this->terms->id.'/resume', ['revision' => 1, 'reason' => 'Reviewed'])
            ->assertOk()->assertJsonPath('data.billableFrom', '2028-01-31');
        $this->invoice(['termsVersion' => 2, 'replacesInvoiceId' => $id, 'replacesRevision' => 3,
            'correctionReason' => 'Correct note'], 'resumed')->assertCreated()->assertJsonPath('data.invoiceNumber', 'INV-2028-0002');
    }

    public function test_invoice_requires_a_confirmed_matching_subscription_and_an_approved_rate(): void
    {
        $other = app(PlatformBillingService::class)->initialSubscription($this->company('basic'));
        foreach ([
            ['subscriptionId' => null], ['subscriptionId' => $other->id], ['termsVersion' => 2], ['amount' => '1.001'],
            ['amount' => 0], ['amount' => 102], ['rate' => 98], ['currency' => 'USD'], ['status' => 'paid'],
            ['periodStart' => '2028-02-29'], ['periodEnd' => '2028-02-30'], ['periodEnd' => '2028-02-28'],
            ['dueDate' => '2028-01-30'], ['billingInterval' => 'yearly'], ['billingInterval' => 'weekly'],
        ] as $index => $invalid) {
            $this->invoice($invalid, 'invalid-'.$index)->assertUnprocessable();
        }
        $this->assertDatabaseCount('platform_invoices', 0);
        $this->invoice(['amount' => 75.25, 'overrideReason' => 'Agreed opening discount'])
            ->assertCreated()->assertJsonPath('data.rate', 99)->assertJsonPath('data.amount', 75.25)
            ->assertJsonPath('data.overrideReason', 'Agreed opening discount');
    }

    public function test_unknown_free_retired_or_unconfirmed_terms_never_get_a_fallback_invoice(): void
    {
        $this->terms->update(['rate' => null, 'billing_interval' => null]);
        $this->invoice()->assertUnprocessable();
        $this->terms->update(['rate' => 99, 'billing_interval' => 'monthly']);
        PlatformPlan::findOrFail('plan_pro')->update(['active' => false]);
        $this->invoice()->assertUnprocessable();
        $this->shop = $this->company('trial');
        $this->terms = app(PlatformBillingService::class)->initialSubscription($this->shop);
        $this->invoice(['rate' => 0, 'amount' => 10, 'overrideReason' => 'Should still be free'])->assertUnprocessable();
        $this->assertDatabaseCount('platform_invoices', 0);
    }

    public function test_impact_counts_unconfirmed_commercial_terms_without_guessing_a_rate(): void
    {
        $this->terms->update(['rate' => null]);
        $this->assertSame(0, Artisan::call('tenant:impact', ['id' => $this->shop->id]));
        $report = json_decode(Artisan::output(), true, flags: JSON_THROW_ON_ERROR);
        $this->assertSame(1, $report['overview']['unconfirmedSubscriptions']);
        $this->assertSame(0, $report['overview']['monthlyEstimate']);
        $this->assertArrayNotHasKey('attention', $report['overview']);
    }

    public function test_impact_requires_exact_id_and_separates_history_from_commercial_totals(): void
    {
        $this->shop->update(['name' => 'Demo Test']);
        $this->pay($this->invoice()->assertCreated()->json('data.id'))->assertOk();
        $other = $this->company('basic');
        $terms = app(PlatformBillingService::class)->initialSubscription($other);
        $this->invoice(['tenantId' => $other->id, 'subscriptionId' => $terms->id, 'rate' => 49, 'amount' => 49], 'other')->assertCreated();
        foreach (['Demo Test', $this->shop->company_code, (string) Str::ulid()] as $invalid) {
            $this->artisan('tenant:impact', ['id' => $invalid])->assertFailed();
        }
        foreach ([false, true] as $practice) {
            $this->shop->update(['is_practice' => $practice]);
            DB::enableQueryLog();
            DB::flushQueryLog();
            $this->assertSame(0, Artisan::call('tenant:impact', ['id' => $this->shop->id]));
            $report = json_decode(Artisan::output(), true, flags: JSON_THROW_ON_ERROR);
            $this->assertSame($practice, $report['practice']);
            $this->assertSame(1, $report['invoices']);
            $this->assertSame($practice ? 0 : 99, $report['overview']['issued']);
            $this->assertSame($practice ? 0 : 99, $report['overview']['collected']);
            foreach (DB::getQueryLog() as $query) {
                $this->assertStringStartsWith('select', strtolower($query['query']));
            }
            DB::disableQueryLog();
        }
    }

    public function test_practice_manual_invoices_remain_auditable_without_contributing_to_revenue_or_collections(): void
    {
        $this->shop->update(['is_practice' => true]);
        $other = $this->company('basic');
        $terms = app(PlatformBillingService::class)->initialSubscription($other);
        $real = $this->invoice(['tenantId' => $other->id, 'subscriptionId' => $terms->id, 'rate' => 49, 'amount' => 49], 'real')
            ->assertCreated()->assertJsonPath('data.isPractice', false)->json('data.id');
        $this->pay($real, ['amount' => 49, 'paymentReference' => 'REAL'], 'real-payment')->assertOk()->assertJsonPath('data.isPractice', false);
        $demo = $this->invoice()->assertCreated()->assertJsonPath('data.isPractice', true)->json('data.id');
        $this->pay($demo)->assertOk()->assertJsonPath('data.isPractice', true);
        $this->getJson(self::API.'invoices/'.$demo)->assertOk()->assertJsonPath('data.isPractice', true);
        $this->getJson(self::API.'overview')->assertOk()->assertJsonPath('data.companies', 2)
            ->assertJsonPath('data.activeSubscriptions', 1)->assertJsonPath('data.monthlyEstimate', 49)
            ->assertJsonPath('data.issuedCount', 1)->assertJsonPath('data.issued', 49)->assertJsonPath('data.collected', 49);
        $this->getJson(self::API.'collections')->assertOk()->assertJsonPath('data.collected', 49)
            ->assertJsonCount(1, 'data.rows')->assertJsonPath('data.rows.0.invoiceId', $real);
        $scope = '?tenantId='.$this->shop->id;
        $this->getJson(self::API.'collections'.$scope)->assertOk()->assertJsonPath('data.company.isPractice', true)
            ->assertJsonPath('data.collected', 0)->assertJsonCount(0, 'data.rows');
        $this->getJson(self::API.'invoices'.$scope)->assertOk()->assertJsonPath('data.0.id', $demo)->assertJsonPath('data.0.status', 'paid');
        $this->getJson(self::API.'audit-logs'.$scope)->assertOk()->assertJsonCount(2, 'data');
        $this->assertDatabaseCount('platform_invoice_events', 4);
        $this->invoice(['periodStart' => '2028-02-29', 'periodEnd' => '2028-03-31'], 'next')->assertCreated();
        $this->travelTo(CarbonImmutable::parse('2028-02-06 08:00 UTC'));
        $this->getJson(self::API.'overview')->assertOk()->assertJsonPath('data.overdue', 0)->assertJsonPath('data.overdueCount', 0);
    }

    public function test_invoice_list_loads_practice_flags_in_bulk_even_for_archived_shops(): void
    {
        $demo = $this->company('basic');
        $demo->update(['is_practice' => true]);
        $terms = app(PlatformBillingService::class)->initialSubscription($demo);
        $id = $this->invoice(['tenantId' => $demo->id, 'subscriptionId' => $terms->id, 'rate' => 49, 'amount' => 49], 'demo')
            ->assertCreated()->json('data.id');
        $this->invoice()->assertCreated();
        $demo->delete();

        $reads = 0;
        DB::listen(function ($query) use (&$reads): void {
            if (str_contains($query->sql, 'tenants')) {
                $reads++;
            }
        });
        $rows = $this->getJson(self::API.'invoices?status=issued')->assertOk()->assertJsonCount(2, 'data')->json('data');
        $flags = array_column($rows, 'isPractice', 'tenantId');
        $this->assertTrue($flags[$demo->id]);
        $this->assertFalse($flags[$this->shop->id]);
        $this->assertSame(1, $reads);
        $this->getJson(self::API.'invoices/'.$id)->assertOk()->assertJsonPath('data.isPractice', true);
    }

    public function test_annual_billing_preserves_leap_day_and_actual_collection_month(): void
    {
        $this->travelTo(CarbonImmutable::parse('2028-02-29 07:00:00 UTC'));
        $shop = $this->company('basic');
        $annual = app(PlatformBillingService::class)->initialSubscription($shop, 'yearly');
        $this->assertSame('2029-02-28', $annual->current_period_ends_at->toDateString());
        $id = $this->invoice(['tenantId' => $shop->id, 'subscriptionId' => $annual->id, 'rate' => 490, 'amount' => 490,
            'billingInterval' => 'yearly', 'periodStart' => '2028-02-29', 'periodEnd' => '2029-02-28', 'dueDate' => '2028-02-29'])
            ->assertCreated()->json('data.id');
        $overview = fn () => $this->withToken($this->token)->getJson(self::API.'overview')->assertOk();
        $overview()->assertJsonPath('data.monthlyEstimate', 139.83)->assertJsonPath('data.issued', 490)->assertJsonPath('data.collected', 0)->assertJsonPath('data.overdue', 0);
        $this->travelTo(CarbonImmutable::parse('2028-03-01 09:30 UTC'));
        $overview()->assertJsonPath('data.issued', 0)->assertJsonPath('data.overdue', 490);
        $this->withToken($this->token)->getJson(self::API.'invoices?status=overdue')->assertOk()->assertJsonPath('data.0.id', $id);
        $this->pay($id, ['paidAt' => '2028-03-01', 'amount' => 490])->assertOk();
        $overview()->assertJsonPath('data.collected', 490)->assertJsonPath('data.overdue', 0);
    }

    public function test_only_full_payment_once_with_reference_then_linked_correction_then_full_payment(): void
    {
        $id = $this->invoice()->assertCreated()->json('data.id');
        foreach ([
            ['amount' => 50], ['amount' => 100], ['paidAt' => '2028-01-30'], ['paidAt' => '2028-02-01'],
            ['paymentReference' => ''], ['paymentMethod' => 'unknown'], ['revision' => 2], ['amount' => '99.001'],
        ] as $invalid) {
            $this->pay($id, $invalid)->assertUnprocessable();
        }
        $this->pay($id)->assertOk()->assertJsonPath('data.note', 'First month')->assertJsonPath('data.status', 'paid')->assertJsonPath('data.revision', 2);
        $this->pay($id)->assertOk();
        $this->pay($id, ['paymentReference' => 'changed'])->assertUnprocessable();
        $this->pay($id, ['revision' => 2], 'other-tab')->assertUnprocessable();
        $this->write('bad-void', "invoices/{$id}/void", ['revision' => 2, 'reason' => 'Paid'])->assertUnprocessable();
        $reverse = fn (string $why) => $this->write('reverse', "invoices/{$id}/reverse-payment", ['revision' => 2, 'reason' => $why]);
        $reverse('')->assertUnprocessable();
        $reverse('Recorded against wrong transfer')->assertOk()->assertJsonPath('data.status', 'issued')->assertJsonPath('data.revision', 3);
        $reverse('Recorded against wrong transfer')->assertOk();
        $this->pay($id, ['revision' => 3, 'paymentReference' => 'BANK-02'], 'new-payment')
            ->assertOk()->assertJsonCount(4, 'data.events')->assertJsonPath('data.paymentReference', 'BANK-02');
        $this->assertDatabaseHas('platform_invoice_events', ['kind' => 'payment', 'reference' => 'BANK-2028-12']);
        $this->assertDatabaseHas('platform_invoice_events', ['kind' => 'payment_reversed', 'reason' => 'Recorded against wrong transfer']);
        $this->withToken($this->token)->getJson(self::API.'overview')->assertOk()->assertJsonPath('data.collected', 99);
        $history = $this->withToken($this->token)->getJson(self::API.'audit-logs?tenantId='.$this->shop->id)->assertOk()->json('data');
        $this->assertCount(4, $history);
        $this->assertStringNotContainsString('BANK-2028', json_encode($history));
    }

    public function test_void_and_replacement_are_atomic_and_do_not_reuse_numbers(): void
    {
        $id = $this->invoice()->assertCreated()->json('data.id');
        $replacement = ['replacesInvoiceId' => $id, 'replacesRevision' => 1, 'correctionReason' => 'Incorrect service price',
            'amount' => 89, 'overrideReason' => 'Agreed price'];
        $this->invoice([...$replacement, 'overrideReason' => ''], 'correction')->assertUnprocessable();
        $this->assertSame('issued', PlatformInvoice::findOrFail($id)->status);
        $replacementId = $this->invoice($replacement, 'correction')->assertCreated()
            ->assertJsonPath('data.replacesInvoiceId', $id)->assertJsonPath('data.invoiceNumber', 'INV-2028-0002')->json('data.id');
        $this->assertSame('void', PlatformInvoice::findOrFail($id)->status);
        $this->invoice($replacement, 'correction')->assertCreated()->assertJsonPath('data.id', $replacementId);
        $path = self::API.'audit-logs?tenantId='.$this->shop->id;
        $this->withToken($this->token)->getJson($path.'&action=invoice.voided')->assertOk()->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.targetId', $id)->assertJsonPath('data.0.actorName', 'Billing')
            ->assertJsonPath('data.0.before.status', 'issued')->assertJsonPath('data.0.after.status', 'void')
            ->assertJsonPath('data.0.after.invoiceNumber', 'INV-2028-0001')->assertJsonPath('data.0.after.replacementNumber', 'INV-2028-0002')
            ->assertJsonPath('data.0.reason', 'Incorrect service price');
        $this->getJson($path.'&targetId='.$replacementId)->assertOk()->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.after.originalNumber', 'INV-2028-0001');
        $this->pay($id)->assertUnprocessable();
        $this->write('cancel', "invoices/{$replacementId}/void", ['revision' => 1, 'reason' => ''])->assertUnprocessable();
        $this->write('cancel', "invoices/{$replacementId}/void", ['revision' => 1, 'reason' => 'No service'])
            ->assertOk()->assertJsonPath('data.status', 'void')->assertJsonPath('data.events.1.kind', 'void');
        $this->assertDatabaseCount('platform_invoices', 2);
    }

    public function test_only_confirmed_actual_refunds_reduce_collections_on_the_refund_date(): void
    {
        $id = $this->invoice()->assertCreated()->json('data.id');
        $this->pay($id)->assertOk();
        $this->travelTo(CarbonImmutable::parse('2028-02-01 09:30 UTC'));
        $post = fn (array $values) => $this->write('refund', "invoices/{$id}/refund", [
            'revision' => 2, 'reason' => 'Duplicate payment returned', 'paymentReference' => 'R-22',
            'paymentMethod' => 'bank', 'refundedAt' => '2028-02-01', 'amount' => 99, ...$values,
        ]);
        $post([])->assertUnprocessable();
        $post(['confirmed' => true, 'amount' => 50])->assertUnprocessable();
        $post(['confirmed' => true])->assertOk()->assertJsonPath('data.status', 'refunded');
        $this->withToken($this->token)->getJson(self::API.'overview')->assertOk()->assertJsonPath('data.collected', -99);
        $this->assertDatabaseCount('platform_invoice_events', 3);
    }

    public function test_retains_legacy_duplicate_documents_but_stops_conflicting_collection(): void
    {
        $id = $this->invoice()->assertCreated()->json('data.id');
        $copy = PlatformInvoice::findOrFail($id)->replicate();
        $copy->invoice_number = 'LEGACY-DUPLICATE';
        $copy->save();
        $this->pay($id)->assertUnprocessable();
        $this->withToken($this->token)->getJson(self::API.'overview')->assertOk()
            ->assertJsonPath('data.incomplete', true)->assertJsonPath('data.invoiceConflicts', 2);
        $this->write('resolve', 'invoices/'.$copy->id.'/void', ['revision' => 1, 'reason' => 'Duplicate legacy invoice'])->assertOk();
        $this->pay($id)->assertOk();
        $this->assertDatabaseCount('platform_invoices', 2);
    }

    public function test_an_unclassified_legacy_period_or_an_unknown_plan_is_visible_and_not_a_new_charge(): void
    {
        $origin = $this->invoice()->assertCreated()->json('data.id');
        PlatformInvoice::whereKey($origin)->update(['service_from' => null, 'service_until' => null]);
        $this->invoice([], 'another-tab')->assertUnprocessable();
        $this->pay($origin)->assertUnprocessable();
        $this->company('unknown');
        $this->withToken($this->token)->getJson(self::API.'overview')->assertOk()
            ->assertJsonPath('data.incomplete', true)->assertJsonPath('data.unknownInvoices', 1)
            ->assertJsonPath('data.unconfirmedSubscriptions', 1)->assertJsonPath('data.monthlyEstimate', 99);
    }

    public function test_missing_due_day_is_flagged_for_review_without_aging_as_an_overdue_bill(): void
    {
        $id = $this->invoice()->assertCreated()->json('data.id');
        PlatformInvoice::whereKey($id)->update(['due_on' => null]);
        $this->withToken($this->token)->getJson(self::API.'invoices/'.$id)->assertOk()
            ->assertJsonPath('data.status', 'issued')->assertJsonPath('data.dueDate', null)
            ->assertJsonPath('data.asOf', '2028-01-31')->assertJsonPath('data.issueDate', '2028-01-31');
        $this->withToken($this->token)->getJson(self::API.'invoices')->assertOk()->assertJsonPath('data.0.status', 'issued');
        $this->withToken($this->token)->getJson(self::API.'invoices?status=overdue')->assertOk()->assertJsonCount(0, 'data');
        $this->withToken($this->token)->getJson(self::API.'overview')->assertOk()
            ->assertJsonPath('data.unknownInvoices', 1)->assertJsonPath('data.overdue', 0);
        $this->pay($id)->assertUnprocessable();
    }

    public function test_financial_authorization_and_retry_key_are_required(): void
    {
        $this->withToken($this->token)->postJson(self::API.'invoices', [])->assertUnprocessable();
        $this->token = PlatformAdmin::sole()->createToken('old-admin-session', ['admin.tenants.manage'])->plainTextToken;
        Auth::forgetGuards();
        $this->invoice()->assertForbidden();
        $this->assertDatabaseCount('platform_invoices', 0);
    }

    public function test_one_unreversed_bank_transfer_cannot_pay_two_invoices(): void
    {
        $first = $this->invoice()->assertCreated()->json('data.id');
        $next = $this->invoice(['periodStart' => '2028-02-29', 'periodEnd' => '2028-03-31'], 'feb')->assertCreated()->json('data.id');
        $this->pay($first)->assertOk();
        $this->pay($next, ['paymentReference' => ' bank-2028-12 '], 'second')->assertUnprocessable();
        $this->withToken($this->token)->getJson(self::API.'overview')->assertOk()->assertJsonPath('data.collected', 99);
        $this->write('reverse-it', "invoices/{$first}/reverse-payment", ['revision' => 2, 'reason' => 'Wrong invoice'])->assertOk();
        $this->pay($next, [], 'correct')->assertOk();
        $this->withToken($this->token)->getJson(self::API.'overview')->assertOk()->assertJsonPath('data.collected', 99);
    }

    public function test_legacy_import_can_resume_after_250_payments_without_reclassifying_or_duplicating_money(): void
    {
        $seed = $this->invoice()->assertCreated()->json('data.id');
        $source = (array) DB::table('platform_invoices')->where('id', $seed)->first();
        $migration = require database_path('migrations/2026_12_20_170300_preserve_platform_terms_and_collections.php');
        $row = fn ($i) => ['id' => (string) Str::ulid(), 'invoice_number' => 'OLD-'.$i, 'terms_version' => null,
            'status' => 'paid', 'paid_at' => $i === 1 ? '2027-12-01' : $source['issued_at']] + $source;
        foreach (array_chunk(range(1, 250), 25) as $chunk) {
            DB::table('platform_invoices')->insert(array_map($row, $chunk));
        }
        $migration->importCollections();
        $first = PlatformInvoiceEvent::where('kind', 'payment_review')->sole();
        DB::table('platform_invoices')->insert($row(251));
        $migration->importCollections();
        $migration->importCollections();
        $this->assertDatabaseCount('platform_invoice_events', 252);
        $this->assertSame(1, PlatformInvoiceEvent::where('invoice_id', $seed)->count());
        $this->assertSame(250, PlatformInvoiceEvent::where('kind', 'payment')->count());
        $this->assertSame('payment_review', $first->fresh()->kind);
        DB::table('platform_invoice_events')->where('id', $first->id)->update(['amount' => 0.01]);
        $this->expectException(RuntimeException::class);
        $this->expectExceptionMessage('does not match');
        $migration->importCollections();
    }

    public function test_legacy_impossible_dates_stay_visible_and_never_become_collections_on_their_own(): void
    {
        $first = $this->invoice()->assertCreated()->json('data.id');
        $second = $this->invoice(['periodStart' => '2028-02-29', 'periodEnd' => '2028-03-31'], 'feb')->assertCreated()->json('data.id');
        PlatformInvoiceEvent::query()->delete();
        PlatformInvoice::whereKey($first)->update(['terms_version' => null, 'paid_at' => '2028-02-05', 'status' => 'paid']);
        PlatformInvoice::whereKey($second)->update(['terms_version' => null, 'paid_at' => '2028-01-01', 'status' => 'paid']);
        $migration = require database_path('migrations/2026_12_20_170300_preserve_platform_terms_and_collections.php');
        $migration->importCollections();
        $this->withToken($this->token)->getJson(self::API.'overview')->assertOk()
            ->assertJsonPath('data.unknownInvoices', 2)->assertJsonPath('data.collected', 0);
        $this->travelTo(CarbonImmutable::parse('2028-02-15'));
        $this->withToken($this->token)->getJson(self::API.'overview')->assertOk()
            ->assertJsonPath('data.unknownInvoices', 2)->assertJsonPath('data.collected', 0);
        $this->getJson(self::API.'invoices/'.$first)->assertOk()->assertJsonPath('data.collectionReview', true)
            ->assertJsonPath('data.paidAt', '2028-02-05')->assertJsonPath('data.events.0.kind', 'payment_review');
        $this->write('wrong-date', "invoices/{$first}/reverse-payment", ['revision' => 1, 'reason' => 'Date not confirmed'])
            ->assertOk()->assertJsonPath('data.collectionReview', false);
        $this->pay($first, ['revision' => 2, 'paidAt' => '2028-02-07'])->assertOk();
        $this->getJson(self::API.'overview')->assertOk()->assertJsonPath('data.unknownInvoices', 1)->assertJsonPath('data.collected', 99);
    }

    public function test_an_unknown_legacy_period_also_prevents_collection_of_a_second_bill(): void
    {
        $id = $this->invoice()->assertCreated()->json('data.id');
        $next = $this->invoice(['periodStart' => '2028-02-29', 'periodEnd' => '2028-03-31'], 'feb')->assertCreated()->json('data.id');
        $this->pay($id)->assertOk();
        foreach ([[null, null], ['2027-01-10', '2027-01-01']] as [$from, $until]) {
            PlatformInvoice::whereKey($id)->update(['terms_version' => null, 'service_from' => $from, 'service_until' => $until]);
            $this->pay($next, ['paymentReference' => 'BANK-02'], 'another')->assertUnprocessable();
            $this->getJson(self::API.'invoices/'.$next)->assertOk()->assertJsonPath('data.conflict', true);
        }
        $this->getJson(self::API.'overview')->assertOk()->assertJsonPath('data.collected', 99);
        $this->write('remove', "invoices/{$id}/reverse-payment", ['revision' => 2, 'reason' => 'Duplicate legacy bill'])->assertOk();
        $this->write('void', "invoices/{$id}/void", ['revision' => 3, 'reason' => 'Duplicate legacy bill'])->assertOk();
        $this->pay($next, ['paymentReference' => 'BANK-02'], 'another')->assertOk();
    }

    public function test_voiding_a_legacy_invoice_clears_the_alert_but_retains_the_history(): void
    {
        $id = $this->invoice()->assertCreated()->json('data.id');
        PlatformInvoice::whereKey($id)->update(['service_from' => null, 'service_until' => null, 'due_on' => null]);
        $this->getJson(self::API.'overview')->assertOk()->assertJsonPath('data.unknownInvoices', 1);
        $this->write('void', "invoices/{$id}/void", ['revision' => 1, 'reason' => 'Confirmed duplicate'])->assertOk();
        $this->getJson(self::API.'overview')->assertOk()->assertJsonPath('data.unknownInvoices', 0)
            ->assertJsonPath('data.incomplete', false)->assertJsonCount(0, 'data.attention');
        $this->getJson(self::API.'invoices/'.$id)->assertOk()->assertJsonPath('data.status', 'void')
            ->assertJsonPath('data.events.1.reason', 'Confirmed duplicate');
    }

    public function test_repeated_bank_refund_reference_cannot_reduce_two_collections(): void
    {
        $id = $this->invoice()->assertCreated()->json('data.id');
        $next = $this->invoice(['periodStart' => '2028-02-29', 'periodEnd' => '2028-03-31'], 'feb')->assertCreated()->json('data.id');
        $this->pay($id)->assertOk();
        $this->pay($next, ['paymentReference' => 'BANK-02'], 'other')->assertOk();
        $refund = fn ($id, $ref) => $this->write('refund-'.$id, "invoices/{$id}/refund", [
            'paymentMethod' => 'bank', 'paymentReference' => $ref, 'refundedAt' => '2028-01-31',
            'revision' => 2, 'reason' => 'Service cancelled', 'confirmed' => true, 'amount' => 99,
        ]);
        $refund($id, 'Credit-17')->assertOk();
        $refund($id, 'Credit-17')->assertOk();
        $refund($next, ' credit-17 ')->assertUnprocessable();
        $this->getJson(self::API.'overview')->assertOk()->assertJsonPath('data.collected', 99);
        $refund($next, 'Credit-18')->assertOk();
        $this->getJson(self::API.'overview')->assertOk()->assertJsonPath('data.collected', 0);
    }

    public function test_a_linked_correction_can_restore_only_the_exact_verified_receipt_date(): void
    {
        $first = $this->invoice()->assertCreated()->json('data.id');
        $this->pay($first)->assertOk();
        $this->travelTo(CarbonImmutable::parse('2028-02-01 09:30 UTC'));
        $reversal = $this->write('remove', "invoices/{$first}/reverse-payment", ['revision' => 2, 'reason' => 'Fix service period'])
            ->assertOk()->json('data.events.2.id');
        $replacement = $this->invoice(['replacesInvoiceId' => $first, 'replacesRevision' => 3,
            'correctionReason' => 'Start at next month', 'periodStart' => '2028-02-29', 'periodEnd' => '2028-03-31'], 'replace')
            ->assertCreated()->assertJsonPath('data.priorPayment.reversalId', $reversal)
            ->assertJsonPath('data.priorPayment.date', '2028-01-31')->json('data.id');
        $this->pay($replacement, [], 'no-evidence')->assertUnprocessable();
        foreach ([['reversalId' => $first], ['paidAt' => '2028-02-01'], ['paymentMethod' => 'cash'], ['paymentReference' => 'OTHER']] as $index => $bad) {
            $this->pay($replacement, ['reversalId' => $reversal, ...$bad], 'mismatch-'.$index)->assertUnprocessable();
        }
        $this->pay($replacement, ['reversalId' => $reversal, 'bankEvidenceVerified' => true, 'paymentReference' => 'OTHER'], 'replace-known')->assertUnprocessable();
        $this->pay($replacement, ['reversalId' => $reversal], 'restore')->assertOk()
            ->assertJsonPath('data.paidAt', '2028-01-31')->assertJsonPath('data.events.1.relatedPaymentId', $reversal);
        $this->pay($replacement, ['reversalId' => $reversal], 'restore')->assertOk();
        $this->getJson(self::API.'overview')->assertOk()->assertJsonPath('data.issued', 99)->assertJsonPath('data.collected', 0);
        $this->assertSame(2, PlatformInvoiceEvent::where('kind', 'payment')->whereDate('effective_date', '2028-01-31')->count());
        $this->assertSame(1, PlatformInvoiceEvent::where('kind', 'payment_reversed')->whereDate('effective_date', '2028-01-31')->count());
    }

    private function importReceipt(string $method = 'bank', string $paid = '2028-01-31 07:30:00'): PlatformInvoice
    {
        $invoice = PlatformInvoice::create([
            'tenant_id' => $this->shop->id, 'subscription_id' => $this->terms->id, 'invoice_number' => 'LEGACY-'.$this->shop->id,
            'amount' => '99.00', 'currency' => 'ILS', 'issued_at' => '2028-01-30 09:00:00', 'status' => 'paid',
            'period_start' => '2028-01-30', 'period_end' => '2028-02-29', 'due_date' => '2028-02-05',
            'service_from' => '2028-01-30', 'service_until' => '2028-02-29', 'due_on' => '2028-02-05',
            'paid_at' => $paid, 'payment_method' => $method,
        ]);
        $migration = require database_path('migrations/2026_12_20_170300_preserve_platform_terms_and_collections.php');
        $migration->importCollections();

        return $invoice->refresh();
    }

    private function correctReceipt(PlatformInvoice $source, array $changes = []): array
    {
        $reverse = $this->write('undo-'.$source->id, "invoices/{$source->id}/reverse-payment",
            ['revision' => 1, 'reason' => 'Wrong service period'])->assertOk()->json('data');
        $replacement = $this->invoice(['replacesInvoiceId' => $source->id, 'replacesRevision' => $reverse['revision'],
            'correctionReason' => 'Start on the agreed day', ...$changes], 'replace-'.$source->id)->assertCreated()->json('data');

        return [$replacement, $reverse['events'][1]['id']];
    }

    public function test_imported_bank_receipt_requires_verification_and_replays_once_in_the_original_month(): void
    {
        $source = $this->importReceipt();
        $original = $source->events()->sole();
        $this->assertNull($original->reference);
        $this->assertNull($original->platform_admin_id);
        $overview = fn () => $this->withToken($this->token)->getJson(self::API.'overview')->assertOk();
        $overview()->assertJsonPath('data.collected', 99);

        // It is already February in Hebron.
        $this->travelTo(CarbonImmutable::parse('2028-01-31 22:30:00 UTC'));
        [$next, $reversal] = $this->correctReceipt($source);
        $this->assertSame('issued', $next['status']);
        $this->assertSame('2028-02-01', $next['issueDate']);
        $this->assertNull($next['paidAt']);
        $this->assertSame($reversal, $next['priorPayment']['reversalId']);
        $this->assertTrue($next['priorPayment']['requiresBankEvidence']);
        $this->assertNull($next['priorPayment']['reference']);
        $this->assertSame($source->invoice_number, $next['priorPayment']['originalNumber']);
        $this->assertSame('2028-01-31', $next['priorPayment']['date']);
        $this->assertSame('bank', $next['priorPayment']['method']);
        $history = $source->events()->get()->toArray();
        $this->assertSame(['payment', 'payment_reversed', 'void'], array_column($history, 'kind'));
        $this->assertSame($original->id, $history[1]['related_payment_id']);
        $this->assertSame('void', $source->fresh()->status);
        $this->travelTo(CarbonImmutable::parse('2028-01-31 10:00:00 UTC'));
        $overview()->assertJsonPath('data.collected', 0);
        $this->travelTo(CarbonImmutable::parse('2028-01-31 22:30:00 UTC'));

        $id = $next['id'];
        $link = ['reversalId' => $reversal, 'bankEvidenceVerified' => true];
        $this->pay($id)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['paidAt']]]);
        $this->pay($id, ['reversalId' => $reversal])->assertUnprocessable();
        $this->pay($id, ['bankEvidenceVerified' => true, 'paidAt' => '2028-02-01'])->assertUnprocessable();
        foreach ([
            ['bankEvidenceVerified' => false], ['paymentReference' => '   '], ['paymentReference' => "\u{200B}"], ['paidAt' => '2028-02-01'],
            ['paidAt' => '2028-01-30'], ['paymentMethod' => 'cash'], ['currency' => 'USD'],
            ['amount' => '98.99'], ['reversalId' => $original->id], ['revision' => 2],
        ] as $index => $invalid) {
            $this->pay($id, $invalid + $link, 'invalid-evidence-'.$index)->assertUnprocessable();
        }
        $this->assertDatabaseCount('platform_invoice_events', 4);
        $this->assertDatabaseMissing('platform_audit_logs', ['action' => 'invoice.paid']);
        $posted = $this->pay($id, $link, 'verified')->assertOk()->assertJsonPath('data.status', 'paid')
            ->assertJsonPath('data.paidAt', '2028-01-31')->assertJsonPath('data.events.1.relatedPaymentId', $reversal)
            ->assertJsonPath('data.events.1.reference', 'BANK-2028-12')->assertJsonPath('data.events.1.method', 'bank')
            ->assertJsonPath('data.events.1.actorAdminId', PlatformAdmin::sole()->id)->json('data.events.1.id');
        $this->pay($id, $link, 'verified')->assertOk()->assertJsonPath('data.events.1.id', $posted);
        $this->pay($id, ['paymentReference' => 'changed'] + $link, 'verified')->assertUnprocessable();
        $this->pay($id, $link, 'second-tab')->assertUnprocessable();
        $this->assertDatabaseCount('platform_invoice_events', 5);
        $this->assertSame($history, $source->events()->get()->toArray());
        $this->assertSame($original->toArray(), $original->fresh()->toArray());
        $audit = $this->getJson(self::API.'audit-logs?action=invoice.paid&targetId='.$id)->assertOk()
            ->assertJsonCount(1, 'data')->assertJsonPath('data.0.after.eventId', $posted)
            ->assertJsonPath('data.0.after.reasonCode', 'verified_legacy_bank_transfer')
            ->assertJsonPath('data.0.after.paidAt', '2028-01-31')->assertJsonPath('data.0.before.status', 'issued');
        $this->assertStringNotContainsString('BANK-2028-12', $audit->getContent());
        $statement = self::API.'collections?tenantId='.$this->shop->id;
        $this->getJson($statement)->assertOk()->assertJsonPath('data.count', 0)->assertJsonPath('data.collected', 0);
        $january = $this->getJson($statement.'&from=2028-01-31&to=2028-01-31')->assertOk()
            ->assertJsonPath('data.count', 3)->assertJsonPath('data.collected', 99);
        $this->assertStringNotContainsString('BANK-2028-12', $january->getContent());
        $rows = collect($january->json('data.rows'))->keyBy('id');
        $this->assertSame(99, $rows[$original->id]['amount']);
        $this->assertSame(-99, $rows[$reversal]['amount']);
        $this->assertSame(99, $rows[$posted]['amount']);
        $this->assertSame('bank', $rows[$posted]['method']);
        $this->assertSame($source->id, $rows[$posted]['relatedInvoiceId']);
        $this->assertSame('2028-01-31', $rows[$posted]['date']);
        $overview()->assertJsonPath('data.collected', 0)->assertJsonPath('data.issued', 99);
        $this->travelTo(CarbonImmutable::parse('2028-01-31 10:00:00 UTC'));
        $overview()->assertJsonPath('data.collected', 99);
    }

    public function test_reversed_import_does_not_override_terms_or_retired_plan_checks(): void
    {
        $source = $this->importReceipt();
        $this->write('undo-import', "invoices/{$source->id}/reverse-payment", ['revision' => 1, 'reason' => 'Fix period'])->assertOk();
        $replace = ['replacesInvoiceId' => $source->id, 'replacesRevision' => 2, 'correctionReason' => 'Correct dates'];
        $this->invoice(['termsVersion' => 2] + $replace, 'stale')->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['termsVersion']]]);
        PlatformPlan::findOrFail('plan_pro')->update(['active' => false]);
        $this->invoice($replace, 'retired')->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['planId']]]);
        $this->assertSame('issued', $source->fresh()->status);
        $this->assertDatabaseCount('platform_invoices', 1);
        $this->assertDatabaseCount('platform_invoice_events', 2);
    }

    public function test_imported_evidence_cannot_be_moved_between_companies_or_reuse_another_transfer(): void
    {
        [$first, $foreign] = $this->correctReceipt($this->importReceipt());
        $this->shop = $this->company('basic');
        $this->terms = app(PlatformBillingService::class)->initialSubscription($this->shop);
        $terms = ['rate' => 49, 'overrideReason' => 'Agreed same total'];
        [$next, $reversal] = $this->correctReceipt($this->importReceipt(), $terms);
        $verified = ['bankEvidenceVerified' => true];
        $this->pay($next['id'], ['reversalId' => $foreign] + $verified)->assertUnprocessable();
        $this->pay($first['id'], ['reversalId' => $reversal] + $verified)->assertUnprocessable();
        $another = $this->invoice(['periodStart' => '2028-02-29', 'periodEnd' => '2028-03-31'] + $terms, 'other-month')
            ->assertCreated()->json('data.id');
        $link = $verified + ['reversalId' => $reversal];
        $this->pay($another, $link, 'unrelated')->assertUnprocessable();
        $this->pay($another, ['paymentReference' => ' bank-2028-12 '], 'taken')->assertOk();
        $this->pay($next['id'], $link, 'duplicate')->assertUnprocessable();
        $this->write('undo-taken', "invoices/{$another}/reverse-payment", ['revision' => 2, 'reason' => 'Wrong account'])->assertOk();
        $this->pay($next['id'], $link, 'historical-duplicate')->assertUnprocessable();
        $this->pay($next['id'], ['paymentReference' => 'NEW-TRANSFER'] + $link, 'new')->assertOk();
        $this->pay($another, ['revision' => 3, 'paymentReference' => 'new-transfer'], 'again')->assertUnprocessable();
        $this->assertSame('issued', PlatformInvoice::findOrFail($first['id'])->status);
        $this->assertSame(1, PlatformInvoiceEvent::where('related_payment_id', $reversal)->count());
    }

    public function test_imported_evidence_does_not_authorize_a_lower_replacement_or_a_guess_at_the_payment_method(): void
    {
        [$discounted, $reversal] = $this->correctReceipt($this->importReceipt(), ['amount' => '98.99', 'overrideReason' => 'Credit']);
        $this->assertNull($discounted['priorPayment']);
        $this->pay($discounted['id'], ['amount' => '98.99', 'reversalId' => $reversal, 'bankEvidenceVerified' => true])->assertUnprocessable();
        $this->shop = $this->company('basic');
        $this->terms = app(PlatformBillingService::class)->initialSubscription($this->shop);
        [$cash, $reversal] = $this->correctReceipt($this->importReceipt('cash'), ['rate' => 49, 'overrideReason' => 'Agreed rate']);
        $this->assertNull($cash['priorPayment']);
        $this->pay($cash['id'], ['reversalId' => $reversal, 'bankEvidenceVerified' => true])->assertUnprocessable();
    }

    public function test_unconfirmed_legacy_day_and_non_billing_sessions_never_permit_a_bank_evidence_link(): void
    {
        [$review, $removed] = $this->correctReceipt($this->importReceipt('bank', '2028-01-29'));
        $this->assertNull($review['priorPayment']);
        $this->pay($review['id'], ['reversalId' => $removed, 'bankEvidenceVerified' => true, 'paidAt' => '2028-01-29'])->assertUnprocessable();
        $this->shop = $this->company('basic');
        $this->terms = app(PlatformBillingService::class)->initialSubscription($this->shop);
        [$next, $reversal] = $this->correctReceipt($this->importReceipt(), ['rate' => 49, 'overrideReason' => 'Agreed rate']);
        $this->token = PlatformAdmin::sole()->createToken('read', ['admin.tenants.manage'])->plainTextToken;
        Auth::forgetGuards();
        $this->pay($next['id'], ['reversalId' => $reversal, 'bankEvidenceVerified' => true])->assertForbidden();
        $this->assertDatabaseMissing('platform_audit_logs', ['action' => 'invoice.paid']);
    }
}
