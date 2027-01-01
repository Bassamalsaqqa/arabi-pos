<?php

namespace Tests\Feature;

use App\Models\Tenant;
use Illuminate\Contracts\Http\Kernel;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Foundation\Testing\DatabaseTruncation;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Concurrency;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

#[Group('mysql-concurrency')]
final class MysqlBusyDayTest extends TestCase
{
    use DatabaseTruncation;

    protected function beforeTruncatingDatabase(): void
    {
        if (config('database.default') !== 'mysql') {
            $this->markTestSkipped('Requires independent MySQL connections.');
        }
    }

    #[TestWith(['cycle', true])]
    #[TestWith(['cycle', false])]
    #[TestWith(['full', true])]
    #[TestWith(['full', false])]
    public function test_sale_and_count_approval_overlap_in_both_commit_orders(string $type, bool $saleFirst): void
    {
        $tenant = Tenant::create(['company_code' => 'race', 'name' => 'Market', 'owner_name' => 'Owner',
            'owner_email' => 'owner@example.test', 'plan' => 'pro', 'status' => 'active']);
        $store = $tenant->stores()->create(['name' => 'Market', 'currency' => 'ILS']);
        $tokens = [];
        foreach (['owner', 'cashier'] as $role) {
            $user = $tenant->users()->create(['name' => $role, 'username' => $role, 'password' => 'password123', 'active' => true]);
            $store->users()->attach($user, ['role' => $role]);
            $tokens[$role] = $this->postJson('/api/v1/auth/login', ['companyCode' => 'race', 'username' => $role,
                'password' => 'password123'])->assertOk()->json('data.token');
        }
        $session = $this->withToken($tokens['cashier'])->postJson('/api/v1/cash-sessions', ['openingFloat' => 20],
            ['Idempotency-Key' => 'open'])->assertCreated()->json('data.id');
        $product = $store->products()->create(['name' => 'Milk', 'price' => 2.75, 'cost' => 1.25,
            'active' => true, 'track_stock' => true, 'stock_qty' => 12, 'unit' => 'piece', 'product_type' => 'retail_item']);
        Auth::forgetGuards();
        $input = ['type' => $type, 'name' => $type === 'cycle' ? 'Monthly' : 'Annual'];
        if ($type === 'cycle') {
            $input['productIds'] = [$product->id];
        }
        $count = $this->withToken($tokens['owner'])->postJson('/api/v1/stock-counts', $input,
            ['Idempotency-Key' => 'begin'])->assertCreated()->json('data');
        $path = '/api/v1/stock-counts/'.$count['id'];
        $this->patchJson("$path/items/".$count['items'][0]['id'], ['countedQuantity' => 11, 'revision' => 0,
            'reviewVersion' => 0, 'stockVersion' => 0], ['Idempotency-Key' => 'physical'])->assertOk();
        $this->postJson("$path/submit")->assertOk();

        $sale = [$tokens['cashier'], '/api/v1/orders', ['cashSessionId' => $session,
            'items' => [['productId' => $product->id, 'quantity' => 3]],
            'payments' => [['method' => 'cash', 'amount' => 8.25, 'tenderedAmount' => 8.25]]], 201];
        $approval = [$tokens['owner'], "$path/approve", ['reviewVersion' => 1], 200];
        [$first, $second] = $saleFirst ? [$sale, $approval] : [$approval, $sale];

        // Pause the outer transaction after admission to the tenant but before it locks
        // the branch. The other till commits on a separate connection in that window.
        $other = static function () use ($first): int {
            $request = Request::create($first[1], 'POST', $first[2], [], [], [
                'HTTP_AUTHORIZATION' => 'Bearer '.$first[0], 'HTTP_ACCEPT' => 'application/json',
                'HTTP_IDEMPOTENCY_KEY' => 'first',
            ]);

            return app(Kernel::class)->handle($request)->getStatusCode();
        };
        $status = null;
        DB::listen(function (QueryExecuted $query) use (&$status, $other) {
            if ($status === null && str_contains($query->sql, 'from `tenants`') && str_contains(strtolower($query->sql), 'lock in share mode')) {
                $this->assertGreaterThan(0, $query->connection->transactionLevel());
                $status = Concurrency::driver('process')->run([$other])[0];
            }
        });
        Auth::forgetGuards();
        $this->withToken($second[0])->postJson($second[1], $second[2], ['Idempotency-Key' => 'second'])->assertStatus($second[3]);
        $this->assertSame($first[3], $status);
        $this->assertDatabaseHas('stock_count_items', ['stock_count_id' => $count['id'], 'variance' => -1,
            'approved_quantity' => $saleFirst ? 8 : 11]);
        $this->assertSame(8.0, $product->refresh()->stock_qty);
        $this->assertDatabaseCount('stock_movements', 2);
        $this->assertDatabaseHas('stock_movements', ['product_id' => $product->id, 'reference_type' => 'order',
            'delta' => -3, 'balance_after' => $saleFirst ? 9 : 8]);
        $this->assertDatabaseHas('stock_movements', ['product_id' => $product->id, 'reference_type' => 'stock_count',
            'reference_id' => $count['id'], 'delta' => -1, 'balance_after' => $saleFirst ? 8 : 11]);
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('payments', 1);
        Auth::forgetGuards();
        $this->withToken($tokens['cashier'])->getJson("/api/v1/cash-sessions/$session/stats")->assertOk()
            ->assertJsonPath('data.cashReceived', 8.25)->assertJsonPath('data.expectedCash', 28.25);
    }
}
