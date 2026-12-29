<?php

namespace Tests\Feature;

use App\Models\PlatformAdmin;
use App\Models\PlatformAuditLog;
use App\Models\Store;
use App\Models\Tenant;
use App\Support\CatalogPresetService;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Testing\TestResponse;
use Illuminate\Validation\ValidationException;
use Tests\TestCase;

class PracticeProvisioningTest extends TestCase
{
    use RefreshDatabase;

    private const URL = '/api/v1/admin/tenants';

    private const SAMPLE_ERROR = 'Samples are for practice shops only. Refresh and review your choices.';

    private string $admin;

    protected function setUp(): void
    {
        parent::setUp();
        $this->admin = PlatformAdmin::create(['name' => 'Ops', 'email' => 'ops@example.test', 'active' => true, 'password' => 'test-only'])
            ->createToken('test', ['admin.tenants.manage', 'admin.billing.manage'])->plainTextToken;
    }

    private function company(string $code): array
    {
        return [
            'name' => 'Shop '.$code, 'companyCode' => $code, 'branchName' => 'Main',
            'ownerName' => 'Owner', 'ownerUsername' => 'owner', 'ownerEmail' => $code.'@example.test', 'ownerPassword' => 'test-'.$code,
        ];
    }

    private function cleanStart(string $id): array
    {
        return $this->company('real') + [
            'practiceSourceId' => $id, 'practiceReviewed' => true, 'preset' => 'blank', 'isPractice' => false,
            'plan' => 'trial', 'planRevision' => 1, 'status' => 'trial', 'billingInterval' => 'monthly', 'rate' => 0,
            'expectedTrialDurationDays' => 14,
        ];
    }

    private function create(array $data, ?string $key = null): TestResponse
    {
        Auth::forgetGuards();

        return $this->withToken($this->admin)->postJson(self::URL, $data, $key ? ['Idempotency-Key' => $key] : []);
    }

    private function login(string $code, bool $practice): string
    {
        Auth::forgetGuards();

        return $this->flushHeaders()->postJson('/api/v1/auth/login', ['companyCode' => $code, 'username' => 'owner', 'password' => 'test-'.$code])
            ->assertOk()->assertJsonPath('data.tenant.isPractice', $practice)
            ->assertJsonMissingPath('data.tenant.realTenantId')->assertJsonMissingPath('data.tenant.practiceSourceId')->json('data.token');
    }

    public function test_samples_require_explicit_practice_even_for_a_trial_and_rejection_writes_nothing(): void
    {
        $trial = $this->company('trial') + ['plan' => 'trial', 'status' => 'trial'];
        foreach (['market', 'cafe', 'bakery'] as $preset) {
            $body = $trial + ['preset' => $preset];
            $this->create($body)->assertUnprocessable()->assertJsonValidationErrors('preset', 'error.fields');
            $this->create($body + ['isPractice' => false], 'start')->assertUnprocessable()
                ->assertJsonPath('error.fields.preset.0', self::SAMPLE_ERROR);
        }
        foreach (['tenants', 'platform_subscriptions', 'users', 'stores', 'store_user', 'platform_audit_logs',
            'categories', 'products', 'stock_movements'] as $table) {
            $this->assertDatabaseCount($table, 0);
        }
        $this->create($trial + ['preset' => 'blank', 'isPractice' => false], 'start')->assertCreated()
            ->assertJsonPath('data.tenant.isPractice', false)->assertJsonPath('data.tenant.productsCount', 0);
    }

    public function test_branches_of_real_shops_use_the_stored_marker_even_with_a_practice_source(): void
    {
        $trial = $this->create($this->company('trial'))->assertCreated()->json('data.tenant.id');
        $practice = $this->create($this->company('demo') + ['isPractice' => true, 'preset' => 'cafe'], 'demo')
            ->assertCreated()->json('data.tenant.id');
        $linked = $this->create($this->cleanStart($practice), 'linked')->assertCreated()->json('data.tenant.id');

        foreach ([$trial, $linked] as $id) {
            $path = self::URL.'/'.$id.'/stores';
            foreach (['market', 'cafe', 'bakery'] as $preset) {
                $body = ['name' => 'New branch', 'preset' => $preset];
                $this->postJson($path, $body)->assertUnprocessable()->assertJsonValidationErrors('preset', 'error.fields');
                $this->postJson($path, $body + ['isPractice' => true, 'tenantId' => $practice], ['Idempotency-Key' => $id])
                    ->assertUnprocessable()->assertJsonPath('error.fields.preset.0', self::SAMPLE_ERROR);
            }
            $this->assertFalse(Tenant::findOrFail($id)->is_practice);
        }
        foreach (['tenants', 'platform_subscriptions', 'users', 'stores', 'store_user', 'platform_audit_logs', 'categories'] as $table) {
            $this->assertDatabaseCount($table, 3);
        }
        $this->assertDatabaseCount('products', 4);
        $this->assertDatabaseCount('stock_movements', 0);
        $this->postJson(self::URL.'/'.$linked.'/stores', ['name' => 'New branch', 'preset' => 'blank'], ['Idempotency-Key' => $linked])
            ->assertCreated()->assertJsonPath('data.tenantId', $linked);
        $this->assertSame(0, Tenant::findOrFail($linked)->products()->count());
    }

