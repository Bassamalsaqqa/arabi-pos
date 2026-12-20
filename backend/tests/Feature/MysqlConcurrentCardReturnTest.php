<?php

namespace Tests\Feature;

use App\Models\Tenant;
use Illuminate\Contracts\Http\Kernel;
use Illuminate\Foundation\Testing\DatabaseTruncation;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Concurrency;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\Group;
use Tests\TestCase;

#[Group('mysql-concurrency')]
final class MysqlConcurrentCardReturnTest extends TestCase
{
    use DatabaseTruncation;

    protected function beforeTruncatingDatabase(): void
    {
        if (config('database.default') !== 'mysql') {
            $this->markTestSkipped('MySQL-only concurrency test.');
        }
    }

    public function test_two_operators_can_reserve_and_post_only_one_terminal_refund_for_a_sale(): void
    {
        $tenant = Tenant::create([
            'company_code' => 'race-shop', 'name' => 'Race', 'owner_name' => 'Owner',
            'owner_email' => 'owner@example.test', 'plan' => 'trial', 'status' => 'active',
        ]);
        $store = $tenant->stores()->create(['name' => 'Store', 'currency' => 'ILS']);
        $operator = function (string $role) use ($tenant, $store): array {
            $user = $tenant->users()->create([
                'name' => $role, 'username' => $role, 'password' => 'example-test', 'active' => true,
            ]);
            $store->users()->attach($user, ['role' => $role]);
            $token = $user->createToken($role, ['pos.sell', 'pos.refund', 'store:'.$store->id]);

            return [$user->id, $token->plainTextToken];
        };
        [, $ownerToken] = $operator('owner');
        [$managerId, $managerToken] = $operator('manager');
        $category = $store->categories()->create(['name' => 'Food', 'active' => true]);
        $product = $store->products()->create([
            'category_id' => $category->id, 'name' => 'Coffee', 'price' => 10, 'cost' => 3,
            'stock_qty' => 2, 'track_stock' => true, 'active' => true,
        ]);
        $session = $this->withToken($ownerToken)->postJson('/api/v1/cash-sessions', [
            'openingFloat' => 0,
        ], ['Idempotency-Key' => 'drawer'])->assertCreated()->json('data.id');
        $sale = $this->postJson('/api/v1/orders', [
            'cashSessionId' => $session, 'items' => [['productId' => $product->id, 'quantity' => 1]],
            'payments' => [
                ['method' => 'card', 'amount' => 7.13, 'terminalConfirmed' => true],
                ['method' => 'cash', 'amount' => 2.87, 'tenderedAmount' => 2.87],
            ],
        ], ['Idempotency-Key' => 'sale'])->assertCreated()->json('data');
        $body = $this->quotedRefund([
            'originalOrderId' => $sale['id'], 'cashSessionId' => $session, 'expectedRegisterId' => null,
            'mode' => 'refund', 'refundMethod' => 'original', 'reasonCode' => 'wrong_item',
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']],
        ]);
        $path = '/api/v1/orders/'.$sale['id'].'/card-return';
        $reserve = ['kind' => 'refund', 'body' => $body];
        $other = static function () use ($managerToken, $path, $reserve): array {
            $request = Request::create($path, 'POST', $reserve, [], [], [
                'HTTP_AUTHORIZATION' => 'Bearer '.$managerToken, 'HTTP_ACCEPT' => 'application/json',
                'HTTP_IDEMPOTENCY_KEY' => 'manager-return',
            ]);
            $response = app(Kernel::class)->handle($request);

            return [$response->getStatusCode(), $response->getData(true)];
        };

        // Both requests enter the middleware transaction. Let the manager commit after
        // the owner's shared tenant lock and before the owner takes the store lock.
        $winner = null;
        DB::listen(function ($event) use (&$winner, $other): void {
            if ($winner === null && str_contains($event->sql, 'from `tenants`')
                && str_contains(strtolower($event->sql), 'lock in share mode')) {
                $winner = Concurrency::driver('process')->run([$other])[0];
            }
        });
        $loser = $this->postJson($path, $reserve, ['Idempotency-Key' => 'owner-return']);
        $this->assertNotNull($winner, 'The requests must overlap before the store lock.');
        [$status, $result] = $winner;
        $this->assertSame(201, $status);
        $claim = $result['data'];
        $this->assertFalse($claim['replayed']);
        $this->assertSame([713, 287], [$claim['cardCents'], $claim['cashCents']]);
        $loser->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['cardReturn']]]);
        $this->assertDatabaseCount('card_return_claims', 1);
        $this->assertDatabaseHas('card_return_claims', [
            'id' => $claim['id'], 'order_id' => $sale['id'], 'user_id' => $managerId,
            'command_key' => 'manager-return', 'active' => true, 'document_id' => null,
        ]);

        $refund = '/api/v1/orders/refunds';
        $proof = $body + ['terminalConfirmed' => true, 'terminalReference' => 'T123'];
        $this->postJson($refund, $proof, ['Idempotency-Key' => 'owner-return'])
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['cardReturn']]]);
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('payments', 2);
        $this->assertDatabaseCount('cash_drawer_events', 2); // Opening float and cash sale.
        $this->assertDatabaseHas('cash_drawer_events', ['type' => 'sale', 'amount' => 2.87]);
        $this->assertSame(1.0, $product->refresh()->stock_qty);

        Auth::forgetGuards();
        $this->withToken($managerToken);
        $key = ['Idempotency-Key' => 'manager-return'];
        $this->postJson($path, $reserve, $key)->assertOk()
            ->assertJsonPath('data.replayed', true)->assertJsonPath('data.id', $claim['id']);
        $document = $this->postJson($refund, $proof, $key)->assertCreated()->json('data.id');
        $this->postJson($refund, $proof, $key)->assertOk()->assertJsonPath('data.id', $document);

        $this->assertDatabaseCount('card_return_claims', 1);
        $this->assertDatabaseHas('card_return_claims', ['id' => $claim['id'], 'active' => null, 'document_id' => $document]);
        $this->assertDatabaseCount('orders', 2);
        $this->assertDatabaseHas('orders', [
            'id' => $document, 'refund_of_order_id' => $sale['id'], 'cashier_id' => $managerId, 'total' => -10,
        ]);
        $this->assertDatabaseCount('payments', 4);
        $this->assertDatabaseHas('payments', [
            'order_id' => $document, 'method' => 'card', 'amount' => -7.13, 'terminal_reference' => 'T123',
        ]);
        $this->assertDatabaseHas('payments', ['order_id' => $document, 'method' => 'cash', 'amount' => -2.87]);
        $this->assertDatabaseCount('cash_drawer_events', 3);
        $this->assertDatabaseHas('cash_drawer_events', [
            'cash_session_id' => $session, 'type' => 'refund', 'amount' => -2.87, 'created_by_user_id' => $managerId,
        ]);
        $this->getJson("/api/v1/cash-sessions/$session/stats")->assertOk()->assertJsonPath('data.expectedCash', 0);
        $this->assertDatabaseCount('stock_movements', 2);
        $this->assertSame(2.0, $product->refresh()->stock_qty);
    }
}
