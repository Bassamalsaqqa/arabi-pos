<?php

namespace Tests\Feature;

use App\Models\Customer;
use App\Models\CustomerDebtMovement;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\TestWith;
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

    #[TestWith(['Asia/Hebron', '2028-01-01', '2028-01-01T21:59:59.000000Z', '2028-01-31 22:00:00', 'days1To30', 'days31To60'])]
    #[TestWith(['Asia/Hebron', '2028-01-01', '2028-01-01T21:59:59.000000Z', '2028-03-01 22:00:00', 'days31To60', 'days61Plus'])]
    #[TestWith(['America/New_York', '2026-03-01', '2026-03-02T04:59:59.000000Z', '2026-04-01 04:00:00', 'days1To30', 'days31To60'])]
    #[TestWith(['America/New_York', '2026-09-03', '2026-09-04T03:59:59.000000Z', '2026-11-03 05:00:00', 'days31To60', 'days61Plus'])]
    public function test_opening_balance_ages_at_branch_midnight_in_list_statement_and_totals(
        string $zone, string $day, string $due, string $boundary, string $before, string $after
    ): void {
        $midnight = CarbonImmutable::parse($boundary, 'UTC');
        $this->travelTo($midnight->subSecond());
        [$store, $token] = $this->fixture();
        $store->update(['settings' => ['localization' => ['timezone' => $zone]]]);
        $customer = $store->customers()->create(['name' => 'Opening', 'active' => true, 'payment_terms_days' => 0]);
        $url = '/api/v1/customers/'.$customer->id;
        $this->withToken($token)->postJson($url.'/opening-balance', [
            'amount' => 20, 'effectiveDate' => $day, 'note' => 'Ledger',
        ], ['Idempotency-Key' => 'opening'])->assertCreated()->assertJsonPath('data.dueAt', $due);
        foreach ([-1 => $before, 0 => $after, 1800 => $after] as $seconds => $bucket) {
            $this->travelTo($midnight->addSeconds($seconds));
            $detail = $this->getJson($url)->assertOk()->assertJsonPath('data.customer.totalDebt', 20)
                ->assertJsonPath("data.customer.aging.$bucket", 20)->json('data.customer.aging');
            $this->getJson('/api/v1/customers?page=1')->assertOk()->assertJsonPath('data.rows.0.aging', $detail);
            $this->getJson('/api/v1/customers/balances')->assertOk()
                ->assertJsonPath('data.debt', 20)->assertJsonPath('data.overdue', 20);
        }
    }

    public function test_older_statement_pages_keep_the_same_rows_after_inserts_and_reprint_original_receipts_in_restricted_mode(): void
    {
        $posted = now()->startOfSecond();
        $this->travelTo($posted);
        [$store, $token] = $this->fixture();
        $user = $store->users()->firstOrFail();
        $store->update(['name_ar' => 'المتجر', 'settings' => ['localization' => ['timezone' => 'Asia/Hebron']]]);
        $customer = $store->customers()->create(['name' => 'Original name', 'active' => true, 'total_debt' => 20]);
        $url = '/api/v1/customers/'.$customer->id;
        $this->travelTo(now()->subDay(), fn () => $customer->debtMovements()->create([
            'store_id' => $store->id, 'type' => 'charge', 'amount' => 20, 'balance_after' => 20, 'due_at' => now(),
        ]));
        $this->travelTo($posted);
        $paid = $this->withToken($token)->postJson($url.'/payments', ['method' => 'transfer', 'amount' => 7],
            ['Idempotency-Key' => 'original'])->assertCreated()->json('data');
        $path = $url.'/payments/'.$paid['id'];
        $reason = ['reason' => 'Duplicate', 'expectedRegisterId' => null];
        $key = ['Idempotency-Key' => 'return'];
        $claim = $this->postJson($path.'/reserve-return', $reason, $key)->assertCreated()->json('data.id');
        $reversed = $this->postJson($path.'/reverse', $reason + ['claimId' => $claim, 'fundsReturned' => true], $key)
            ->assertCreated()->json('data');

        $this->travel(1)->seconds();
        $store->update(['name' => 'New store', 'name_ar' => 'الجديد', 'settings' => ['localization' => ['timezone' => 'UTC']]]);
        $customer->update(['name' => 'New name', 'total_debt' => 520, 'store_credit_balance' => 501]);
        $debts = $orders = $credits = [];
        $base = ['store_id' => $store->id, 'customer_id' => $customer->id, 'created_at' => now()];
        // Every row in a section ties on the timestamp. Credit entries require distinct source orders.
        foreach (range(1, 501) as $i) {
            $order = (string) Str::ulid();
            $orders[] = $base + ['id' => $order, 'cashier_id' => $user->id, 'receipt_number' => "R-$i", 'idempotency_key' => $order,
                'request_hash' => hash('sha256', $order), 'subtotal' => 1, 'total' => 1, 'status' => 'completed'];
            $credits[] = $base + ['id' => (string) Str::ulid(), 'order_id' => $order, 'created_by_user_id' => $user->id,
                'type' => 'issue', 'amount' => 1, 'balance_after' => $i];
            if ($i <= 500) {
                $debts[] = $base + ['id' => (string) Str::ulid(), 'type' => 'charge', 'amount' => 1, 'balance_after' => $i + 20];
            }
        }
        foreach (['orders' => $orders, 'customer_store_credit_movements' => $credits, 'customer_debt_movements' => $debts] as $table => $rows) {
            foreach (array_chunk($rows, 75) as $batch) {
                DB::table($table)->insert($batch);
            }
        }
        $sections = ['movements' => 'customer_debt_movements', 'orders' => 'orders', 'storeCreditMovements' => 'customer_store_credit_movements'];
        $expected = [];
        foreach ($sections as $section => $table) {
            $expected[$section] = DB::table($table)->where('customer_id', $customer->id)->latest()->orderByDesc('id')->pluck('id')->all();
        }
        $head = $this->getJson($url)->assertOk()->assertJsonPath('data.customer.totalDebt', 520)
            ->assertJsonPath('data.customer.aging.current', 500)->assertJsonPath('data.customer.aging.overdue', 20)
            ->assertJsonPath('data.customer.storeCreditBalance', 501)->json('data');
        $this->assertArrayNotHasKey('items', $head['orders'][0]);
        $this->travel(1)->seconds();
        $order = (string) Str::ulid();
        DB::table('orders')->insert(array_replace($orders[0], ['id' => $order, 'receipt_number' => 'New', 'idempotency_key' => $order, 'created_at' => now()]));
        DB::table('customer_store_credit_movements')->insert(array_replace($credits[0], [
            'id' => (string) Str::ulid(), 'order_id' => $order, 'created_at' => now(), 'balance_after' => 502,
        ]));
        $customer->update(['store_credit_balance' => 502]);
        $latest = $this->postJson($url.'/payments', ['method' => 'transfer', 'amount' => 2], ['Idempotency-Key' => 'later'])
            ->assertCreated()->json('data.id');
        $this->getJson($url)->assertOk()->assertJsonPath('data.reversibleId', $latest)
            ->assertJsonPath('data.movements.0.id', $latest)->assertJsonPath('data.customer.totalDebt', 518)
            ->assertJsonPath('data.customer.aging.overdue', 18);
        $store->tenant->forceFill(['billing_managed' => true])->save();
        Auth::forgetGuards();
        $this->getJson('/api/v1/auth/me')->assertOk()->assertJsonPath('data.access.mode', 'restricted');

        foreach ($expected as $section => $ids) {
            $rows = $head[$section];
            $this->assertCount(50, $rows);
            $cursor = $head['nextCursors'][$section];
            $this->assertNotEmpty($cursor);
            while ($cursor) {
                $page = $this->getJson("$url/statement/$section?cursor=".rawurlencode($cursor))->assertOk()->json('data');
                $this->assertArrayNotHasKey('reversibleId', $page);
                $this->assertNotEmpty($page['rows']);
                $this->assertLessThanOrEqual(50, count($page['rows']));
                array_push($rows, ...$page['rows']);
                $this->assertLessThanOrEqual(count($ids), count($rows));
                $cursor = $page['nextCursor'];
            }
            $this->assertSame($ids, array_column($rows, 'id'));
            $this->assertSame([$store->id], array_unique(array_column($rows, 'storeId')));
            $this->assertSame([$customer->id], array_unique(array_column($rows, 'customerId')));
            if ($section === 'movements') {
                $byId = array_column($rows, null, 'id');
                $this->assertSame($paid, $byId[$paid['id']]);
                $this->assertSame($reversed, $byId[$reversed['id']]);
            }
        }
        $this->postJson($path.'/reprints')->assertOk()->assertJsonPath('data.ok', true);
        $this->assertSame(1, DB::table('business_audit_logs')->where('store_id', $store->id)
            ->where('action', 'customer_debt.reprint_requested')->where('target_id', $paid['id'])->count());
        $this->getJson($url)->assertOk()->assertJsonPath('data.reversibleId', $latest)
            ->assertJsonPath('data.customer.totalDebt', 518)->assertJsonPath('data.customer.storeCreditBalance', 502);

        $cursor = rawurlencode($head['nextCursors']['movements']);
        $this->getJson("$url/statement/orders?cursor=$cursor")->assertUnprocessable();
        $this->getJson("$url/statement/movements?cursor=broken")->assertUnprocessable();
        $other = $store->customers()->create(['name' => 'Another']);
        $this->getJson("/api/v1/customers/{$other->id}/statement/movements?cursor=$cursor")->assertUnprocessable();
        $this->postJson("/api/v1/customers/{$other->id}/payments/{$paid['id']}/reprints")->assertNotFound();
        $branch = $store->tenant->stores()->create(['name' => 'Other branch', 'currency' => 'ILS']);
        $foreign = $branch->customers()->create(['name' => 'Elsewhere']);
        $this->getJson("/api/v1/customers/{$foreign->id}/statement/movements?cursor=$cursor")->assertNotFound();
        $this->postJson("/api/v1/customers/{$foreign->id}/payments/{$paid['id']}/reprints")->assertNotFound();
    }

    public function test_correction_does_not_replace_a_due_invoice_with_a_current_charge(): void
    {
        [$store, $token] = $this->fixture();
        $customer = $store->customers()->create(['name' => 'Account', 'total_debt' => 20]);
        $common = ['store_id' => $store->id, 'amount' => 20];
        $customer->debtMovements()->create($common + ['type' => 'charge', 'due_at' => now()->subDays(70), 'balance_after' => 20]);
        $paid = $customer->debtMovements()->create($common + ['type' => 'payment', 'source' => 'collection', 'balance_after' => 0]);
        $customer->debtMovements()->create($common + ['type' => 'charge', 'source' => 'collection_correction',
            'reversal_of_id' => $paid->id, 'balance_after' => 20]);
        $this->withToken($token)->getJson('/api/v1/customers/'.$customer->id)->assertOk()
            ->assertJsonPath('data.customer.aging.days61Plus', 20)->assertJsonPath('data.customer.aging.current', 0);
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
