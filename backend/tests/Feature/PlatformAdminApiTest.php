<?php

namespace Tests\Feature;

use App\Models\PlatformAdmin;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Tests\TestCase;

class PlatformAdminApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_platform_admin_login_and_current_session(): void
    {
        $admin = $this->admin();
        $response = $this->postJson('/api/v1/admin/auth/login', [
            'email' => $admin->email, 'password' => 'admin-password',
        ])->assertOk()->assertJsonPath('data.admin.id', $admin->id);

        $this->withToken($response->json('data.token'))->getJson('/api/v1/admin/auth/me')
            ->assertOk()
            ->assertJsonPath('data.email', $admin->email);
    }

    public function test_admin_controls_audited_minimum_password_length(): void
    {
        $token = $this->adminToken();
        $this->withToken($token)->getJson('/api/v1/admin/settings/security')
            ->assertOk()->assertJsonPath('data.minimumPasswordLength', 6)->assertJsonPath('data.trialDurationDays', 14);
        $this->withToken($token)->patchJson('/api/v1/admin/settings/security', ['minimumPasswordLength' => 8, 'trialDurationDays' => 21])
            ->assertOk()->assertJsonPath('data.minimumPasswordLength', 8)->assertJsonPath('data.trialDurationDays', 21);
        $this->assertDatabaseHas('platform_settings', ['key' => 'security.password']);
        $this->assertDatabaseHas('platform_settings', ['key' => 'billing.trial']);
        $this->assertDatabaseHas('platform_audit_logs', ['action' => 'platform.security.updated']);

        $payload = $this->tenantPayload();
        $payload['ownerPassword'] = '1234567';
        $this->withToken($token)->postJson('/api/v1/admin/tenants', $payload)->assertUnprocessable();
        $payload['ownerPassword'] = '12345678';
        $this->withToken($token)->postJson('/api/v1/admin/tenants', $payload)->assertCreated();
    }

    public function test_admin_updates_bilingual_plan_content(): void
    {
        $response = $this->withToken($this->adminToken())->patchJson('/api/v1/admin/plans/plan_basic', [
            'name' => 'Essential', 'nameAr' => 'أساسية',
            'description' => 'Daily operations', 'descriptionAr' => 'العمليات اليومية',
            'features' => ['POS', 'Inventory'], 'featuresAr' => ['نقطة البيع', 'المخزون'],
        ]);

        $response->assertOk()
            ->assertJsonPath('data.descriptionAr', 'العمليات اليومية')
            ->assertJsonPath('data.featuresAr.1', 'المخزون');
        $this->assertDatabaseHas('platform_plans', ['id' => 'plan_basic', 'description' => 'Daily operations']);
    }

    public function test_merchant_token_cannot_access_platform_admin_routes(): void
    {
        [$tenant, $user] = $this->merchant();
        $token = $this->postJson('/api/v1/auth/login', [
            'companyCode' => $tenant->company_code, 'username' => $user->username, 'password' => 'password123',
        ])->assertOk()->json('data.token');

        $this->withToken($token)->getJson('/api/v1/admin/tenants')
            ->assertForbidden()
            ->assertJsonPath('error.code', 'admin_forbidden');
    }

    public function test_admin_provisions_tenant_store_owner_and_audit_atomically(): void
    {
        $token = $this->adminToken();
        $response = $this->withToken($token)->postJson('/api/v1/admin/tenants', $this->tenantPayload())
            ->assertCreated()
            ->assertJsonPath('data.tenant.companyCode', 'new-shop')
            ->assertJsonPath('data.owner.role', 'owner');

        $tenantId = $response->json('data.tenant.id');
        $this->assertDatabaseHas('tenants', ['id' => $tenantId, 'company_code' => 'new-shop']);
        $this->assertDatabaseCount('stores', 1);
        $this->assertDatabaseCount('users', 1);
        $this->assertDatabaseHas('platform_audit_logs', ['action' => 'tenant.created', 'target_id' => $tenantId]);

        $this->postJson('/api/v1/auth/login', [
            'companyCode' => 'new-shop', 'username' => 'owner', 'password' => 'owner-password',
        ])->assertOk()->assertJsonPath('data.tenant.id', $tenantId);
    }

    public function test_duplicate_company_code_is_validation_error_without_partial_records(): void
    {
        $token = $this->adminToken();
        $this->withToken($token)->postJson('/api/v1/admin/tenants', $this->tenantPayload())->assertCreated();

        $this->withToken($token)->postJson('/api/v1/admin/tenants', $this->tenantPayload())
            ->assertUnprocessable()
            ->assertJsonPath('error.code', 'validation_failed');

        $this->assertDatabaseCount('tenants', 1);
        $this->assertDatabaseCount('stores', 1);
        $this->assertDatabaseCount('users', 1);
    }

    public function test_branch_creation_grants_owner_access_and_is_audited(): void
    {
        $token = $this->adminToken();
        $created = $this->withToken($token)->postJson('/api/v1/admin/tenants', $this->tenantPayload())->assertCreated();
        $tenantId = $created->json('data.tenant.id');
        $ownerId = $created->json('data.owner.id');

        $branch = $this->withToken($token)->postJson('/api/v1/admin/tenants/'.$tenantId.'/stores', [
            'name' => 'Second branch',
        ])->assertCreated();

        $this->assertDatabaseHas('store_user', [
            'store_id' => $branch->json('data.id'), 'user_id' => $ownerId, 'role' => 'owner',
        ]);
        $this->assertDatabaseHas('platform_audit_logs', ['action' => 'branch.created', 'target_id' => $branch->json('data.id')]);
    }

    public function test_tenant_starter_preset_is_store_scoped_and_ledger_backed(): void
    {
        $payload = $this->tenantPayload();
        $payload['preset'] = 'market';
        $created = $this->withToken($this->adminToken())->postJson('/api/v1/admin/tenants', $payload)->assertCreated();
        $storeId = $created->json('data.store.id');

        $this->assertDatabaseCount('categories', 3);
        $this->assertDatabaseCount('products', 5);
        $this->assertDatabaseCount('stock_movements', 5);
        $this->assertDatabaseMissing('products', ['store_id' => $storeId, 'stock_qty' => 0]);
        $this->assertDatabaseHas('stock_movements', ['store_id' => $storeId, 'reason' => 'correction', 'reference_type' => 'opening']);
        $this->assertDatabaseHas('products', ['store_id' => $storeId, 'name' => 'Rice 1kg', 'name_ar' => 'أرز 1 كغ']);
        $this->assertDatabaseHas('categories', ['store_id' => $storeId, 'name' => 'Beverages', 'name_ar' => 'مشروبات']);
    }

    public function test_suspending_tenant_revokes_all_merchant_tokens(): void
    {
        $adminToken = $this->adminToken();
        $created = $this->withToken($adminToken)->postJson('/api/v1/admin/tenants', $this->tenantPayload())->assertCreated();
        $tenantId = $created->json('data.tenant.id');
        $merchantToken = $this->postJson('/api/v1/auth/login', [
            'companyCode' => 'new-shop', 'username' => 'owner', 'password' => 'owner-password',
        ])->assertOk()->json('data.token');

        $this->withToken($adminToken)->patchJson('/api/v1/admin/tenants/'.$tenantId, ['status' => 'suspended'])
            ->assertOk()
            ->assertJsonPath('data.status', 'suspended');

        Auth::forgetGuards();
        $this->withToken($merchantToken)->getJson('/api/v1/auth/me')->assertUnauthorized();
        $this->assertDatabaseCount('personal_access_tokens', 1);
    }

    private function admin(): PlatformAdmin
    {
        return PlatformAdmin::create([
            'name' => 'Platform Admin', 'email' => 'admin@example.test',
            'password' => 'admin-password', 'active' => true,
        ]);
    }

    private function adminToken(): string
    {
        $admin = $this->admin();

        return $this->postJson('/api/v1/admin/auth/login', [
            'email' => $admin->email, 'password' => 'admin-password',
        ])->assertOk()->json('data.token');
    }

    /** @return array{Tenant, User, Store} */
    private function merchant(): array
    {
        $tenant = Tenant::create([
            'company_code' => 'merchant', 'name' => 'Merchant', 'owner_name' => 'Owner',
            'owner_email' => 'owner@merchant.test', 'plan' => 'trial', 'status' => 'active',
        ]);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => 'Main', 'currency' => 'ILS']);
        $user = User::create([
            'tenant_id' => $tenant->id, 'name' => 'Owner', 'username' => 'owner',
            'password' => 'password123', 'active' => true,
        ]);
        $user->stores()->attach($store->id, ['role' => 'owner']);

        return [$tenant, $user, $store];
    }

    private function tenantPayload(): array
    {
        return [
            'name' => 'New Shop', 'companyCode' => 'new-shop', 'ownerName' => 'New Owner',
            'ownerUsername' => 'owner', 'ownerEmail' => 'owner@new-shop.test',
            'ownerPassword' => 'owner-password', 'branchName' => 'Main branch',
            'plan' => 'trial', 'status' => 'active', 'city' => 'Ramallah',
        ];
    }
}
