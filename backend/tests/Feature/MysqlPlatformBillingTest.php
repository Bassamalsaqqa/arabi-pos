<?php

namespace Tests\Feature;

use App\Http\Controllers\Api\Admin\PlatformInvoiceController;
use App\Models\PlatformAdmin;
use App\Models\PlatformInvoice;
use App\Models\Tenant;
use App\Support\BillingCalendar;
use App\Support\InvoiceLedger;
use App\Support\PlatformBillingService;
use Illuminate\Foundation\Testing\DatabaseTruncation;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Concurrency;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use PHPUnit\Framework\Attributes\Group;
use Tests\TestCase;

#[Group('mysql-concurrency')]
class MysqlPlatformBillingTest extends TestCase
{
    use DatabaseTruncation;

    protected function beforeTruncatingDatabase(): void
    {
        // A skipped race must not flag a temporary SQLite connection as migrated.
        if (config('database.default') !== 'mysql') {
            $this->markTestSkipped('MySQL-only concurrency test.');
        }
    }

    private function billingFixture(): array
    {
        $admin = fn (string $name) => PlatformAdmin::create(['name' => $name, 'email' => $name.'@example.test',
            'password' => 'test-only', 'active' => true])->id;
        $a = $admin('First');
        $b = $admin('Second');
        $company = Tenant::create(['name' => 'Shop', 'owner_name' => 'Manager', 'company_code' => 'race',
            'owner_email' => 'owner@race.test', 'plan' => 'pro', 'status' => 'active']);
        $billing = app(PlatformBillingService::class);
        $billing->ensurePlans();
        $terms = $billing->initialSubscription($company);
        $today = BillingCalendar::today()->toDateString();
        $body = ['tenantId' => $company->id, 'subscriptionId' => $terms->id, 'billingInterval' => 'monthly',
            'rate' => '99.00', 'amount' => '99.00', 'currency' => 'ILS', 'termsVersion' => 1,
            'periodStart' => $today, 'periodEnd' => BillingCalendar::next(BillingCalendar::today(), 'monthly')->toDateString(), 'dueDate' => $today];
        $write = function (string $adminId, string $kind, array $data, ?string $id = null): int {
            $actor = PlatformAdmin::findOrFail($adminId);
            $actor->withAccessToken($actor->createToken('test', ['admin.billing.manage'])->accessToken->refresh());
            $request = Request::create('/api/v1/admin/invoices/'.$kind, 'POST', $data);
            $request->setUserResolver(fn () => $actor);
            $request->headers->set('Idempotency-Key', $kind.'-'.$adminId.'-'.$id);
            $controller = app(PlatformInvoiceController::class);
            try {
                $result = $id ? $controller->change($request, $id, $kind, app(InvoiceLedger::class))
                    : $controller->store($request, app(InvoiceLedger::class));

                return $result->getStatusCode();
            } catch (ValidationException) {
                return 422;
            }
        };

        return [$a, $b, $body, $write];
    }

    public function test_invoice_detail_stays_on_one_revision_when_another_admin_replaces_it_during_the_read(): void
    {
        [$a, $b, $body, $write] = $this->billingFixture();
        $this->assertSame(201, $write($a, 'issue', $body));
        $id = PlatformInvoice::sole()->id;
        $token = PlatformAdmin::findOrFail($a)->createToken('reader', ['admin.tenants.manage'])->plainTextToken;
        $correction = ['replacesInvoiceId' => $id, 'replacesRevision' => 1, 'correctionReason' => 'Correct note', 'note' => 'Updated'];
        $replace = fn () => $write($b, 'replace', $correction + $body);

        // Commit after fetching the header, before Eloquent loads the events.
        $status = null;
        DB::listen(function ($event) use (&$status, $replace, $id): void {
            if ($status === null && str_contains($event->sql, 'select * from `platform_invoices`') && $event->bindings === [$id]) {
                $status = 0;
                $status = Concurrency::driver('process')->run([$replace])[0];
            }
        });

        $path = "/api/v1/admin/invoices/{$id}";
        $during = $this->withToken($token)->getJson($path)->assertOk();
        $this->assertSame(201, $status, 'The replacement must commit during the first GET.');
        $during->assertJsonPath('data.revision', 1)->assertJsonPath('data.status', 'issued')
            ->assertJsonPath('data.events.*.kind', ['issued'])->assertJsonPath('data.replacedById', null);

        $replacement = PlatformInvoice::where('replaces_invoice_id', $id)->sole();
        $this->getJson($path)->assertOk()->assertJsonPath('data.revision', 2)->assertJsonPath('data.status', 'void')
            ->assertJsonPath('data.events.*.kind', ['issued', 'void'])->assertJsonPath('data.replacedById', $replacement->id);
    }

