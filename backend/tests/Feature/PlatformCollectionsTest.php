<?php

namespace Tests\Feature;

use App\Models\PlatformAdmin;
use App\Models\PlatformInvoice;
use App\Models\PlatformInvoiceEvent;
use App\Models\Tenant;
use App\Support\PlatformBillingService;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\TestCase;

class PlatformCollectionsTest extends TestCase
{
    use RefreshDatabase;

    private const API = '/api/v1/admin/collections';

    private Tenant $shop;

    private string $token;

    protected function setUp(): void
    {
        parent::setUp();
        // March in Palestine, still February in UTC.
        $this->travelTo(CarbonImmutable::parse('2028-02-29 22:10:00 UTC'));
        $admin = PlatformAdmin::create(['name' => 'Reader', 'email' => 'reader@example.test', 'active' => true, 'password' => 'test-password']);
        $this->token = $admin->createToken('platform-admin', ['admin.tenants.manage'])->plainTextToken;
        $this->shop = $this->company('first');
    }

    private function company(string $code): Tenant
    {
        $shop = Tenant::create(['name' => 'Market', 'company_code' => $code, 'owner_name' => 'Owner',
            'owner_email' => $code.'@example.test', 'plan' => 'pro', 'status' => 'active']);
        app(PlatformBillingService::class)->initialSubscription($shop);

        return $shop;
    }

    private function bill(string $number, string $status, float $amount, string $due, ?Tenant $tenant = null, string $currency = 'ILS'): PlatformInvoice
    {
        $shop = $tenant ?? $this->shop;

        $start = CarbonImmutable::parse('2028-01-01')->addMonths(PlatformInvoice::where('tenant_id', $shop->id)->count());
        $end = $start->addMonth();

        return PlatformInvoice::create([
            'tenant_id' => $shop->id, 'subscription_id' => $shop->subscription->id, 'invoice_number' => $number,
            'amount' => $amount, 'status' => $status, 'currency' => $currency, 'issued_at' => '2028-01-01',
            'period_start' => $start, 'period_end' => $end, 'due_date' => $due,
            'service_from' => $start->toDateString(), 'service_until' => $end->toDateString(), 'due_on' => $due,
        ]);
    }

    private function event(PlatformInvoice $bill, string $kind, string $date, ?PlatformInvoiceEvent $related = null): PlatformInvoiceEvent
    {
        return $bill->events()->create([
            'revision' => $bill->events()->count() + 1, 'kind' => $kind, 'effective_date' => $date, 'recorded_at' => now(),
            'amount' => $bill->amount, 'currency' => $bill->currency, 'related_payment_id' => $related?->id,
            'reference' => 'detail-only', 'reason' => 'internal',
        ]);
    }

    public function test_monthly_total_uses_actual_ils_events_even_with_two_branches_and_unconfirmed_legacy_bills(): void
    {
        foreach (['A', 'B'] as $name) {
            $this->shop->stores()->create(['name' => $name, 'currency' => 'ILS']);
        }
        $this->bill('Current', 'issued', 99, '2028-03-04');
        $this->bill('Late', 'issued', 49, '2028-02-29');
        $returned = $this->bill('Returned', 'refunded', 99, '2028-03-01');
        $paid = $this->event($returned, 'payment', '2028-03-01');
        $refund = $this->event($returned, 'refund', '2028-03-01', $paid);
        $this->event($this->bill('Void', 'void', 25, '2028-02-01'), 'void', '2028-03-01');
        $this->event($this->bill('Unverified', 'paid', 20, '2028-02-01'), 'payment_review', '2028-03-01');
        $this->event($this->bill('Foreign', 'paid', 35, '2028-02-01', currency: 'USD'), 'payment', '2028-03-01');
        $this->getJson(self::API)->assertUnauthorized();
        $this->withToken($this->token)->getJson('/api/v1/admin/overview')->assertOk()
            ->assertJsonPath('data.overdue', 49)->assertJsonPath('data.collected', 0);
        $rows = $this->getJson(self::API.'?tenantId='.$this->shop->id)->assertOk()
            ->assertHeader('Cache-Control', 'no-store, private')
            ->assertJsonPath('data.asOf', '2028-03-01')->assertJsonPath('data.from', '2028-03-01')
            ->assertJsonPath('data.to', '2028-03-01')->assertJsonPath('data.currency', 'ILS')
            ->assertJsonPath('data.company.companyCode', 'first')->assertJsonPath('data.collected', 0)
            ->assertJsonPath('data.count', 2)->assertJsonCount(2, 'data.rows')
            ->assertJsonMissingPath('data.rows.0.reference')->assertJsonMissingPath('data.rows.0.reason')
            ->json('data.rows');
        $byId = collect($rows)->keyBy('id');
        $this->assertSame(-99, $byId[$refund->id]['amount']);
        $this->assertSame(99, $byId[$paid->id]['amount']);
        $this->assertSame($paid->id, $byId[$refund->id]['relatedPaymentId']);
        $this->assertSame($returned->id, $byId[$refund->id]['invoiceId']);
        $this->assertDatabaseCount('platform_invoice_events', 5);
    }

