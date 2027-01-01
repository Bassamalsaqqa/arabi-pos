<?php

namespace Tests\Feature;

use App\Http\Controllers\Api\CashSessionController;
use App\Http\Controllers\Api\HeldOrderClaimController;
use App\Http\Controllers\Api\InventoryTransferController;
use App\Http\Controllers\Api\PurchaseOrderController;
use App\Http\Controllers\Api\StockCountController;
use App\Http\Controllers\Api\SupplierBillController;
use App\Http\Controllers\Api\UserController;
use App\Models\BusinessAuditLog;
use App\Models\CashSession;
use App\Models\Category;
use App\Models\Customer;
use App\Models\HeldOrder;
use App\Models\InventoryTransfer;
use App\Models\PlatformAdmin;
use App\Models\PlatformAuditLog;
use App\Models\PlatformInvoice;
use App\Models\PlatformInvoiceEvent;
use App\Models\PlatformPlan;
use App\Models\Product;
use App\Models\Store;
use App\Models\SupplierCredit;
use App\Models\Tenant;
use App\Models\User;
use App\Support\ApprovalService;
use App\Support\BillingCalendar;
use App\Support\CashDrawerLedger;
use App\Support\CheckoutService;
use App\Support\DrawerReconciliation;
use App\Support\DrawerSummary;
use App\Support\Money;
use App\Support\PasswordPolicy;
use App\Support\PeriodLedger;
use App\Support\PlanEntitlements;
use App\Support\PlatformBillingService;
use App\Support\StoreTime;
use App\Support\SubscriptionAccess;
use App\Support\SupplierCredits;
use Closure;
use Illuminate\Contracts\Http\Kernel;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Database\Events\TransactionBeginning;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\DatabaseTruncation;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Concurrency;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Illuminate\Validation\ValidationException;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Tests\TestCase;

#[Group('mysql-concurrency')]
class MysqlConcurrentCheckoutTest extends TestCase
{
    use DatabaseTruncation;

    private const OWNER_SETTLEMENT = '/api/v1/staff/settlements';

    protected function beforeTruncatingDatabase(): void
    {
        // A skipped race must not flag a temporary SQLite connection as migrated.
        if (config('database.default') !== 'mysql') {
            $this->markTestSkipped('MySQL-only concurrency test.');
        }
    }

    #[TestWith(['expenses'])]
    #[TestWith(['cash-sessions'])]
    #[TestWith(['opening-balance'])]
    public function test_first_post_uses_the_settings_committed_after_authentication(string $operation): void
    {
        [$main, $user] = $this->fixture();
        $branch = Store::create(['tenant_id' => $main->tenant_id, 'name' => 'Fresh', 'currency' => 'ILS']);
        $user->stores()->attach($branch->id, ['role' => 'owner']);
        $token = $user->createToken('owner', ['pos.sell', 'expenses.write', 'settings.manage', 'store:'.$branch->id])->plainTextToken;
        $url = '/api/v1/store/settings';
        $settings = $this->withToken($token)->getJson($url)->assertOk()->json('data');
        $settings['currency']['code'] = 'USD';
        $settings['localization']['timezone'] = 'UTC';
        $settings['cashControl']['blindClose'] = true;
        $save = $this->branchPost($url, $token, 'change', compact('settings'), 'PATCH');
        $path = '/api/v1/'.$operation;
        if ($operation === 'opening-balance') {
            $customer = $branch->customers()->create(['name' => 'Buyer', 'active' => true]);
            $path = "/api/v1/customers/{$customer->id}/opening-balance";
            // Already tomorrow in Hebron, still today in UTC.
            $this->travelTo(now('UTC')->setTime(22, 30));
            $body = ['amount' => 5, 'note' => 'Account', 'effectiveDate' => now('UTC')->addDay()->toDateString()];
        } else {
            $body = $operation === 'expenses' ? ['category' => 'Taxi', 'amount' => 5, 'paymentMethod' => 'other'] : ['openingFloat' => 5];
        }
        $post = fn () => $this->postJson($path, $body, ['Idempotency-Key' => 'first']);
        $response = $this->postAfterConcurrentCommit($post, $save, fn () => $branch->expenses()->count(), 200);
        if ($operation === 'opening-balance') {
            $response->assertUnprocessable()->assertJsonValidationErrors('effectiveDate', 'error.fields');
            $this->assertDatabaseCount('customer_debt_movements', 0);
            $this->travelBack();

            return;
        }
        $response->assertCreated();
        $post()->assertOk()->assertJsonPath('data.id', $response->json('data.id'));
        if ($operation === 'cash-sessions') {
            $response->assertJsonPath('data.openingFloat', null);
            $this->assertDatabaseHas('cash_drawer_events', ['store_id' => $branch->id, 'type' => 'opening_float', 'currency' => 'USD']);
        } else {
            $this->assertSame('USD', $branch->expenses()->sole()->currency);
        }
        $this->getJson($url.'?editor=1')->assertOk()->assertJsonPath('data.currencyLocked', true)->assertJsonPath('data.timezoneLocked', true);
    }

    public function test_settings_cannot_relabel_an_expense_committed_after_the_request_snapshot(): void
    {
        [$main, $user] = $this->fixture();
        $branch = Store::create(['tenant_id' => $main->tenant_id, 'name' => 'Fresh', 'currency' => 'ILS']);
        $user->stores()->attach($branch->id, ['role' => 'owner']);
        $token = $user->createToken('owner', ['expenses.write', 'settings.manage', 'store:'.$branch->id])->plainTextToken;
        $url = '/api/v1/store/settings?editor=1';
        $form = $this->withToken($token)->getJson($url)->assertOk()->json('data');
        $form['settings']['localization']['timezone'] = 'UTC';
        $expense = $this->branchPost('/api/v1/expenses', $token, 'first', [
            'category' => 'Taxi', 'amount' => 5, 'paymentMethod' => 'other',
        ]);
        $this->postAfterConcurrentCommit(
            fn () => $this->patchJson($url, $form), $expense, fn () => $branch->expenses()->count(),
        )->assertUnprocessable()->assertJsonValidationErrors('settings.localization.timezone', 'error.fields');
        $this->assertSame('ILS', $branch->expenses()->sole()->currency);
        $this->getJson($url)->assertOk()->assertJsonPath('data.settings.localization.timezone', 'Asia/Hebron');
    }

    #[TestWith([true])]
    #[TestWith([false])]
    public function test_dispatch_and_destination_currency_change_cannot_both_commit_from_an_older_snapshot(bool $dispatchFirst): void
    {
        [$source, $user, , $product] = $this->fixture();
        $destination = Store::create(['tenant_id' => $source->tenant_id, 'name' => 'New', 'currency' => 'ILS']);
        $user->stores()->attach($destination->id, ['role' => 'owner']);
        $product->update(['sku' => '007']);
        $product->replicate()->fill(['store_id' => $destination->id, 'category_id' => null])->save();
        $owner = $user->createToken('owner', ['settings.manage', 'store:'.$destination->id])->plainTextToken;
        $url = '/api/v1/store/settings';
        $settings = $this->withToken($owner)->getJson($url)->assertOk()->json('data');
        $settings['currency']['code'] = 'USD';
        $save = $this->branchPost($url, $owner, 'change', compact('settings'), 'PATCH');
        Auth::forgetGuards();
        $sender = $user->createToken('sender', ['inventory.adjust', 'store:'.$source->id])->plainTextToken;
        $id = $this->withToken($sender)->postJson('/api/v1/inventory-transfers', [
            'destinationStoreId' => $destination->id, 'items' => [['productId' => $product->id, 'quantity' => 1]],
        ], ['Idempotency-Key' => 'draft'])->assertCreated()->json('data.id');
        $path = "/api/v1/inventory-transfers/$id/send";
        $send = $this->branchPost($path, $sender, 'dispatch', []);
        Auth::forgetGuards();
        $this->postAfterConcurrentCommit(
            fn () => $dispatchFirst ? $this->withToken($owner)->patchJson($url, ['settings' => $settings]) : $this->withToken($sender)->postJson($path),
            $dispatchFirst ? $send : $save, fn () => $destination->inboundInventoryTransfers()->whereNotNull('sent_at')->count(), 200,
        )->assertUnprocessable()->assertJsonValidationErrors($dispatchFirst ? 'settings.currency.code' : 'destinationStoreId', 'error.fields');
        $this->assertDatabaseCount('stock_movements', $dispatchFirst ? 1 : 0);
        $this->assertDatabaseHas('inventory_transfers', ['id' => $id, 'status' => $dispatchFirst ? 'sent' : 'draft']);
        $this->assertSame($dispatchFirst ? 'ILS' : 'USD', $destination->fresh()->currency);
    }