    /** Reproduce the stored catalog and keyed audit of a pre-upgrade creation without sending samples to the new API. */
    private function legacySeed(string $path, array $body, string $key): array
    {
        $blank = array_diff_key($body, ['preset' => true]);
        $result = $this->withToken($this->admin)->postJson($path, $blank, ['Idempotency-Key' => $key])->assertCreated()->json('data');
        $store = Store::findOrFail($result['store']['id'] ?? $result['id']);
        app(CatalogPresetService::class)->seed($store, $body['preset']);
        $audit = PlatformAuditLog::where('idempotency_key', hash('sha256', $key))->sole();
        ksort($body);
        $command = [$audit->platform_admin_id, null, $audit->action.$path, $body];
        $audit->update([
            'request_hash' => hash_hmac('sha256', hash('sha256', json_encode($command, JSON_THROW_ON_ERROR)), config('app.key')),
            'after_json' => $audit->after_json + ($path === self::URL ? ['preset' => $body['preset']] : []),
        ]);

        return $result;
    }

    public function test_committed_legacy_samples_replay_only_the_original_company_and_branch_commands(): void
    {
        $company = $this->company('legacy') + ['preset' => 'market'];
        $created = $this->legacySeed(self::URL, $company, 'old-company');
        $id = $created['tenant']['id'];
        $path = self::URL.'/'.$id.'/stores';
        $branch = ['name' => 'Second', 'preset' => 'market'];
        $second = $this->legacySeed($path, $branch, 'old-branch');
        $key = ['Idempotency-Key' => 'old-branch'];
        $this->create($company, 'old-company')->assertCreated()->assertJsonPath('data.tenant.id', $id)
            ->assertJsonPath('data.tenant.isPractice', false)->assertJsonPath('data.store.id', $created['store']['id'])
            ->assertJsonPath('data.owner.id', $created['owner']['id']);
        $this->postJson($path, $branch, $key)->assertCreated()->assertJsonPath('data', $second);
        $this->create($company + ['isPractice' => true], 'old-company')->assertUnprocessable()
            ->assertJsonValidationErrors('idempotencyKey', 'error.fields');
        $this->postJson($path, ['preset' => 'bakery'] + $branch, $key)->assertUnprocessable()
            ->assertJsonValidationErrors('idempotencyKey', 'error.fields');
        $this->postJson($path, $branch, ['Idempotency-Key' => 'new-branch'])->assertUnprocessable()
            ->assertJsonValidationErrors('preset', 'error.fields');
        foreach (['tenants', 'platform_subscriptions', 'users'] as $table) {
            $this->assertDatabaseCount($table, 1);
        }
        foreach (['stores', 'store_user', 'platform_audit_logs'] as $table) {
            $this->assertDatabaseCount($table, 2);
        }
        foreach ([$created['store']['id'], $second['id']] as $store) {
            $this->assertSame(250.0, (float) DB::table('products')->where('store_id', $store)->sum('stock_qty'));
            $this->assertSame(250.0, (float) DB::table('stock_movements')->where('store_id', $store)->sum('delta'));
            $this->assertSame(5, DB::table('stock_movements')->where('store_id', $store)->where('reference_type', 'opening')->count());
        }
    }

