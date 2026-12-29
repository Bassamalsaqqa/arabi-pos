<?php

namespace Tests\Feature;

use App\Models\CashSession;
use App\Models\PlatformAdmin;
use App\Models\PlatformAuditLog;
use App\Models\PlatformSubscription;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class PlatformAdminApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_platform_admin_login_and_current_session(): void
    {
        $admin = $this->admin();
        $response = $this->postJson('/api/v1/admin/auth/login', [
            'email' => $admin->email, 'password' => 'admin-password',
        ])->assertOk()->assertJsonPath('data.admin.id', $admin->id)
            ->assertJsonPath('data.admin.canManageBilling', true);

        $this->withToken($response->json('data.token'))->getJson('/api/v1/admin/auth/me')
            ->assertOk()
            ->assertJsonPath('data.email', $admin->email)
            ->assertJsonPath('data.canManageBilling', true);
    }

    public function test_tenant_only_session_can_read_plans_but_cannot_review_or_update_them(): void
    {
        $token = $this->admin()->createToken('legacy', ['admin.tenants.manage'])->plainTextToken;
        $this->withToken($token)->getJson('/api/v1/admin/auth/me')
            ->assertOk()->assertJsonPath('data.canManageBilling', false);
        $path = '/api/v1/admin/plans/plan_trial';
        $this->withToken($token)->getJson($path)->assertOk()->assertJsonPath('data.active', true);
        $this->withToken($token)->getJson($path.'/retirement-impact')->assertForbidden();
        $this->withToken($token)->patchJson($path, [
            'revision' => 1, 'reason' => 'Retire trial', 'active' => false,
        ], ['Idempotency-Key' => 'denied-plan-update'])->assertForbidden();
        $this->withToken($token)->getJson($path)->assertOk()->assertJsonPath('data.active', true);
        $this->assertDatabaseCount('platform_audit_logs', 0);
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
            'revision' => 1, 'reason' => 'Bilingual plan details',
            'name' => 'Essential', 'nameAr' => 'أساسية',
            'description' => 'Daily operations', 'descriptionAr' => 'العمليات اليومية',
            'features' => ['POS', 'Inventory'], 'featuresAr' => ['نقطة البيع', 'المخزون'],
        ], ['Idempotency-Key' => 'rename-basic']);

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
        ])->assertCreated()->assertJsonMissingPath('data.creationKey');

        $this->assertDatabaseHas('store_user', [
            'store_id' => $branch->json('data.id'), 'user_id' => $ownerId, 'role' => 'owner',
        ]);
        $this->assertDatabaseHas('platform_audit_logs', ['action' => 'branch.created', 'target_id' => $branch->json('data.id')]);
    }

    public function test_branch_replay_confirms_the_original_request_after_owner_edits(): void
    {
        $token = $this->adminToken();
        $tenant = $this->tenantPayload() + ['isPractice' => true, 'preset' => 'cafe'];
        $id = $this->withToken($token)->postJson('/api/v1/admin/tenants', $tenant, ['Idempotency-Key' => 'practice-cafe'])
            ->assertCreated()->assertJsonPath('data.tenant.isPractice', true)->json('data.tenant.id');
        $path = "/api/v1/admin/tenants/{$id}";
        $key = 'bakery-recovery';
        $create = fn (array $body) => $this->withToken($token)->postJson($path.'/stores', $body, ['Idempotency-Key' => $key]);
        $original = ['name' => 'Bakery', 'preset' => 'bakery', 'address' => 'Original street', 'phone' => '555-0101'];
        $branch = $create($original)->assertCreated()->assertJsonPath('data.creationKey', $key)->json('data.id');

        $store = Store::where('tenant_id', $id)->findOrFail($branch);
        $edits = ['name' => 'New bakery', 'address' => 'Updated street', 'phone' => '555-0102'];
        $store->update($edits);
        $create([...$original, 'phone' => $edits['phone']])->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['idempotencyKey']]])->assertJsonMissingPath('data.creationKey');
        $create($original)->assertCreated()->assertJson(['data' => [
            'id' => $branch, 'tenantId' => $id, 'creationKey' => $key, ...$edits,
        ]]);
        $this->assertDatabaseHas('stores', ['id' => $branch, ...$edits]);
        $this->assertDatabaseCount('stores', 2);
        $this->assertDatabaseCount('products', 8);
        $this->assertDatabaseCount('stock_movements', 4);
        $this->assertCount(4, $store->products);
        foreach ($store->products as $product) {
            $this->assertDatabaseHas('stock_movements', [
                'store_id' => $branch, 'product_id' => $product->id, 'reference_type' => 'opening',
            ]);
        }
        $audit = PlatformAuditLog::where('action', 'branch.created')->sole();
        $this->assertSame($branch, $audit->target_id);
        $this->assertSame(hash('sha256', $key), $audit->idempotency_key);
        $this->assertSame($original['name'], $audit->after_json['name']);
        $raw = json_encode($audit->getAttributes(), JSON_THROW_ON_ERROR);
        foreach ([$key, $original['address'], $original['phone'], $edits['address'], $edits['phone'], $tenant['ownerEmail'], $tenant['ownerPassword']] as $private) {
            $this->assertStringNotContainsString($private, $raw);
        }
        foreach ($this->withToken($token)->getJson($path)->assertOk()->json('data.stores') as $listed) {
            $this->assertArrayNotHasKey('creationKey', $listed);
        }
    }

    public function test_tenant_starter_preset_is_store_scoped_and_ledger_backed(): void
    {
        $payload = $this->tenantPayload() + ['isPractice' => true, 'preset' => 'market'];
        $created = $this->withToken($this->adminToken())->postJson('/api/v1/admin/tenants', $payload, ['Idempotency-Key' => 'practice-market'])
            ->assertCreated()->assertJsonPath('data.tenant.isPractice', true);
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

        $this->withToken($adminToken)->patchJson('/api/v1/admin/tenants/'.$tenantId, ['status' => 'suspended', 'reason' => 'Owner requested an account lock'])
            ->assertOk()
            ->assertJsonPath('data.status', 'suspended');

        Auth::forgetGuards();
        $this->withToken($merchantToken)->getJson('/api/v1/auth/me')->assertUnauthorized();
        $this->assertDatabaseCount('personal_access_tokens', 1);
    }

    public function test_company_creation_replays_by_admin_and_key_without_storing_credentials(): void
    {
        $token = $this->adminToken();
        $this->withToken($token)->patchJson('/api/v1/admin/settings/security', [
            'minimumPasswordLength' => 8, 'trialDurationDays' => 21,
        ])->assertOk();
        $first = [...$this->tenantPayload(), 'status' => 'trial', 'branchNameAr' => 'الخليل'];
        $key = ['Idempotency-Key' => 'same-company'];
        $create = fn (array $data) => $this->withToken($token)->postJson('/api/v1/admin/tenants', $data, $key);
        $saved = $create($first)->assertCreated()->json('data');
        $result = $create($first)->assertCreated()->json('data');
        foreach (['tenant', 'owner', 'store'] as $resource) {
            $this->assertSame($saved[$resource]['id'], $result[$resource]['id']);
        }
        $create([...$first, 'ownerPassword' => 'changed-passphrase'])->assertUnprocessable();
        foreach (['tenants', 'users', 'stores', 'store_user', 'platform_subscriptions'] as $table) {
            $this->assertDatabaseCount($table, 1);
        }
        $sub = PlatformSubscription::sole();
        $this->assertSame(21, (int) $sub->starts_at->diffInDays($sub->current_period_ends_at));
        $this->assertTrue($sub->trial_ends_at->equalTo($sub->current_period_ends_at));
        $this->assertArrayNotHasKey('monthlyRevenue', $saved['tenant']);
        $this->assertSame('ILS', $saved['store']['currency']);
        $audit = PlatformAuditLog::where('action', 'tenant.created')->sole();
        $this->assertSame($saved['tenant']['id'], $audit->tenant_id);
        $this->assertStringNotContainsString($first['ownerPassword'], $audit->toJson());
        $this->assertStringNotContainsString($first['ownerEmail'], $audit->toJson());
        $this->assertStringNotContainsString($first['ownerPassword'], json_encode($saved));
    }

    public function test_branch_retry_grants_only_the_company_owner_and_lists_related_activity(): void
    {
        $token = $this->adminToken();
        $created = $this->withToken($token)->postJson('/api/v1/admin/tenants', $this->tenantPayload())->assertCreated()->json('data');
        $id = $created['tenant']['id'];
        $manager = User::create(['tenant_id' => $id, 'name' => 'Manager', 'username' => 'manager', 'password' => 'test-password', 'active' => true]);
        $manager->stores()->attach($created['store']['id'], ['role' => 'manager']);
        $add = fn () => $this->withToken($token)->postJson("/api/v1/admin/tenants/{$id}/stores", ['name' => 'Nablus'], ['Idempotency-Key' => 'branch-1']);
        $branch = $add()->assertCreated()->json('data.id');
        $add()->assertCreated()->assertJsonPath('data.id', $branch);
        $this->assertDatabaseCount('stores', 2);
        $this->assertDatabaseMissing('store_user', ['user_id' => $manager->id, 'store_id' => $branch]);
        $this->assertDatabaseHas('store_user', ['user_id' => $created['owner']['id'], 'store_id' => $branch, 'role' => 'owner']);
        $this->withToken($token)->patchJson("/api/v1/admin/tenants/{$id}", ['city' => 'Jenin'])->assertOk();
        $this->withToken($token)->patchJson('/api/v1/admin/settings/security', ['minimumPasswordLength' => 8])->assertOk();
        $history = $this->withToken($token)->getJson("/api/v1/admin/audit-logs?tenantId={$id}")
            ->assertOk()->assertJsonCount(3, 'data')->json('data');
        $this->assertEqualsCanonicalizing(['tenant.created', 'branch.created', 'tenant.updated'], array_column($history, 'action'));
        foreach ($history as $event) {
            $this->assertSame($id, $event['tenantId']);
            $this->assertSame('Platform Admin', $event['actorName']);
        }
        $this->assertStringNotContainsString('owner@new-shop.test', json_encode($history));
    }

    public function test_disabled_plans_cannot_receive_new_shops_and_read_requests_do_not_seed_subscriptions(): void
    {
        $token = $this->adminToken();
        $this->merchant();
        $this->withToken($token)->getJson('/api/v1/admin/subscriptions')->assertOk()->assertJsonCount(0, 'data');
        $this->assertDatabaseCount('platform_subscriptions', 0);
        $path = '/api/v1/admin/plans/plan_trial';
        $impact = $this->withToken($token)->getJson($path.'/retirement-impact')->assertOk()
            ->assertJsonCount(1, 'data.companies')->assertJsonPath('data.companies.0.companyCode', 'merchant')->json('data');
        $this->withToken($token)->patchJson($path, [
            'revision' => 1, 'active' => false, 'reason' => 'Retired',
            'retirement' => ['confirmed' => true, 'token' => $impact['token']],
        ], ['Idempotency-Key' => 'retire-plan'])->assertOk();
        $this->assertDatabaseCount('platform_subscriptions', 0);
        $this->withToken($token)->postJson('/api/v1/admin/tenants', $this->tenantPayload())->assertUnprocessable();
        $this->assertDatabaseCount('tenants', 1);
    }

    public function test_a_contact_edit_does_not_reactivate_a_cancelled_company(): void
    {
        $token = $this->adminToken();
        $company = $this->withToken($token)->postJson('/api/v1/admin/tenants', $this->tenantPayload())->assertCreated()->json('data.tenant');
        $sub = PlatformSubscription::sole();
        $sub->update(['status' => 'cancelled', 'billing_status' => 'paused', 'cancelled_at' => now(), 'renews_at' => null]);
        $this->withToken($token)->patchJson('/api/v1/admin/tenants/'.$company['id'], [
            'city' => 'Bethlehem', 'status' => $company['status'], 'plan' => $company['plan'],
        ])->assertOk();
        $this->assertSame('cancelled', $sub->refresh()->status);
        $this->assertNull($sub->renews_at);
        $this->assertSame('paused', $sub->billing_status);
    }

    public function test_merchant_admin_denial_does_not_log_out_the_cashier(): void
    {
        [$tenant, $user] = $this->merchant();
        $token = $user->createToken('merchant', ['store.read'])->plainTextToken;
        $this->withToken($token)->getJson('/api/v1/admin/tenants')->assertForbidden();
        $this->assertSame(1, $user->tokens()->count());
    }

    public function test_policy_changes_validate_both_boundaries_and_prevent_stale_updates(): void
    {
        $token = $this->adminToken();
        $path = '/api/v1/admin/settings/security';
        $policy = $this->withToken($token)->getJson($path)->assertOk()->json('data');
        foreach ([[5, 1], [65, 90], [64, 0], [6, 91]] as [$min, $trial]) {
            $this->withToken($token)->patchJson($path, ['minimumPasswordLength' => $min, 'trialDurationDays' => $trial])
                ->assertUnprocessable();
        }
        $change = [...$policy, 'minimumPasswordLength' => 64, 'trialDurationDays' => 90];
        $saved = $this->withToken($token)->patchJson($path, $change)->assertOk()->json('data');
        $this->withToken($token)->patchJson($path, $policy)->assertUnprocessable();
        $this->withToken($token)->getJson($path)->assertOk()->assertJsonPath('data.trialDurationDays', 90)
            ->assertJsonPath('data.minimumPasswordLength', 64);
        $this->withToken($token)->patchJson($path, [...$saved, 'minimumPasswordLength' => 6, 'trialDurationDays' => 1])
            ->assertOk()->assertJsonPath('data.trialDurationDays', 1);
        $this->assertDatabaseCount('platform_audit_logs', 2);
    }

    public function test_access_reset_is_confirmed_scoped_and_audited_without_secret_fields(): void
    {
        $token = $this->adminToken();
        $created = $this->withToken($token)->postJson('/api/v1/admin/tenants', $this->tenantPayload())->assertCreated()->json('data');
        $tenantId = $created['tenant']['id'];
        $owner = User::findOrFail($created['owner']['id']);
        $owner->createToken('till', ['store.read']);
        [, $other] = $this->merchant();
        $call = fn (User $person, array $data) => $this->withToken($token)->postJson(
            "/api/v1/admin/tenants/{$tenantId}/owners/{$person->id}/reset", $data, ['Idempotency-Key' => 'confirm-access']);
        $input = ['password' => 'replacement-shop-login', 'companyCode' => 'new-shop', 'reason' => 'Owner requested access'];
        $call($other, $input)->assertNotFound();
        $call($owner, [...$input, 'reason' => ''])->assertUnprocessable();
        $call($owner, [...$input, 'companyCode' => 'other'])->assertUnprocessable();
        $call($owner, [...$input, 'password' => '123'])->assertUnprocessable();
        $this->assertSame(1, $owner->tokens()->count());
        $call($owner, $input)->assertOk()->assertJsonPath('data.id', $owner->id);
        $this->assertSame(0, $owner->tokens()->count());
        $owner->refresh()->createToken('till-again', ['store.read']);
        $call($owner, $input)->assertOk();
        $this->assertSame(1, $owner->tokens()->count());
        $this->assertTrue(Hash::check($input['password'], $owner->password));
        $audit = PlatformAuditLog::where('action', 'owner.access_reset')->sole();
        $this->assertSame($owner->id, $audit->target_id);
        $this->assertStringNotContainsString($input['password'], $audit->toJson());
        $this->assertStringNotContainsString('password', $audit->toJson());
    }

    public function test_hard_account_lock_requires_a_reason_and_a_safe_shift_boundary(): void
    {
        $token = $this->adminToken();
        $created = $this->withToken($token)->postJson('/api/v1/admin/tenants', $this->tenantPayload())->assertCreated()->json('data');
        $path = '/api/v1/admin/tenants/'.$created['tenant']['id'];
        $this->withToken($token)->patchJson($path, ['status' => 'suspended'])->assertUnprocessable();
        CashSession::create(['store_id' => $created['store']['id'], 'opened_by_user_id' => $created['owner']['id'],
            'opened_at' => now(), 'opening_float' => 0, 'status' => 'open', 'open_key' => 1]);
        $this->withToken($token)->patchJson($path, ['status' => 'suspended', 'reason' => 'Account lock'])->assertUnprocessable();
        $this->withToken($token)->getJson($path)->assertOk()->assertJsonPath('data.tenant.openShiftsCount', 1)
            ->assertJsonPath('data.tenant.status', 'active')->assertJsonPath('data.users.0.role', 'owner');
    }

    public function test_companies_and_plan_details_show_confirmed_counts_until_logout(): void
    {
        $token = $this->adminToken();
        $created = $this->withToken($token)->postJson('/api/v1/admin/tenants', ['city' => null] + $this->tenantPayload())
            ->assertCreated()->json('data.tenant');
        $this->withToken($token)->getJson('/api/v1/admin/tenants')
            ->assertOk()->assertJsonCount(1, 'data')->assertJsonPath('data.0.id', $created['id'])
            ->assertJsonPath('data.0.city', null)->assertJsonPath('data.0.storesCount', 1)
            ->assertJsonPath('data.0.usersCount', 1)->assertJsonPath('data.0.activeUsersCount', 1)
            ->assertJsonPath('data.0.productsCount', 0)->assertJsonPath('data.0.openShiftsCount', 0);
        $this->withToken($token)->getJson('/api/v1/admin/plans/plan_trial')->assertOk()
            ->assertJsonPath('data.limitsPolicy', 'advisory')->assertJsonPath('data.code', 'trial');
        $this->withToken($token)->postJson('/api/v1/admin/auth/logout')->assertNoContent();
        Auth::forgetGuards();
        $this->withToken($token)->getJson('/api/v1/admin/auth/me')->assertUnauthorized();
    }

    public function test_creation_rechecks_the_reviewed_plan_revision_before_assigning_a_shop(): void
    {
        $token = $this->adminToken();
        $plan = $this->withToken($token)->getJson('/api/v1/admin/plans/plan_trial')->assertOk()->json('data');
        $this->withToken($token)->patchJson('/api/v1/admin/plans/plan_trial', [
            'revision' => $plan['revision'], 'capabilities' => ['onlineMenu' => false], 'reason' => 'Update trial',
        ], ['Idempotency-Key' => 'menu-update'])->assertOk();
        $this->withToken($token)->postJson('/api/v1/admin/tenants', ['planRevision' => $plan['revision']] + $this->tenantPayload())
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['planRevision']]]);
        $this->assertDatabaseCount('tenants', 0);
    }

    public function test_owners_can_sign_in_with_the_exact_secret_chosen_during_setup(): void
    {
        $input = ['ownerPassword' => 'space at the end '] + $this->tenantPayload();
        $this->withToken($this->adminToken())->postJson('/api/v1/admin/tenants', $input)->assertCreated();
        $this->postJson('/api/v1/auth/login', [
            'companyCode' => $input['companyCode'], 'username' => $input['ownerUsername'], 'password' => $input['ownerPassword'],
        ])->assertOk();
    }

    public function test_new_shop_cannot_receive_a_shorter_trial_than_reviewed(): void
    {
        $token = $this->adminToken();
        $this->withToken($token)->patchJson('/api/v1/admin/settings/security', ['minimumPasswordLength' => 8, 'trialDurationDays' => 7])->assertOk();
        $payload = ['status' => 'trial', 'expectedTrialDurationDays' => 14] + $this->tenantPayload();
        $this->withToken($token)->postJson('/api/v1/admin/tenants', $payload)->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['expectedTrialDurationDays']]]);
        $this->assertDatabaseCount('tenants', 0);
        $this->withToken($token)->postJson('/api/v1/admin/tenants', ['expectedTrialDurationDays' => 7] + $payload)->assertCreated();
        $this->assertDatabaseCount('platform_subscriptions', 1);
    }

    public function test_concurrent_contact_edit_is_not_silently_overwritten_or_audited_twice(): void
    {
        $token = $this->adminToken();
        $company = $this->withToken($token)->postJson('/api/v1/admin/tenants', $this->tenantPayload())
            ->assertCreated()->assertJsonStructure(['data' => ['tenant' => ['revision']]])->json('data.tenant');
        $path = '/api/v1/admin/tenants/'.$company['id'];
        $patch = ['city' => 'Nablus', 'revision' => $company['revision']];
        $apply = fn () => $this->withToken($token)->patchJson($path, $patch, ['Idempotency-Key' => 'contact-update']);
        $apply()->assertOk()->assertJsonPath('data.city', 'Nablus');
        $apply()->assertOk()->assertJsonPath('data.city', 'Nablus');
        $this->withToken($token)->patchJson($path, ['city' => 'Jenin'] + $patch)->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['revision']]]);
        $this->assertSame(1, PlatformAuditLog::where('action', 'tenant.updated')->count());
        $this->assertSame('Nablus', Tenant::firstOrFail()->city);
    }

    public function test_an_owner_contact_change_is_recognizable_without_copying_personal_data_to_the_log(): void
    {
        $token = $this->adminToken();
        $id = $this->withToken($token)->postJson('/api/v1/admin/tenants', $this->tenantPayload())->assertCreated()->json('data.tenant.id');
        $contact = ['ownerEmail' => 'billingcontact@example.test', 'ownerName' => 'Updated contact'];
        $this->withToken($token)->patchJson('/api/v1/admin/tenants/'.$id, $contact)->assertOk();
        $this->withToken($token)->patchJson('/api/v1/admin/tenants/'.$id, $contact + ['city' => 'Jenin'])->assertOk();
        $logs = $this->withToken($token)->getJson('/api/v1/admin/audit-logs?tenantId='.$id.'&action=tenant.updated')
            ->assertOk()->assertJsonCount(2, 'data')->assertJsonPath('data.1.after.contactChanged', true)
            ->assertJsonMissingPath('data.0.after.contactChanged')->json('data');
        foreach ($contact as $value) {
            $this->assertStringNotContainsString($value, json_encode($logs));
            $this->assertStringNotContainsString($value, PlatformAuditLog::all()->toJson());
        }
    }

    public function test_lock_and_unlock_filters_describe_the_actual_access_change(): void
    {
        $token = $this->adminToken();
        $id = $this->withToken($token)->postJson('/api/v1/admin/tenants', $this->tenantPayload())->assertCreated()->json('data.tenant.id');
        $status = fn ($value) => $this->withToken($token)->patchJson('/api/v1/admin/tenants/'.$id, [
            'status' => $value, 'reason' => 'Owner requested '.$value,
        ], ['Idempotency-Key' => 'status-'.$value])->assertOk();
        $status('suspended');
        $status('suspended');
        $status('active');
        $path = '/api/v1/admin/audit-logs?tenantId='.$id.'&action=tenant.';
        foreach (['suspended', 'activated'] as $change) {
            $this->withToken($token)->getJson($path.$change)->assertOk()->assertJsonCount(1, 'data')
                ->assertJsonPath('data.0.action', 'tenant.'.$change);
        }
        $this->withToken($token)->getJson($path.'updated')->assertOk()->assertJsonCount(0, 'data');
    }

    public function test_activity_cursor_is_stable_across_inserts_with_the_same_time(): void
    {
        $this->freezeTime();
        $token = $this->adminToken();
        $id = $this->withToken($token)->postJson('/api/v1/admin/tenants', $this->tenantPayload())->assertCreated()->json('data.tenant.id');
        $change = fn ($city) => $this->withToken($token)->patchJson('/api/v1/admin/tenants/'.$id, compact('city'))->assertOk();
        $change('Nablus');
        $change('Jenin');
        $path = '/api/v1/admin/audit-logs?tenantId='.$id.'&paged=1&limit=2';
        $first = $this->withToken($token)->getJson($path)->assertOk()->assertJsonCount(2, 'data.rows')->json('data');
        $this->assertSame($first['rows'][1]['id'], $first['nextCursor']);
        $change('Tulkarm');
        $last = $this->withToken($token)->getJson($path.'&before='.$first['nextCursor'])->assertOk()
            ->assertJsonCount(1, 'data.rows')->assertJsonPath('data.nextCursor', null)->json('data.rows.0');
        $this->assertNotContains($last['id'], array_column($first['rows'], 'id'));
        $this->withToken($token)->getJson($path.'&before=bad-value')->assertUnprocessable();
        $this->withToken($token)->getJson('/api/v1/admin/audit-logs?limit=2')->assertOk()
            ->assertJsonCount(2, 'data')->assertJsonPath('meta.hasMore', true);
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
            'plan' => 'trial', 'status' => 'active', 'city' => 'Ramallah', 'billingInterval' => 'monthly', 'rate' => 0,
        ];
    }

    public function test_active_onboarding_requires_explicit_terms_and_rejects_unhandled_status_fields(): void
    {
        $token = $this->adminToken();
        $create = fn (array $input) => $this->withToken($token)->postJson('/api/v1/admin/tenants', $input);
        $shop = ['plan' => 'pro', 'status' => 'active'] + $this->tenantPayload();
        unset($shop['billingInterval'], $shop['rate']);
        $create($shop)->assertUnprocessable();
        $create($shop + ['billingInterval' => 'monthly', 'rate' => 98])->assertUnprocessable();
        $current = $shop + ['billingInterval' => 'monthly', 'rate' => 99];
        $create($current + ['billingStatus' => 'paused'])->assertUnprocessable();
        $this->assertDatabaseCount('tenants', 0);
        $create($current)->assertCreated();
        $this->assertDatabaseHas('platform_subscriptions', ['rate' => 99, 'billing_interval' => 'monthly']);
    }
}
