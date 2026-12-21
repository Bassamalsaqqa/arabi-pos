<?php

namespace Tests\Feature;

use App\Models\Order;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use App\Support\RoleAbilities;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

final class ReceiptSearchControlTest extends TestCase
{
    use RefreshDatabase;

    private const SEARCH = '/api/v1/orders?page=true&search=SALE-101';

    private const CASH_CONTROL = ['receipts' => 3, 'netSales' => 10.24, 'matchedAmount' => 3.09];

    private Store $store;

    protected function setUp(): void
    {
        parent::setUp();
        $tenant = Tenant::create(['company_code' => 'receipts', 'name' => 'Shop', 'owner_name' => 'Owner',
            'owner_email' => 'owner@example.test', 'plan' => 'trial', 'status' => 'active']);
        $this->store = Store::create(['tenant_id' => $tenant->id, 'name' => 'One', 'currency' => 'ILS']);
        $other = Store::create(['tenant_id' => $tenant->id, 'name' => 'Two', 'currency' => 'ILS']);
        $owner = $this->signIn('owner');
        $customer = $this->store->customers()->create(['name' => 'SALE-101', 'active' => true]);

        $receipt = function (Store $store, string $number, float $total, float $cash, array $attributes = []) use ($owner): Order {
            $order = $store->orders()->create([
                'receipt_number' => $number, 'idempotency_key' => $number, 'request_hash' => hash('sha256', $number),
                'cashier_id' => $owner->id, 'cashier_name' => $owner->name, 'subtotal' => $total,
                'total' => $total, 'status' => 'completed', ...$attributes,
            ]);
            $order->payments()->create(['method' => 'cash', 'amount' => $cash]);

            return $order;
        };

        // The same search matches a receipt number, a customer and an item snapshot independently.
        $sale = $receipt($this->store, 'SALE-101', 11.37, 4.22, ['status' => 'partially_refunded', 'refunded_amount' => 1.13]);
        $sale->payments()->create(['method' => 'card', 'amount' => 7.15]);
        $receipt($this->store, 'REF-102', -1.13, -1.13, ['refund_of_order_id' => $sale->id, 'customer_id' => $customer->id]);
        $void = $receipt($this->store, 'VOID-103', 6.72, 6.72, ['status' => 'voided', 'voided_at' => now()]);
        $void->items()->create(['name' => 'SALE-101', 'quantity' => 1, 'unit_price' => 6.72, 'line_total' => 6.72]);
        $receipt($this->store, 'SALE-104', 25, 25);
        $receipt($other, 'SALE-101', 99, 99);
    }

    private function signIn(string $role): User
    {
        $user = User::create(['tenant_id' => $this->store->tenant_id, 'name' => ucfirst($role),
            'username' => $role, 'password' => 'fixture-only', 'active' => true]);
        $user->stores()->attach($this->store->id, ['role' => $role]);
        Auth::forgetGuards();
        $this->withToken($user->createToken('test', [...RoleAbilities::for($role), 'store:'.$this->store->id])->plainTextToken);

        return $user;
    }

    public function test_complete_receipt_search_reads_filtered_orders_once_and_preserves_signed_totals(): void
    {
        $reads = 0;
        DB::listen(function (QueryExecuted $event) use (&$reads): void {
            if (preg_match('/\bfrom\s+["`]?orders\b/i', $event->sql) && preg_match('/\breceipt_number["`]?\s+like\b/i', $event->sql)) {
                $reads++;
            }
        });

        $rows = $this->getJson(self::SEARCH.'&method=cash&limit=3')->assertOk()
            ->assertJsonPath('data.nextCursor', null)->assertJsonPath('data.control', self::CASH_CONTROL)->json('data.rows');
        $this->assertSame(1, $reads);
        $this->assertEqualsCanonicalizing(['SALE-101', 'REF-102', 'VOID-103'], array_column($rows, 'receiptNumber'));

        $reads = 0;
        $this->getJson(self::SEARCH)->assertOk()
            ->assertJsonPath('data.control', ['receipts' => 3, 'netSales' => 10.24, 'matchedAmount' => 10.24]);
        $this->assertSame(1, $reads);

        $reads = 0;
        $this->getJson(self::SEARCH.'-missing')->assertOk()->assertJsonCount(0, 'data.rows')
            ->assertJsonPath('data.control', ['receipts' => 0, 'netSales' => 0, 'matchedAmount' => 0]);
        $this->assertSame(1, $reads);

        $this->getJson(self::SEARCH.'&status=voided')->assertOk()
            ->assertJsonPath('data.control', ['receipts' => 1, 'netSales' => 0, 'matchedAmount' => 6.72]);
    }

    public function test_only_the_first_page_for_report_readers_includes_all_matching_receipt_totals(): void
    {
        $url = self::SEARCH.'&method=cash&limit=2';
        $cursor = $this->getJson($url)->assertOk()->assertJsonCount(2, 'data.rows')
            ->assertJsonPath('data.control', self::CASH_CONTROL)->json('data.nextCursor');
        $this->assertNotNull($cursor);
        $this->getJson($url.'&cursor='.$cursor)->assertOk()->assertJsonCount(1, 'data.rows')
            ->assertJsonPath('data.control', null)->assertJsonPath('data.nextCursor', null);

        $this->signIn('cashier');
        $this->getJson(self::SEARCH)->assertOk()->assertJsonCount(3, 'data.rows')->assertJsonPath('data.control', null);
    }
}
