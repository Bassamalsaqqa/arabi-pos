<?php

namespace Tests\Feature;

use App\Models\Customer;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class CustomerDebtPaymentApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_debt_payment_is_idempotent_transactional_and_audited(): void
    {
        $tenant = Tenant::create(['company_code' => 'debt-pay', 'name' => 'POS', 'owner_name' => 'Owner', 'owner_email' => 'owner@debt.test', 'plan' => 'trial', 'status' => 'active']);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => 'Store', 'currency' => 'ILS']);
        $user = User::create(['tenant_id' => $tenant->id, 'name' => 'Owner', 'username' => 'owner', 'password' => 'password123', 'active' => true]);
        $user->stores()->attach($store->id, ['role' => 'owner']);
        $customer = Customer::create(['store_id' => $store->id, 'name' => 'Customer', 'total_debt' => 20]);
        $token = $this->postJson('/api/v1/auth/login', ['companyCode' => 'debt-pay', 'username' => 'owner', 'password' => 'password123'])->assertOk()->json('data.token');
        $url = '/api/v1/customers/'.$customer->id.'/payments';

        $first = $this->withToken($token)->withHeader('Idempotency-Key', 'debt-payment-1')
            ->postJson($url, ['method' => 'transfer', 'amount' => 5, 'note' => 'Collected'])->assertCreated()
            ->assertJsonPath('data.amount', 5)->json('data');
        $retry = $this->withToken($token)->withHeader('Idempotency-Key', 'debt-payment-1')
            ->postJson($url, ['method' => 'transfer', 'amount' => 5, 'note' => 'Collected'])->assertOk()->json('data');

        $this->assertSame($first['id'], $retry['id']);
        $this->getJson('/api/v1/customers/total-outstanding')->assertOk()->assertJsonPath('data', 15);
        $this->getJson('/api/v1/customers/'.$customer->id.'/debts')->assertOk()->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.id', $first['id'])->assertJsonPath('data.0.balanceAfter', 15);
        $this->assertDatabaseHas('customers', ['id' => $customer->id, 'total_debt' => 15]);
        $this->assertDatabaseCount('customer_debt_movements', 1);
        $this->assertDatabaseHas('business_audit_logs', ['action' => 'customer_debt.payment', 'target_id' => $customer->id]);
        $this->withToken($token)->withHeader('Idempotency-Key', 'debt-payment-1')
            ->postJson($url, ['method' => 'transfer', 'amount' => 6, 'note' => 'Collected'])->assertUnprocessable();
        $this->withToken($token)->withHeader('Idempotency-Key', 'debt-overpay')
            ->postJson($url, ['method' => 'transfer', 'amount' => 16])->assertUnprocessable();
    }
}
