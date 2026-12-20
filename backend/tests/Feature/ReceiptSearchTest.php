<?php

namespace Tests\Feature;

use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use App\Support\StoreTime;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

final class ReceiptSearchTest extends TestCase
{
    use RefreshDatabase;

    public function test_old_receipts_exchange_candidates_and_all_matching_controls_share_one_filter(): void
    {
        $tenant = Tenant::create(['company_code' => 'receipts', 'name' => 'Shop', 'owner_name' => 'Owner', 'owner_email' => 'shop@local.test', 'plan' => 'trial', 'status' => 'active']);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => 'One', 'currency' => 'ILS']);
        $other = Store::create(['tenant_id' => $tenant->id, 'name' => 'Two', 'currency' => 'ILS']);
        $owner = User::create(['tenant_id' => $tenant->id, 'name' => 'User', 'username' => 'owner', 'password' => 'password123', 'active' => true]);
        $owner->stores()->attach($store->id, ['role' => 'owner']);
        $token = $this->postJson('/api/v1/auth/login', ['companyCode' => 'receipts', 'username' => 'owner', 'password' => 'password123'])->assertOk()->json('data.token');
        $customer = $store->customers()->create(['name' => 'سلمى', 'active' => true, 'phone' => '0599000022']);
        $today = StoreTime::today($store);
        $old = StoreTime::date($store, $today)->subDays(2);
        $receipts = $payments = [];
        for ($i = 0; $i < 271; $i++) {
            $id = (string) Str::ulid();
            $receipts[] = [
                'id' => $id, 'store_id' => $i === 270 ? $other->id : $store->id, 'receipt_number' => 'SALE-'.str_pad((string) $i, 5, '0', STR_PAD_LEFT),
                'cashier_id' => $owner->id, 'cashier_name' => $owner->name, 'customer_id' => $i === 0 ? $customer->id : null,
                'idempotency_key' => 'sale-'.$i, 'request_hash' => hash('sha256', 'sale-'.$i),
                'subtotal' => 3, 'total' => 3, 'discount' => 0, 'status' => 'completed', 'refunded_amount' => 0,
                'created_at' => $i === 0 ? $old->addHour()->utc() : now()->startOfMinute(), 'updated_at' => now(),
            ];
            foreach (['card' => 1, 'cash' => 2] as $method => $amount) {
                $payments[] = ['id' => (string) Str::ulid(), 'order_id' => $id, 'amount' => $amount, 'method' => $method];
            }
        }
        DB::table('orders')->insert($receipts);
        DB::table('payments')->insert($payments);
        $this->withToken($token);
        $page = '/api/v1/orders?page=true&limit=40';
        $response = $this->getJson($page)->assertOk()->assertJsonCount(40, 'data.rows')->assertJsonPath('data.control.receipts', 270)
            ->assertJsonPath('data.control.netSales', 810)->json('data');
        $ids = array_column($response['rows'], 'id');
        $this->assertNotContains($receipts[0]['id'], $ids);
        for ($i = 0; $i < 6; $i++) {
            $this->assertNotNull($response['nextCursor']);
            $response = $this->getJson($page.'&cursor='.$response['nextCursor'])->assertOk()->json('data');
            array_push($ids, ...array_column($response['rows'], 'id'));
        }
        $this->assertNull($response['nextCursor']);
        $this->assertCount(270, array_unique($ids));
        $this->assertSame($receipts[0]['id'], end($ids));
        $this->assertNotContains($receipts[270]['id'], $ids);
        $oldRange = 'from='.$old->toDateString().'&to='.$old->toDateString();
        foreach (['search='.urlencode('سلمى'), 'search=0599000022', 'search=SALE-00000', $oldRange,
            'customerId='.$customer->id, 'exchangeFor='.$receipts[1]['id'].'&search=SALE-00000'] as $filters) {
            $this->getJson($page.'&'.$filters)->assertOk()->assertJsonCount(1, 'data.rows')
                ->assertJsonPath('data.rows.0.customerName', 'سلمى')->assertJsonPath('data.rows.0.receiptNumber', 'SALE-00000');
        }
        $this->getJson($page.'&method=cash')->assertOk()->assertJsonPath('data.control.matchedAmount', 540)
            ->assertJsonPath('data.rows.0.matchedAmount', 2);
        $this->getJson($page.'&status=voided')->assertOk()->assertJsonCount(0, 'data.rows');
        $this->getJson($page.'&search=%25')->assertOk()->assertJsonCount(0, 'data.rows');
        $this->getJson($page.'&status=unknown')->assertUnprocessable();
        $this->getJson($page.'&from=2026-12-02&to=2026-11-01')->assertUnprocessable();
        $this->getJson($page.'&cursor=invalid')->assertUnprocessable();
        $this->getJson($page.'&exchangeFor='.$receipts[270]['id'])->assertNotFound();
        $this->getJson('/api/v1/orders/'.$receipts[270]['id'])->assertNotFound();
        $csv = $this->getJson('/api/v1/orders.csv?method=card')->assertOk()->assertJsonPath('data.control.receipts', 270)
            ->assertJsonPath('data.control.matchedAmount', 270)->json('data.content');
        $this->assertSame(270, substr_count($csv, 'SALE-'));
        $this->assertStringContainsString('SALE-00000', $csv);
        $this->assertStringNotContainsString('SALE-00270', $csv);
    }
}