    public function test_prior_month_correction_keeps_its_original_day_and_refund_uses_its_own_day(): void
    {
        $old = $this->bill('Original', 'void', 99.75, '2028-02-01');
        $first = $this->event($old, 'payment', '2028-02-29');
        $reverse = $this->event($old, 'payment_reversed', '2028-02-29', $first);
        $new = $this->bill('Replacement', 'refunded', 99.75, '2028-03-01');
        $new->update(['replaces_invoice_id' => $old->id]);
        $linked = $this->event($new, 'payment', '2028-02-29', $reverse);
        $this->event($new, 'refund', '2028-03-01', $linked);
        $this->withToken($this->token)->getJson('/api/v1/admin/overview')->assertOk()->assertJsonPath('data.collected', -99.75);
        $this->getJson(self::API)->assertOk()->assertJsonPath('data.collected', -99.75)
            ->assertJsonPath('data.count', 1)->assertJsonPath('data.rows.0.kind', 'refund');
        $rows = $this->getJson(self::API.'?from=2028-02-01&to=2028-02-29')->assertOk()
            ->assertJsonPath('data.collected', 99.75)->assertJsonCount(3, 'data.rows')->json('data.rows');
        $byId = collect($rows)->keyBy('id');
        $this->assertSame(-99.75, $byId[$reverse->id]['amount']);
        $this->assertSame($old->id, $byId[$linked->id]['relatedInvoiceId']);
        $this->assertSame('Original', $byId[$linked->id]['relatedInvoiceNumber']);
        $this->assertSame($reverse->id, $byId[$linked->id]['relatedPaymentId']);
        $this->assertSame('2028-02-29', $byId[$linked->id]['date']);
        $this->assertSame('2028-02-29T22:10:00.000000Z', $byId[$linked->id]['recordedAt']);
        $this->assertSame($new->id, $byId[$linked->id]['invoiceId']);
    }

    public function test_cursor_uses_date_and_id_within_one_company_and_one_period_and_keeps_the_full_total(): void
    {
        $other = $this->company('second');
        $this->event($this->bill('Other', 'paid', 42, '2028-03-01', $other), 'payment', '2028-03-01');
        $today = $this->event($this->bill('Today', 'paid', 0.1, '2028-03-01'), 'payment', '2028-03-01');
        $yesterday = $this->event($this->bill('Yesterday', 'paid', 0.2, '2028-02-29'), 'payment', '2028-02-29');
        $same = $this->event($this->bill('Same', 'paid', 0.3, '2028-03-01'), 'payment', '2028-03-01');
        $path = self::API.'?from=2028-02-29&to=2028-03-01&limit=1';
        $this->withToken($this->token)->getJson($path)->assertOk()->assertJsonPath('data.collected', 42.6);
        $scope = $path.'&tenantId='.$this->shop->id;
        $seen = [];
        $url = $scope;
        for ($i = 0; $i < 3; $i++) {
            $page = $this->getJson($url)->assertOk()->assertJsonPath('data.count', 3)
                ->assertJsonPath('data.collected', 0.6)->assertJsonCount(1, 'data.rows')
                ->assertJsonPath('data.rows.0.tenantId', $this->shop->id)->json('data');
            $seen[] = $page['rows'][0]['id'];
            if ($i === 0) {
                $suffix = '&before='.rawurlencode($page['nextCursor']);
                $this->getJson($path.$suffix)->assertUnprocessable();
                $this->getJson($path.'&tenantId='.$other->id.$suffix)->assertUnprocessable();
                $this->getJson(str_replace('02-29', '02-28', $scope).$suffix)->assertUnprocessable();
            }
            $url = $scope.'&before='.rawurlencode($page['nextCursor'] ?? '');
        }
        $this->assertNull($page['nextCursor']);
        $this->assertSame([max($today->id, $same->id), min($today->id, $same->id), $yesterday->id], $seen);
    }

