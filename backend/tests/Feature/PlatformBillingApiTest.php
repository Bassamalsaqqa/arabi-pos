<?php

namespace Tests\Feature;

use App\Models\PlatformAdmin;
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
        $this->withToken($token)->patchJson('/api/v1/admin/plans/plan_basic', ['capabilities' => ['onlineMenu' => true]])
            ->assertOk()->assertJsonPath('data.capabilities.onlineMenu', true);
        $this->assertDatabaseHas('platform_audit_logs', ['action' => 'plan.changed', 'target_id' => 'plan_basic']);
        $subscription = $this->withToken($token)->getJson('/api/v1/admin/tenants/'.$tenant['id'].'/subscription')
            ->assertOk()->assertJsonPath('data.planId', 'plan_trial')->assertJsonPath('data.status', 'trialing')->json('data');

        $this->withToken($token)->postJson('/api/v1/admin/tenants/'.$tenant['id'].'/change-plan', ['planId' => 'plan_pro'])
            ->assertOk()->assertJsonPath('data.planId', 'plan_pro');
        $this->assertDatabaseHas('tenants', ['id' => $tenant['id'], 'plan' => 'pro']);
        $this->withToken($token)->postJson('/api/v1/admin/subscriptions/'.$subscription['id'].'/pause')
            ->assertOk()->assertJsonPath('data.status', 'suspended')->assertJsonPath('data.billingStatus', 'paused');
        $this->withToken($token)->postJson('/api/v1/admin/subscriptions/'.$subscription['id'].'/resume')
            ->assertOk()->assertJsonPath('data.status', 'trialing')->assertJsonPath('data.billingStatus', 'ok');
        $until = now()->addMonths(2)->startOfSecond()->toISOString();
        $this->withToken($token)->postJson('/api/v1/admin/subscriptions/'.$subscription['id'].'/extend', ['currentPeriodEndsAt' => $until])
            ->assertOk()->assertJsonPath('data.currentPeriodEndsAt', $until);
        $this->withToken($token)->postJson('/api/v1/admin/subscriptions/'.$subscription['id'].'/cancel')
            ->assertOk()->assertJsonPath('data.status', 'cancelled')->assertJsonPath('data.renewsAt', null);
    }

    public function test_invoice_numbers_are_sequential_and_paid_or_void_transitions_are_guarded(): void
    {
        $token = $this->adminToken();
        $tenant = $this->createTenant($token);
        $payload = [
            'tenantId' => $tenant['id'], 'amount' => 49, 'currency' => 'ILS',
            'periodStart' => now()->startOfMonth()->toISOString(), 'periodEnd' => now()->addMonth()->startOfMonth()->toISOString(),
            'dueDate' => now()->addWeek()->toISOString(),
        ];
        $first = $this->withToken($token)->postJson('/api/v1/admin/invoices', $payload)
            ->assertCreated()->assertJsonPath('data.invoiceNumber', 'INV-'.now()->year.'-0001')->json('data');
        $second = $this->withToken($token)->postJson('/api/v1/admin/invoices', $payload)
            ->assertCreated()->assertJsonPath('data.invoiceNumber', 'INV-'.now()->year.'-0002')->json('data');

        $this->withToken($token)->postJson('/api/v1/admin/invoices/'.$first['id'].'/pay', ['paymentMethod' => 'bank'])
            ->assertOk()->assertJsonPath('data.status', 'paid')->assertJsonPath('data.paymentMethod', 'bank');
        $this->withToken($token)->postJson('/api/v1/admin/invoices/'.$first['id'].'/void')->assertUnprocessable();
        $this->withToken($token)->postJson('/api/v1/admin/invoices/'.$second['id'].'/void')
            ->assertOk()->assertJsonPath('data.status', 'void');
        $this->withToken($token)->postJson('/api/v1/admin/invoices/'.$second['id'].'/pay')->assertUnprocessable();
        $this->withToken($token)->getJson('/api/v1/admin/audit-logs?action=invoice.created')
            ->assertOk()->assertJsonCount(2, 'data')->assertJsonPath('data.0.action', 'invoice.created');
    }

    private function adminToken(): string
    {
        PlatformAdmin::create(['name' => 'Admin', 'email' => 'admin@billing.test', 'password' => 'admin123', 'active' => true]);

        return $this->postJson('/api/v1/admin/auth/login', ['email' => 'admin@billing.test', 'password' => 'admin123'])
            ->assertOk()->json('data.token');
    }

    private function createTenant(string $token): array
    {
        return $this->withToken($token)->postJson('/api/v1/admin/tenants', [
            'name' => 'Billing Client', 'companyCode' => 'billing-client', 'ownerName' => 'Owner',
            'ownerUsername' => 'owner', 'ownerEmail' => 'owner@billing.test', 'ownerPassword' => 'owner123',
            'branchName' => 'Main', 'plan' => 'trial', 'status' => 'trial', 'preset' => 'blank',
        ])->assertCreated()->json('data.tenant');
    }
}