    public function test_interrupted_legacy_writes_cannot_seed_on_retry_without_a_committed_audit(): void
    {
        $company = $this->company('retry') + ['preset' => 'market'];
        DB::beginTransaction();
        $this->legacySeed(self::URL, $company, 'retry-company');
        DB::rollBack();
        $this->create($company, 'retry-company')->assertUnprocessable()->assertJsonValidationErrors('preset', 'error.fields');
        $this->assertDatabaseCount('tenants', 0);

        $id = $this->create($this->company('real'))->assertCreated()->json('data.tenant.id');
        $path = self::URL.'/'.$id.'/stores';
        $branch = ['name' => 'Second', 'preset' => 'market'];
        DB::beginTransaction();
        $this->legacySeed($path, $branch, 'retry-branch');
        DB::rollBack();
        $this->postJson($path, $branch, ['Idempotency-Key' => 'retry-branch'])->assertUnprocessable()
            ->assertJsonValidationErrors('preset', 'error.fields');
        foreach (['stores', 'store_user', 'platform_audit_logs'] as $table) {
            $this->assertDatabaseCount($table, 1);
        }
        foreach (['categories', 'products', 'stock_movements'] as $table) {
            $this->assertDatabaseCount($table, 0);
        }
    }

    public function test_only_deliberately_marked_shops_are_practice_and_the_marker_is_immutable(): void
    {
        $company = $this->company('legacy') + ['preset' => 'market'];
        $this->legacySeed(self::URL, $company, 'legacy');
        $legacy = $this->create($company, 'legacy')->assertCreated()
            ->assertJsonPath('data.tenant.isPractice', false)->assertJsonPath('data.tenant.productsCount', 5)->json('data.tenant.id');
        $demo = $this->company('demo') + ['isPractice' => true];
        $this->create($demo + ['preset' => 'market'])->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');
        foreach ([$demo, $demo + ['preset' => 'blank'], ['isPractice' => 'true', 'preset' => 'market'] + $demo] as $invalid) {
            $this->create($invalid, 'seed')->assertUnprocessable();
        }
        $source = $this->create($demo + ['preset' => 'market'], 'seed')->assertCreated()
            ->assertJsonPath('data.tenant.isPractice', true)->assertJsonPath('data.tenant.realTenantId', null)->json('data.tenant.id');
        $this->create($demo + ['preset' => 'market'], 'seed')->assertCreated()->assertJsonPath('data.tenant.id', $source);
        $this->assertDatabaseCount('stock_movements', 10);
        foreach ([[$legacy, ['isPractice' => true]], [$source, ['isPractice' => false]], [$legacy, ['practiceSourceId' => $source]]] as [$id, $patch]) {
            $this->patchJson(self::URL.'/'.$id, $patch)->assertUnprocessable();
        }
        $this->create($this->cleanStart($legacy), 'convert')->assertUnprocessable()->assertJsonValidationErrors('practiceSourceId', 'error.fields');
        $this->assertDatabaseCount('platform_audit_logs', 2);
        $this->getJson('/api/v1/admin/plans/plan_trial/retirement-impact')->assertOk()
            ->assertJsonFragment(['id' => $source, 'menuStops' => false])->assertJsonFragment(['id' => $legacy, 'menuStops' => true]);
        $this->travel(15)->days();
        $this->getJson('/api/v1/admin/overview')->assertOk()
            ->assertJsonFragment(['tenantId' => $source, 'isPractice' => true, 'reasons' => ['trial_expired']])
            ->assertJsonFragment(['tenantId' => $legacy, 'isPractice' => false, 'reasons' => ['trial_expired']]);
    }

    public function test_migration_retry_keeps_practice_private_and_downgrade_refuses_to_erase_the_marker(): void
    {
        $this->create($this->company('paid') + ['isPractice' => true, 'preset' => 'cafe', 'plan' => 'pro', 'status' => 'active',
            'billingInterval' => 'monthly', 'rate' => 99], 'paid')->assertCreated()->assertJsonPath('data.tenant.isPractice', true);
        $migration = require database_path('migrations/2026_12_29_080000_mark_practice_tenants.php');
        $migration->up();
        $this->assertTrue(Tenant::sole()->is_practice);
        $this->expectException(\RuntimeException::class);
        $this->expectExceptionMessage('Preserve practice restrictions');
        $migration->down();
    }

