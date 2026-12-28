<?php

namespace Tests\Feature;

use App\Models\BusinessAuditLog;
use App\Models\Category;
use App\Models\Product;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class ControlledDiscountApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_a_fractional_cashier_limit_allows_the_exact_cent_boundary_only(): void
    {
        [$store, , $token, $product] = $this->fixture('cashier');
        $product->update(['price' => 50]);
        $input = $this->payload($this->openSession($token), $product);
        foreach ([57, 912] as $limit) {
            $store->update(['settings' => ['discounts' => ['cashierMaxPercent' => $limit / 100]]]);
            foreach ([$limit - 1, $limit, $limit + 1] as $cents) {
                $input['orderDiscount'] = ['type' => 'fixed', 'value' => $cents / 100, 'reasonCode' => 'promotion'];
                $input['payments'][0]['amount'] = (10000 - $cents) / 100;
                $result = $this->withHeader('Idempotency-Key', 'limit-'.$cents)->postJson('/api/v1/orders', $input);
                if ($cents <= $limit) {
                    $result->assertCreated()->assertJsonPath('data.discount', $cents / 100);
                } else {
                    $result->assertUnprocessable()->assertJsonValidationErrors('approval', 'error.fields');
                }
            }
        }
        $this->assertDatabaseCount('orders', 4);
    }

    public function test_line_and_order_discounts_are_recalculated_allocated_and_reported(): void
    {
        $saleTime = CarbonImmutable::parse('2026-12-28T23:10:59Z');
        $this->travelTo($saleTime);
        [, , $token, $product] = $this->fixture('owner');
        $session = $this->openSession($token);
        $payload = $this->payload($session, $product);
        $payload['items'][0]['discount'] = [
            'type' => 'percentage', 'value' => 10, 'reasonCode' => 'damaged',
        ];
        $payload['orderDiscount'] = [
            'type' => 'percentage', 'value' => 25, 'reasonCode' => 'promotion',
        ];
        $payload['payments'][0]['amount'] = 13.50;

        $order = $this->withToken($token)->withHeader('Idempotency-Key', 'controlled-1')
            ->postJson('/api/v1/orders', $payload)->assertCreated()
            ->assertJsonPath('data.createdAt', $saleTime->toISOString())
            ->assertJsonPath('data.seller.timezone', 'Asia/Hebron')
            ->assertJsonPath('data.subtotal', 20)
            ->assertJsonPath('data.discount', 6.5)
            ->assertJsonPath('data.total', 13.5)
            ->assertJsonPath('data.items.0.lineDiscount', 2)
            ->assertJsonPath('data.items.0.orderDiscountShare', 4.5)
            ->assertJsonPath('data.items.0.discount.reasonCode', 'damaged')
            ->assertJsonPath('data.orderDiscount.reasonCode', 'promotion')
            ->json('data');

        $this->assertDatabaseHas('order_items', [
            'order_id' => $order['id'], 'line_discount' => 2,
            'order_discount_share' => 4.5, 'discount_share' => 6.5,
            'discount_reason_code' => 'damaged',
        ]);

        $receiptDay = $saleTime->setTimezone($order['seller']['timezone'])->toDateString();
        $this->assertSame('2026-12-29', $receiptDay);
        $this->withToken($token)->getJson('/api/v1/reports/daily?date=2026-12-28')
            ->assertOk()->assertJsonPath('data.date', '2026-12-28')
            ->assertJsonPath('data.totalOrders', 0)->assertJsonPath('data.discountBreakdown', []);
        $this->withToken($token)->getJson('/api/v1/reports/daily?date='.$receiptDay)
            ->assertOk()->assertJsonPath('data.date', $receiptDay)
            ->assertJsonPath('data.totalOrders', 1)->assertJsonPath('data.totalDiscount', 6.5)
            ->assertJsonCount(2, 'data.discountBreakdown')
            ->assertJsonFragment(['reasonCode' => 'damaged', 'amount' => 2, 'count' => 1])
            ->assertJsonFragment(['reasonCode' => 'promotion', 'amount' => 4.5, 'count' => 1]);
    }

    public function test_discount_reason_and_percentage_are_server_validated(): void
    {
        [, , $token, $product] = $this->fixture('owner');
        $session = $this->openSession($token);
        $payload = $this->payload($session, $product);
        $payload['orderDiscount'] = ['type' => 'percentage', 'value' => 101, 'reasonCode' => 'promotion'];

        $this->withToken($token)->withHeader('Idempotency-Key', 'bad-percent')
            ->postJson('/api/v1/orders', $payload)->assertUnprocessable();

        $payload['orderDiscount'] = ['type' => 'fixed', 'value' => 1, 'reasonCode' => 'other'];
        $payload['payments'][0]['amount'] = 19;
        $this->withToken($token)->withHeader('Idempotency-Key', 'missing-note')
            ->postJson('/api/v1/orders', $payload)->assertUnprocessable()
            ->assertJsonFragment(['A note is required for the other reason.']);
        $this->assertDatabaseCount('orders', 0);
    }

    public function test_cashier_limit_requires_single_use_manager_approval(): void
    {
        [$store, $cashier, $token, $product] = $this->fixture('cashier');
        $manager = User::create([
            'tenant_id' => $store->tenant_id, 'name' => 'Manager', 'username' => 'manager',
            'password' => 'password123', 'active' => true,
        ]);
        $manager->stores()->attach($store->id, ['role' => 'manager', 'pin' => Hash::make('1234')]);
        $session = $this->openSession($token);
        $payload = $this->payload($session, $product);
        $payload['orderDiscount'] = ['type' => 'percentage', 'value' => 20, 'reasonCode' => 'complaint'];
        $payload['payments'][0]['amount'] = 16;

        $this->withToken($token)->withHeader('Idempotency-Key', 'approval-1')
            ->postJson('/api/v1/orders', $payload)->assertUnprocessable()
            ->assertJsonPath('error.fields.approval.0', 'Manager approval is required for this action.');

        $grant = $this->withToken($token)->postJson('/api/v1/staff/approvals', [
            'approverUserId' => $manager->id, 'pin' => '1234', 'action' => 'pos.discount',
            'operation' => ['path' => 'orders', 'body' => $payload, 'total' => 16, 'discount' => 4],
        ])->assertCreated()->json('data.token');

        $this->withToken($token)->withHeaders([
            'Idempotency-Key' => 'approval-1', 'X-Approval-Token' => $grant,
        ])->postJson('/api/v1/orders', $payload)->assertCreated()->assertJsonPath('data.total', 16);
        $this->assertDatabaseHas('orders', [
            'cashier_id' => $cashier->id, 'discount' => 4,
            'discount_approved_by_user_id' => $manager->id,
        ]);

        $this->withToken($token)->withHeaders([
            'Idempotency-Key' => 'approval-2', 'X-Approval-Token' => $grant,
        ])->postJson('/api/v1/orders', $payload)->assertUnprocessable();
    }

    public function test_discount_grant_cannot_be_reused_for_different_items_reasons_or_tender_and_expires_unused(): void
    {
        [$store, , $token, $product] = $this->fixture('cashier');
        $manager = User::create(['tenant_id' => $store->tenant_id, 'name' => 'Manager', 'username' => 'supervisor', 'password' => 'password123', 'active' => true]);
        $manager->stores()->attach($store, ['role' => 'manager', 'pin' => Hash::make('1234')]);
        $body = $this->payload($this->openSession($token), $product);
        $body['orderDiscount'] = ['type' => 'fixed', 'value' => 5, 'reasonCode' => 'promotion'];
        $body['payments'][0] = ['method' => 'card', 'amount' => 15];
        $intent = ['path' => 'orders', 'body' => $body, 'total' => 15, 'discount' => 5];
        $auth = ['approverUserId' => $manager->id, 'pin' => '1234', 'action' => 'pos.discount'];
        $grant = $this->withToken($token)->postJson('/api/v1/staff/approvals', $auth + ['operation' => $intent])->assertCreated()->json('data.token');
        $this->withHeader('X-Approval-Token', $grant)->withHeader('Idempotency-Key', 'a');
        $body['payments'][0]['terminalConfirmed'] = true;
        $cash = $body;
        $cash['payments'] = [['method' => 'cash', 'amount' => 15, 'tenderedAmount' => 15, 'changeAmount' => 0]];
        $this->postJson('/api/v1/orders', $cash)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['approval']]]);
        $otherReason = $body;
        $otherReason['orderDiscount']['reasonCode'] = 'complaint';
        $this->postJson('/api/v1/orders', $otherReason)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['approval']]]);
        $bigger = $body;
        $bigger['items'][0]['quantity'] = 3;
        $bigger['payments'][0]['amount'] = 25;
        $this->postJson('/api/v1/orders', $bigger)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['approval']]]);
        $this->assertDatabaseCount('orders', 0);
        $this->assertDatabaseHas('approval_grants', ['approved_by_user_id' => $manager->id, 'used_at' => null]);
        $this->travel(121)->seconds();
        $this->postJson('/api/v1/orders', $body)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['approval']]]);
        $this->postJson('/api/v1/staff/approvals', $auth)->assertUnprocessable();
        $this->assertDatabaseCount('orders', 0);
        $next = $this->postJson('/api/v1/staff/approvals', $auth + ['operation' => $intent])->assertCreated()->json('data.token');
        $body['payments'][0]['terminalReference'] = 'terminal-local';
        $this->withHeader('X-Approval-Token', $next)->postJson('/api/v1/orders', $body)->assertCreated();
        $this->assertDatabaseCount('orders', 1);
        $this->assertSame(1, BusinessAuditLog::where('action', 'approval.used')->count());
    }

    public function test_held_discount_requires_approved_amount_when_catalog_price_changes(): void
    {
        [$store, , $token, $product] = $this->fixture('cashier');
        $manager = User::create(['tenant_id' => $store->tenant_id, 'name' => 'Manager', 'username' => 'supervisor', 'password' => 'password123', 'active' => true]);
        $manager->stores()->attach($store, ['role' => 'manager', 'pin' => Hash::make('1234')]);
        $this->openSession($token);
        $body = ['items' => [['productId' => $product->id, 'quantity' => 2]], 'paymentMethod' => 'cash',
            'orderDiscount' => ['type' => 'percentage', 'value' => 20, 'reasonCode' => 'promotion']];
        $approved = $this->withToken($token)->postJson('/api/v1/staff/approvals', [
            'approverUserId' => $manager->id, 'pin' => '1234', 'action' => 'pos.discount',
            'operation' => ['path' => 'held-orders', 'body' => $body, 'total' => 16, 'discount' => 4],
        ])->assertCreated()->json('data.token');
        $product->update(['price' => 20]);
        $this->withHeader('X-Approval-Token', $approved)->withHeader('Idempotency-Key', 'hold')
            ->postJson('/api/v1/held-orders', $body)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['approval']]]);
        $this->assertDatabaseCount('held_orders', 0);
    }

    private function payload(string $sessionId, Product $product): array
    {
        return [
            'cashSessionId' => $sessionId,
            'items' => [['productId' => $product->id, 'quantity' => 2, 'modifiers' => []]],
            'payments' => [['method' => 'card', 'terminalConfirmed' => true, 'amount' => 20]],
        ];
    }

    private function openSession(string $token): string
    {
        return $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/cash-sessions', ['openingFloat' => 20])
            ->assertCreated()->json('data.id');
    }

    private function fixture(string $role): array
    {
        $tenant = Tenant::create([
            'company_code' => 'discount-shop', 'name' => 'Discount', 'owner_name' => 'Owner',
            'owner_email' => 'owner@discount.test', 'plan' => 'trial', 'status' => 'active',
        ]);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => 'Store', 'currency' => 'ILS']);
        $user = User::create([
            'tenant_id' => $tenant->id, 'name' => ucfirst($role), 'username' => $role,
            'password' => 'password123', 'active' => true,
        ]);
        $user->stores()->attach($store->id, ['role' => $role]);
        $category = Category::create(['store_id' => $store->id, 'name' => 'Products', 'sort_order' => 0, 'active' => true]);
        $product = Product::create([
            'store_id' => $store->id, 'category_id' => $category->id, 'name' => 'Coffee',
            'price' => 10, 'cost' => 4, 'active' => true, 'track_stock' => false,
            'stock_qty' => 0, 'low_stock_threshold' => 0, 'unit' => 'piece', 'product_type' => 'retail_item',
        ]);
        $token = $this->postJson('/api/v1/auth/login', [
            'companyCode' => 'discount-shop', 'username' => $role, 'password' => 'password123',
        ])->assertOk()->json('data.token');

        return [$store, $user, $token, $product];
    }
}
