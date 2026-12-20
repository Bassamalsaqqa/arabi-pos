<?php

namespace Tests\Feature;

use App\Models\Customer;
use App\Models\CustomerDebtMovement;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Tests\TestCase;

class CustomerAccountApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_customer_profile_can_be_searched_updated_archived_and_restored(): void
    {
        [$store, $token] = $this->fixture();
        $customer = $this->withToken($token)->postJson('/api/v1/customers', [
            'name' => 'Mona Market', 'phone' => '0599000000', 'email' => 'mona@example.test',
            'address' => 'Main Street', 'creditLimit' => 250, 'paymentTermsDays' => 14,
        ])->assertCreated()->assertJsonPath('data.active', true)->assertJsonPath('data.creditLimit', 250)->json('data');

        $this->withToken($token)->getJson('/api/v1/customers?search=0599')
            ->assertOk()->assertJsonCount(1, 'data')->assertJsonPath('data.0.id', $customer['id']);
        $this->withToken($token)->patchJson('/api/v1/customers/'.$customer['id'], [
            'name' => 'Mona Shop', 'creditLimit' => 300, 'paymentTermsDays' => 30,
        ])->assertOk()->assertJsonPath('data.name', 'Mona Shop')->assertJsonPath('data.paymentTermsDays', 30);
        $this->withToken($token)->postJson('/api/v1/customers/'.$customer['id'].'/archive')
            ->assertOk()->assertJsonPath('data.active', false);
        $this->withToken($token)->getJson('/api/v1/customers')->assertOk()->assertJsonCount(0, 'data');
        $this->withToken($token)->getJson('/api/v1/customers?includeArchived=1')->assertOk()->assertJsonCount(1, 'data');
        $this->withToken($token)->postJson('/api/v1/customers/'.$customer['id'].'/restore')
            ->assertOk()->assertJsonPath('data.active', true);

        $this->assertDatabaseHas('business_audit_logs', ['store_id' => $store->id, 'action' => 'customer.archived']);
    }

    public function test_cashier_can_create_contacts_but_cannot_grant_credit_or_defer_payment(): void
    {
        [, $token] = $this->fixture(role: 'cashier');
        $url = '/api/v1/customers';
        foreach ([['creditLimit' => 0.01], ['creditLimit' => null], ['paymentTermsDays' => 1]] as $terms) {
            $this->withToken($token)->postJson($url, $terms + ['name' => 'Denied', 'paymentTermsDays' => 0])
                ->assertForbidden();
        }
        $this->assertDatabaseCount('customers', 0);

        $this->withToken($token)->postJson($url, ['name' => 'Contact', 'phone' => '0500000000'])
            ->assertCreated()->assertJsonPath('data.creditLimit', 0)->assertJsonPath('data.paymentTermsDays', 0);
        $this->withToken($token)->postJson($url, ['name' => 'Contact B', 'creditLimit' => 0, 'paymentTermsDays' => 0])
            ->assertCreated()->assertJsonPath('data.creditLimit', 0);
    }

    public function test_cashier_can_update_contacts_and_collect_without_changing_account_terms(): void
    {
        [$store, $token] = $this->fixture(role: 'cashier');
        $customer = $store->customers()->create([
            'name' => 'Account', 'total_debt' => 10, 'credit_limit' => 30.25, 'payment_terms_days' => 7, 'active' => true,
        ]);
        $url = '/api/v1/customers/'.$customer->id;
        foreach ([['creditLimit' => null], ['creditLimit' => 30.26], ['creditLimit' => 0], ['paymentTermsDays' => 0]] as $terms) {
            $this->withToken($token)->patchJson($url, $terms + ['name' => 'Denied', 'paymentTermsDays' => 7])
                ->assertForbidden();
        }
        $this->assertDatabaseHas('customers', [
            'id' => $customer->id, 'name' => 'Account', 'credit_limit' => 30.25, 'payment_terms_days' => 7,
        ]);
        $this->assertDatabaseMissing('business_audit_logs', ['target_id' => $customer->id, 'action' => 'customer.updated']);

        foreach ([[], ['paymentTermsDays' => 7], ['creditLimit' => '30.25', 'paymentTermsDays' => '7']] as $terms) {
            $this->withToken($token)->patchJson($url, ['name' => 'Contact', 'phone' => '0555555555'] + $terms)
                ->assertOk()->assertJsonPath('data.phone', '0555555555')->assertJsonPath('data.creditLimit', 30.25)
                ->assertJsonPath('data.paymentTermsDays', 7);
        }
        $this->withToken($token)->withHeader('Idempotency-Key', 'contact-transfer')
            ->postJson($url.'/payments', ['method' => 'transfer', 'amount' => 2.25])
            ->assertCreated()->assertJsonPath('data.balanceAfter', 7.75);
        $this->withToken($token)->postJson($url.'/opening-balance')->assertForbidden();
    }

    public function test_manager_can_change_terms_independently_and_explicitly_remove_a_limit(): void
    {
        [, $token] = $this->fixture(role: 'manager');
        $id = $this->withToken($token)->postJson('/api/v1/customers', [
            'name' => 'Account', 'creditLimit' => 12.50, 'paymentTermsDays' => 7,
        ])->assertCreated()->json('data.id');
        $url = '/api/v1/customers/'.$id;
        $this->withToken($token)->patchJson($url, ['name' => 'Contact', 'paymentTermsDays' => 14])
            ->assertOk()->assertJsonPath('data.creditLimit', 12.5)->assertJsonPath('data.paymentTermsDays', 14);
        $this->withToken($token)->patchJson($url, ['name' => 'Contact', 'creditLimit' => null])
            ->assertOk()->assertJsonPath('data.creditLimit', null)->assertJsonPath('data.paymentTermsDays', 14);
        $this->withToken($token)->patchJson($url, ['name' => 'Contact', 'creditLimit' => 0])
            ->assertOk()->assertJsonPath('data.creditLimit', 0)->assertJsonPath('data.paymentTermsDays', 14);
    }

    public function test_statement_reports_fifo_aging_and_numbered_payment_receipt(): void
    {
        [$store, $token] = $this->fixture();
        $customer = Customer::create([
            'store_id' => $store->id, 'name' => 'Account', 'total_debt' => 70,
            'credit_limit' => 100, 'payment_terms_days' => 7, 'active' => true,
        ]);
        CustomerDebtMovement::create([
            'store_id' => $store->id, 'customer_id' => $customer->id, 'type' => 'charge',
            'amount' => 50, 'balance_after' => 50, 'due_at' => now()->subDays(40),
        ]);
        CustomerDebtMovement::create([
            'store_id' => $store->id, 'customer_id' => $customer->id, 'type' => 'charge',
            'amount' => 40, 'balance_after' => 90, 'due_at' => now()->addDays(7),
        ]);
        CustomerDebtMovement::create([
            'store_id' => $store->id, 'customer_id' => $customer->id, 'type' => 'payment',
            'amount' => 20, 'balance_after' => 70,
        ]);

        $this->withToken($token)->getJson('/api/v1/customers/'.$customer->id)
            ->assertOk()->assertJsonPath('data.customer.aging.days31To60', 30)
            ->assertJsonPath('data.customer.aging.current', 40)
            ->assertJsonCount(3, 'data.movements');

        $first = $this->withToken($token)->withHeader('Idempotency-Key', 'account-payment')
            ->postJson('/api/v1/customers/'.$customer->id.'/payments', ['amount' => 10, 'method' => 'transfer', 'note' => 'Bank'])
            ->assertCreated()->assertJsonPath('data.referenceNumber', 'CP-000001')->assertJsonPath('data.balanceAfter', 60)->json('data');
        $retry = $this->withToken($token)->withHeader('Idempotency-Key', 'account-payment')
            ->postJson('/api/v1/customers/'.$customer->id.'/payments', ['amount' => 10, 'method' => 'transfer', 'note' => 'Bank'])
            ->assertOk()->json('data');
        $this->assertSame($first['id'], $retry['id']);
        $this->assertDatabaseCount('customer_payment_sequences', 1);
    }

    public function test_customer_with_debt_cannot_be_archived_and_other_store_is_isolated(): void
    {
        [$store, $token] = $this->fixture();
        $customer = Customer::create(['store_id' => $store->id, 'name' => 'Debtor', 'total_debt' => 1, 'active' => true]);
        $this->withToken($token)->postJson('/api/v1/customers/'.$customer->id.'/archive')->assertUnprocessable();

        [$otherStore, $otherToken] = $this->fixture('other-shop');
        Auth::forgetGuards();
        $this->flushHeaders()->withToken($otherToken)->getJson('/api/v1/customers/'.$customer->id)->assertNotFound();
        $this->assertNotSame($store->id, $otherStore->id);
    }

    /** @return array{Store, string} */
    private function fixture(string $code = 'customer-shop', string $role = 'owner'): array
    {
        $tenant = Tenant::create(['company_code' => $code, 'name' => 'POS', 'owner_name' => 'Owner', 'owner_email' => $code.'@example.test', 'plan' => 'trial', 'status' => 'active']);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => 'Store', 'currency' => 'ILS']);
        $user = User::create(['tenant_id' => $tenant->id, 'name' => 'Owner', 'username' => 'owner', 'password' => 'password123', 'active' => true]);
        $user->stores()->attach($store->id, ['role' => $role]);
        $token = $this->postJson('/api/v1/auth/login', ['companyCode' => $code, 'username' => 'owner', 'password' => 'password123'])->assertOk()->json('data.token');

        return [$store, $token];
    }
}