    public function test_downgrade_resumes_after_each_drop_and_preserves_legacy_shops(): void
    {
        // Keep DDL out of the shared test transaction, including when the suite runs on MySQL.
        config(['database.connections.rehearsal' => ['driver' => 'sqlite', 'database' => ':memory:']]);
        DB::usingConnection('rehearsal', function (): void {
            Schema::create('tenants', fn (Blueprint $table) => $table->ulid('id')->primary());
            DB::table('tenants')->insert(['id' => 'legacy']);
            $migration = require database_path('migrations/2026_12_29_080000_mark_practice_tenants.php');
            $drops = [
                fn (Blueprint $table) => $table->dropForeign(['practice_source_id']),
                fn (Blueprint $table) => $table->dropUnique(['practice_source_id']),
                fn (Blueprint $table) => $table->dropColumn('practice_source_id'),
                fn (Blueprint $table) => $table->dropColumn('is_practice'),
            ];
            for ($completed = 0; $completed <= count($drops); $completed++) {
                $migration->up();
                foreach (array_slice($drops, 0, $completed) as $drop) {
                    Schema::table('tenants', $drop);
                }
                $migration->down();
                $this->assertSame(['id'], Schema::getColumnListing('tenants'));
                $this->assertSame('legacy', DB::table('tenants')->sole()->id);
            }
            $migration->up();
            Schema::table('tenants', fn (Blueprint $table) => $table->dropColumn('is_practice'));
            DB::table('tenants')->insert(['id' => 'real', 'practice_source_id' => 'legacy']);
            $this->expectException(\RuntimeException::class);
            $this->expectExceptionMessage('Preserve practice restrictions');
            $migration->down();
        });
    }

    public function test_clean_start_requires_fresh_credentials_review_and_current_terms_before_any_write_survives(): void
    {
        $source = $this->create($this->company('demo') + ['isPractice' => true, 'preset' => 'market'], 'seed')->assertCreated()->json('data.tenant.id');
        $body = $this->cleanStart($source);
        $this->create($body)->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');
        foreach (['plan', 'status', 'rate', 'billingInterval', 'planRevision', 'expectedTrialDurationDays', 'practiceReviewed'] as $field) {
            $this->create(array_diff_key($body, [$field => true]), 'convert')->assertUnprocessable()->assertJsonValidationErrors($field, 'error.fields');
        }
        foreach ([
            'practiceSourceId' => 'invalid', 'practiceReviewed' => 'true', 'isPractice' => true, 'preset' => 'market',
            'companyCode' => ' DEMO ', 'ownerEmail' => 'DEMO@example.test', 'ownerPassword' => 'test-demo',
            'planRevision' => 2, 'rate' => 1, 'expectedTrialDurationDays' => 15,
        ] as $field => $value) {
            $this->create([$field => $value] + $body, 'convert')->assertUnprocessable()->assertJsonValidationErrors($field, 'error.fields');
        }

        // Fail at the last write, after the subscription, owner and branch have been inserted.
        $interrupt = true;
        PlatformAuditLog::creating(function () use (&$interrupt): void {
            if ($interrupt) {
                throw ValidationException::withMessages(['interrupted' => ['Simulated audit failure']]);
            }
        });
        $this->create($body, 'convert')->assertUnprocessable()->assertJsonValidationErrors('interrupted', 'error.fields');
        foreach (['tenants', 'platform_subscriptions', 'users', 'stores', 'store_user', 'platform_audit_logs'] as $table) {
            $this->assertDatabaseCount($table, 1);
        }
        $this->assertDatabaseCount('stock_movements', 5);
        $this->login('demo', true);
        $interrupt = false;
        $this->create($body, 'convert')->assertCreated();
        $this->assertDatabaseCount('platform_audit_logs', 2);
    }

