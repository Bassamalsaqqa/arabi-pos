<?php

namespace Tests\Feature;

use App\Models\PlatformAdmin;
use App\Models\PlatformSubscription;
use App\Support\BillingCalendar;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class PlatformBillingApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_tenant_creation_initializes_subscription_and_plan_changes_stay_in_sync(): void
    {
        $token = $this->adminToken();
        $tenant = $this->createTenant($token);
        $this->withToken($token)->getJson('/api/v1/admin/plans')->assertOk()->assertJsonCount(3, 'data');
        $this->withToken($token)->patchJson('/api/v1/admin/plans/plan_basic', ['capabilities' => ['onlineMenu' => true]])->assertUnprocessable();
        $this->withToken($token)->patchJson('/api/v1/admin/plans/plan_basic',
            ['capabilities' => ['onlineMenu' => true], 'reason' => 'Include menu', 'revision' => 1], ['Idempotency-Key' => 'capability'])
            ->assertOk()->assertJsonPath('data.capabilities.onlineMenu', true);
        $this->assertDatabaseHas('platform_audit_logs', ['action' => 'plan.changed', 'target_id' => 'plan_basic']);
        $subscription = $this->withToken($token)->getJson('/api/v1/admin/tenants/'.$tenant['id'].'/subscription')
            ->assertOk()->assertJsonPath('data.planId', 'plan_trial')->assertJsonPath('data.status', 'trialing')->json('data');

        $this->withToken($token)->postJson('/api/v1/admin/tenants/'.$tenant['id'].'/change-plan', ['planId' => 'plan_pro', 'rate' => 99, 'billingInterval' => 'monthly', 'reason' => 'Owner upgrade', 'revision' => 1], ['Idempotency-Key' => 'upgrade'])
            ->assertOk()->assertJsonPath('data.planId', 'plan_pro');
        $this->assertDatabaseHas('tenants', ['id' => $tenant['id'], 'plan' => 'pro']);
        $this->withToken($token)->postJson('/api/v1/admin/subscriptions/'.$subscription['id'].'/pause', ['revision' => 2, 'reason' => 'Store closure'], ['Idempotency-Key' => 'pause'])
            ->assertOk()->assertJsonPath('data.status', 'suspended')->assertJsonPath('data.billingStatus', 'paused');
        $this->withToken($token)->postJson('/api/v1/admin/subscriptions/'.$subscription['id'].'/resume', ['revision' => 3, 'reason' => 'Reopen'], ['Idempotency-Key' => 'resume'])
            ->assertOk()->assertJsonPath('data.status', 'trialing')->assertJsonPath('data.billingStatus', 'ok');
        $until = BillingCalendar::today()->addMonthsNoOverflow(2);
        $this->withToken($token)->postJson('/api/v1/admin/subscriptions/'.$subscription['id'].'/extend', ['currentPeriodEndsAt' => $until->toDateString(), 'revision' => 4, 'reason' => 'Owner agreed date'], ['Idempotency-Key' => 'extend'])
            ->assertOk()->assertJsonPath('data.currentPeriodEndsAt', $until->utc()->toISOString());
        $this->withToken($token)->postJson('/api/v1/admin/subscriptions/'.$subscription['id'].'/cancel', ['revision' => 5, 'reason' => 'Closed shop'], ['Idempotency-Key' => 'cancel'])
            ->assertOk()->assertJsonPath('data.status', 'cancelled')->assertJsonPath('data.renewsAt', null);
    }

    public function test_invoice_numbers_are_sequential_and_paid_or_void_transitions_are_guarded(): void
    {
        $token = $this->adminToken();
        $tenant = $this->createTenant($token, 'basic', 'active');
        $today = BillingCalendar::today();
        $next = BillingCalendar::next($today, 'monthly');
        $payload = [
            'tenantId' => $tenant['id'], 'amount' => 49, 'rate' => 49, 'currency' => 'ILS',
            'billingInterval' => 'monthly', 'termsVersion' => 1, 'subscriptionId' => PlatformSubscription::sole()->id,
            'periodStart' => $today->toDateString(), 'periodEnd' => $next->toDateString(),
            'dueDate' => $today->addWeek()->toDateString(),
        ];
        $post = fn ($key, $path, $body) => $this->withToken($token)->postJson('/api/v1/admin/invoices'.$path, $body, ['Idempotency-Key' => $key]);
        $first = $post('first', '', $payload)->assertCreated()
            ->assertJsonPath('data.invoiceNumber', 'INV-'.$today->year.'-0001')->json('data');
        $post('another', '', $payload)->assertUnprocessable();
        $second = $post('second', '', [...$payload, 'periodStart' => $payload['periodEnd'], 'periodEnd' => BillingCalendar::next($next, 'monthly', $today->toDateString())->toDateString()])
            ->assertCreated()->assertJsonPath('data.invoiceNumber', 'INV-'.$today->year.'-0002')->json('data');
        $payment = ['revision' => 1, 'amount' => 49, 'paymentMethod' => 'bank', 'paidAt' => $today->toDateString(), 'paymentReference' => 'Transfer 1'];
        $post('payment', '/'.$first['id'].'/pay', $payment)->assertOk()
            ->assertJsonPath('data.status', 'paid')->assertJsonPath('data.paymentMethod', 'bank');
        $post('paid-void', '/'.$first['id'].'/void', ['revision' => 2, 'reason' => 'Already paid'])->assertUnprocessable();
        $post('cancel', '/'.$second['id'].'/void', ['revision' => 1, 'reason' => 'Cancelled service'])
            ->assertOk()->assertJsonPath('data.status', 'void');
        $post('void-pay', '/'.$second['id'].'/pay', [...$payment, 'revision' => 2])->assertUnprocessable();
        $this->withToken($token)->getJson('/api/v1/admin/audit-logs?action=invoice.created')
            ->assertOk()->assertJsonCount(2, 'data')->assertJsonPath('data.0.action', 'invoice.created');
    }

    private function adminToken(): string
    {
        PlatformAdmin::create(['name' => 'Admin', 'email' => 'admin@billing.test', 'password' => 'admin123', 'active' => true]);

        return $this->postJson('/api/v1/admin/auth/login', ['email' => 'admin@billing.test', 'password' => 'admin123'])
            ->assertOk()->json('data.token');
    }

    private function createTenant(string $token, string $plan = 'trial', string $status = 'trial'): array
    {
        return $this->withToken($token)->postJson('/api/v1/admin/tenants', [
            'name' => 'Billing Client', 'companyCode' => 'billing-client', 'ownerName' => 'Owner',
            'ownerUsername' => 'owner', 'ownerEmail' => 'owner@billing.test', 'ownerPassword' => 'owner123',
            'branchName' => 'Main', 'plan' => $plan, 'status' => $status, 'preset' => 'blank',
            ...($status === 'active' ? ['billingInterval' => 'monthly', 'rate' => 49] : []),
        ])->assertCreated()->json('data.tenant');
    }
}
