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
use Illuminate\Validation\ValidationException;
use PHPUnit\Framework\Attributes\Group;
use Tests\TestCase;

#[Group('mysql-concurrency')]
class MysqlPlatformBillingTest extends TestCase
{
    use DatabaseTruncation;

    public function test_independent_administrators_cannot_double_invoice_or_pay_and_void_together(): void
    {
        if (config('database.default') !== 'mysql') {
            $this->markTestSkipped('MariaDB row-lock test.');
        }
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
            $request->headers->set('Idempotency-Key', $kind.'-'.$adminId);
            $controller = app(PlatformInvoiceController::class);
            try {
                $result = $id ? $controller->change($request, $id, $kind, app(InvoiceLedger::class))
                    : $controller->store($request, app(InvoiceLedger::class));

                return $result->getStatusCode();
            } catch (ValidationException) {
                return 422;
            }
        };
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
    }
}