    public function test_clean_start_replays_without_moving_books_or_affecting_either_demo(): void
    {
        $a = $this->create($this->company('market') + ['isPractice' => true, 'preset' => 'market'], 'market')->assertCreated()->json('data');
        $b = $this->create($this->company('cafe') + ['isPractice' => true, 'preset' => 'cafe'], 'cafe')->assertCreated()->json('data');
        $store = Store::findOrFail($a['store']['id']);
        $merchant = $this->login('market', true);
        $session = $this->withToken($merchant)->postJson('/api/v1/cash-sessions', ['openingFloat' => 0], ['Idempotency-Key' => 'open'])
            ->assertCreated()->json('data.id');
        $items = [['productId' => $store->products()->where('sku', 'MKT-100')->sole()->id, 'quantity' => 2]];
        $this->postJson('/api/v1/held-orders', ['items' => $items, 'paymentMethod' => 'cash'], ['Idempotency-Key' => 'hold'])->assertCreated();
        $sale = $this->postJson('/api/v1/orders', ['cashSessionId' => $session, 'items' => $items,
            'payments' => [['method' => 'cash', 'amount' => 8, 'tenderedAmount' => 8, 'changeAmount' => 0]],
        ], ['Idempotency-Key' => 'sale'])->assertCreated()->json('data');
        $refund = $this->quotedRefund(['cashSessionId' => $session, 'originalOrderId' => $sale['id'],
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']],
            'refundMethod' => 'cash', 'reasonCode' => 'changed_mind', 'mode' => 'refund']);
        $this->postJson('/api/v1/orders/refunds', $refund, ['Idempotency-Key' => 'refund'])->assertCreated();
        $customer = $store->customers()->create(['name' => 'Practice customer']);
        $this->postJson('/api/v1/customers/'.$customer->id.'/opening-balance', ['amount' => 32, 'effectiveDate' => now()->toDateString(),
            'note' => 'Opening'], ['Idempotency-Key' => 'opening'])->assertCreated();
        $supplier = $store->suppliers()->create(['name' => 'Practice supplier']);
        $supplier->bills()->create(['store_id' => $store->id, 'supplier_name' => $supplier->name, 'total_amount' => 15, 'remaining_amount' => 15]);
        $before = $this->counts($store->id);
        $other = $this->counts($b['store']['id']);
        $this->assertSame([
            'products' => 5, 'stock_movements' => 7, 'orders' => 2, 'payments' => 2,
            'held_orders' => 1, 'cash_sessions' => 1, 'customer_debt_movements' => 1, 'supplier_bills' => 1,
        ], array_slice($before, 0, 8));
        $this->assertSame(4, $other['products']);
        $this->assertSame(0, $other['stock_movements']);

        $body = ['plan' => 'pro', 'status' => 'active', 'rate' => 99] + $this->cleanStart($a['tenant']['id']);
        unset($body['expectedTrialDurationDays']);
        $this->postJson(self::URL, $body, ['Idempotency-Key' => 'convert'])->assertForbidden();
        $result = $this->create($body, 'convert')->assertCreated()->assertJsonPath('data.tenant.isPractice', false)->json('data');
        $this->create($body, 'convert')->assertCreated()->assertJsonPath('data', $result);
        $this->create(['name' => 'Changed'] + $body, 'convert')->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');
        $this->create($this->company('second') + $body, 'second')->assertUnprocessable()->assertJsonValidationErrors('practiceSourceId', 'error.fields');
        $real = Tenant::findOrFail($result['tenant']['id']);
        $this->getJson(self::URL.'/'.$a['tenant']['id'])->assertOk()->assertJsonPath('data.tenant.realTenantId', $real->id);
        $this->getJson(self::URL)->assertOk()->assertJsonFragment(['realTenantId' => $real->id, 'isPractice' => true]);
        $this->assertSame($a['tenant']['id'], $real->practice_source_id);
        $this->assertTrue(Hash::check($body['ownerPassword'], $real->users()->sole()->password));
        $this->assertSame(0, $real->users()->sole()->tokens()->count());
        $this->assertSame('ok', $real->subscription->billing_status);
        $this->assertSame($before, $this->counts($store->id));
        $this->assertSame($other, $this->counts($b['store']['id']));
        $this->assertSame(array_fill_keys(array_keys($before), 0), $this->counts($real->stores()->sole()->id));
        foreach (['tenants', 'platform_subscriptions', 'stores', 'users', 'store_user', 'platform_audit_logs'] as $table) {
            $this->assertDatabaseCount($table, 3);
        }
        foreach (['platform_invoices', 'platform_invoice_events', 'platform_invoice_sequences'] as $table) {
            $this->assertDatabaseCount($table, 0);
        }
        $audit = PlatformAuditLog::where('tenant_id', $real->id)->sole()->after_json;
        $this->assertSame($a['tenant']['id'], $audit['practiceSourceId']);
        $this->assertTrue($audit['practiceReviewed']);
        $this->assertArrayNotHasKey('ownerPassword', $audit);
        $this->assertArrayNotHasKey('ownerEmail', $audit);
        Auth::forgetGuards();
        $this->withToken($merchant)->getJson('/api/v1/auth/me')->assertOk()->assertJsonPath('data.tenant.isPractice', true)
            ->assertJsonMissingPath('data.tenant.realTenantId');
        $this->login('real', false);
    }

    private function counts(string $store): array
    {
        $counts = [];
        foreach (['products', 'stock_movements', 'orders', 'payments', 'held_orders', 'cash_sessions', 'customer_debt_movements',
            'supplier_bills', 'customers', 'suppliers', 'categories', 'registers', 'business_audit_logs', 'store_receipt_sequences',
            'store_online_menus', 'customer_payment_sequences', 'expenses', 'customer_store_credit_movements'] as $table) {
            $query = DB::table($table);
            if ($table === 'payments') {
                $query->join('orders', 'orders.id', 'payments.order_id');
            }
            $counts[$table] = $query->where('store_id', $store)->count();
        }

        return $counts;
    }
}