    public function test_concurrent_duplicate_checkout_commits_once(): void
    {
        [$store, $user, $session, $product] = $this->fixture();
        $input = [
            'cashSessionId' => $session->id,
            'items' => [['productId' => $product->id, 'quantity' => 1, 'modifiers' => []]],
            'discount' => 0,
            'payments' => [['method' => 'card', 'terminalConfirmed' => true, 'amount' => 10]],
        ];
        $task = fn (): string => app(CheckoutService::class)->complete(
            Store::findOrFail($store->id), User::findOrFail($user->id), $input, 'concurrent-sale-1',
        )[0]->id;

        $ids = Concurrency::driver('process')->run([$task, $task]);

        $this->assertSame($ids[0], $ids[1]);
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('payments', 1);
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 1]);
        $this->assertDatabaseHas('stock_movements', ['product_id' => $product->id, 'delta' => -1, 'reason' => 'sale']);
    }

    #[TestWith([true])]
    #[TestWith([false])]
    public function test_recovery_and_delayed_checkout_share_the_store_lock(bool $originalFirst): void
    {
        [$store, $user, $session, $product] = $this->fixture();
        $token = $user->createToken('till', ['pos.sell', 'store:'.$store->id])->plainTextToken;
        $body = [
            'cashSessionId' => $session->id,
            'items' => [['productId' => $product->id, 'quantity' => 1, 'modifiers' => []]],
            'payments' => [['method' => 'cash', 'amount' => 10, 'tenderedAmount' => 10, 'changeAmount' => 0]],
        ];
        $path = '/api/v1/orders';
        $identity = $store->id.'/'.$user->id;
        $this->withToken($token)->withHeader('Idempotency-Key', 'in-flight');
        if ($originalFirst) {
            $this->afterCompetingBranchPost(
                fn () => $this->postJson($path, $body, ['X-Checkout-Recovery' => $identity]),
                $this->branchPost($path, $token, 'in-flight', $body), 201,
            )->assertOk()->assertJsonPath('data.id', $store->orders()->sole()->id);
            $this->assertDatabaseMissing('business_audit_logs', ['action' => 'checkout.rejected']);
            $this->assertDatabaseCount('payments', 1);

            return;
        }

        $product->update(['stock_qty' => 0]);
        $retry = $this->branchPost($path, $token, 'in-flight', $body, recovery: $identity);
        $this->afterCompetingBranchPost(fn () => $this->postJson($path, $body), $retry, 422)
            ->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');
        $product->update(['stock_qty' => 2]);
        $this->assertSame([422, 422], Concurrency::driver('process')->run([$retry, $retry]));
        $this->assertSame(1, BusinessAuditLog::where('action', 'checkout.rejected')->count());
        $this->assertDatabaseCount('orders', 0);
        $this->assertDatabaseCount('payments', 0);
        $this->assertDatabaseCount('stock_movements', 0);
    }

    public function test_two_independent_tills_cannot_sell_the_last_unit(): void
    {
        [$store, $user, $session, $product] = $this->fixture();
        $product->update(['stock_qty' => 1]);
        $input = [
            'cashSessionId' => $session->id,
            'items' => [['productId' => $product->id, 'quantity' => 1, 'modifiers' => []]],
            'payments' => [['method' => 'cash', 'amount' => 10, 'tenderedAmount' => 10, 'changeAmount' => 0]],
        ];
        $task = function () use ($store, $user, $input): string {
            try {
                app(CheckoutService::class)->complete(
                    Store::findOrFail($store->id), User::findOrFail($user->id), $input, (string) Str::ulid(),
                );

                return 'sold';
            } catch (ValidationException) {
                return 'blocked';
            }
        };
        $this->assertEqualsCanonicalizing(['blocked', 'sold'], Concurrency::driver('process')->run([$task, $task]));
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('payments', 1);
        $this->assertDatabaseCount('stock_movements', 1);
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 0]);
    }

    public function test_concurrent_claims_reserve_the_hold_once(): void
    {
        [$store, $user] = $this->fixture();
        $held = HeldOrder::create(['store_id' => $store->id, 'held_by_user_id' => $user->id, 'ticket_label' => 'H-1',
            'payment_method' => 'cash', 'subtotal' => 10, 'total' => 10, 'discount' => 0, 'status' => 'active']);
        $task = function () use ($store, $user, $held): string {
            $actor = User::findOrFail($user->id);
            $actor->withAccessToken($actor->createToken('counter', ['pos.sell'])->accessToken->refresh());
            $request = Request::create('/', 'POST');
            $request->setUserResolver(fn () => $actor);
            $request->headers->set('Idempotency-Key', (string) Str::ulid());
            try {
                app(HeldOrderClaimController::class)->claim($request, Store::findOrFail($store->id), $held->id);

                return 'reserved';
            } catch (ValidationException) {
                return 'blocked';
            }
        };
        $this->assertEqualsCanonicalizing(['blocked', 'reserved'], Concurrency::driver('process')->run([$task, $task]));
        $this->assertDatabaseCount('held_order_claims', 1);
        $this->assertDatabaseCount('orders', 0);
        $this->assertDatabaseCount('payments', 0);
    }

    public function test_two_managers_approving_a_physical_count_apply_one_correction(): void
    {
        [$store, $user, , $product] = $this->fixture();
        $count = $store->stockCounts()->create(['name' => 'Count', 'type' => 'full', 'status' => 'review', 'review_version' => 1]);
        $count->items()->create([
            'product_id' => $product->id, 'product_name' => $product->name, 'unit' => 'piece', 'expected_quantity' => 2,
            'stock_at_count' => 2, 'counted_quantity' => 1, 'variance' => -1, 'counted_at' => now(),
            'counted_version' => 0, 'revision' => 1, 'counted_by_user_id' => $user->id,
        ]);
        $task = function () use ($store, $user, $count): string {
            $actor = User::findOrFail($user->id);
            $actor->withAccessToken($actor->createToken('manager', ['inventory.adjust', 'inventory.read'])->accessToken->refresh());
            $request = Request::create('/', 'POST', ['reviewVersion' => 1]);
            $request->setUserResolver(fn () => $actor);

            return app(StockCountController::class)->approve($request, Store::findOrFail($store->id), $count->id, app(ApprovalService::class))
                ->getData(true)['data']['status'];
        };
        $this->assertSame(['approved', 'approved'], Concurrency::driver('process')->run([$task, $task]));
        $this->assertSame(1.0, $product->refresh()->stock_qty);
        $this->assertSame(1, $product->stock_version);
        $this->assertDatabaseCount('stock_movements', 1);
        $this->assertSame(1, DB::table('business_audit_logs')->where('action', 'stock_count.approved')->count());
    }

    public function test_concurrent_payment_and_supplier_return_share_the_same_outstanding_balance(): void
    {
        [$store,$user,,$product] = $this->fixture();
        $supplier = $store->suppliers()->create(['name' => 'Supplier']);
        $order = $store->purchaseOrders()->create(['supplier_id' => $supplier->id, 'supplier_name' => $supplier->name, 'created_by_user_id' => $user->id, 'status' => 'received', 'order_number' => 'PO-000001']);
        $item = $order->items()->create(['product_id' => $product->id, 'product_name' => $product->name, 'unit' => 'piece', 'ordered_quantity' => 10, 'accepted_quantity' => 10, 'estimated_unit_cost' => 4]);
        $receipt = $order->receipts()->create(['store_id' => $store->id, 'received_by_user_id' => $user->id, 'idempotency_key' => 'seed', 'request_hash' => str_repeat('a', 64), 'received_at' => now()]);
        $receipt->items()->create(['product_id' => $product->id, 'purchase_order_item_id' => $item->id, 'accepted_quantity' => 10, 'unit_cost' => 4, 'net_amount' => 40]);
        $bill = $store->supplierBills()->create(['supplier_id' => $supplier->id, 'supplier_name' => $supplier->name, 'purchase_order_id' => $order->id, 'purchase_receipt_id' => $receipt->id, 'total_amount' => 40, 'paid_amount' => 0, 'remaining_amount' => 40, 'status' => 'unpaid']);
        $pay = function () use ($store, $user, $bill): int {
            $actor = User::findOrFail($user->id);
            $actor->withAccessToken($actor->createToken('payout', ['bills.pay'])->accessToken->refresh());
            $request = Request::create('/', 'POST', ['amount' => 15, 'method' => 'transfer']);
            $request->setUserResolver(fn () => $actor);
            $request->headers->set('Idempotency-Key', 'pay');

            return app(SupplierBillController::class)->pay($request, Store::findOrFail($store->id), $bill->id)->getStatusCode();
        };
        $return = function (int $due) use ($store, $user, $order, $item): int {
            $actor = User::findOrFail($user->id);
            $actor->withAccessToken($actor->createToken('stock', ['inventory.adjust', 'bills.pay'])->accessToken->refresh());
            $request = Request::create('/', 'POST', [
                'reason' => 'Quality', 'items' => [['itemId' => $item->id, 'quantity' => 2]],
                'expectedAmount' => 8, 'expectedRemainingAmount' => $due,
            ]);
            $request->setUserResolver(fn () => $actor);
            $request->headers->set('Idempotency-Key', 'return');

            try {
                return app(PurchaseOrderController::class)->createReturn($request, Store::findOrFail($store->id), $order->id)->getStatusCode();
            } catch (ValidationException $e) {
                if (! isset($e->errors()['expectedRemainingAmount'])) {
                    throw $e;
                }

                return 422;
            }
        };
        $initial = static fn () => $return(40);
        $codes = Concurrency::driver('process')->run([$pay, $initial, $initial]);
        sort($codes);
        if ($codes === [201, 422, 422]) {
            // The transfer committed first. Neither copy may silently accept the lower due.
            $this->assertSame(25.0, $bill->refresh()->remaining_amount);
            $this->assertDatabaseCount('stock_movements', 0);
            $this->assertDatabaseCount('supplier_credits', 0);
            $reviewed = static fn () => $return(25);
            $this->assertEqualsCanonicalizing([200, 201], Concurrency::driver('process')->run([$reviewed, $reviewed]));
        } else {
            $this->assertSame([200, 201, 201], $codes);
        }
        $this->assertSame(17.0, $bill->refresh()->remaining_amount);
        $this->assertSame(15.0, $bill->paid_amount);
        $this->assertSame(8.0, $bill->credited_amount);
        $this->assertSame(0.0, $product->refresh()->stock_qty);
        $this->assertDatabaseCount('stock_movements', 1);
        $this->assertDatabaseCount('supplier_credits', 1);
    }

    public function test_two_clerks_cannot_register_the_same_barcode_twice(): void
    {
        [$store, $first] = $this->fixture();
        $second = User::create(['tenant_id' => $store->tenant_id, 'name' => 'Second', 'username' => 'second',
            'password' => Str::random(24), 'active' => true]);
        $second->stores()->attach($store->id, ['role' => 'owner']);
        $create = function (User $user, string $barcode) use ($store): Closure {
            $token = $user->createToken('catalog', ['catalog.write', 'store:'.$store->id])->plainTextToken;

            return $this->branchPost('/api/v1/products', $token, 'registration-'.$user->id, [
                'name' => 'Water', 'price' => 3.50, 'unit' => 'piece', 'barcode' => $barcode,
                'active' => true, 'trackStock' => true, 'stockQty' => 0,
            ]);
        };
        $responses = Concurrency::driver('process')->run([$create($first, '٠٠١٢٠٤'), $create($second, '001204')]);
        $this->assertEqualsCanonicalizing([201, 422], $responses);
        $water = $store->products()->where('barcode', '001204')->sole();
        $this->assertEquals(0, $water->stock_qty);
        $this->assertNull($water->cost);
        $this->assertDatabaseCount('stock_movements', 0);
    }

    public function test_product_edit_rechecks_the_exact_cost_after_a_concurrent_delivery(): void
    {
        [$store, $user, , $product] = $this->fixture();
        $abilities = ['inventory.adjust', 'bills.pay', 'store:'.$store->id];
        $this->withToken($user->createToken('editor', [...$abilities, 'catalog.write'])->plainTextToken);
        $receiver = $user->createToken('receiver', $abilities)->plainTextToken;
        $supplier = $store->suppliers()->create(['name' => 'Supplier']);
        $order = $this->postJson('/api/v1/purchase-orders', [
            'supplierId' => $supplier->id, 'items' => [['productId' => $product->id, 'quantity' => 12, 'unitCost' => 1]],
        ], ['Idempotency-Key' => 'draft'])->assertCreated()->json('data');
        $path = "/api/v1/purchase-orders/{$order['id']}";
        $this->postJson("$path/send", ['expectedRevision' => 1])->assertOk();
        $line = ['itemId' => $order['items'][0]['id'], 'unitCost' => 1, 'damagedQuantity' => 0, 'rejectedQuantity' => 0, 'backorderedQuantity' => 0];
        $this->postJson("$path/receipts", [
            'expectedRevision' => 2, 'discountAmount' => 2, 'items' => [['acceptedQuantity' => 3] + $line],
        ], ['Idempotency-Key' => 'first'])->assertCreated();
        $this->assertDatabaseHas('products', ['id' => $product->id, 'cost' => 0.33, 'cost_basis_cents' => 100, 'cost_basis_units' => 3000]);

        $receive = $this->branchPost("$path/receipts", $receiver, 'second', [
            'expectedRevision' => 3, 'discountAmount' => 5.99, 'items' => [['acceptedQuantity' => 9, 'supplierCostEntered' => true] + $line],
        ]);
        $url = "/api/v1/products/{$product->id}";
        $edit = ['price' => 9, 'cost' => 2.50];
        $this->postAfterConcurrentCommit(
            fn () => $this->patchJson($url, $edit + ['expectedCost' => ['amountCents' => 100, 'quantityUnits' => 3000]]),
            $receive, fn () => $store->products()->where('cost_basis_cents', 301)->count()
        )->assertUnprocessable()->assertJsonValidationErrors('expectedCost', 'error.fields');
        $this->assertDatabaseHas('products', ['id' => $product->id, 'price' => 10, 'stock_qty' => 14,
            'cost' => 0.33, 'cost_basis_cents' => 301, 'cost_basis_units' => 9000]);
        $this->patchJson($url, $edit + ['expectedCost' => ['amountCents' => 301, 'quantityUnits' => 9000]])
            ->assertOk()->assertJsonPath('data.cost', 2.5)->assertJsonPath('data.price', 9)->assertJsonMissingPath('data.costBasis');
        $this->assertDatabaseCount('stock_movements', 2);
    }

    #[TestWith([true], 'detail')]
    #[TestWith([false], 'full list')]
    public function test_purchase_order_reads_one_snapshot_during_receiving(bool $detail): void
    {
        [$product, $writer, $order, $receipt] = $this->sentPurchaseFixture();
        $base = '/api/v1/purchase-orders';
        $path = "$base/{$order['id']}";
        $read = $detail ? $path : $base;
        $row = $detail ? 'data' : 'data.0';
        $receive = $this->branchPost("$path/receipts", $writer, 'receive', $receipt);

        $before = $this->getDuringCommit($read, 'select * from `purchase_orders`', $receive);
        $this->assertSame(12.0, $product->refresh()->stock_qty);
        $this->assertDatabaseCount('stock_movements', 1);
        $after = $this->getJson($read)->assertOk();
        foreach ([$before, $after] as $response) {
            $response->assertJsonPath("$row.id", $order['id'])->assertJsonPath("$row.items.0.id", $order['items'][0]['id'])
                ->assertJsonPath("$row.items.0.orderedQuantity", 10)->assertJsonPath("$row.items.0.returnedQuantity", 0)
                ->assertJsonCount(0, "$row.returns");
        }
        $after->assertJsonPath("$row.revision", 3)->assertJsonPath("$row.status", 'received')
            ->assertJsonPath("$row.items.0.acceptedQuantity", 10)->assertJsonCount(1, "$row.receipts")
            ->assertJsonPath("$row.receipts.0.items.0.itemId", $order['items'][0]['id'])
            ->assertJsonPath("$row.receipts.0.items.0.acceptedQuantity", 10)->assertJsonPath("$row.receipts.0.items.0.returnableQuantity", 10)
            ->assertJsonPath("$row.receipts.0.netAmount", 40)->assertJsonPath("$row.receipts.0.bill.totalAmount", 40)
            ->assertJsonPath("$row.receipts.0.bill.remainingAmount", 40)->assertJsonPath("$row.receipts.0.bill.creditedAmount", 0);
        $before->assertJsonPath("$row.revision", 2)->assertJsonPath("$row.status", 'sent')
            ->assertJsonPath("$row.items.0.acceptedQuantity", 0)->assertJsonCount(0, "$row.receipts");
    }

    #[TestWith([true], 'detail')]
    #[TestWith([false], 'full list')]
    public function test_purchase_order_reads_one_snapshot_during_a_billed_return(bool $detail): void
    {
        [$product, $writer, $order, $receipt] = $this->sentPurchaseFixture();
        $base = '/api/v1/purchase-orders';
        $path = "$base/{$order['id']}";
        $read = $detail ? $path : $base;
        $row = $detail ? 'data' : 'data.0';
        $source = $this->postJson("$path/receipts", $receipt, ['Idempotency-Key' => 'receive'])
            ->assertCreated()->assertJsonPath('data.revision', 3)->assertJsonPath('data.receipts.0.bill.remainingAmount', 40)
            ->json('data.receipts.0');
        $this->assertSame(12.0, $product->refresh()->stock_qty);
        $line = $order['items'][0]['id'];
        $receiptLine = $source['items'][0]['id'];
        $return = $this->branchPost("$path/returns", $writer, 'return', [
            'reason' => 'Quality', 'expectedRevision' => 3, 'expectedAmount' => 8, 'expectedRemainingAmount' => 40,
            'items' => [['itemId' => $line, 'receiptItemId' => $receiptLine, 'quantity' => 2]],
        ]);

        $before = $this->getDuringCommit($read, 'select * from `purchase_orders`', $return);
        $this->assertSame(10.0, $product->refresh()->stock_qty);
        $this->assertDatabaseCount('stock_movements', 2);
        $this->assertDatabaseCount('supplier_credits', 1);
        $this->assertDatabaseCount('supplier_credit_applications', 1);
        $after = $this->getJson($read)->assertOk();
        foreach ([$before, $after] as $response) {
            $response->assertJsonPath("$row.id", $order['id'])->assertJsonPath("$row.status", 'received')
                ->assertJsonPath("$row.items.0.id", $line)->assertJsonPath("$row.items.0.acceptedQuantity", 10)
                ->assertJsonCount(1, "$row.receipts")->assertJsonPath("$row.receipts.0.items.0.id", $receiptLine)
                ->assertJsonPath("$row.receipts.0.bill.id", $source['bill']['id'])->assertJsonPath("$row.receipts.0.bill.totalAmount", 40)
                ->assertJsonPath("$row.receipts.0.bill.paidAmount", 0);
        }
        $after->assertJsonPath("$row.revision", 4)->assertJsonPath("$row.items.0.returnedQuantity", 2)
            ->assertJsonPath("$row.receipts.0.items.0.returnableQuantity", 8)->assertJsonCount(1, "$row.returns")
            ->assertJsonPath("$row.returns.0.items.0.receiptItemId", $receiptLine)->assertJsonPath("$row.returns.0.items.0.quantity", 2)
            ->assertJsonPath("$row.returns.0.items.0.amount", 8)->assertJsonPath("$row.returns.0.creditAmount", 8)
            ->assertJsonPath("$row.receipts.0.bill.creditedAmount", 8)->assertJsonPath("$row.receipts.0.bill.remainingAmount", 32);
        $before->assertJsonPath("$row.revision", 3)->assertJsonPath("$row.items.0.returnedQuantity", 0)
            ->assertJsonPath("$row.receipts.0.items.0.returnableQuantity", 10)->assertJsonCount(0, "$row.returns")
            ->assertJsonPath("$row.receipts.0.bill.creditedAmount", 0)->assertJsonPath("$row.receipts.0.bill.remainingAmount", 40);
    }

    public function test_customer_balances_read_one_snapshot_during_an_opening(): void
    {
        [$store, $user] = $this->fixture();
        $customer = $store->customers()->create(['name' => 'Shopper', 'payment_terms_days' => 0]);
        $this->withToken($user->createToken('reader', ['reports.read', 'store:'.$store->id])->plainTextToken);
        $writer = $user->createToken('writer', ['expenses.write', 'store:'.$store->id])->plainTextToken;
        $opening = $this->branchPost("/api/v1/customers/{$customer->id}/opening-balance", $writer, 'carry', [
            'amount' => 20, 'effectiveDate' => now(StoreTime::timezone($store))->subDay()->toDateString(), 'note' => 'Carry',
        ]);

        $path = '/api/v1/customers/balances';
        $this->getDuringCommit($path, 'AS debtors', $opening)
            ->assertJsonPath('data.debt', 0)->assertJsonPath('data.debtors', 0)->assertJsonPath('data.overdue', 0);
        $this->getJson($path)->assertOk()
            ->assertJsonPath('data.debt', 20)->assertJsonPath('data.debtors', 1)->assertJsonPath('data.overdue', 20);
    }

    public function test_customer_balances_keep_one_snapshot_and_cutoff_across_aging_chunks(): void
    {
        [$store, $user] = $this->fixture();
        $this->withToken($user->createToken('reader', ['reports.read', 'store:'.$store->id])->plainTextToken);
        $writer = $user->createToken('writer', ['pos.sell', 'store:'.$store->id])->plainTextToken;
        $now = now()->startOfSecond();
        $this->travelTo($now);
        $paidOff = sprintf('%026d', 252);
        $customers = $charges = [];
        // The second chunk contains a charge about to fall due and the debtor being paid off.
        foreach (range(1, 252) as $i) {
            $id = sprintf('%026d', $i);
            $amount = $id === $paidOff ? 20 : 1;
            $customers[] = ['id' => $id, 'store_id' => $store->id, 'name' => "Customer $i", 'total_debt' => $amount];
            $charges[] = [
                'id' => (string) Str::ulid(), 'store_id' => $store->id, 'customer_id' => $id, 'type' => 'charge',
                'amount' => $amount, 'balance_after' => $amount, 'created_at' => $now->copy()->subDays(2),
                'due_at' => $i === 251 ? $now->copy()->addHour() : $now->copy()->subDay(),
            ];
        }
        DB::table('customers')->insert($customers);
        DB::table('customer_debt_movements')->insert($charges);
        $payment = $this->branchPost("/api/v1/customers/$paidOff/payments", $writer, 'paid', ['amount' => 20, 'method' => 'transfer']);

        $chunks = 0;
        DB::listen(function ($event) use (&$chunks, $now): void {
            if (str_contains($event->sql, 'from `customer_debt_movements`') && ++$chunks === 1) {
                $this->travelTo($now->copy()->addHours(2));
            }
        });
        $path = '/api/v1/customers/balances';
        $this->getDuringCommit($path, 'from `customer_debt_movements`', $payment)
            ->assertJsonPath('data.debt', 271)->assertJsonPath('data.debtors', 252)->assertJsonPath('data.overdue', 270);
        $this->assertSame(2, $chunks);
        $this->getJson($path)->assertOk()
            ->assertJsonPath('data.debt', 251)->assertJsonPath('data.debtors', 251)->assertJsonPath('data.overdue', 251);
        $this->assertSame(4, $chunks);
    }

    #[TestWith(['', 'data.0'], 'full list')]
    #[TestWith(['?page=1', 'data.rows.0'], 'cursor page')]
    #[TestWith([null, 'data.customer'], 'statement')]
    public function test_customer_debt_and_aging_read_one_snapshot_during_collection(?string $query, string $row): void
    {
        [$store, $user] = $this->fixture();
        $customer = $store->customers()->create(['name' => 'Shopper', 'total_debt' => 20]);
        $this->travelTo(now()->subDays(2), fn () => $customer->debtMovements()->create([
            'store_id' => $store->id, 'type' => 'charge', 'amount' => 20, 'balance_after' => 20, 'due_at' => now()->addDay(),
        ]));
        $this->withToken($user->createToken('reader', ['reports.read', 'store:'.$store->id])->plainTextToken);
        $writer = $user->createToken('writer', ['pos.sell', 'store:'.$store->id])->plainTextToken;
        $account = "/api/v1/customers/{$customer->id}";
        $payment = $this->branchPost("$account/payments", $writer, 'paid', ['amount' => 15, 'method' => 'transfer']);
        $path = $query === null ? $account : '/api/v1/customers'.$query;

        $before = $this->getDuringCommit($path, 'select * from `customers`', $payment)
            ->assertJsonPath("$row.totalDebt", 20)->assertJsonPath("$row.aging.overdue", 20);
        $after = $this->getJson($path)->assertOk()
            ->assertJsonPath("$row.totalDebt", 5)->assertJsonPath("$row.aging.overdue", 5);
        if ($query === null) {
            $before->assertJsonCount(1, 'data.movements')->assertJsonPath('data.movements.0.balanceAfter', 20);
            $after->assertJsonCount(2, 'data.movements')->assertJsonPath('data.movements.0.balanceAfter', 5);
        }
    }

    public function test_supplier_bill_list_reads_one_snapshot_during_payment(): void
    {
        [$store, $user] = $this->fixture();
        $this->withToken($user->createToken('reader', ['bills.pay', 'store:'.$store->id])->plainTextToken);
        $writer = $user->createToken('writer', ['bills.pay', 'store:'.$store->id])->plainTextToken;
        $supplier = $store->suppliers()->create(['name' => 'Supplier']);
        $bill = $store->supplierBills()->create([
            'supplier_id' => $supplier->id, 'supplier_name' => $supplier->name,
            'total_amount' => 40, 'paid_amount' => 0, 'remaining_amount' => 40, 'status' => 'unpaid',
        ]);
        $path = '/api/v1/supplier-bills';
        $payment = $this->branchPost("$path/{$bill->id}/payments", $writer, 'payment', [
            'amount' => 15, 'method' => 'transfer', 'expectedRemainingAmount' => 40,
        ]);

        $before = $this->getDuringCommit($path, 'from `supplier_bills`', $payment);
        $after = $this->getJson($path)->assertOk();
        foreach ([$before, $after] as $response) {
            $row = $response->assertJsonCount(1, 'data')->json('data.0');
            $this->assertSame(Money::cents($row['paidAmount']), collect($row['payments'])->sum(fn ($p) => Money::cents($p['amount'])));
        }
        $before->assertJsonPath('data.0.status', 'unpaid')->assertJsonPath('data.0.remainingAmount', 40)
            ->assertJsonPath('data.0.paidAmount', 0)->assertJsonCount(0, 'data.0.payments');
        $after->assertJsonPath('data.0.status', 'partial')->assertJsonPath('data.0.remainingAmount', 25)
            ->assertJsonPath('data.0.paidAmount', 15)->assertJsonCount(1, 'data.0.payments')->assertJsonPath('data.0.payments.0.amount', 15);
    }

    public function test_supplier_bill_list_reviews_the_same_snapshot_during_drawer_close(): void
    {
        [$store, $user, $session] = $this->fixture();
        $this->freezeTime();
        $this->withToken($user->createToken('reader', ['bills.pay', 'pos.sell', 'store:'.$store->id])->plainTextToken);
        $writer = $user->createToken('writer', ['pos.sell', 'store:'.$store->id])->plainTextToken;
        $supplier = $store->suppliers()->create(['name' => 'Supplier']);
        $bill = $store->supplierBills()->create([
            'supplier_id' => $supplier->id, 'supplier_name' => $supplier->name,
            'total_amount' => 40, 'paid_amount' => 0, 'remaining_amount' => 40, 'status' => 'unpaid',
        ]);
        $path = '/api/v1/supplier-bills';
        $this->postJson("$path/{$bill->id}/payments", ['amount' => 15, 'method' => 'transfer'], ['Idempotency-Key' => 'paid'])
            ->assertCreated()->assertJsonPath('data.payments.0.canReverse', true);
        $close = $this->branchPost("/api/v1/cash-sessions/{$session->id}/close", $writer, 'close', [
            'review' => $this->drawerReview($session->id), 'closingAmount' => 0,
        ]);

        $filtered = "$path?supplierId={$supplier->id}";
        $this->getDuringCommit($filtered, 'from `supplier_bill_payments`', $close, 200)
            ->assertJsonPath('data.0.payments.0.canReverse', true);
        $this->getJson($filtered)->assertOk()->assertJsonPath('data.0.payments.0.canReverse', false);
    }

    public function test_supplier_totals_read_one_snapshot_during_credit_application(): void
    {
        [$store,$user] = $this->fixture();
        $supplier = $store->suppliers()->create(['name' => 'Supplier']);
        $bill = $store->supplierBills()->create(['supplier_id' => $supplier->id, 'supplier_name' => $supplier->name, 'total_amount' => 40, 'paid_amount' => 0, 'remaining_amount' => 40, 'status' => 'unpaid']);
        $order = $store->purchaseOrders()->create(['supplier_id' => $supplier->id, 'supplier_name' => $supplier->name, 'created_by_user_id' => $user->id, 'status' => 'received', 'order_number' => 'PO-000001']);
        $return = $order->returns()->create(['store_id' => $store->id, 'created_by_user_id' => $user->id, 'idempotency_key' => 'ret', 'request_hash' => str_repeat('a', 64), 'reason' => 'test', 'returned_at' => now()]);
        $credit = SupplierCredit::create(['store_id' => $store->id, 'supplier_id' => $supplier->id, 'source_bill_id' => $bill->id, 'supplier_return_id' => $return->id, 'amount' => 5, 'currency' => 'ILS']);
        $task = function () use ($store, $bill, $credit, $user): bool {
            DB::transaction(function () use ($store, $bill, $credit, $user) {
                $locked = Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
                $target = $locked->supplierBills()->whereKey($bill->id)->lockForUpdate()->firstOrFail();
                SupplierCredits::apply($locked, $credit, $target, 500, $user);
            });

            return true;
        };
        $user->withAccessToken($user->createToken('accounts', ['bills.pay'])->accessToken->refresh());
        $request = Request::create('/');
        $request->setUserResolver(fn () => $user);
        $posted = false;
        DB::listen(function ($event) use (&$posted, $task) {
            if (! $posted && str_contains($event->sql, 'AS outstanding')) {
                $posted = true;
                Concurrency::driver('process')->run([$task]);
            }
        });
        $read = fn () => app(SupplierBillController::class)->totals($request, $store)->getData(true)['data'];
        $before = $read();
        $this->assertTrue($posted);
        $this->assertSame([40, 5], [$before['outstanding'], $before['availableCredit']]);
        $after = $read();
        $this->assertSame([35, 0], [$after['outstanding'], $after['availableCredit']]);
    }

    public function test_discrepancy_and_receipt_cannot_both_take_the_last_units_in_transit(): void
    {
        [$source, $destination, $user, , $to, $transfer, $item] = $this->sentTransferFixture(2);
        $task = function (bool $inbound) use ($source, $destination, $user, $transfer, $item): int {
            $actor = User::findOrFail($user->id);
            $actor->withAccessToken($actor->createToken('stock', ['inventory.adjust'])->accessToken->refresh());
            $line = ['itemId' => $item->id, 'quantity' => 2];
            $payload = $inbound ? ['items' => [$line]] : ['action' => 'missing', 'reason' => 'Lost during transport'] + $line;
            $request = Request::create('/', 'POST', ['expectedRevision' => 2] + $payload);
            $request->setUserResolver(fn () => $actor);
            $request->headers->set('Idempotency-Key', $inbound ? 'receive' : 'loss');
            $control = app(InventoryTransferController::class);
            try {
                return ($inbound ? $control->receive($request, $destination, $transfer->id) : $control->resolve($request, $source, $transfer->id))->getStatusCode();
            } catch (HttpException $e) {
                return $e->getStatusCode();
            }
        };
        $inbound = fn (): int => $task(true);
        $outbound = fn (): int => $task(false);
        $codes = Concurrency::driver('process')->run([$inbound, $outbound]);
        sort($codes);
        $this->assertSame([201, 409], $codes);
        $this->assertSame(1, $transfer->receipts()->count() + $transfer->resolutions()->count());
        $this->assertEquals(2, $to->refresh()->stock_qty + $transfer->resolutions()->sum('quantity'));
    }

    public function test_drawer_reads_a_single_snapshot_while_a_cashier_commits(): void
    {
        [$store, $user, $session, $product] = $this->fixture();
        $input = [
            'cashSessionId' => $session->id,
            'items' => [['productId' => $product->id, 'quantity' => 1, 'modifiers' => []]],
            'payments' => [['method' => 'cash', 'amount' => 10, 'tenderedAmount' => 10, 'changeAmount' => 0]],
        ];
        $task = fn (): string => app(CheckoutService::class)->complete(
            Store::findOrFail($store->id), User::findOrFail($user->id), $input, 'sale-mid-report',
        )[0]->id;
        $posted = false;
        DB::listen(function ($event) use (&$posted, $task): void {
            if (! $posted && str_contains($event->sql, 'AS documents')) {
                $posted = true;
                Concurrency::driver('process')->run([$task]);
            }
        });
        $store = $user->stores()->findOrFail($store->id);
        $read = fn () => app(CashSessionController::class)->stats(Request::create('/'), $store, $session->id)->getData(true)['data'];
        $before = $read();
        $this->assertTrue($posted);
        $this->assertSame([0, 0, 0], [$before['orders'], $before['cashSales'], $before['expectedCash']]);
        $after = $read();
        $this->assertSame([1, 10, 10], [$after['orders'], $after['cashSales'], $after['expectedCash']]);
    }

    /** @return array{Store, User, CashSession, Product} */
    public function test_two_owners_demoting_themselves_cannot_remove_the_last_active_owner(): void
    {
        [$store, $owner] = $this->fixture();
        $second = User::create(['tenant_id' => $store->tenant_id, 'name' => 'Second', 'username' => 'second',
            'password' => 'password123', 'active' => true]);
        $second->stores()->attach($store->id, ['role' => 'owner']);
        $task = function (string $id) use ($store): int {
            $actor = User::findOrFail($id);
            $actor->withAccessToken($actor->createToken('staff', ['users.manage', 'store:'.$store->id])->accessToken->refresh());
            $request = Request::create('/api/v1/users/'.$id, 'PATCH', ['role' => 'manager', 'reason' => 'Hand over management']);
            $request->setUserResolver(fn () => $actor);
            $request->attributes->set('store', $store);
            $request->headers->set('Idempotency-Key', 'demote-'.$id);
            try {
                return app(UserController::class)
                    ->update($request, $id, app(PasswordPolicy::class))->getStatusCode();
            } catch (HttpResponseException $e) {
                return $e->getResponse()->getStatusCode();
            } catch (HttpException $e) {
                return $e->getStatusCode();
            }
        };
        $a = fn (): int => $task($owner->id);
        $b = fn (): int => $task($second->id);
        $codes = Concurrency::driver('process')->run([$a, $b]);
        sort($codes);
        $this->assertSame([200, 409], $codes);
        $this->assertSame(1, $store->users()->wherePivot('role', 'owner')->where('users.active', true)->count());
        $this->assertSame(1, BusinessAuditLog::where('action', 'staff.updated')->count());
    }

    public static function waitingReceipts(): array
    {
        return [
            'reject ten then receive six' => [10, false],
            'receive the remaining six' => [6, false],
            'replay six after the return' => [6, true],
        ];
    }

    #[DataProvider('waitingReceipts')]
    public function test_waiting_receiver_reads_the_latest_resolution_even_from_an_older_transaction_snapshot(int $quantity, bool $replay): void
    {
        [$source, $destination, $user, $product, $to, $transfer, $item] = $this->sentTransferFixture();
        $path = "/api/v1/inventory-transfers/{$transfer->id}";
        $this->withToken($user->createToken('receiver', ['inventory.adjust', 'store:'.$destination->id])->plainTextToken);
        $receive = fn (int $quantity) => $this->postJson("$path/receipts", [
            'items' => [['itemId' => $item->id, 'quantity' => $quantity]],
        ], ['Idempotency-Key' => 'box']);

        if ($replay) {
            $receive(6)->assertCreated();
            $transfer->refresh();
        }
        $token = $user->createToken('sender', ['inventory.adjust', 'store:'.$source->id])->plainTextToken;
        $body = ['action' => 'returned', 'reason' => 'Back in stock', 'itemId' => $item->id, 'quantity' => 4, 'expectedRevision' => $transfer->revision];
        $return = $this->branchPost("$path/resolutions", $token, 'return-four', $body);
        $response = $this->postAfterConcurrentCommit(
            fn () => $receive($quantity), $return, fn () => $transfer->resolutions()->count(),
        );
        if ($quantity === 10) {
            $response->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['quantity']]]);
            $this->assertSame(0, $transfer->receipts()->count());
            $this->assertSame(0.0, $item->fresh()->received_quantity);
            $this->assertSame(0.0, $to->fresh()->stock_qty);
            $this->assertDatabaseCount('stock_movements', 1);
            $response = $receive(6);
        }
        $receiptId = $response->assertStatus($replay ? 200 : 201)->assertJsonPath('data.status', 'resolved')
            ->assertJsonPath('data.items.0.returnedQuantity', 4)->assertJsonPath('data.items.0.receivedQuantity', 6)
            ->assertJsonPath('data.items.0.inTransitQuantity', 0)->json('data.receipts.0.id');
        $receive(6)->assertOk()->assertJsonPath('data.receipts.0.id', $receiptId);
        $this->assertSame(200, Concurrency::driver('process')->run([$return])[0]);

        $receive(5)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['idempotencyKey']]]);
        $this->assertSame(1, BusinessAuditLog::where('target_id', $transfer->id)->where('action', 'inventory_transfer.received')->count());
        $resolution = $transfer->resolutions()->sole();
        $receipt = $transfer->receipts()->sole();
        $this->assertSame($receiptId, $receipt->id);
        $this->assertSame(4.0, $resolution->quantity);
        $this->assertSame(6.0, $receipt->items()->sole()->quantity);
        $this->assertSame(6.0, $item->fresh()->received_quantity);
        $this->assertSame(4, $transfer->fresh()->revision);
        $this->assertSame(6.0, $product->fresh()->stock_qty);
        $this->assertSame(6.0, $to->fresh()->stock_qty);
        $this->assertDatabaseCount('stock_movements', 2);
        $this->assertDatabaseHas('stock_movements', [
            'store_id' => $source->id, 'product_id' => $product->id, 'reason' => 'transfer_return', 'delta' => 4,
            'reference_type' => 'inventory_transfer_resolution', 'reference_id' => $resolution->id,
        ]);
        $this->assertDatabaseHas('stock_movements', [
            'store_id' => $destination->id, 'product_id' => $to->id, 'reason' => 'transfer_in', 'delta' => 6,
            'reference_type' => 'inventory_transfer_receipt', 'reference_id' => $receipt->id,
        ]);
    }

    public function test_sender_replaying_a_return_sees_the_receipt_committed_after_its_snapshot(): void
    {
        [$source, $destination, $user, $product, $to, $transfer, $item] = $this->sentTransferFixture();
        $path = "/api/v1/inventory-transfers/{$transfer->id}";
        $this->withToken($user->createToken('sender', ['inventory.adjust', 'store:'.$source->id])->plainTextToken);
        $return = fn () => $this->postJson("$path/resolutions", [
            'action' => 'returned', 'reason' => 'Back in stock', 'itemId' => $item->id, 'quantity' => 4, 'expectedRevision' => 2,
        ], ['Idempotency-Key' => 'return-four']);
        $resolutionId = $return()->assertCreated()->assertJsonPath('data.revision', 3)
            ->assertJsonPath('data.items.0.inTransitQuantity', 6)->assertJsonCount(0, 'data.receipts')
            ->json('data.resolutions.0.id');

        $token = $user->createToken('receiver', ['inventory.adjust', 'store:'.$destination->id])->plainTextToken;
        $body = ['items' => [['itemId' => $item->id, 'quantity' => 6]]];
        $receive = $this->branchPost("$path/receipts", $token, 'box', $body);
        $replay = $this->postAfterConcurrentCommit($return, $receive, fn () => $transfer->receipts()->count());
        $receipt = $transfer->receipts()->sole();
        $replay->assertOk()->assertJsonPath('data.direction', 'outbound')
            ->assertJsonPath('data.revision', 4)->assertJsonPath('data.status', 'resolved')
            ->assertJsonPath('data.items.0.returnedQuantity', 4)->assertJsonPath('data.items.0.receivedQuantity', 6)
            ->assertJsonPath('data.items.0.inTransitQuantity', 0)->assertJsonPath('data.items.0.receivableQuantity', 0)
            ->assertJsonCount(1, 'data.resolutions')->assertJsonPath('data.resolutions.0.id', $resolutionId)
            ->assertJsonCount(1, 'data.receipts')->assertJsonPath('data.receipts.0.id', $receipt->id)
            ->assertJsonCount(1, 'data.receipts.0.items')->assertJsonPath('data.receipts.0.items.0.itemId', $item->id)
            ->assertJsonPath('data.receipts.0.items.0.quantity', 6);

        $this->assertSame($resolutionId, $transfer->resolutions()->sole()->id);
        $this->assertSame(6.0, $receipt->items()->sole()->quantity);
        $this->assertSame(6.0, $product->fresh()->stock_qty);
        $this->assertSame(6.0, $to->fresh()->stock_qty);
        $this->assertDatabaseCount('stock_movements', 2);
    }

    #[TestWith([true], 'detail')]
    #[TestWith([false], 'full list')]
    public function test_transfer_read_keeps_header_and_lines_in_one_snapshot_during_a_return(bool $detail): void
    {
        [$source, $destination, $user, , , $transfer, $item] = $this->sentTransferFixture();
        $base = '/api/v1/inventory-transfers';
        $path = "$base/{$transfer->id}";
        $this->withToken($user->createToken('receiver', ['inventory.adjust', 'store:'.$destination->id])->plainTextToken);
        $sender = $user->createToken('sender', ['inventory.adjust', 'store:'.$source->id])->plainTextToken;
        $return = $this->branchPost("$path/resolutions", $sender, 'return-all', [
            'action' => 'returned', 'reason' => 'Back in stock', 'itemId' => $item->id, 'quantity' => 10, 'expectedRevision' => 2,
        ]);

        $status = null;
        DB::listen(function ($event) use (&$status, $return): void {
            if ($status === null && str_starts_with($event->sql, 'select * from `inventory_transfers`')) {
                $status = 0;
                $status = Concurrency::driver('process')->run([$return])[0];
            }
        });

        $read = fn () => $this->getJson($detail ? $path : $base)->assertOk();
        $row = $detail ? 'data' : 'data.0';
        $before = $read();
        $this->assertSame(201, $status, 'The sender must commit after the header SELECT during the first GET.');
        $before->assertJsonPath("$row.status", 'sent')->assertJsonPath("$row.revision", 2)
            ->assertJsonCount(0, "$row.resolutions")->assertJsonPath("$row.items.0.returnedQuantity", 0)
            ->assertJsonPath("$row.items.0.inTransitQuantity", 10)->assertJsonPath("$row.items.0.receivableQuantity", 10);
        $read()->assertJsonPath("$row.status", 'resolved')->assertJsonPath("$row.revision", 3)
            ->assertJsonCount(1, "$row.resolutions")->assertJsonPath("$row.items.0.returnedQuantity", 10)
            ->assertJsonPath("$row.items.0.inTransitQuantity", 0)->assertJsonPath("$row.items.0.receivableQuantity", 0);
    }

    #[TestWith([false], 'product validation before posting')]
    #[TestWith([true], 'audit after posting the receipt and cash')]
    public function test_lock_timeout_during_return_cannot_commit_a_partial_receipt(bool $atAudit): void
    {
        [$store, $user, $session, $product] = $this->fixture();
        $token = $user->createToken('register', ['pos.sell', 'pos.refund', 'store:'.$store->id])->plainTextToken;
        $sale = $this->withToken($token)->postJson('/api/v1/orders', [
            'cashSessionId' => $session->id, 'items' => [['productId' => $product->id, 'quantity' => 1]],
            'payments' => [['method' => 'cash', 'amount' => 10, 'tenderedAmount' => 10]],
        ], ['Idempotency-Key' => 'sell'])->assertCreated()->json('data');
        $refund = ['originalOrderId' => $sale['id'], 'cashSessionId' => $session->id,
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']],
            'refundMethod' => 'original', 'reasonCode' => 'wrong_item', 'mode' => 'refund'];
        $refund['quoteId'] = $this->postJson('/api/v1/orders/refunds/quote', $refund)->assertOk()->json('data.quoteId');
        $post = fn () => $this->postJson('/api/v1/orders/refunds', $refund, ['Idempotency-Key' => 'return']);

        config(['database.connections.till_lock' => config('database.connections.mysql')]);
        $other = DB::connection('till_lock');
        $timeout = (int) DB::scalar('SELECT @@SESSION.innodb_lock_wait_timeout');
        $writes = [];
        DB::listen(function (QueryExecuted $event) use (&$writes): void {
            // Only successful statements on the posting connection, including any transaction retries.
            if ($event->connectionName === 'mysql' && preg_match('/^(insert into|update) `(\w+)`/i', $event->sql, $match)) {
                $writes[$match[2]][] = strtolower($match[1]);
            }
        });
        try {
            foreach ([DB::connection(), $other] as $connection) {
                $isolation = $connection->selectOne("SHOW SESSION VARIABLES WHERE Variable_name IN ('transaction_isolation', 'tx_isolation')");
                $this->assertSame('REPEATABLE-READ', $isolation?->Value);
            }
            DB::statement('SET SESSION innodb_lock_wait_timeout = 1');
            $other->beginTransaction();
            if ($atAudit) {
                // Under REPEATABLE READ, lock the entire store range, including the gap for its first audit.
                // The ticket lookup is a consistent read. Only the final audit INSERT needs the gap.
                $other->table('business_audit_logs')->where('store_id', $store->id)->lockForUpdate()->get(['id']);
            } else {
                $other->table('products')->where('id', $product->id)->lockForUpdate()->sole();
            }
            $response = $post()->assertServerError();
        } finally {
            $other->rollBack();
            DB::purge('till_lock');
            DB::statement("SET SESSION innodb_lock_wait_timeout = $timeout");
        }

        // Nested transactions can wrap the failing query in a DeadlockException.
        $failure = $response->baseResponse->exception;
        while ($failure && ! $failure instanceof QueryException) {
            $failure = $failure->getPrevious();
        }
        $this->assertInstanceOf(QueryException::class, $failure);
        $this->assertSame(1205, $failure->errorInfo[1], 'Expected an InnoDB lock wait timeout.');
        if ($atAudit) {
            $this->assertStringStartsWith('insert into `business_audit_logs`', $failure->getSql());
            foreach (['orders', 'order_items', 'stock_movements', 'payments', 'cash_drawer_events'] as $table) {
                $this->assertContains('insert into', $writes[$table] ?? [], "Expected a successful $table insert before the timeout.");
            }
            foreach (['store_receipt_sequences', 'products', 'orders'] as $table) {
                $this->assertContains('update', $writes[$table] ?? [], "Expected a successful $table update before the timeout.");
            }
        } else {
            $this->assertStringContainsString('from `products`', $failure->getSql());
            $this->assertStringContainsString('for update', $failure->getSql());
            $this->assertSame([], $writes['orders'] ?? [], 'Stock validation must precede all order writes.');
            $this->assertSame([], $writes['store_receipt_sequences'] ?? []);
        }

        $this->assertSame(0, DB::transactionLevel());
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseHas('orders', ['id' => $sale['id'], 'status' => 'completed', 'refunded_amount' => 0]);
        $this->assertDatabaseHas('store_receipt_sequences', ['store_id' => $store->id, 'next_number' => 2]);
        $this->assertDatabaseCount('order_items', 1);
        $this->assertDatabaseHas('order_items', ['id' => $sale['items'][0]['id'], 'order_id' => $sale['id'], 'quantity' => 1]);
        $this->assertDatabaseCount('payments', 1);
        $this->assertDatabaseHas('payments', ['id' => $sale['payments'][0]['id'], 'order_id' => $sale['id'], 'method' => 'cash', 'amount' => 10]);
        $this->assertDatabaseCount('cash_drawer_events', 1);
        $this->assertDatabaseHas('cash_drawer_events', ['source_id' => $sale['payments'][0]['id'], 'type' => 'sale', 'amount' => 10]);
        $this->assertDatabaseCount('stock_movements', 1);
        $this->assertDatabaseHas('stock_movements', [
            'product_id' => $product->id, 'reason' => 'sale', 'delta' => -1, 'balance_after' => 1,
            'reference_type' => 'order', 'reference_id' => $sale['id'], 'unit_cost_snapshot' => 4,
        ]);
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 1, 'stock_version' => 1]);
        $this->assertDatabaseCount('business_audit_logs', 0);

        $receipt = $post()->assertCreated()->assertJsonPath('data.receiptNumber', 'RF-000002')->json('data');
        $post()->assertOk()->assertJsonPath('data.id', $receipt['id']);
        $this->assertDatabaseCount('orders', 2);
        $this->assertDatabaseHas('orders', ['id' => $sale['id'], 'status' => 'refunded', 'refunded_amount' => 10]);
        $this->assertDatabaseHas('orders', ['id' => $receipt['id'], 'refund_of_order_id' => $sale['id'], 'total' => -10]);
        $this->assertDatabaseHas('store_receipt_sequences', ['store_id' => $store->id, 'next_number' => 3]);
        $this->assertDatabaseCount('order_items', 2);
        $this->assertDatabaseHas('order_items', ['order_id' => $receipt['id'], 'refund_of_order_item_id' => $sale['items'][0]['id'], 'quantity' => -1]);
        $this->assertDatabaseCount('payments', 2);
        $this->assertDatabaseHas('payments', ['id' => $receipt['payments'][0]['id'], 'order_id' => $receipt['id'], 'method' => 'cash', 'amount' => -10]);
        $this->assertDatabaseCount('cash_drawer_events', 2);
        $this->assertDatabaseHas('cash_drawer_events', [
            'cash_session_id' => $session->id, 'type' => 'refund', 'amount' => -10,
            'source_type' => 'payment', 'source_id' => $receipt['payments'][0]['id'],
        ]);
        $this->assertDatabaseCount('stock_movements', 2);
        $this->assertDatabaseHas('stock_movements', [
            'product_id' => $product->id, 'reason' => 'return', 'delta' => 1, 'balance_after' => 2,
            'reference_type' => 'order', 'reference_id' => $receipt['id'], 'unit_cost_snapshot' => 4,
        ]);
        $this->assertDatabaseHas('products', ['id' => $product->id, 'stock_qty' => 2, 'stock_version' => 2]);
        $this->assertDatabaseCount('business_audit_logs', 1);
        $this->assertDatabaseHas('business_audit_logs', ['store_id' => $store->id, 'action' => 'order.refunded', 'target_id' => $receipt['id']]);
    }

    /** Each request enters its own middleware transaction. Let the other till post after
     * the tenant shared lock, before this connection acquires the branch lock.
     */
    #[DataProvider('closingOrder')]
    public function test_cash_collection_and_drawer_close_have_one_consistent_order(bool $collectFirst): void
    {
        [$store,$user,$session] = $this->fixture();
        $customer = $store->customers()->create(['name' => 'Shopper', 'total_debt' => 20, 'active' => true]);
        $token = $user->createToken('desk', ['pos.sell', 'expenses.write', 'store:'.$store->id])->plainTextToken;
        $payment = ['/api/v1/customers/'.$customer->id.'/payments', ['method' => 'cash', 'amount' => 6.05, 'expectedRegisterId' => null, 'cashSessionId' => $session->id]];
        $this->withToken($token);
        $close = ['/api/v1/cash-sessions/'.$session->id.'/close', ['review' => $this->drawerReview($session->id), 'closingAmount' => $collectFirst ? 6.05 : 0]];
        [$first,$second] = $collectFirst ? [$payment, $close] : [$close, $payment];
        $other = function () use ($token, $first) {
            $request = Request::create($first[0], 'POST', $first[1], [], [], [
                'HTTP_AUTHORIZATION' => 'Bearer '.$token, 'HTTP_ACCEPT' => 'application/json', 'HTTP_IDEMPOTENCY_KEY' => 'take-money',
            ]);

            return app(Kernel::class)->handle($request)->getStatusCode();
        };
        $status = null;
        DB::listen(function ($event) use (&$status, $other) {
            if ($status === null && str_contains($event->sql, 'from `tenants`') && str_contains(strtolower($event->sql), 'lock in share mode')) {
                $status = Concurrency::driver('process')->run([$other])[0];
            }
        });
        $result = $this->withToken($token)->postJson($second[0], $second[1], ['Idempotency-Key' => 'take-money']);
        $this->assertSame($collectFirst ? 201 : 200, $status);
        $result->assertUnprocessable();
        if ($collectFirst) {
            $result->assertJsonStructure(['error' => ['fields' => ['review']]]);
            $this->assertSame('open', $session->fresh()->status);
            $close[1]['review'] = $this->drawerReview($session->id);
            $this->postJson($close[0], $close[1])->assertOk();
        }
        $session->refresh();
        $this->assertSame('closed', $session->status);
        $this->assertEquals($collectFirst ? 6.05 : 0, $session->expected_cash);
        $this->assertEquals($collectFirst ? 6.05 : 0, $session->closing_snapshot['expectedCash']);
        $this->assertEquals(0, $session->difference);
        $this->assertEquals($collectFirst ? 13.95 : 20, $customer->fresh()->total_debt);
        $this->assertDatabaseCount('customer_debt_movements', $collectFirst ? 1 : 0);
    }

    public function test_two_tills_can_never_both_receive_permission_to_return_the_same_collection(): void
    {
        [$store, $user, $session] = $this->fixture();
        $customer = $store->customers()->create(['name' => 'Customer', 'total_debt' => 10, 'active' => true]);
        $abilities = ['pos.sell', 'expenses.write', 'store:'.$store->id];
        $first = $user->createToken('first', $abilities)->plainTextToken;
        $second = $user->createToken('second', $abilities)->plainTextToken;
        $path = '/api/v1/customers/'.$customer->id.'/payments';
        $payment = $this->withToken($first)->postJson($path, [
            'method' => 'cash', 'amount' => 10, 'cashSessionId' => $session->id,
        ], ['Idempotency-Key' => 'paid'])->assertCreated()->json('data.id');
        $url = "$path/$payment/reserve-return";
        $reserve = static function (string $token, string $key) use ($url) {
            $request = Request::create($url, 'POST', ['expectedRegisterId' => null, 'reason' => 'Wrong account'], [], [], [
                'HTTP_AUTHORIZATION' => 'Bearer '.$token, 'HTTP_ACCEPT' => 'application/json', 'HTTP_IDEMPOTENCY_KEY' => $key,
            ]);

            return app(Kernel::class)->handle($request)->getStatusCode();
        };
        $statuses = Concurrency::driver('process')->run([static fn () => $reserve($first, 'one'), static fn () => $reserve($second, 'two')]);
        $this->assertEqualsCanonicalizing([201, 422], $statuses);
        $this->assertDatabaseCount('collection_return_claims', 1);
        $this->assertDatabaseCount('customer_debt_movements', 1);
        $this->assertEquals(0, $customer->fresh()->total_debt);
    }

    public function test_correcting_an_unreceived_collection_and_reserving_a_payout_are_mutually_exclusive(): void
    {
        [$buyer, $correct, $reserve] = $this->collectionRace('transfer');
        $statuses = Concurrency::driver('process')->run([$this->branchPost(...$correct), $this->branchPost(...$reserve)]);
        $this->assertEqualsCanonicalizing([201, 422], $statuses);
        $corrected = $statuses[0] === 201;
        $this->assertDatabaseCount('collection_return_claims', $corrected ? 0 : 1);
        $this->assertDatabaseCount('customer_debt_movements', $corrected ? 2 : 1);
        $this->assertEquals($corrected ? 100 : 80, $buyer->fresh()->total_debt);
        $this->assertDatabaseCount('cash_drawer_events', 0);
    }

    #[TestWith(['transfer', true], 'transfer correction first')]
    #[TestWith(['transfer', false], 'transfer reservation first')]
    #[TestWith(['cash', true], 'cash correction first')]
    #[TestWith(['cash', false], 'cash reservation first')]
    public function test_collection_correction_and_return_reservation_respect_the_first_commit(string $method, bool $correctFirst): void
    {
        [$buyer, $correct, $reserve, $store, $session, $id] = $this->collectionRace($method);
        [$winner, $loser] = $correctFirst ? [$correct, $reserve] : [$reserve, $correct];
        $post = function (array $command): TestResponse {
            [$path, $token, $key, $body] = $command;
            Auth::forgetGuards();

            return $this->withToken($token)->postJson($path, $body, ['Idempotency-Key' => $key]);
        };

        // Both tills have authenticated. Commit the designated writer before the waiting till locks the store.
        $field = $correctFirst ? 'movement' : 'returnClaim';
        $this->afterCompetingBranchPost(fn () => $post($loser), $this->branchPost(...$winner), 201)
            ->assertUnprocessable()->assertJsonValidationErrors($field, 'error.fields');
        $this->assertEquals($correctFirst ? 100 : 80, $buyer->fresh()->total_debt);
        $this->assertDatabaseCount('collection_return_claims', $correctFirst ? 0 : 1);
        $this->assertDatabaseCount('customer_debt_movements', $correctFirst ? 2 : 1);

        // Capture the committed identity before replay so a retry cannot replace the document.
        $document = $correctFirst
            ? $buyer->debtMovements()->where('reversal_of_id', $id)->sole()->id
            : DB::table('collection_return_claims')->where('movement_id', $id)->where('active', true)->sole()->id;
        $retry = $post($winner)->assertOk()->assertJsonPath('data.id', $document)
            ->assertJsonPath('data.customerId', $buyer->id)->assertJsonPath('data.amount', 20)
            ->assertJsonPath('data.method', $method)->assertJsonPath('data.currency', 'ILS')
            ->assertJsonPath('data.cashSessionId', $method === 'cash' ? $session->id : null);
        if ($correctFirst) {
            $retry->assertJsonPath('data.source', 'collection_correction')->assertJsonPath('data.reversalOfId', $id)
                ->assertJsonPath('data.type', 'charge')->assertJsonPath('data.balanceAfter', 100);
        } else {
            $retry->assertJsonPath('data.movementId', $id)->assertJsonPath('data.balanceBefore', 80);
        }
        $post($loser)->assertUnprocessable()->assertJsonValidationErrors($field, 'error.fields');
        $this->assertDatabaseCount('collection_return_claims', $correctFirst ? 0 : 1);
        $this->assertDatabaseCount('customer_debt_movements', $correctFirst ? 2 : 1);
        $this->assertEquals($correctFirst ? 100 : 80, $buyer->fresh()->total_debt);
        $this->assertDatabaseHas('customer_debt_movements', [
            'id' => $id, 'source' => 'collection', 'method' => $method, 'amount' => 20, 'balance_after' => 80,
        ]);
        if ($correctFirst) {
            $this->assertDatabaseHas('customer_debt_movements', [
                'id' => $document, 'source' => 'collection_correction', 'reversal_of_id' => $id, 'amount' => 20, 'balance_after' => 100,
            ]);
        } else {
            $this->assertDatabaseHas('collection_return_claims', [
                'id' => $document, 'movement_id' => $id, 'active' => true, 'reversal_id' => null,
            ]);
        }
        $this->assertDatabaseMissing('customer_debt_movements', ['source' => 'collection_reversal']);
        $this->assertSame($correctFirst ? 1 : 0, BusinessAuditLog::where('action', 'customer_debt.collection_correction')->count());
        $this->assertSame($correctFirst ? 0 : 1, BusinessAuditLog::where('action', 'collection_return.reserved')->count());

        $totals = (new PeriodLedger($store, StoreTime::todayBoundsUtc($store)))->amounts();
        $this->assertSame($correctFirst ? 2 : 1, $totals['collectionCount']);
        $this->assertEquals($correctFirst ? 0 : 20, $totals['collections']);
        $this->assertEquals($correctFirst ? 0 : 20, $totals[$method.'Collected']);
        if ($method === 'transfer') {
            $this->assertDatabaseCount('cash_drawer_events', 0);

            return;
        }

        $this->assertDatabaseCount('cash_drawer_events', $correctFirst ? 3 : 2);
        $this->assertDatabaseHas('cash_drawer_events', [
            'cash_session_id' => $session->id, 'source_id' => $id, 'type' => 'collection', 'amount' => 20,
        ]);
        if ($correctFirst) {
            $this->assertDatabaseHas('cash_drawer_events', [
                'cash_session_id' => $session->id, 'source_id' => $document, 'type' => 'collection_correction', 'amount' => -20,
            ]);
        }
        $stats = DrawerSummary::for($store, $session->fresh());
        $this->assertEquals($correctFirst ? 100 : 120, $stats['expectedCash']);
        $this->assertEquals($correctFirst ? 0 : 20, $stats['collections']);
        $this->assertEquals(0, $stats['payOuts']);
        $this->assertTrue(DrawerReconciliation::matches($store, $session, $stats));
    }

    private function collectionRace(string $method): array
    {
        [$store, $user, $session] = $this->fixture();
        // Both PHP processes use real clocks. Keep the transfer and ledger checks away from branch midnight.
        $zone = now('UTC')->hour < 12 ? 'UTC' : 'Pacific/Honolulu';
        $store->update(['settings' => ['localization' => ['timezone' => $zone]]]);
        $payment = ['method' => $method, 'amount' => 20];
        if ($method === 'cash') {
            $session->update(['opening_float' => 100]);
            app(CashDrawerLedger::class)->record(
                $session, 'opening_float', 100, 'cash_session', $session->id, $user, currency: $store->currency,
            );
            $payment['cashSessionId'] = $session->id;
        }
        $buyer = $store->customers()->create(['name' => 'Buyer', 'total_debt' => 100, 'active' => true]);
        $abilities = ['pos.sell', 'expenses.write', 'store:'.$store->id];
        $first = $user->createToken('first', $abilities)->plainTextToken;
        $second = $user->createToken('second', $abilities)->plainTextToken;
        $path = "/api/v1/customers/{$buyer->id}/payments";
        $id = $this->withToken($first)->postJson($path, $payment, ['Idempotency-Key' => 'paid'])
            ->assertCreated()->assertJsonPath('data.balanceAfter', 80)->json('data.id');
        $body = ['expectedRegisterId' => null, 'reason' => 'Checked'];
        $correct = ["$path/$id/reverse", $first, 'reverse', $body + ['confirmedUnreceived' => true]];
        $reserve = ["$path/$id/reserve-return", $second, 'reserve-return', $body];

        return [$buyer, $correct, $reserve, $store, $session, $id];
    }

    public static function supplierPaymentRaces(): array
    {
        return [
            'two independent corrections' => ['reverse', 'reverse', 'supplierPayment'],
            'correction invalidates drawer review' => ['reverse', 'close', 'review'],
            'closed drawer blocks correction' => ['close', 'reverse', 'paymentPeriod'],
        ];
    }

    #[DataProvider('supplierPaymentRaces')]
    public function test_cash_supplier_payment_correction_is_serialized(string $first, string $second, string $field): void
    {
        [$store, $owner, $session] = $this->fixture();
        $session->update(['opening_float' => 100]);
        app(CashDrawerLedger::class)->record(
            $session, 'opening_float', 100, 'cash_session', $session->id, $owner, currency: $store->currency,
        );
        $manager = $store->tenant->users()->create([
            'name' => 'Manager', 'username' => 'manager', 'password' => 'example-test', 'active' => true,
        ]);
        $store->users()->attach($manager->id, ['role' => 'manager']);
        $abilities = ['bills.pay', 'pos.sell', 'store:'.$store->id];
        $token = $manager->createToken('manager', $abilities)->plainTextToken;
        $this->withToken($owner->createToken('owner', $abilities)->plainTextToken);

        $supplier = $store->suppliers()->create(['name' => 'Supplier']);
        $bill = $store->supplierBills()->create([
            'supplier_id' => $supplier->id, 'supplier_name' => $supplier->name,
            'total_amount' => 40, 'paid_amount' => 0, 'remaining_amount' => 40, 'status' => 'unpaid',
        ]);
        $path = "/api/v1/supplier-bills/{$bill->id}/payments";
        $this->postJson($path, [
            'amount' => 10, 'method' => 'cash', 'cashSessionId' => $session->id,
        ], ['Idempotency-Key' => 'original'])->assertCreated()->assertJsonPath('data.remainingAmount', 30);
        $original = $bill->payments()->sole();
        $drawer = "/api/v1/cash-sessions/{$session->id}";
        $review = $this->getJson("$drawer/stats")->assertOk()->assertJsonPath('data.expectedCash', 90)->json('data.review');
        $commands = [
            'reverse' => ["$path/{$original->id}/reverse", ['reason' => 'Cash stayed in drawer', 'confirmedUnpaid' => true, 'expectedRemainingAmount' => 30]],
            'close' => ["$drawer/close", ['review' => $review, 'closingAmount' => 90]],
        ];
        [$url, $body] = $commands[$first];
        $other = static function () use ($token, $url, $body): int {
            $request = Request::create($url, 'POST', [], [], [], [
                'HTTP_AUTHORIZATION' => 'Bearer '.$token, 'HTTP_ACCEPT' => 'application/json',
                'HTTP_IDEMPOTENCY_KEY' => 'manager-command', 'CONTENT_TYPE' => 'application/json',
            ], json_encode($body, JSON_THROW_ON_ERROR));

            return app(Kernel::class)->handle($request)->getStatusCode();
        };

        // Both requests hold the shared tenant lock. Let the manager commit before the owner locks the store.
        $status = null;
        DB::listen(function ($event) use (&$status, $other): void {
            if ($status === null && str_contains($event->sql, 'from `tenants`')
                && str_contains(strtolower($event->sql), 'lock in share mode')) {
                $status = Concurrency::driver('process')->run([$other])[0];
            }
        });
        [$url, $body] = $commands[$second];
        $result = $this->postJson($url, $body, ['Idempotency-Key' => 'owner-command']);
        $corrected = $first === 'reverse';
        $this->assertSame($corrected ? 201 : 200, $status, 'The manager must commit inside the overlapping request.');
        $result->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => [$field]]]);

        $this->assertSame($original->getRawOriginal(), $original->fresh()->getRawOriginal());
        $this->assertDatabaseCount('supplier_bill_payments', $corrected ? 2 : 1);
        $this->assertDatabaseCount('cash_drawer_events', $corrected ? 3 : 2);
        $this->assertDatabaseHas('cash_drawer_events', [
            'cash_session_id' => $session->id, 'source_type' => 'supplier_bill_payment',
            'source_id' => $original->id, 'type' => 'supplier_payment', 'amount' => -10,
        ]);
        $this->assertDatabaseHas('supplier_bills', [
            'id' => $bill->id, 'status' => $corrected ? 'unpaid' : 'partial',
            'paid_amount' => $corrected ? 0 : 10, 'remaining_amount' => $corrected ? 40 : 30,
        ]);
        $audits = BusinessAuditLog::where('action', 'supplier_bill.payment_reversed');
        $this->assertSame($corrected ? 1 : 0, $audits->count());
        if ($corrected) {
            $reversal = $bill->payments()->where('reversal_of_id', $original->id)->sole();
            $this->assertSame([-10.0, 'cash', 'ILS', $session->id, $manager->id, 'manager-command'], [
                $reversal->amount, $reversal->method, $reversal->currency, $reversal->cash_session_id,
                $reversal->created_by_user_id, $reversal->idempotency_key,
            ]);
            $this->assertDatabaseHas('cash_drawer_events', [
                'cash_session_id' => $session->id, 'type' => 'supplier_payment_reversal', 'amount' => 10,
                'source_type' => 'supplier_bill_reversal', 'source_id' => $reversal->id,
                'reason_code' => 'supplier_payment_reversal', 'reason_note' => 'Cash stayed in drawer',
            ]);
            $audit = $audits->sole();
            $this->assertSame([$store->id, $bill->id, $manager->id], [$audit->store_id, $audit->target_id, $audit->user_id]);
            $this->assertSame('open', $session->fresh()->status);
            $this->getJson("$drawer/stats")->assertOk()->assertJsonPath('data.expectedCash', 100)
                ->assertJsonPath('data.supplierPayments', 0)->assertJsonPath('data.movementCount', 3);
            if ($second === 'close') {
                $this->postJson("$drawer/close", ['review' => $this->drawerReview($session->id), 'closingAmount' => 100])->assertOk();
            }
        }
        if ($first === 'close' || $second === 'close') {
            $session->refresh();
            $this->assertSame('closed', $session->status);
            $this->assertEquals($corrected ? 100 : 90, $session->expected_cash);
            $this->assertEquals($corrected ? 100 : 90, $session->closing_snapshot['expectedCash']);
            $this->assertEquals($corrected ? 0 : 10, $session->closing_snapshot['supplierPayments']);
            $this->assertEquals(0, $session->difference);
        }
    }

    #[DataProvider('closingOrder')]
    public function test_owner_review_and_drawer_close_include_the_cash_once_or_reject_it(bool $collectFirst): void
    {
        [$session, $customer, $cashier, $owner, $decision, $confirm] = $this->interruptedCashCollection();
        $this->postJson(self::OWNER_SETTLEMENT.'/confirm', $confirm)->assertOk();
        $close = "/api/v1/cash-sessions/{$session->id}/close";
        $count = ['review' => $this->drawerReview($session->id), 'closingAmount' => $collectFirst ? 6.05 : 0];

        if ($collectFirst) {
            $payment = $this->branchPost(self::OWNER_SETTLEMENT, $cashier, 'retry', $decision);
            $this->afterCompetingBranchPost(fn () => $this->postJson($close, $count), $payment, 201)
                ->assertUnprocessable()->assertJsonValidationErrors('review', 'error.fields');
        } else {
            Auth::forgetGuards();
            $this->withToken($cashier);
            $this->afterCompetingBranchPost(fn () => $this->postJson(self::OWNER_SETTLEMENT, $decision),
                $this->branchPost($close, $owner, 'close', $count), 422)->assertCreated();
            Auth::forgetGuards();
            $this->withToken($owner);
        }

        $this->assertSame('open', $session->fresh()->status);
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'cash_session.closed']);
        $count = ['review' => $this->drawerReview($session->id), 'closingAmount' => 6.05];
        $this->postJson($close, $count)->assertOk();
        $this->assertCashCollectionOnce($session, $customer, $cashier, $decision);
        $session->refresh();
        $this->assertSame('closed', $session->status);
        $this->assertEquals(6.05, $session->closing_snapshot['collections']);
        $this->assertEquals(6.05, $session->closing_snapshot['expectedCash']);
        $this->assertSame(0.0, $session->difference);
    }

    public function test_owner_review_cannot_post_a_collection_to_an_already_closed_drawer(): void
    {
        [$session, $customer, $cashier, , $decision, $confirm] = $this->interruptedCashCollection();
        $this->postJson(self::OWNER_SETTLEMENT.'/confirm', $confirm)->assertOk();
        // A drawer closed before the guard was introduced must stay closed on a late retry.
        $session->update(['status' => 'closed', 'open_key' => null, 'closed_at' => now(),
            'closing_snapshot' => DrawerSummary::for($session->store, $session, closing: true)]);
        Auth::forgetGuards();
        $this->withToken($cashier);
        for ($attempt = 0; $attempt < 2; $attempt++) {
            $this->postJson(self::OWNER_SETTLEMENT, $decision)->assertUnprocessable()
                ->assertJsonValidationErrors('cashSessionId', 'error.fields');
        }
        $this->assertSame('closed', $session->fresh()->status);
        $this->assertEquals(0, $session->fresh()->closing_snapshot['collections']);
        $this->assertSame(20.0, $customer->fresh()->total_debt);
        $this->assertDatabaseCount('customer_debt_movements', 0);
        $this->assertDatabaseCount('cash_drawer_events', 1);
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'settlement.recorded']);
    }

    #[TestWith([true])]
    #[TestWith([false])]
    public function test_owner_review_approved_during_renewal_competes_with_the_original_cashier_retry(bool $reviewedFirst): void
    {
        [$session, $customer, $cashier, $owner, $decision, $confirm] = $this->interruptedCashCollection();
        $sub = $session->store->tenant->subscription;
        $admin = PlatformAdmin::create(['name' => 'Billing', 'email' => 'billing@example.test', 'password' => Str::random(32), 'active' => true]);
        Auth::forgetGuards();
        $this->withToken($admin->createToken('billing', ['admin.tenants.manage', 'admin.billing.manage'])->plainTextToken);

        $start = BillingCalendar::today();
        // Renewal takes an exclusive tenant lock. Let the owner commit before that lock is acquired.
        $this->postAfterConcurrentCommit(fn () => $this->postJson("/api/v1/admin/tenants/{$sub->tenant_id}/renew", [
            'planId' => $sub->plan_id, 'billingInterval' => 'monthly', 'rate' => $sub->rate,
            'revision' => $sub->revision, 'reason' => 'تجديد اشتراك المتجر',
            'expectedEarly' => false, 'expectedPeriodStart' => $start->toDateString(),
            'expectedPeriodEnd' => BillingCalendar::next($start, 'monthly')->toDateString(),
        ], ['Idempotency-Key' => 'renew']), $this->branchPost(self::OWNER_SETTLEMENT.'/confirm', $owner, 'confirm', $confirm),
            fn () => $customer->debtMovements()->count(), 200)
            ->assertOk()->assertJsonPath('data.access.mode', 'full')->assertJsonPath('data.revision', $sub->revision + 1);
        $this->assertDatabaseHas('platform_audit_logs', ['action' => 'subscription.renewed', 'target_id' => $sub->id]);
        $this->assertDatabaseCount('customer_debt_movements', 0);

        Auth::forgetGuards();
        $this->withToken($cashier);
        $op = $decision['operation'];
        $path = '/api/v1/'.$op['path'];
        if ($reviewedFirst) {
            $this->afterCompetingBranchPost(
                fn () => $this->postJson($path, $op['body'], ['Idempotency-Key' => $op['idempotencyKey']]),
                $this->branchPost(self::OWNER_SETTLEMENT, $cashier, 'settle', $decision), 201,
            )->assertOk()->assertJsonPath('data.id', $customer->debtMovements()->sole()->id);
        } else {
            // A normal posting has no supervisor audit. A late review cannot claim it.
            $this->afterCompetingBranchPost(
                fn () => $this->postJson(self::OWNER_SETTLEMENT, $decision),
                $this->branchPost($path, $cashier, $op['idempotencyKey'], $op['body']), 201,
            )->assertOk()->assertJsonPath('data.id', $customer->debtMovements()->sole()->id);
        }
        $this->assertCashCollectionOnce($session, $customer, $cashier, $decision, $reviewedFirst);
    }

    public function test_owner_review_keeps_the_first_approval_and_original_register_during_duplicate_settlement(): void
    {
        [$session, $customer, $cashier, $owner, $decision, $confirm] = $this->interruptedCashCollection();
        $url = self::OWNER_SETTLEMENT.'/confirm';
        $this->afterCompetingBranchPost(fn () => $this->postJson($url, ['reason' => 'تأكيد آخر'] + $confirm),
            $this->branchPost($url, $owner, 'first', $confirm), 200)
            ->assertUnprocessable()->assertJsonValidationErrors('review', 'error.fields');

        $select = '/api/v1/registers/select';
        $settle = fn () => $this->postJson(self::OWNER_SETTLEMENT, $decision);
        $original = ['registerId' => $decision['operation']['body']['expectedRegisterId']];
        $operator = $session->store->users()->wherePivot('role', 'cashier')->sole();
        $second = $operator->createToken('other-device', ['pos.sell', 'store:'.$session->store_id])->plainTextToken;
        Auth::forgetGuards();
        $this->withToken($second)->postJson($select, $original)->assertOk();
        $settle()->assertUnprocessable()->assertJsonValidationErrors('review', 'error.fields');

        Auth::forgetGuards();
        $this->withToken($cashier);
        $other = $session->store->registers()->create(['name' => 'Back', 'code' => 'R2', 'active' => true]);
        $this->afterCompetingBranchPost($settle, $this->branchPost($select, $cashier, 'switch', ['registerId' => $other->id]), 200)
            ->assertUnprocessable()->assertJsonValidationErrors('review', 'error.fields');
        $this->assertDatabaseCount('customer_debt_movements', 0);
        $this->assertDatabaseCount('cash_drawer_events', 1);
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'settlement.recorded']);

        Auth::forgetGuards();
        $this->postJson($select, $original)->assertOk();
        $response = $this->afterCompetingBranchPost($settle, $this->branchPost(self::OWNER_SETTLEMENT, $cashier, 'duplicate', $decision), 201);
        $response->assertOk()->assertJsonPath('data.id', $customer->debtMovements()->sole()->id);
        $this->assertCashCollectionOnce($session, $customer, $cashier, $decision);
    }

    private function interruptedCashCollection(): array
    {
        [$store, $user, $session] = $this->fixture();
        $tenant = $store->tenant;
        $tenant->update(['plan' => 'pro']);
        $billing = app(PlatformBillingService::class);
        $billing->ensurePlans();
        $sub = $billing->initialSubscription($tenant);
        $register = $store->registers()->create(['name' => 'Front', 'code' => 'R1', 'active' => true]);
        $operator = $tenant->users()->create(['name' => 'سارة', 'username' => 'cashier', 'password' => Str::random(32), 'active' => true]);
        $store->users()->attach($operator, ['role' => 'cashier']);
        $owner = $user->createToken('owner', ['pos.sell', 'users.manage', 'store:'.$store->id])->plainTextToken;
        $cashier = $operator->createToken('cashier', ['pos.sell', 'store:'.$store->id])->plainTextToken;
        foreach ([$owner, $cashier] as $token) {
            Auth::forgetGuards();
            $this->withToken($token)->postJson('/api/v1/registers/select', ['registerId' => $register->id])->assertOk();
        }
        app(CashDrawerLedger::class)->record($session, 'opening_float', 0, 'cash_session', $session->id, $user,
            registerId: $register->id, currency: $store->currency);
        $customer = $store->customers()->create(['name' => 'ليلى', 'active' => true, 'total_debt' => 20]);
        $operation = ['path' => "customers/{$customer->id}/payments", 'idempotencyKey' => 'front.collection', 'body' => [
            'method' => 'cash', 'amount' => 6.05, 'cashSessionId' => $session->id, 'expectedRegisterId' => $register->id,
        ]];
        $end = now()->subDay();
        $start = $end->copy()->subMonthNoOverflow();
        $sub->update(['starts_at' => $start, 'current_period_starts_at' => $start, 'current_period_ends_at' => $end, 'renews_at' => $end]);
        $this->postJson('/api/v1/'.$operation['path'], $operation['body'], ['Idempotency-Key' => $operation['idempotencyKey']])
            ->assertConflict()->assertJsonPath('error.code', 'subscription_restricted')->assertJsonPath('error.access.reason', 'expired');
        $interrupted = BusinessAuditLog::where('action', 'payment.interrupted')->sole();
        $this->assertSame([$store->id, $operator->id, $session->id], [$interrupted->store_id, $interrupted->user_id, $interrupted->target_id]);
        $review = $this->postJson(self::OWNER_SETTLEMENT.'/review', compact('operation'))->assertOk()->json('data');
        Auth::forgetGuards();
        $this->withToken($owner)->postJson(self::OWNER_SETTLEMENT.'/lookup', ['reference' => $review['reference']])
            ->assertOk()->assertJsonPath('data.reviewId', $review['reviewId'])->assertJsonPath('data.cashier', $operator->name)
            ->assertJsonPath('data.customer', $customer->name)->assertJsonPath('data.payments.0.amount', 6.05);
        $confirm = $review + ['password' => 'password123', 'verified' => true, 'reason' => 'تم عد النقد'];

        return [$session, $customer, $cashier, $owner, compact('operation', 'review'), $confirm];
    }

    #[TestWith(['change-plan', false], 'assignment invalidates the reviewed companies')]
    #[TestWith(['change-plan', true], 'retirement blocks a new assignment')]
    #[TestWith(['renew', false], 'renewal invalidates the reviewed period')]
    #[TestWith(['renew', true], 'retirement blocks renewal but preserves paid service')]
    #[TestWith(['change-plan', null], 'parallel assignment and retirement')]
    #[TestWith(['renew', null], 'parallel renewal and retirement')]
    public function test_plan_retirement_and_existing_tenant_terms_respect_the_first_commit(string $operation, ?bool $retireFirst): void
    {
        $billing = app(PlatformBillingService::class);
        $billing->ensurePlans();
        $renew = $operation === 'renew';
        $incumbent = Tenant::create(['company_code' => 'incumbent', 'name' => 'Incumbent', 'owner_name' => 'Owner',
            'owner_email' => 'incumbent@example.test', 'plan' => 'pro', 'status' => 'active']);
        $sub = $billing->initialSubscription($incumbent);
        $shop = $incumbent;
        if (! $renew) {
            $shop = Tenant::create(['company_code' => 'moving', 'name' => 'Moving', 'owner_name' => 'Owner',
                'owner_email' => 'moving@example.test', 'plan' => 'basic', 'status' => 'active']);
            $sub = $billing->initialSubscription($shop);
        }
        [$reviewer, $reviewToken] = $this->billingAdmin('reviewer');
        [$operator, $termsToken] = $this->billingAdmin('operator');
        $planUrl = '/api/v1/admin/plans/plan_pro';
        $termsUrl = "/api/v1/admin/tenants/{$shop->id}/{$operation}";
        $impact = $this->withToken($reviewToken)->getJson("$planUrl/retirement-impact")->assertOk()
            ->assertJsonCount(1, 'data.companies')->assertJsonPath('data.companies.0.id', $incumbent->id)
            ->assertJsonPath('data.companies.0.menuStops', true)->json('data');
        $retire = ['revision' => 1, 'active' => false, 'reason' => 'Retire reviewed plan',
            'retirement' => ['confirmed' => true, 'token' => $impact['token']]];
        $terms = ['revision' => $sub->revision, 'planId' => 'plan_pro', 'planRevision' => 1,
            'billingInterval' => 'monthly', 'rate' => 99, 'reason' => 'Confirm current terms'];
        $start = $sub->current_period_starts_at->toImmutable();
        $end = $sub->current_period_ends_at->toImmutable();
        if ($renew) {
            // Both PHP processes use the persisted anniversary, even across local midnight.
            $local = $end->setTimezone(StoreTime::DEFAULT_TIMEZONE);
            $until = BillingCalendar::next($local, 'monthly', $sub->anchor_date)->setTimeFrom($local)->utc();
            $terms += ['expectedEarly' => true, 'expectedPeriodStart' => $local->toDateString(),
                'expectedPeriodEnd' => BillingCalendar::date($until)];
        }

        $patch = $this->branchPost($planUrl, $reviewToken, 'retire', $retire, 'PATCH');
        $post = $this->branchPost($termsUrl, $termsToken, 'terms', $terms);
        $parallel = $retireFirst === null;
        if ($parallel) {
            // Also let both processes take their locks freely. The four ordered cases require both outcomes.
            $statuses = Concurrency::driver('process')->run([$patch, $post]);
            $this->assertContains([$statuses[0], $statuses[1]], [[200, 422], [422, 200]]);
            $retireFirst = $statuses[0] === 200;
        }
        Auth::forgetGuards();
        $this->withToken($retireFirst ? $termsToken : $reviewToken);
        $waiting = $retireFirst
            ? fn () => $this->postJson($termsUrl, $terms, ['Idempotency-Key' => 'terms'])
            : fn () => $this->patchJson($planUrl, $retire, ['Idempotency-Key' => 'retire']);
        $winner = $retireFirst ? $patch : $post;
        $field = $retireFirst ? 'planId' : 'retirement';
        if (! $parallel) {
            $this->afterCompetingAdminPost($waiting, $winner, $retireFirst ? $operator : $reviewer)
                ->assertUnprocessable()->assertJsonValidationErrors($field, 'error.fields');
        }
        $this->assertDatabaseCount('platform_audit_logs', 1);
        $waiting()->assertUnprocessable()->assertJsonValidationErrors($field, 'error.fields');
        $this->assertSame(200, Concurrency::driver('process')->run([$winner])[0]);

        $audit = PlatformAuditLog::sole();
        $this->assertSame($retireFirst ? $reviewer->id : $operator->id, $audit->platform_admin_id);
        $this->assertSame($retireFirst ? 'plan' : 'subscription', $audit->target_type);
        $this->assertSame($retireFirst ? 'plan_pro' : $sub->id, $audit->target_id);
        $this->assertSame($retireFirst ? null : $shop->id, $audit->tenant_id);
        $this->assertSame($renew && ! $retireFirst ? 'subscription.renewed' : 'plan.changed', $audit->action);
        $plan = PlatformPlan::findOrFail('plan_pro');
        $this->assertSame(! $retireFirst, $plan->active);
        $this->assertSame($retireFirst ? 2 : 1, $plan->revision);
        $saved = $sub->fresh();
        $this->assertSame($sub->revision + ($retireFirst ? 0 : 1), $saved->revision);
        $this->assertSame($retireFirst ? $sub->plan_id : 'plan_pro', $saved->plan_id);
        $this->assertSame($retireFirst ? $sub->rate : '99.00', $saved->rate);
        $this->assertSame($sub->anchor_date, $saved->anchor_date);
        if ($renew && ! $retireFirst) {
            [$start, $end] = [$end, $until];
        }
        $this->assertSame($start->toISOString(), $saved->current_period_starts_at->toISOString());
        $this->assertSame($end->toISOString(), $saved->current_period_ends_at->toISOString());
        $this->assertSame($end->toISOString(), $saved->renews_at->toISOString());
        $this->assertSame($retireFirst ? $shop->plan : 'pro', $shop->fresh()->plan);
        $companies = $renew ? [$incumbent] : [$incumbent, $shop];
        foreach ($companies as $company) {
            $current = $company->fresh();
            $this->assertSame('full', SubscriptionAccess::for($current)['mode']);
            $this->assertSame(! $retireFirst, PlanEntitlements::onlineMenu($current));
        }
        if (! $retireFirst) {
            $latest = $this->getJson("$planUrl/retirement-impact")->assertOk()->json('data');
            $this->assertNotSame($impact['token'], $latest['token']);
            $this->assertEqualsCanonicalizing(collect($companies)->pluck('id')->all(), array_column($latest['companies'], 'id'));
        }
    }

    public function test_replayed_practice_setup_and_competing_clean_starts_create_one_shop_each(): void
    {
        app(PlatformBillingService::class)->ensurePlans();
        [, $first] = $this->billingAdmin('first');
        [, $second] = $this->billingAdmin('second');
        $url = '/api/v1/admin/tenants';
        $company = fn (string $code) => ['companyCode' => $code, 'name' => $code, 'branchName' => 'Main',
            'ownerName' => 'Owner', 'ownerUsername' => 'owner', 'ownerEmail' => "$code@example.test", 'ownerPassword' => Str::random(32)];
        $seed = $this->branchPost($url, $first, 'seed', $company('demo') + ['isPractice' => true, 'preset' => 'market']);
        $this->assertSame([201, 201], Concurrency::driver('process')->run([$seed, $seed]));
        $demo = Tenant::sole();
        $this->assertTrue($demo->is_practice);
        $this->assertDatabaseCount('stock_movements', 5);

        // Use distinct actors, keys, company codes, emails and plans so the source link decides the winner.
        $start = ['practiceSourceId' => $demo->id, 'practiceReviewed' => true, 'preset' => 'blank',
            'planRevision' => 1, 'status' => 'active', 'billingInterval' => 'monthly'];
        $a = $this->branchPost($url, $first, 'start-a', $company('real-a') + $start + ['plan' => 'basic', 'rate' => 49]);
        $b = $this->branchPost($url, $second, 'start-b', $company('real-b') + $start + ['plan' => 'pro', 'rate' => 99]);
        $statuses = Concurrency::driver('process')->run([$a, $b]);
        $this->assertEqualsCanonicalizing([201, 422], $statuses);
        $real = Tenant::where('practice_source_id', $demo->id)->sole();
        $this->assertFalse($real->is_practice);
        $this->assertSame($statuses[0] === 201 ? 'real-a' : 'real-b', $real->company_code);
        $this->assertSame($statuses, Concurrency::driver('process')->run([$a, $b]));
        foreach (['tenants', 'platform_subscriptions', 'stores', 'users', 'store_user', 'platform_audit_logs'] as $table) {
            $this->assertDatabaseCount($table, 2);
        }
        $this->assertDatabaseCount('stock_movements', 5);
        $this->assertDatabaseCount('platform_invoices', 0);
        $this->assertDatabaseCount('platform_invoice_events', 0);
    }

    #[TestWith(['pro', false], 'paid onboarding invalidates an empty review')]
    #[TestWith(['pro', true], 'retirement blocks paid onboarding')]
    #[TestWith(['trial', false], 'default trial onboarding invalidates an empty review')]
    #[TestWith(['trial', true], 'retirement blocks default trial onboarding')]
    #[TestWith(['pro', null], 'parallel onboarding and retirement')]
    public function test_plan_retirement_and_tenant_onboarding_respect_the_first_commit(string $code, ?bool $retireFirst): void
    {
        app(PlatformBillingService::class)->ensurePlans();
        [$reviewer, $reviewToken] = $this->billingAdmin('reviewer');
        [$operator, $createToken] = $this->billingAdmin('operator');
        $planId = 'plan_'.$code;
        $planUrl = "/api/v1/admin/plans/$planId";
        $tenantUrl = '/api/v1/admin/tenants';
        $impact = $this->withToken($reviewToken)->getJson("$planUrl/retirement-impact")->assertOk()
            ->assertJsonCount(0, 'data.companies')->json('data');
        $retire = ['revision' => 1, 'active' => false, 'reason' => 'Retire unused plan',
            'retirement' => ['confirmed' => true, 'token' => $impact['token']]];
        $create = ['companyCode' => 'opening', 'name' => 'Opening', 'branchName' => 'First branch',
            'ownerName' => 'Owner', 'ownerUsername' => 'owner', 'ownerEmail' => 'owner@example.test',
            'ownerPassword' => Str::random(32)];
        $trial = $code === 'trial';
        if (! $trial) {
            $create += ['plan' => $code, 'planRevision' => 1, 'status' => 'active', 'billingInterval' => 'monthly', 'rate' => 99];
        }
        $patch = $this->branchPost($planUrl, $reviewToken, 'retire', $retire, 'PATCH');
        $post = $this->branchPost($tenantUrl, $createToken, 'onboard', $create);
        $parallel = $retireFirst === null;
        if ($parallel) {
            $statuses = Concurrency::driver('process')->run([$patch, $post]);
            $this->assertContains([$statuses[0], $statuses[1]], [[200, 422], [422, 201]]);
            $retireFirst = $statuses[0] === 200;
        }

        Auth::forgetGuards();
        $this->withToken($retireFirst ? $createToken : $reviewToken);
        $waiting = $retireFirst
            ? fn () => $this->postJson($tenantUrl, $create, ['Idempotency-Key' => 'onboard'])
            : fn () => $this->patchJson($planUrl, $retire, ['Idempotency-Key' => 'retire']);
        $winner = $retireFirst ? $patch : $post;
        $expected = $retireFirst ? 200 : 201;
        $field = $retireFirst ? 'plan' : 'retirement';
        if (! $parallel) {
            $this->afterCompetingAdminPost($waiting, $winner, $retireFirst ? $operator : $reviewer, $expected, $retireFirst ? $code : $planId)
                ->assertUnprocessable()->assertJsonValidationErrors($field, 'error.fields');
        }
        $this->assertDatabaseCount('platform_audit_logs', 1);
        $waiting()->assertUnprocessable()->assertJsonValidationErrors($field, 'error.fields');
        $this->assertSame($expected, Concurrency::driver('process')->run([$winner])[0]);

        $plan = PlatformPlan::findOrFail($planId);
        $this->assertSame(! $retireFirst, $plan->active);
        $this->assertSame($retireFirst ? 2 : 1, $plan->revision);
        foreach (['tenants', 'platform_subscriptions', 'users', 'stores', 'store_user'] as $table) {
            $this->assertDatabaseCount($table, $retireFirst ? 0 : 1);
        }
        $audit = PlatformAuditLog::sole();
        if ($retireFirst) {
            $this->assertSame([$reviewer->id, 'plan.changed', 'plan', $planId, null],
                [$audit->platform_admin_id, $audit->action, $audit->target_type, $audit->target_id, $audit->tenant_id]);

            return;
        }

        $tenant = Tenant::sole();
        $this->assertSame([$operator->id, 'tenant.created', 'tenant', $tenant->id, $tenant->id],
            [$audit->platform_admin_id, $audit->action, $audit->target_type, $audit->target_id, $audit->tenant_id]);
        $this->assertSame(['opening', $code, $trial ? 'trial' : 'active'], [$tenant->company_code, $tenant->plan, $tenant->status]);
        $sub = $tenant->subscription()->sole();
        $this->assertSame([$planId, 1, $trial ? 'trialing' : 'active', 'monthly', $trial ? '0.00' : '99.00', 'ILS'],
            [$sub->plan_id, $sub->revision, $sub->status, $sub->billing_interval, $sub->rate, $sub->currency]);
        $this->assertTrue(PlanEntitlements::onlineMenu($tenant));
        $latest = $this->getJson("$planUrl/retirement-impact")->assertOk()->assertJsonCount(1, 'data.companies')
            ->assertJsonPath('data.companies.0.id', $tenant->id)->assertJsonPath('data.companies.0.menuStops', true)->json('data');
        $this->assertNotSame($impact['token'], $latest['token']);
    }

    #[TestWith([true], 'retirement blocks invoice issue')]
    #[TestWith([false], 'issued invoice survives retirement')]
    public function test_plan_retirement_and_invoice_issue_respect_the_first_commit(bool $retireFirst): void
    {
        $billing = app(PlatformBillingService::class);
        $billing->ensurePlans();
        $tenant = Tenant::create(['company_code' => 'billed', 'name' => 'Billed', 'owner_name' => 'Owner',
            'owner_email' => 'billed@example.test', 'plan' => 'pro', 'status' => 'active']);
        $sub = $billing->initialSubscription($tenant);
        [$reviewer, $reviewToken] = $this->billingAdmin('reviewer');
        [$operator, $issueToken] = $this->billingAdmin('operator');
        $planUrl = '/api/v1/admin/plans/plan_pro';
        $invoiceUrl = '/api/v1/admin/invoices';
        $impact = $this->withToken($reviewToken)->getJson("$planUrl/retirement-impact")->assertOk()
            ->assertJsonPath('data.companies.0.id', $tenant->id)->json('data');
        $retire = ['revision' => 1, 'active' => false, 'reason' => 'Retire reviewed plan',
            'retirement' => ['confirmed' => true, 'token' => $impact['token']]];
        $issue = ['tenantId' => $tenant->id, 'subscriptionId' => $sub->id, 'termsVersion' => $sub->revision,
            'billingInterval' => 'monthly', 'rate' => 99, 'amount' => 99, 'currency' => 'ILS',
            'periodStart' => $sub->anchor_date, 'periodEnd' => BillingCalendar::date($sub->current_period_ends_at),
            'dueDate' => BillingCalendar::today()->addDays(7)->toDateString()];
        $patch = $this->branchPost($planUrl, $reviewToken, 'retire', $retire, 'PATCH');
        $post = $this->branchPost($invoiceUrl, $issueToken, 'issue', $issue);
        Auth::forgetGuards();
        if ($retireFirst) {
            $this->withToken($issueToken);
            $this->afterCompetingAdminPost(fn () => $this->postJson($invoiceUrl, $issue, ['Idempotency-Key' => 'issue']), $patch, $operator)
                ->assertUnprocessable()->assertJsonValidationErrors('planId', 'error.fields');
        } else {
            // An invoice does not change the reviewed assignment or its service deadline.
            $this->withToken($reviewToken);
            $this->afterCompetingAdminPost(fn () => $this->patchJson($planUrl, $retire, ['Idempotency-Key' => 'retire']), $post, $reviewer, 201)
                ->assertOk();
            $this->assertSame(201, Concurrency::driver('process')->run([$post])[0]);
            $this->assertDatabaseHas('platform_invoices', ['tenant_id' => $tenant->id, 'subscription_id' => $sub->id,
                'plan_id' => 'plan_pro', 'amount' => '99.00', 'terms_version' => 1, 'status' => 'issued']);
        }
        $this->assertFalse(PlatformPlan::findOrFail('plan_pro')->active);
        $this->assertDatabaseCount('platform_invoices', $retireFirst ? 0 : 1);
        $this->assertDatabaseCount('platform_invoice_events', $retireFirst ? 0 : 1);
        $this->assertDatabaseCount('platform_audit_logs', $retireFirst ? 1 : 2);
    }

    #[TestWith(['correction'], 'verified import wins the transfer')]
    #[TestWith(['ordinary'], 'ordinary payment wins the transfer')]
    #[TestWith([null], 'parallel claims on one company transfer')]
    public function test_one_bank_reference_cannot_pay_both_an_imported_correction_and_another_invoice(?string $first): void
    {
        [$verifier, $verifyToken] = $this->billingAdmin('verifier');
        [$collector, $collectToken] = $this->billingAdmin('collector');
        [$source, $correction, $ordinary, $reversal, $day] = $this->bankReferenceInvoices($verifyToken);
        $history = $source->events()->get()->toArray();
        $this->assertSame(['payment', 'payment_reversed', 'void'], array_column($history, 'kind'));
        $this->assertSame($history[0]['id'], $history[1]['related_payment_id']);
        $this->assertSame('void', $source->status);
        $this->assertNotSame($verifier->id, $collector->id);
        $this->assertNotSame($correction->id, $ordinary->id);
        $this->assertSame([$source->tenant_id, $source->tenant_id], [$correction->tenant_id, $ordinary->tenant_id]);

        $payment = ['revision' => 1, 'amount' => '99.00', 'currency' => 'ILS', 'paymentMethod' => 'bank',
            'paymentReference' => 'BANK-A07-001', 'paidAt' => $day];
        $claims = [
            'correction' => [$verifier, $verifyToken, $correction, $payment + ['reversalId' => $reversal, 'bankEvidenceVerified' => true]],
            'ordinary' => [$collector, $collectToken, $ordinary, $payment],
        ];
        $process = $post = [];
        foreach ($claims as $key => [, $token, $invoice, $body]) {
            $path = "/api/v1/admin/invoices/{$invoice->id}/pay";
            $process[$key] = $this->branchPost($path, $token, $key, $body);
            $post[$key] = function () use ($path, $token, $key, $body): TestResponse {
                Auth::forgetGuards();

                return $this->withToken($token)->postJson($path, $body, ['Idempotency-Key' => $key]);
            };
        }

        $parallel = $first === null;
        if ($parallel) {
            $statuses = Concurrency::driver('process')->run([$process['correction'], $process['ordinary']]);
            $this->assertContains([$statuses[0], $statuses[1]], [[200, 422], [422, 200]]);
            $first = $statuses[0] === 200 ? 'correction' : 'ordinary';
        }
        $second = $first === 'correction' ? 'ordinary' : 'correction';
        [$winner, , $paid] = $claims[$first];
        [$waiting, , $unpaid] = $claims[$second];
        if (! $parallel) {
            $this->afterCompetingBankPayment($post[$second], $process[$first], $waiting, $source->tenant_id)
                ->assertUnprocessable()->assertJsonValidationErrors('paymentReference', 'error.fields');
        }

        // Capture the committed posting before retrying either request with its original token, key and body.
        $event = PlatformInvoiceEvent::where('kind', 'payment')->whereNotNull('platform_admin_id')->sole();
        $audit = PlatformAuditLog::where('action', 'invoice.paid')->sole();
        $this->assertSame([$paid->id, $winner->id, 2, '99.00', 'ILS', 'bank', $payment['paymentReference'], $day],
            [$event->invoice_id, $event->platform_admin_id, $event->revision, $event->amount, $event->currency,
                $event->payment_method, $event->reference, $event->effective_date->toDateString()]);
        $this->assertSame($first === 'correction' ? $reversal : null, $event->related_payment_id);
        $this->assertSame([$winner->id, $source->tenant_id, 'invoice', $paid->id, hash('sha256', $first)],
            [$audit->platform_admin_id, $audit->tenant_id, $audit->target_type, $audit->target_id, $audit->idempotency_key]);
        if ($first === 'correction') {
            $this->assertSame($event->id, $audit->after_json['eventId']);
            $this->assertSame('verified_legacy_bank_transfer', $audit->after_json['reasonCode']);
        }

        $allocation = PlatformInvoice::where('tenant_id', $source->tenant_id)->where('status', 'paid')->sole();
        $this->assertSame([$paid->id, 2, '99.00', 'ILS', 'bank', $payment['paymentReference'], $day],
            [$allocation->id, $allocation->revision, $allocation->amount, $allocation->currency,
                $allocation->payment_method, $allocation->payment_reference, BillingCalendar::date($allocation->paid_at)]);

        $post[$second]()->assertUnprocessable()->assertJsonValidationErrors('paymentReference', 'error.fields');
        $post[$first]()->assertOk()->assertJsonPath('data.id', $paid->id)->assertJsonPath('data.revision', 2)
            ->assertJsonPath('data.status', 'paid')->assertJsonPath('data.paidAt', $day)
            ->assertJsonCount(2, 'data.events')->assertJsonPath('data.events.1.id', $event->id);
        $this->assertDatabaseCount('platform_invoice_events', 6); // Import, reversal, void, two issues and one payment.
        $this->assertDatabaseCount('platform_audit_logs', 5); // Two issues, reversal, void and one payment.
        $this->assertSame($event->getAttributes(), $event->fresh()->getAttributes());
        $this->assertSame($audit->getAttributes(), $audit->fresh()->getAttributes());
        $this->assertSame($history, $source->events()->get()->toArray());
        $this->assertSame($source->getAttributes(), $source->fresh()->getAttributes());
        $this->assertSame($unpaid->getAttributes(), $unpaid->fresh()->getAttributes());
        $this->assertSame($allocation->getAttributes(), $allocation->fresh()->getAttributes());
        $this->assertSame(3, PlatformInvoice::where('tenant_id', $source->tenant_id)->count());

        $this->getJson('/api/v1/admin/overview')->assertOk()->assertJsonPath('data.collected', 0);
        $this->travelTo(BillingCalendar::day($day)->setTime(12, 0)->utc());
        $this->getJson('/api/v1/admin/overview')->assertOk()->assertJsonPath('data.collected', 99);
    }

    private function bankReferenceInvoices(string $token): array
    {
        // Issue the adjacent invoice in advance so both requests can truthfully use the same prior-month receipt day.
        $today = BillingCalendar::today();
        $start = $today->startOfMonth()->subDay();
        $day = $start->toDateString();
        $this->travelTo($start->setTime(8, 0)->utc());
        $billing = app(PlatformBillingService::class);
        $billing->ensurePlans();
        $shop = Tenant::create(['company_code' => 'bank-race', 'name' => 'Bank Race', 'owner_name' => 'Owner',
            'owner_email' => 'bank@example.test', 'plan' => 'pro', 'status' => 'active']);
        $sub = $billing->initialSubscription($shop);
        $end = BillingCalendar::next($start, 'monthly', $sub->anchor_date);
        $due = $today->addWeek();
        $url = '/api/v1/admin/invoices';
        $terms = ['tenantId' => $shop->id, 'subscriptionId' => $sub->id, 'termsVersion' => $sub->revision,
            'billingInterval' => 'monthly', 'rate' => '99.00', 'amount' => '99.00', 'currency' => 'ILS', 'dueDate' => $due->toDateString()];
        $ordinary = $this->withToken($token)->postJson($url, $terms + ['periodStart' => $end->toDateString(),
            'periodEnd' => BillingCalendar::next($end, 'monthly', $sub->anchor_date)->toDateString()],
            ['Idempotency-Key' => 'advance'])->assertCreated()->assertJsonPath('data.issueDate', $day)->json('data.id');

        $this->travelTo($start->setTime(12, 0)->utc());
        $source = PlatformInvoice::create([
            'tenant_id' => $shop->id, 'subscription_id' => $sub->id, 'invoice_number' => 'LEGACY-A07',
            'amount' => '99.00', 'currency' => 'ILS', 'status' => 'paid', 'payment_method' => 'bank',
            'issued_at' => $start->subDay()->utc(), 'paid_at' => $start->setTime(10, 0)->utc(),
            'period_start' => $start->subDay()->utc(), 'period_end' => $end->utc(), 'due_date' => $due->utc(),
            'service_from' => $start->subDay()->toDateString(), 'service_until' => $end->toDateString(), 'due_on' => $due->toDateString(),
        ]);
        $migration = require database_path('migrations/2026_12_20_170300_preserve_platform_terms_and_collections.php');
        $migration->importCollections();
        $import = $source->events()->sole();
        $this->assertNull($import->reference);
        $this->assertNull($import->platform_admin_id);
        $this->withToken($token)->getJson('/api/v1/admin/overview')->assertOk()->assertJsonPath('data.collected', 99);

        $this->travelBack();
        $undo = $this->postJson("$url/{$source->id}/reverse-payment", ['revision' => 1, 'reason' => 'Wrong service start'],
            ['Idempotency-Key' => 'undo'])->assertOk()->assertJsonPath('data.revision', 2)->json('data.events.1.id');
        $correction = $this->postJson($url, $terms + ['periodStart' => $day, 'periodEnd' => $end->toDateString(),
            'replacesInvoiceId' => $source->id, 'replacesRevision' => 2, 'correctionReason' => 'Use the agreed start'],
            ['Idempotency-Key' => 'replace'])->assertCreated()->assertJsonPath('data.priorPayment.reversalId', $undo)
            ->assertJsonPath('data.priorPayment.requiresBankEvidence', true)->assertJsonPath('data.priorPayment.date', $day)
            ->assertJsonPath('data.priorPayment.reference', null)->json('data.id');

        $this->travelTo($start->setTime(12, 0)->utc());
        $this->getJson('/api/v1/admin/overview')->assertOk()->assertJsonPath('data.collected', 0);
        $this->travelBack();

        return [$source->refresh(), PlatformInvoice::findOrFail($correction), PlatformInvoice::findOrFail($ordinary), $undo, $day];
    }

    private function afterCompetingBankPayment(Closure $request, Closure $winner, PlatformAdmin $waiting, string $tenantId): TestResponse
    {
        $isolation = DB::selectOne("SHOW SESSION VARIABLES WHERE Variable_name IN ('transaction_isolation', 'tx_isolation')");
        $this->assertSame('REPEATABLE-READ', $isolation?->Value);
        $lockedTenant = null;
        DB::listen(static function (QueryExecuted $event) use (&$lockedTenant): void {
            if ($lockedTenant === null && str_contains($event->sql, 'from `tenants`') && str_contains(strtolower($event->sql), 'for update')) {
                $lockedTenant = [$event->connection->transactionLevel(), $event->bindings[0]];
            }
        });
        $response = $this->afterCompetingPost($request, $winner, 200, function (QueryExecuted $event) use ($waiting, $tenantId): bool {
            if (! str_contains($event->sql, 'from `platform_admins`') || ! str_contains(strtolower($event->sql), 'for update')) {
                return false;
            }
            // Pin the old view before the missing retry key can gap-lock the other administrator's audit insert.
            $this->assertSame(1, $event->connection->transactionLevel());
            $this->assertSame($waiting->id, $event->bindings[0]);
            $this->assertSame(0, PlatformInvoice::where('tenant_id', $tenantId)->where('status', 'paid')->count());

            return true;
        });
        $this->assertSame([1, $tenantId], $lockedTenant);

        return $response;
    }

    private function billingAdmin(string $name): array
    {
        $admin = PlatformAdmin::create(['name' => $name, 'email' => "$name@example.test", 'password' => Str::random(32), 'active' => true]);

        return [$admin, $admin->createToken($name, ['admin.tenants.manage', 'admin.billing.manage'])->plainTextToken];
    }

    private function afterCompetingAdminPost(
        Closure $request,
        Closure $winner,
        PlatformAdmin $actor,
        int $expected = 200,
        string $planBinding = 'plan_pro',
    ): TestResponse {
        $isolation = DB::selectOne("SHOW SESSION VARIABLES WHERE Variable_name IN ('transaction_isolation', 'tx_isolation')");
        $this->assertSame('REPEATABLE-READ', $isolation?->Value);
        $firstLock = null;
        DB::listen(static function (QueryExecuted $event) use (&$firstLock): void {
            if ($firstLock !== null) {
                return;
            }
            // A tenant insert takes a row lock even without an explicit SELECT FOR UPDATE.
            if (str_starts_with(strtolower($event->sql), 'insert into `tenants`')) {
                $firstLock = ['tenants', 'insert'];
            } elseif (preg_match('/from `(platform_plans|tenants|platform_subscriptions)` .*for update/i', $event->sql, $match)) {
                $firstLock = [$match[1], $event->bindings[0] ?? null];
            }
        });
        $response = $this->afterCompetingPost($request, $winner, $expected, function (QueryExecuted $event) use ($actor): bool {
            if (! str_contains($event->sql, 'from `platform_admins`') || ! str_contains(strtolower($event->sql), 'for update')) {
                return false;
            }
            // Pin the old snapshot after locking this actor, before a missing retry key can gap-lock the winner's audit.
            $this->assertSame(1, $event->connection->transactionLevel());
            $this->assertSame($actor->id, $event->bindings[0]);
            $this->assertSame(0, PlatformAuditLog::count());

            return true;
        });
        $this->assertSame(['platform_plans', $planBinding], $firstLock, 'Both writers must lock the destination plan before the tenant.');

        return $response;
    }

    private function afterCompetingBranchPost(Closure $request, Closure $winner, int $expected): TestResponse
    {
        // The waiting HTTP request has authenticated but has not yet taken the store lock or read a snapshot.
        return $this->afterCompetingPost($request, $winner, $expected, static fn (QueryExecuted $event) => str_contains($event->sql, 'from `tenants`')
            && str_contains(strtolower($event->sql), 'lock in share mode'));
    }

    private function afterCompetingPost(Closure $request, Closure $winner, int $expected, Closure $atLock): TestResponse
    {
        $status = null;
        DB::listen(function (QueryExecuted $event) use (&$status, $winner, $atLock): void {
            if ($status === null && $atLock($event)) {
                $status = 0;
                $status = Concurrency::driver('process')->run([$winner])[0];
            }
        });
        $response = $request();
        $this->assertSame($expected, $status, 'The competing HTTP request must commit at the selected lock.');

        return $response;
    }

    private function assertCashCollectionOnce(CashSession $session, Customer $customer, string $cashier, array $decision, bool $reviewed = true): void
    {
        $entry = $customer->debtMovements()->sole();
        $op = $decision['operation'];
        $register = $op['body']['expectedRegisterId'];
        $operator = BusinessAuditLog::where('action', 'payment.interrupted')->sole()->user_id;
        Auth::forgetGuards();
        $this->withToken($cashier);
        if ($reviewed) {
            $changed = $decision;
            $changed['operation']['body']['amount'] = 6.06;
            $this->postJson(self::OWNER_SETTLEMENT, $changed)->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');
            $this->postJson(self::OWNER_SETTLEMENT, $decision)->assertOk()->assertJsonPath('data.id', $entry->id);
        }
        $this->postJson('/api/v1/'.$op['path'], $op['body'], ['Idempotency-Key' => $op['idempotencyKey']])
            ->assertOk()->assertJsonPath('data.id', $entry->id)->assertJsonPath('data.balanceAfter', 13.95);
        $this->assertSame(13.95, $customer->fresh()->total_debt);
        $this->assertDatabaseCount('customer_debt_movements', 1);
        $this->assertSame([$session->store_id, $session->id, $operator, $op['idempotencyKey'], 6.05],
            [$entry->store_id, $entry->cash_session_id, $entry->created_by_user_id, $entry->idempotency_key, $entry->amount]);
        $this->assertDatabaseCount('cash_drawer_events', 2);
        $this->assertDatabaseHas('cash_drawer_events', [
            'store_id' => $session->store_id, 'cash_session_id' => $session->id, 'register_id' => $register, 'created_by_user_id' => $operator,
            'type' => 'collection', 'source_type' => 'customer_debt_movement', 'source_id' => $entry->id, 'amount' => 6.05,
        ]);
        if (! $reviewed) {
            $this->assertDatabaseMissing('business_audit_logs', ['action' => 'settlement.recorded']);

            return;
        }
        $audit = BusinessAuditLog::where('action', 'settlement.recorded')->sole();
        $this->assertSame([$session->store_id, $entry->id, $operator, $session->opened_by_user_id, $register, 'تم عد النقد'],
            [$audit->store_id, $audit->target_id, $audit->user_id, $audit->metadata['approvedByUserId'], $audit->metadata['registerId'], $audit->metadata['reason']]);
    }

    public static function closingOrder(): array
    {
        return ['payment before count' => [true], 'count before payment' => [false]];
    }

    private function sentPurchaseFixture(): array
    {
        [$store, $user, , $product] = $this->fixture();
        $abilities = ['inventory.adjust', 'bills.pay', 'store:'.$store->id];
        $this->withToken($user->createToken('reader', $abilities)->plainTextToken);
        $writer = $user->createToken('writer', $abilities)->plainTextToken;
        $supplier = $store->suppliers()->create(['name' => 'Supplier']);
        $base = '/api/v1/purchase-orders';
        $order = $this->postJson($base, [
            'supplierId' => $supplier->id, 'items' => [['productId' => $product->id, 'quantity' => 10, 'unitCost' => 4]],
        ], ['Idempotency-Key' => 'draft'])->assertCreated()->json('data');
        $this->postJson("$base/{$order['id']}/send", ['expectedRevision' => 1])
            ->assertOk()->assertJsonPath('data.status', 'sent')->assertJsonPath('data.revision', 2);
        $this->assertSame(2.0, $product->refresh()->stock_qty);
        $receipt = [
            'expectedRevision' => 2, 'supplierInvoiceNumber' => 'INV-1', 'createBill' => true, 'billTotal' => 40,
            'items' => [[
                'itemId' => $order['items'][0]['id'], 'acceptedQuantity' => 10, 'damagedQuantity' => 0,
                'rejectedQuantity' => 0, 'backorderedQuantity' => 0, 'unitCost' => 4,
            ]],
        ];

        return [$product, $writer, $order, $receipt];
    }

    private function sentTransferFixture(int $units = 10): array
    {
        [$source,$user,,$product] = $this->fixture();
        $destination = Store::create(['tenant_id' => $source->tenant_id, 'name' => 'Second', 'currency' => 'ILS']);
        $user->stores()->attach($destination->id, ['role' => 'manager']);
        $to = $product->replicate();
        $to->fill(['store_id' => $destination->id, 'stock_qty' => 0, 'category_id' => null, 'sku' => '007'])->save();
        $transfer = InventoryTransfer::create(['tenant_id' => $source->tenant_id, 'source_store_id' => $source->id, 'destination_store_id' => $destination->id,
            'created_by_user_id' => $user->id, 'transfer_number' => 'TR-000001', 'status' => 'sent', 'revision' => 2, 'sent_at' => now()]);
        $item = $transfer->items()->create(['source_product_id' => $product->id, 'destination_product_id' => $to->id,
            'product_name' => 'Item', 'sku' => '007', 'unit' => 'piece', 'requested_quantity' => $units, 'sent_quantity' => $units]);

        return [$source, $destination, $user, $product, $to, $transfer, $item];
    }

    private function branchPost(string $path, string $token, string $key, array $body, string $method = 'POST', ?string $recovery = null): Closure
    {
        return static function () use ($path, $token, $key, $body, $method, $recovery): int {
            $request = Request::create($path, $method, [], [], [], [
                'HTTP_AUTHORIZATION' => 'Bearer '.$token, 'HTTP_ACCEPT' => 'application/json',
                ...($recovery ? ['HTTP_X_CHECKOUT_RECOVERY' => $recovery] : []),
                'HTTP_IDEMPOTENCY_KEY' => $key, 'CONTENT_TYPE' => 'application/json',
            ], json_encode($body, JSON_THROW_ON_ERROR));

            return app(Kernel::class)->handle($request)->getStatusCode();
        };
    }

    private function getDuringCommit(string $path, string $afterSelect, Closure $write, int $expectedStatus = 201): TestResponse
    {
        // MySQL and MariaDB use different names for the connection's isolation variable.
        $isolation = DB::selectOne("SHOW SESSION VARIABLES WHERE Variable_name IN ('transaction_isolation', 'tx_isolation')");
        $this->assertSame('REPEATABLE-READ', $isolation?->Value);

        // QueryExecuted fires after fetching the rows, before Eloquent starts the next SELECT.
        $status = null;
        DB::listen(function ($event) use (&$status, $afterSelect, $write): void {
            if ($status === null && str_contains($event->sql, $afterSelect)) {
                $status = 0;
                $status = Concurrency::driver('process')->run([$write])[0];
            }
        });
        $response = $this->getJson($path)->assertOk();
        $this->assertSame($expectedStatus, $status, "The writer must commit after $afterSelect during the GET.");

        return $response;
    }

    private function postAfterConcurrentCommit(Closure $request, Closure $otherBranch, Closure $countBefore, int $expected = 201): TestResponse
    {
        // Establish the snapshot before either branch locks the stores. Keep the request's
        // transaction outermost so MariaDB can restart the write on a snapshot conflict.
        $status = null;
        Event::listen(TransactionBeginning::class, function (TransactionBeginning $event) use (&$status, $otherBranch, $countBefore): void {
            if ($status === null && $event->connection->transactionLevel() === 1) {
                $this->assertSame(0, $countBefore());
                $status = Concurrency::driver('process')->run([$otherBranch])[0];
            }
        });
        $response = $request();
        $this->assertSame($expected, $status, 'The other write must commit during this request.');

        return $response;
    }

    private function fixture(): array
    {
        $tenant = Tenant::create(['company_code' => 'race-shop', 'name' => 'Race', 'owner_name' => 'Owner', 'owner_email' => 'race@test.local', 'plan' => 'trial', 'status' => 'active']);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => 'Store', 'currency' => 'ILS']);
        $user = User::create(['tenant_id' => $tenant->id, 'name' => 'Owner', 'username' => 'owner', 'password' => 'password123', 'active' => true]);
        $user->stores()->attach($store->id, ['role' => 'owner']);
        $category = Category::create(['store_id' => $store->id, 'name' => 'Products', 'sort_order' => 0, 'active' => true]);
        $product = Product::create(['store_id' => $store->id, 'category_id' => $category->id, 'name' => 'Item', 'price' => 10, 'cost' => 4, 'active' => true, 'track_stock' => true, 'stock_qty' => 2, 'low_stock_threshold' => 0, 'unit' => 'piece', 'product_type' => 'retail_item']);
        $session = CashSession::create(['store_id' => $store->id, 'opened_by_user_id' => $user->id, 'opened_at' => now(), 'opening_float' => 0, 'status' => 'open', 'open_key' => $store->id]);

        return [$store, $user, $session, $product];
    }
}