    public function test_independent_administrators_cannot_double_invoice_or_pay_and_void_together(): void
    {
        [$a, $b, $body, $write] = $this->billingFixture();
        $today = $body['periodStart'];
        $issueA = fn () => $write($a, 'issue', $body);
        $issueB = fn () => $write($b, 'issue', $body);
        $results = Concurrency::driver('process')->run([$issueA, $issueB]);
        sort($results);
        $this->assertSame([201, 422], $results);
        $id = PlatformInvoice::sole()->id;
        $pay = fn () => $write($a, 'pay', ['paidAt' => $today, 'amount' => 99, 'paymentReference' => 'BXY', 'paymentMethod' => 'cash', 'revision' => 1], $id);
        $void = fn () => $write($b, 'void', ['revision' => 1, 'reason' => 'Error'], $id);
        $results = Concurrency::driver('process')->run([$pay, $void]);
        sort($results);
        $this->assertSame([200, 422], $results);
        $this->assertDatabaseCount('platform_invoice_events', 2);
        $this->assertDatabaseCount('platform_audit_logs', 2);
        $this->assertDatabaseHas('platform_invoice_sequences', ['next_number' => 2]);
        $this->assertContains(PlatformInvoice::sole()->status, ['void', 'paid']);

        $next = BillingCalendar::day($body['periodEnd']);
        $third = BillingCalendar::next($next, 'monthly', $today);
        $ids = [];
        foreach ([$next, $third] as $index => $start) {
            $payload = ['periodStart' => $start->toDateString(),
                'periodEnd' => BillingCalendar::next($start, 'monthly', $today)->toDateString()] + $body;
            $this->assertSame(201, $write($a, 'issue-next-'.$index, $payload));
            $ids[] = PlatformInvoice::where('service_from', $payload['periodStart'])->sole()->id;
        }
        $transfer = ['paidAt' => $today, 'amount' => 99, 'paymentReference' => 'TRANSFER', 'paymentMethod' => 'bank', 'revision' => 1];
        $bankA = fn () => $write($a, 'pay', $transfer, $ids[0]);
        $bankB = fn () => $write($b, 'pay', $transfer, $ids[1]);
        $results = Concurrency::driver('process')->run([$bankA, $bankB]);
        sort($results);
        $this->assertSame([200, 422], $results);
        $this->assertSame(1, PlatformInvoice::where('payment_reference', 'TRANSFER')->count());

        $unpaid = PlatformInvoice::whereIn('id', $ids)->where('status', 'issued')->sole();
        $this->assertSame(200, $write($a, 'pay', ['paymentReference' => 'TRANSFER-2'] + $transfer, $unpaid->id));
        $refund = ['refundedAt' => $today, 'amount' => 99, 'paymentMethod' => 'bank', 'paymentReference' => 'REFUND',
            'revision' => 2, 'confirmed' => true, 'reason' => 'No service'];
        $returnA = fn () => $write($a, 'refund', $refund, $ids[0]);
        $returnB = fn () => $write($b, 'refund', $refund, $ids[1]);
        $results = Concurrency::driver('process')->run([$returnA, $returnB]);
        sort($results);
        $this->assertSame([200, 422], $results);
        $this->assertSame(1, PlatformInvoice::where('status', 'refunded')->count());
    }
}