    public function test_default_period_moves_at_midnight_but_paging_the_explicit_previous_period_still_works(): void
    {
        $bill = $this->bill('March', 'refunded', 19.25, '2028-03-01');
        $payment = $this->event($bill, 'payment', '2028-03-01');
        $this->event($bill, 'refund', '2028-03-01', $payment);
        $url = self::API.'?limit=1&tenantId='.$this->shop->id;
        $cursor = $this->withToken($this->token)->getJson($url)->assertOk()->json('data.nextCursor');
        $this->travelTo(CarbonImmutable::parse('2028-03-01 22:10:00 UTC'));
        $next = $url.'&before='.rawurlencode($cursor);
        $this->getJson($next)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['before']]]);
        $this->getJson($next.'&from=2028-03-01&to=2028-03-01')->assertOk()
            ->assertJsonPath('data.asOf', '2028-03-02')->assertJsonPath('data.to', '2028-03-01')
            ->assertJsonPath('data.count', 2)->assertJsonPath('data.collected', 0)->assertJsonPath('data.nextCursor', null);
    }

    public function test_an_inconsistent_cross_company_link_cannot_expose_another_invoice_or_anchor_a_cursor(): void
    {
        $other = $this->company('other');
        $prior = $this->event($this->bill('Private', 'paid', 49, '2028-03-01', $other), 'payment', '2028-03-01');
        $this->event($this->bill('Here', 'paid', 49, '2028-03-01'), 'payment', '2028-03-01', $prior);
        $path = self::API.'?tenantId='.$this->shop->id;
        $this->withToken($this->token)->getJson($path)->assertOk()->assertJsonPath('data.count', 1)
            ->assertJsonPath('data.rows.0.relatedPaymentId', null)->assertJsonPath('data.rows.0.relatedInvoiceId', null)
            ->assertJsonPath('data.rows.0.relatedInvoiceNumber', null);
        $before = '2028-03-01:2028-03-01:'.$this->shop->id.':'.$prior->id;
        $this->getJson($path.'&before='.rawurlencode($before))->assertUnprocessable();
    }

    public function test_rejects_ambiguous_scope_invalid_dates_and_unbounded_pages(): void
    {
        $this->withToken($this->token);
        foreach (['from=2028-02-01', 'to=2028-02-01', 'from=2028-02-30&to=2028-03-01',
            'from=2028-03-01&to=2028-02-29', 'from=2028-03-01&to=2028-03-02',
            'from=2028-01-01&to=2028-02-01', 'limit=0', 'limit=51', 'before=bad', 'tenantId=',
            'tenantId=all', 'storeId='.$this->shop->id, 'branchId=other'] as $query) {
            $this->getJson(self::API.'?'.$query)->assertUnprocessable();
        }
        $this->getJson(self::API.'?from=2028-01-01&to=2028-01-31')->assertOk()
            ->assertJsonPath('data.collected', 0)->assertJsonCount(0, 'data.rows');
        $this->getJson(self::API.'?tenantId='.Str::ulid())->assertNotFound();
    }
}
