<?php

namespace Tests\Feature;

use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Tests\TestCase;

class SupplierBillApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_supplier_bill_cash_payment_is_idempotent_and_reconciles_drawer(): void
    {
        [, $token] = $this->fixture('owner');
        $session = $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/cash-sessions', ['openingFloat' => 100])->assertCreated()->json('data');
        $supplier = $this->withToken($token)->withHeader('Idempotency-Key', 'supplier')->postJson('/api/v1/suppliers', ['name' => 'Coffee Supply'])->assertCreated()->json('data');
        $bill = $this->withToken($token)->withHeader('Idempotency-Key', 'vendor-bill')->postJson('/api/v1/supplier-bills', [
            'supplierId' => $supplier['id'], 'supplierName' => 'Forged', 'invoiceNumber' => 'INV-1', 'totalAmount' => 30,
        ])->assertCreated()->assertJsonPath('data.supplierName', 'Coffee Supply')->json('data');
        $payment = ['amount' => 10, 'method' => 'cash', 'cashSessionId' => $session['id']];
        $first = $this->withToken($token)->withHeader('Idempotency-Key', 'bill-pay-1')
            ->postJson('/api/v1/supplier-bills/'.$bill['id'].'/payments', $payment)->assertCreated()
            ->assertJsonPath('data.paidAmount', 10)->assertJsonPath('data.remainingAmount', 20)->json('data');
        $retry = $this->withToken($token)->withHeader('Idempotency-Key', 'bill-pay-1')
            ->postJson('/api/v1/supplier-bills/'.$bill['id'].'/payments', $payment)->assertOk()->json('data');

        $this->assertSame($first['payments'][0]['id'], $retry['payments'][0]['id']);
        $this->getJson('/api/v1/suppliers')->assertOk()->assertJsonPath('data.0.id', $supplier['id']);
        $this->getJson('/api/v1/cash-sessions')->assertOk()->assertJsonPath('data.0.id', $session['id']);
        $this->getJson('/api/v1/cash-sessions/current')->assertOk()->assertJsonPath('data.id', $session['id']);
        $this->getJson('/api/v1/cash-sessions/'.$session['id'].'/events')->assertOk()->assertJsonFragment([
            'type' => 'supplier_payment', 'amount' => -10, 'sourceId' => $first['payments'][0]['id'],
        ]);
        $this->assertDatabaseCount('supplier_bill_payments', 1);
        $this->assertDatabaseHas('business_audit_logs', ['action' => 'supplier_bill.paid', 'target_id' => $bill['id']]);
        $this->withToken($token)->getJson('/api/v1/cash-sessions/'.$session['id'].'/stats')
            ->assertOk()->assertJsonPath('data.expenses', 0)->assertJsonPath('data.supplierPayments', 10)->assertJsonPath('data.expectedCash', 90);

        $this->withToken($token)->withHeader('Idempotency-Key', 'bill-overpay')
            ->postJson('/api/v1/supplier-bills/'.$bill['id'].'/payments', ['amount' => 21, 'method' => 'card'])->assertUnprocessable();
    }

    public function test_bill_payment_refreshes_only_the_current_balance_in_the_authorized_branch(): void
    {
        [$store, $owner] = $this->fixture('owner');
        [, $other] = $this->fixture('manager');
        [, $cashier] = $this->fixture('cashier');
        $supplier = $this->withToken($owner)->withHeader('Idempotency-Key', 'payee')
            ->postJson('/api/v1/suppliers', ['name' => 'Supplier'])->assertCreated()->json('data.id');
        $id = $this->withHeader('Idempotency-Key', 'bill')
            ->postJson('/api/v1/supplier-bills', ['supplierId' => $supplier, 'totalAmount' => 30])->assertCreated()->json('data.id');
        $path = '/api/v1/supplier-bills/'.$id;
        $this->getJson($path.'/balance')->assertOk()->assertJsonPath('data.remainingAmount', 30);
        $this->withHeader('Idempotency-Key', 'paid-elsewhere')
            ->postJson($path.'/payments', ['amount' => 5, 'method' => 'transfer'])->assertCreated();

        $this->getJson($path.'/balance')->assertOk()->assertExactJson(['data' => [
            'id' => $id, 'supplierId' => $supplier, 'remainingAmount' => 25, 'creditedAmount' => 0,
            'status' => 'partial', 'needsReview' => false,
        ]]);
        Auth::forgetGuards();
        $this->withToken($other)->getJson($path.'/balance?storeId='.$store->id)->assertNotFound();
        Auth::forgetGuards();
        $this->withToken($cashier)->getJson($path.'/balance')->assertForbidden();
    }

    public function test_non_cash_payment_omits_session_and_bill_reaches_paid_status(): void
    {
        [, $token] = $this->fixture('owner');
        $supplier = $this->withToken($token)->withHeader('Idempotency-Key', 'supplier')->postJson('/api/v1/suppliers', ['name' => 'Packaging'])->assertCreated()->json('data');
        $this->postJson('/api/v1/suppliers', ['name' => 'Packaging'])->assertOk()->assertJsonPath('data.id', $supplier['id']);
        $this->postJson('/api/v1/suppliers', ['name' => 'Other'])->assertUnprocessable();
        $this->getJson('/api/v1/suppliers/'.$supplier['id'])->assertOk()->assertJsonPath('data.name', 'Packaging');
        $this->patchJson('/api/v1/suppliers/'.$supplier['id'], ['phone' => '12345'])->assertOk()->assertJsonPath('data.phone', '12345');
        $bill = $this->withToken($token)->withHeader('Idempotency-Key', 'vendor-bill')->postJson('/api/v1/supplier-bills', [
            'supplierId' => $supplier['id'], 'totalAmount' => 12,
        ])->assertCreated()->json('data');
        $this->withToken($token)->withHeader('Idempotency-Key', 'bill-card')
            ->postJson('/api/v1/supplier-bills/'.$bill['id'].'/payments', ['amount' => 12, 'method' => 'card', 'cashSessionId' => 'ignored'])
            ->assertCreated()->assertJsonPath('data.status', 'paid')->assertJsonPath('data.payments.0.cashSessionId', null);
    }

    public function test_cashier_cannot_manage_suppliers_or_bills(): void
    {
        [, $token] = $this->fixture('cashier');
        $this->withToken($token)->postJson('/api/v1/suppliers', ['name' => 'Blocked'])->assertForbidden();
        $this->withToken($token)->withHeader('Idempotency-Key', 'vendor-bill')->postJson('/api/v1/supplier-bills', ['supplierId' => 'none', 'totalAmount' => 1])->assertForbidden();
    }

    /** @return array{Store, string} */
    private function fixture(string $role): array
    {
        $tenant = Tenant::create(['company_code' => 'supplier-'.$role, 'name' => 'POS', 'owner_name' => 'Owner', 'owner_email' => $role.'@supplier.test', 'plan' => 'trial', 'status' => 'active']);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => 'Store', 'currency' => 'ILS']);
        $user = User::create(['tenant_id' => $tenant->id, 'name' => ucfirst($role), 'username' => $role, 'password' => 'password123', 'active' => true]);
        $user->stores()->attach($store->id, ['role' => $role]);
        $token = $this->postJson('/api/v1/auth/login', ['companyCode' => 'supplier-'.$role, 'username' => $role, 'password' => 'password123'])
            ->assertOk()->json('data.token');

        return [$store, $token];
    }
}
