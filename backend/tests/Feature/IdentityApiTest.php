<?php

namespace Tests\Feature;

use App\Models\BusinessAuditLog;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use App\Support\RoleAbilities;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class IdentityApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_login_returns_token_and_requires_store_selection_for_multi_store_user(): void
    {
        [$tenant, $user, $first, $second] = $this->identity('owner');
        $user->stores()->attach($second, ['role' => 'manager']);

        $response = $this->postJson('/api/v1/auth/login', [
            'companyCode' => $tenant->company_code,
            'username' => $user->username,
            'password' => 'password',
        ])->assertOk();

        $response
            ->assertJsonPath('data.user.id', $user->id)
            ->assertJsonPath('data.selectedStore', null)
            ->assertJsonCount(2, 'data.stores')
            ->assertJsonStructure(['data' => ['token', 'user', 'tenant', 'stores', 'selectedStore', 'abilities']]);

        $this->withToken($response->json('data.token'))->getJson('/api/v1/store')
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'store_context_required');
    }

    public function test_single_store_login_selects_store_and_exposes_role_abilities(): void
    {
        [$tenant, $user, $store] = $this->identity('cashier');

        $response = $this->postJson('/api/v1/auth/login', [
            'companyCode' => $tenant->company_code,
            'username' => $user->username,
            'password' => 'password',
        ])->assertOk();

        $response
            ->assertJsonPath('data.selectedStore.id', $store->id)
            ->assertJsonPath('data.user.role', 'cashier')
            ->assertJsonFragment(['pos.sell']);
        $this->assertNotContains('settings.manage', $response->json('data.abilities'));
    }

    public function test_store_selection_rejects_cross_tenant_store(): void
    {
        [$tenant, $user] = $this->identity('owner');
        [, , $foreignStore] = $this->identity('owner', 'other-company');
        $token = $this->login($tenant, $user);

        $this->withToken($token)->postJson('/api/v1/auth/select-store', ['storeId' => $foreignStore->id])
            ->assertForbidden()
            ->assertJsonPath('error.code', 'store_not_allowed');
    }

    public function test_a_mistaken_foreign_store_link_is_excluded_from_discovery_and_session_refresh(): void
    {
        [$tenant, $user, $store] = $this->identity('manager');
        [, , $foreign] = $this->identity('owner', 'other-company');
        $user->stores()->attach($foreign, ['role' => 'owner']);
        $token = $this->login($tenant, $user);
        $this->withToken($token)->getJson('/api/v1/auth/stores')->assertOk()
            ->assertJsonCount(1, 'data')->assertJsonPath('data.0.id', $store->id);
        $this->getJson('/api/v1/auth/me')->assertOk()->assertJsonCount(1, 'data.stores')
            ->assertJsonPath('data.user.storeIds', [$store->id]);
    }

    public function test_selected_store_context_scopes_reads_and_writes(): void
    {
        [$tenant, $user, $first, $second] = $this->identity('owner');
        $user->stores()->attach($second, ['role' => 'owner']);
        $token = $this->login($tenant, $user);

        $prior = $token;
        $token = $this->withToken($prior)->postJson('/api/v1/auth/select-store', ['storeId' => $second->id])
            ->assertOk()
            ->assertJsonPath('data.selectedStore.id', $second->id)->assertJsonStructure(['data' => ['token']])->json('data.token');
        $this->assertNotSame($prior, $token);
        Auth::forgetGuards();
        $this->withToken($prior)->patchJson('/api/v1/store', ['name' => 'Late write'])->assertUnauthorized();
        Auth::forgetGuards();

        $this->withToken($token)->getJson('/api/v1/store')
            ->assertOk()
            ->assertJsonPath('data.id', $second->id);

        $this->withToken($token)->patchJson('/api/v1/store', ['name' => 'Updated second'])
            ->assertOk()
            ->assertJsonPath('data.name', 'Updated second');

        $this->assertDatabaseHas('stores', ['id' => $second->id, 'name' => 'Updated second']);
        $this->assertDatabaseHas('stores', ['id' => $first->id, 'name' => 'Main store']);
    }

    public function test_cashier_cannot_update_store_settings(): void
    {
        [$tenant, $user] = $this->identity('cashier');

        $this->withToken($this->login($tenant, $user))->patchJson('/api/v1/store', ['name' => 'Forbidden'])
            ->assertForbidden()
            ->assertJsonPath('error.code', 'forbidden');
    }

    public function test_owner_manages_only_users_in_selected_store(): void
    {
        [$tenant, $owner, $store] = $this->identity('owner');
        [, $foreignUser] = $this->identity('owner', 'foreign-company');
        $token = $this->login($tenant, $owner);

        $created = $this->withToken($token)->postJson('/api/v1/users', [
            'name' => 'New Cashier',
            'username' => 'cashier1',
            'password' => 'password123',
            'role' => 'cashier',
        ])->assertCreated()->assertJsonPath('data.storeId', $store->id);

        $createdId = $created->json('data.id');
        $this->withToken($token)->getJson('/api/v1/users')
            ->assertOk()
            ->assertJsonCount(2, 'data')
            ->assertJsonMissing(['id' => $foreignUser->id]);

        $this->withToken($token)->patchJson('/api/v1/users/'.$foreignUser->id, ['name' => 'Intrusion'])
            ->assertNotFound();
        $this->assertDatabaseHas('users', ['id' => $foreignUser->id, 'name' => 'Test User']);

        $url = '/api/v1/users/'.$createdId;
        $this->withHeader('Idempotency-Key', 'cover-evening-shift');
        foreach ([[], ['reason' => " \t "], ['reason' => '١٢٣٤'], ['reason' => 'a!b'], ['reason' => ['text']], ['reason' => str_repeat('a', 501)]] as $invalid) {
            $this->patchJson($url, $invalid + ['role' => 'manager', 'active' => false])
                ->assertUnprocessable()->assertJsonValidationErrors(['reason'], 'error.fields');
        }
        $member = $store->users()->findOrFail($createdId);
        $this->assertTrue($member->active);
        $this->assertSame('cashier', $member->pivot->role);
        $this->assertSame(0, BusinessAuditLog::where('action', 'staff.updated')->count());

        $patch = ['role' => 'manager', 'reason' => "  تغطية\u{202E}  الوردية\nالمسائية  "];
        $this->patchJson($url, $patch)->assertOk()->assertJsonPath('data.role', 'manager')->assertJsonMissingPath('data.reason');
        $this->patchJson($url, $patch)->assertOk();
        $this->patchJson($url, ['reason' => 'Different note'] + $patch)
            ->assertUnprocessable()->assertJsonValidationErrors(['idempotencyKey'], 'error.fields');

        $audit = BusinessAuditLog::where('action', 'staff.updated')->sole();
        $this->assertSame($owner->id, $audit->user_id);
        $this->assertSame($store->id, $audit->store_id);
        $this->assertSame($tenant->id, $audit->metadata['tenantId']);
        $this->assertSame('user', $audit->target_type);
        $this->assertSame($createdId, $audit->target_id);
        $this->assertSame('cashier', $audit->metadata['before']['role']);
        $this->assertSame('manager', $audit->metadata['after']['role']);
        $this->assertSame(['role'], $audit->metadata['changed']);
        $this->assertSame('تغطية الوردية المسائية', $audit->metadata['reason']);
    }

    public function test_role_capability_contract_matches_enforced_templates_and_requires_user_management(): void
    {
        [$tenant, $owner] = $this->identity('owner');

        $this->withToken($this->login($tenant, $owner))->getJson('/api/v1/role-capabilities')
            ->assertOk()
            ->assertExactJson(['data' => [
                'owner' => RoleAbilities::for('owner'),
                'manager' => RoleAbilities::for('manager'),
                'cashier' => RoleAbilities::for('cashier'),
            ]]);
    }

    public function test_user_creation_requires_configured_minimum_password_length(): void
    {
        [$tenant, $owner] = $this->identity('owner');
        $token = $this->login($tenant, $owner);
        $environment = config('app.env');
        config(['app.env' => 'production']);

        $response = $this->withToken($token)->postJson('/api/v1/users', [
            'name' => 'Production Cashier',
            'username' => 'production-cashier',
            'password' => '12345',
            'role' => 'cashier',
        ]);
        config(['app.env' => $environment]);

        $response
            ->assertUnprocessable()
            ->assertJsonPath('error.code', 'validation_failed')
            ->assertJsonPath('error.fields.password.0', 'The password field must be at least 6 characters.');
    }

    public function test_user_management_protects_self_and_last_owner(): void
    {
        [$tenant, $owner] = $this->identity('owner');
        $token = $this->login($tenant, $owner);

        $this->withToken($token)->patchJson('/api/v1/users/'.$owner->id, ['active' => false])
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'cannot_deactivate_self');

        $this->withToken($token)->patchJson('/api/v1/users/'.$owner->id, ['role' => 'manager', 'reason' => 'Hand over management'])
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'last_owner_required');
    }

    public function test_manager_and_cashier_cannot_manage_users(): void
    {
        foreach (['manager', 'cashier'] as $role) {
            [$tenant, $user] = $this->identity($role, $role.'-company');
            $this->withToken($this->login($tenant, $user))->getJson('/api/v1/users')
                ->assertForbidden()
                ->assertJsonPath('error.code', 'forbidden');
            $this->patchJson('/api/v1/users/'.$user->id, ['role' => 'owner', 'reason' => 'Manage the branch'])->assertForbidden();
            $this->getJson('/api/v1/role-capabilities')
                ->assertForbidden()
                ->assertJsonPath('error.code', 'forbidden');
        }
    }

    public function test_suspended_tenant_and_invalid_credentials_are_rejected(): void
    {
        [$tenant, $user] = $this->identity('owner');
        $tenant->update(['status' => 'suspended']);

        $this->postJson('/api/v1/auth/login', [
            'companyCode' => $tenant->company_code, 'username' => $user->username, 'password' => 'password',
        ])->assertForbidden()->assertJsonPath('error.code', 'tenant_suspended');

        $tenant->update(['status' => 'active']);
        $this->postJson('/api/v1/auth/login', [
            'companyCode' => $tenant->company_code, 'username' => $user->username, 'password' => 'wrong-password',
        ])->assertUnprocessable()->assertJsonPath('error.code', 'validation_failed');
    }

    public function test_logout_revokes_only_current_token(): void
    {
        [$tenant, $user] = $this->identity('owner');
        $token = $this->login($tenant, $user);

        $this->withToken($token)->postJson('/api/v1/auth/logout')->assertNoContent();
        $this->withToken($token)->getJson('/api/v1/auth/me')->assertUnauthorized();
    }

    public function test_existing_token_is_rejected_after_tenant_suspension(): void
    {
        [$tenant, $user] = $this->identity('owner');
        $token = $this->login($tenant, $user);
        $tenant->update(['status' => 'suspended']);

        $this->withToken($token)->getJson('/api/v1/auth/me')
            ->assertForbidden()
            ->assertJsonPath('error.code', 'tenant_suspended');
        $this->assertDatabaseCount('personal_access_tokens', 0);
    }

    public function test_settings_editor_detects_concurrent_saves_and_a_new_currency_lock(): void
    {
        [$tenant, $user, $store] = $this->identity('owner');
        $path = '/api/v1/store/settings?editor=1';
        $form = $this->withToken($this->login($tenant, $user))->getJson($path)->assertOk()->assertJsonPath('data.currencyLocked', false)->json('data');
        $input = ['settings' => $form['settings'], 'revision' => $form['revision']];
        $input['settings']['profile']['storeNameAr'] = 'بقالة السوق';
        $input['settings']['cashControl']['varianceApprovalThreshold'] = 1.05;
        $saved = $this->patchJson($path, $input)->assertOk()->assertJsonPath('data.settings.profile.storeNameAr', 'بقالة السوق')->json('data');
        $this->assertNotSame($form['revision'], $saved['revision']);
        $this->assertSame('بقالة السوق', $store->refresh()->name_ar);
        $this->patchJson($path, $input)->assertOk()->assertJsonPath('data.revision', $saved['revision']);
        $input['settings']['discounts']['cashierMaxPercent'] = 5;
        $this->patchJson($path, $input)->assertUnprocessable()->assertJsonValidationErrors('revision', 'error.fields');
        $this->patchJson($path, ['settings' => $input['settings']])->assertUnprocessable();
        $this->getJson($path)->assertJsonPath('data.settings.discounts.cashierMaxPercent', 10)
            ->assertJsonPath('data.settings.cashControl.varianceApprovalThreshold', 1.05);
        $this->withHeader('Idempotency-Key', 'opening')->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated();
        $this->getJson($path)->assertOk()->assertJsonPath('data.currencyLocked', true);
        $input['settings']['currency']['code'] = 'USD';
        $this->patchJson($path, ['revision' => $saved['revision']] + $input)->assertUnprocessable()
            ->assertJsonValidationErrors('settings.currency.code', 'error.fields');
    }

    public function test_settings_preserve_list_replacements_and_the_live_branch_profile(): void
    {
        [$tenant, $user] = $this->identity('owner');
        $path = '/api/v1/store/settings';
        $settings = $this->withToken($this->login($tenant, $user))->getJson($path)->json('data');
        $settings['localization']['availableLocales'] = ['ar'];
        $settings['currency']['available'] = ['ILS'];
        $this->patchJson($path, compact('settings'))->assertOk()->assertJsonCount(1, 'data.localization.availableLocales')
            ->assertJsonCount(1, 'data.currency.available');
        $this->patchJson('/api/v1/store', ['name' => 'Market', 'nameAr' => 'السوق', 'address' => 'Ramallah'])->assertOk();
        $this->getJson($path)->assertJsonPath('data.profile.storeName', 'Market')->assertJsonPath('data.profile.address', 'Ramallah')
            ->assertJsonPath('data.profile.storeNameAr', 'السوق')->assertJsonPath('data.localization.availableLocales', ['ar']);
        $settings['localization']['defaultLocale'] = 'en';
        $settings['currency']['code'] = 'USD';
        $this->patchJson($path, compact('settings'))->assertUnprocessable()
            ->assertJsonValidationErrors(['settings.currency.code', 'settings.localization.defaultLocale'], 'error.fields');
    }

    public function test_store_settings_have_complete_defaults_and_persist_updates(): void
    {
        [$tenant, $user, $store] = $this->identity('owner');
        $token = $this->login($tenant, $user);
        $defaults = $this->withToken($token)->getJson('/api/v1/store/settings')
            ->assertOk()
            ->assertJsonStructure(['data' => ['profile', 'appearance', 'sidebar', 'currency', 'localization' => ['timezone'], 'payments', 'receipt', 'roles', 'presets', 'operations']])
            ->assertJsonPath('data.localization.timezone', 'Asia/Hebron');

        $settings = $defaults->json('data');
        $settings['profile']['storeName'] = 'Configured Store';
        $settings['appearance']['primary'] = '10 70% 50%';

        $this->withToken($token)->patchJson('/api/v1/store/settings', ['settings' => $settings])
            ->assertOk()
            ->assertJsonPath('data.profile.storeName', 'Configured Store')
            ->assertJsonPath('data.localization.timezone', 'Asia/Hebron');
        $this->assertDatabaseHas('stores', ['id' => $store->id, 'name' => 'Configured Store']);
    }

    public function test_settings_cannot_remove_the_last_tender_or_drop_decimal_precision(): void
    {
        [$tenant, $user, $store] = $this->identity('owner');
        $settings = $this->withToken($this->login($tenant, $user))->getJson('/api/v1/store/settings')->json('data');
        $settings['payments'] = array_map(fn () => false, $settings['payments']);
        $this->patchJson('/api/v1/store/settings', compact('settings'))->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['settings.payments']]]);
        $this->assertNull($store->fresh()->settings);
        $settings['payments']['cardEnabled'] = true;
        $settings['discounts']['cashierMaxPercent'] = '1.055';
        $settings['cashControl']['varianceApprovalThreshold'] = '1.005';
        $this->patchJson('/api/v1/store/settings', compact('settings'))->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['settings.discounts.cashierMaxPercent', 'settings.cashControl.varianceApprovalThreshold']]]);
        $settings['discounts']['cashierMaxPercent'] = 1.05;
        $settings['cashControl']['varianceApprovalThreshold'] = 0;
        $this->patchJson('/api/v1/store/settings', compact('settings'))->assertOk()->assertJsonPath('data.payments.cashEnabled', false);
        $this->getJson('/api/v1/store/settings')->assertOk()->assertJsonPath('data.discounts.cashierMaxPercent', 1.05)
            ->assertJsonPath('data.cashControl.varianceApprovalThreshold', 0);
    }

    public function test_store_settings_reject_unknown_keys_and_invalid_theme_values(): void
    {
        [$tenant, $user, $store] = $this->identity('owner');
        $token = $this->login($tenant, $user);
        $settings = $this->withToken($token)->getJson('/api/v1/store/settings')->json('data');

        $settings['unexpected'] = ['payload' => str_repeat('x', 1000)];
        $this->withToken($token)->patchJson('/api/v1/store/settings', ['settings' => $settings])
            ->assertUnprocessable()
            ->assertJsonPath('error.code', 'validation_failed')
            ->assertJsonStructure(['error' => ['fields' => ['settings']]]);

        unset($settings['unexpected']);
        $settings['appearance']['primary'] = 'url(javascript:alert(1))';
        $this->withToken($token)->patchJson('/api/v1/store/settings', ['settings' => $settings])
            ->assertUnprocessable()
            ->assertJsonPath('error.code', 'validation_failed')
            ->assertJsonStructure(['error' => ['fields' => ['settings.appearance.primary']]]);

        $settings['appearance']['primary'] = '10 70% 50%';
        $settings['localization']['timezone'] = 'Not/A-Timezone';
        $this->withToken($token)->patchJson('/api/v1/store/settings', ['settings' => $settings])
            ->assertUnprocessable()
            ->assertJsonPath('error.code', 'validation_failed')
            ->assertJsonStructure(['error' => ['fields' => ['settings.localization.timezone']]]);

        $this->assertNull($store->fresh()->settings);
    }

    /** @return array{Tenant, User, Store, Store} */
    public function test_staff_creation_respects_inactive_and_retries_without_exposing_credentials(): void
    {
        [$tenant, $owner, $store] = $this->identity('owner');
        $input = ['name' => 'Cashier', 'username' => 'TILL', 'role' => 'cashier', 'password' => 'private-pass', 'pin' => '1234', 'active' => false];
        $this->withToken($this->login($tenant, $owner))->withHeader('Idempotency-Key', 'staff-inactive');
        $first = $this->postJson('/api/v1/users', $input)->assertCreated()->assertJsonPath('data.active', false)
            ->assertJsonPath('data.username', 'till')->assertJsonPath('data.pinConfigured', true)->json('data.id');
        $this->postJson('/api/v1/users', $input)->assertCreated()->assertJsonPath('data.id', $first);
        $this->postJson('/api/v1/users', ['pin' => '9876'] + $input)->assertUnprocessable()->assertJsonValidationErrors(['idempotencyKey'], 'error.fields');
        $this->assertSame(2, $store->users()->count());
        $audit = BusinessAuditLog::where('action', 'staff.created')->sole();
        $this->assertSame($first, $audit->target_id);
        $this->assertSame($owner->id, $audit->user_id);
        $this->assertSame($store->id, $audit->store_id);
        $this->assertStringNotContainsString('1234', json_encode($audit->metadata));
        $this->assertStringNotContainsString('private-pass', json_encode($audit->metadata));
        $this->withHeader('Idempotency-Key', 'different-staff')->postJson('/api/v1/users', $input)->assertUnprocessable()
            ->assertJsonValidationErrors(['username'], 'error.fields');
        $this->patchJson('/api/v1/users/'.$first, ['pin' => '1234X'])->assertUnprocessable();
    }

    public function test_a_name_edit_preserves_the_session_but_role_changes_revoke_access_and_are_audited(): void
    {
        [$tenant, $owner, $store] = $this->identity('owner');
        $token = $this->login($tenant, $owner);
        $this->withToken($token)->patchJson('/api/v1/users/'.$owner->id,
            ['name' => 'New display name', 'active' => true, 'role' => 'owner'])->assertOk();
        Auth::forgetGuards();
        $this->withToken($token)->getJson('/api/v1/auth/me')->assertOk()->assertJsonPath('data.user.name', 'New display name');
        $profile = BusinessAuditLog::where('action', 'staff.updated')->where('target_id', $owner->id)->sole();
        $this->assertArrayNotHasKey('reason', $profile->metadata);
        $this->assertSame(['name'], $profile->metadata['changed']);
        $other = User::create(['tenant_id' => $tenant->id, 'name' => 'Employee', 'username' => 'other', 'password' => 'password', 'active' => true]);
        $other->stores()->attach($store, ['role' => 'manager']);
        $other->createToken('other', ['store:'.$store->id]);
        $patch = ['role' => 'cashier', 'reason' => 'Shift cover ended', 'pin' => '5678'];
        $this->withHeader('Idempotency-Key', 'change-role');
        $this->patchJson('/api/v1/users/'.$other->id, $patch)->assertOk()->assertJsonPath('data.role', 'cashier');
        $this->assertSame(0, $other->tokens()->count());
        $other->createToken('fresh', ['store:'.$store->id]);
        $this->patchJson('/api/v1/users/'.$other->id, $patch)->assertOk();
        $this->assertSame(1, $other->tokens()->count());
        $audit = BusinessAuditLog::where('action', 'staff.updated')->where('target_id', $other->id)->sole();
        $this->assertSame('Shift cover ended', $audit->metadata['reason']);
        $this->assertSame('manager', $audit->metadata['before']['role']);
        $this->assertSame('cashier', $audit->metadata['after']['role']);
        $this->assertStringNotContainsString('5678', json_encode($audit->metadata));
    }

    public function test_disabling_a_shared_user_cannot_leave_another_branch_without_an_active_owner(): void
    {
        [$tenant, $owner, $a, $b] = $this->identity('owner');
        $shared = User::create(['tenant_id' => $tenant->id, 'name' => 'Branch lead', 'username' => 'shared', 'password' => 'password', 'active' => true]);
        $shared->stores()->attach($a, ['role' => 'cashier']);
        $shared->stores()->attach($b, ['role' => 'owner']);
        $this->withToken($this->login($tenant, $owner));
        $url = '/api/v1/users/'.$shared->id;
        $this->patchJson($url, ['active' => false])->assertConflict()->assertJsonPath('error.code', 'last_owner_required');
        $this->assertTrue($shared->refresh()->active);
        $this->patchJson($url, ['role' => 'manager', 'reason' => 'Cover evening shift'])->assertOk();
        $this->assertSame('owner', $b->users()->findOrFail($shared->id)->pivot->role);
        $this->patchJson($url, ['password' => 'new-password'])->assertForbidden();
        $owner->stores()->attach($b, ['role' => 'owner']);
        $this->patchJson($url, ['active' => false])->assertOk()->assertJsonPath('data.active', false);
        $this->assertSame(0, $shared->tokens()->count());
    }

    public function test_staff_list_and_update_ignore_a_bad_cross_company_link(): void
    {
        [$tenant, $owner, $store] = $this->identity('owner');
        [, $foreign] = $this->identity('owner', 'foreign-company');
        $foreign->stores()->attach($store, ['role' => 'owner']);
        $this->withToken($this->login($tenant, $owner));
        $this->getJson('/api/v1/users')->assertOk()->assertJsonCount(1, 'data');
        $this->patchJson('/api/v1/users/'.$foreign->id, ['active' => false])->assertNotFound();
        $this->patchJson('/api/v1/users/'.$owner->id, ['role' => 'manager', 'reason' => 'Hand over management'])->assertConflict();
        $this->assertTrue($foreign->refresh()->active);
    }

    private function identity(string $role, string $code = 'demo-company'): array
    {
        $tenant = Tenant::create([
            'company_code' => $code,
            'name' => ucfirst(str_replace('-', ' ', $code)),
            'owner_name' => 'Owner',
            'owner_email' => $code.'@example.test',
            'city' => 'Ramallah',
            'plan' => 'trial',
            'status' => 'active',
        ]);
        $first = Store::create(['tenant_id' => $tenant->id, 'name' => 'Main store', 'currency' => 'ILS']);
        $second = Store::create(['tenant_id' => $tenant->id, 'name' => 'Second store', 'currency' => 'ILS']);
        $user = User::create([
            'tenant_id' => $tenant->id,
            'name' => 'Test User',
            'username' => 'owner',
            'password' => Hash::make('password'),
            'active' => true,
        ]);
        $user->stores()->attach($first, ['role' => $role]);

        return [$tenant, $user, $first, $second];
    }

    private function login(Tenant $tenant, User $user): string
    {
        return $this->postJson('/api/v1/auth/login', [
            'companyCode' => $tenant->company_code,
            'username' => $user->username,
            'password' => 'password',
        ])->assertOk()->json('data.token');
    }
}
