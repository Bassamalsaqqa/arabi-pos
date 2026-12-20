<?php

namespace Tests\Feature;

use App\Models\Category;
use App\Models\Product;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class DrawerAccountingTest extends TestCase
{
    use RefreshDatabase;

    public function test_mixed_day_reconciles_each_tender_once_and_closes_at_zero_next_shift(): void
    {
        [$store, $owner, $token, $product] = $this->fixture();
        $customer = $store->customers()->create(['name' => 'Sam', 'store_credit_balance' => 15, 'total_debt' => 0, 'active' => true]);
        $session = $this->openSession($token)['id'];
        $path = '/api/v1/cash-sessions/'.$session;
        $sale = $this->withHeader('Idempotency-Key', 'mixed')->postJson('/api/v1/orders', [
            'cashSessionId' => $session, 'customerId' => $customer->id,
            'items' => [['productId' => $product->id, 'quantity' => 10, 'modifiers' => []]],
            'payments' => [
                ['method' => 'cash', 'amount' => 40, 'tenderedAmount' => 50, 'changeAmount' => 10],
                ['method' => 'card', 'amount' => 25, 'terminalConfirmed' => true],
                ['method' => 'store_credit', 'amount' => 15, 'customerId' => $customer->id],
                ['method' => 'debt', 'amount' => 20, 'customerId' => $customer->id],
            ],
        ])->assertCreated()->assertJsonPath('data.total', 100)->json('data');
        $this->getJson($path.'/stats')->assertOk()->assertJsonPath('data.expectedCash', 140);
        $this->assertDatabaseHas('customers', ['id' => $customer->id, 'total_debt' => 20, 'store_credit_balance' => 0]);
        $refund = $this->quotedRefund([
            'originalOrderId' => $sale['id'], 'cashSessionId' => $session,
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']],
            'refundMethod' => 'card', 'terminalConfirmed' => true, 'reason' => 'Customer requested card', 'mode' => 'refund', 'reasonCode' => 'changed_mind',
        ]);
        $this->withHeader('Idempotency-Key', 'mixed-return')->postJson('/api/v1/orders/refunds', $refund)
            ->assertCreated()->assertJsonPath('data.total', -10);
        $this->getJson($path.'/stats')->assertJsonPath('data.expectedCash', 140);
        $collect = ['amount' => 20, 'method' => 'cash', 'cashSessionId' => $session];
        $url = "/api/v1/customers/{$customer->id}/payments";
        $first = $this->withHeader('Idempotency-Key', 'collect')->postJson($url, $collect)->assertCreated()->json('data');
        $this->postJson($url, $collect)->assertOk()->assertJsonPath('data.id', $first['id']);
        $this->assertDatabaseHas('customers', ['id' => $customer->id, 'total_debt' => 0]);
        $this->withHeader('Idempotency-Key', 'expense')->postJson('/api/v1/expenses', [
            'category' => 'Electricity', 'paymentMethod' => 'cash', 'cashSessionId' => $session, 'amount' => 7, 'reference' => 'E-7',
        ])->assertCreated();
        $supplier = $store->suppliers()->create(['name' => 'Goods']);
        $bill = $this->withHeader('Idempotency-Key', 'bill')->postJson('/api/v1/supplier-bills', [
            'supplierId' => $supplier->id, 'totalAmount' => 20, 'invoiceNumber' => 'INV-20',
        ])->assertCreated()->json('data');
        $this->withHeader('Idempotency-Key', 'settle')->postJson('/api/v1/supplier-bills/'.$bill['id'].'/payments', [
            'method' => 'cash', 'amount' => 10, 'cashSessionId' => $session,
        ])->assertCreated()->assertJsonPath('data.remainingAmount', 10);
        $drop = ['type' => 'safe_drop', 'amount' => 8, 'reasonCode' => 'safe'];
        $this->withHeader('Idempotency-Key', 'drop')->postJson($path.'/events', $drop)->assertCreated();
        $this->postJson($path.'/events', $drop)->assertOk();
        $stats = $this->getJson($path.'/stats')->assertOk()->json('data');
        $this->assertSame(135, $stats['expectedCash']);
        $this->assertSame(7, $stats['expenses']);
        $this->assertSame(1, $stats['orders']);
        $this->assertSame(1, $stats['refunds']);
        $this->assertSame(90, $stats['totalSales']);
        $this->assertSame([40, 15, 15, 20], [$stats['cashSales'], $stats['cardSales'], $stats['storeCreditSales'], $stats['debtSales']]);
        $this->assertSame([20, 10, 8], [$stats['collections'], $stats['supplierPayments'], $stats['safeDrops']]);
        $this->assertSame(6, $stats['movementCount']);
        $close = ['closingAmount' => 134.50, 'varianceReason' => 'Counted twice'];
        $this->withHeader('Idempotency-Key', 'count')->postJson($path.'/close', $close)
            ->assertOk()->assertJsonPath('data.difference', -0.5)->assertJsonPath('data.expectedCash', 135);
        $this->postJson($path.'/close', $close)->assertOk()->assertJsonPath('data.difference', -0.5);
        $this->postJson($path.'/close', ['closingAmount' => 135])->assertUnprocessable();
        $this->assertDatabaseCount('cash_drawer_events', 6);
        $this->assertSame(1, $store->cashSessions()->where('status', 'closed')->count());
        $zero = $this->withHeader('Idempotency-Key', 'zero-shift')->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated()->json('data.id');
        $this->postJson("/api/v1/cash-sessions/$zero/close", ['closingAmount' => null])->assertUnprocessable();
        $this->postJson("/api/v1/cash-sessions/$zero/close", ['closingAmount' => 0])->assertOk()->assertJsonPath('data.difference', 0);
        $this->getJson($path.'/report')->assertOk()->assertJsonPath('data.stats', $stats);
    }

    public function test_blind_open_drawer_does_not_disclose_totals_or_event_rows(): void
    {
        [$store, , $token, $product] = $this->fixture();
        $store->update(['settings' => ['cashControl' => ['blindClose' => true]]]);
        $session = $this->openSession($token);
        $this->sale($token, $session['id'], $product, 'cash', 1);
        $path = '/api/v1/cash-sessions/'.$session['id'];
        $this->getJson($path.'/stats')->assertOk()->assertJsonPath('data.blindClose', true)
            ->assertJsonPath('data.expectedCash', null)->assertJsonPath('data.cashSales', null);
        $this->getJson($path.'/report')->assertForbidden();
        $this->getJson($path.'/events')->assertForbidden();
        $this->postJson($path.'/close', ['closingAmount' => 108])->assertOk();
        $this->getJson($path.'/report')->assertOk()->assertJsonPath('data.stats.expectedCash', 108);
    }

    public function test_opening_balance_collection_and_reversal_are_distinct_from_sales_and_credit(): void
    {
        [$store, , $token] = $this->fixture();
        $customer = $store->customers()->create(['name' => 'Salma', 'active' => true, 'total_debt' => 0, 'store_credit_balance' => 12]);
        $path = "/api/v1/customers/{$customer->id}";
        $opening = ['amount' => 30, 'effectiveDate' => '2026-01-10', 'note' => 'Signed opening sheet'];
        $this->withToken($token)->withHeader('Idempotency-Key', 'opening')->postJson($path.'/opening-balance', $opening)
            ->assertCreated()->assertJsonPath('data.source', 'opening')->assertJsonPath('data.effectiveDate', '2026-01-10');
        $this->postJson($path.'/opening-balance', $opening)->assertOk();
        $this->withHeader('Idempotency-Key', 'different')->postJson($path.'/opening-balance', $opening)->assertUnprocessable();
        $payment = ['amount' => 12.45];
        $this->postJson($path.'/payments', $payment)->assertUnprocessable();
        $this->postJson($path.'/payments', $payment + ['method' => 'cash'])->assertUnprocessable();
        $this->postJson($path.'/payments', $payment + ['method' => 'card'])->assertUnprocessable();
        $session = $this->openSession($token)['id'];
        $payload = $payment + ['method' => 'cash', 'cashSessionId' => $session];
        $receipt = $this->withHeader('Idempotency-Key', 'pay')->postJson($path.'/payments', $payload)
            ->assertCreated()->assertJsonPath('data.method', 'cash')->assertJsonPath('data.balanceAfter', 17.55)->json('data');
        $this->postJson($path.'/payments', ['amount' => 1] + $payload)->assertUnprocessable();
        $this->getJson("/api/v1/cash-sessions/$session/stats")->assertJsonPath('data.expectedCash', 112.45);
        $reverse = $path.'/payments/'.$receipt['id'].'/reverse';
        $reason = ['reason' => 'Wrong customer'];
        $this->withHeader('Idempotency-Key', 'undo')->postJson($reverse, [])->assertUnprocessable();
        $this->postJson($reverse, $reason)->assertCreated()->assertJsonPath('data.reversalOfId', $receipt['id']);
        $this->postJson($reverse, $reason)->assertOk();
        $this->withHeader('Idempotency-Key', 'twice')->postJson($reverse, $reason)->assertUnprocessable();
        $this->getJson("/api/v1/cash-sessions/$session/stats")->assertJsonPath('data.expectedCash', 100)->assertJsonPath('data.collections', 0);
        $this->withHeader('Idempotency-Key', 'bank')->postJson($path.'/payments', ['method' => 'transfer', 'amount' => 10])->assertCreated();
        $this->getJson($path)->assertJsonPath('data.customer.totalDebt', 20)->assertJsonPath('data.customer.storeCreditBalance', 12)->assertJsonCount(4, 'data.movements');
        $this->assertDatabaseCount('orders', 0);
        $this->assertDatabaseCount('cash_drawer_events', 3);
        $this->getJson('/api/v1/customers/balances')->assertJsonPath('data.debt', 20)->assertJsonPath('data.credit', 12);
    }

    public function test_retry_safe_expense_reversal_and_supplier_references(): void
    {
        [$store, , $token] = $this->fixture();
        $session = $this->openSession($token)['id'];
        $expense = ['paymentMethod' => 'cash', 'cashSessionId' => $session, 'category' => 'Power', 'reference' => 'E1', 'amount' => 12.45];
        $this->postJson('/api/v1/expenses', $expense)->assertUnprocessable();
        $id = $this->withHeader('Idempotency-Key', 'expense')->postJson('/api/v1/expenses', $expense)->assertCreated()->json('data.id');
        $this->postJson('/api/v1/expenses', $expense)->assertOk()->assertJsonPath('data.id', $id);
        $this->postJson('/api/v1/expenses', ['amount' => 1] + $expense)->assertUnprocessable();
        $this->deleteJson("/api/v1/expenses/$id")->assertUnprocessable();
        $this->deleteJson("/api/v1/expenses/$id", ['reason' => 'Duplicate entry'])->assertOk();
        $this->deleteJson("/api/v1/expenses/$id", ['reason' => 'Duplicate entry'])->assertOk();
        $this->getJson('/api/v1/expenses?includeReversed=1')->assertJsonPath('data.0.reversalReason', 'Duplicate entry');
        $this->getJson("/api/v1/cash-sessions/$session/stats")->assertJsonPath('data.expenses', 0)->assertJsonPath('data.expectedCash', 100);
        $supplier = $store->suppliers()->create(['name' => 'Vendor']);
        $bill = ['supplierId' => $supplier->id, 'totalAmount' => 30, 'invoiceNumber' => '0'];
        $first = $this->withHeader('Idempotency-Key', 'bill')->postJson('/api/v1/supplier-bills', $bill)->assertCreated()->json('data.id');
        $this->postJson('/api/v1/supplier-bills', $bill)->assertOk()->assertJsonPath('data.id', $first);
        $this->withHeader('Idempotency-Key', 'duplicate')->postJson('/api/v1/supplier-bills', $bill)->assertUnprocessable();
        $this->getJson('/api/v1/supplier-bills/totals?supplierId=none')->assertJsonPath('data.outstanding', 30);
        $this->assertDatabaseCount('cash_drawer_events', 3);
    }

    public function test_count_rejects_ambiguous_or_oversized_denominations_and_duplicate_opening(): void
    {
        [, , $token] = $this->fixture();
        $this->withToken($token)->withHeader('Idempotency-Key', 'start');
        $id = $this->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated()->json('data.id');
        $this->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertOk()->assertJsonPath('data.id', $id);
        $path = "/api/v1/cash-sessions/$id/close";
        $this->postJson($path, ['closingAmount' => 0, 'denominations' => [['value' => 1, 'count' => 0]]])->assertUnprocessable();
        $this->postJson($path, ['denominations' => [['value' => '1.123', 'count' => 1]]])->assertUnprocessable();
        $this->postJson($path, ['denominations' => [['value' => 1, 'count' => 1], ['value' => '1.00', 'count' => 2]]])->assertUnprocessable();
        $this->postJson($path, ['denominations' => [['value' => 100000, 'count' => 1000000]]])->assertUnprocessable();
        $this->postJson($path, ['denominations' => [['value' => 1, 'count' => 0]]])->assertOk()->assertJsonPath('data.difference', 0);
    }

    private function sale(string $token, string $sessionId, Product $product, string $method, int $quantity, ?string $customerId = null): array
    {
        $total = $quantity * 10 - 2;
        $payment = ['method' => $method, 'amount' => $total];
        if ($method === 'card') {
            $payment['terminalConfirmed'] = true;
        }
        if ($method === 'cash') {
            $payment += ['tenderedAmount' => 20, 'changeAmount' => 20 - $total];
        }
        if ($method === 'debt') {
            $payment['customerId'] = $customerId;
        }
        $payload = [
            'cashSessionId' => $sessionId, 'items' => [[
                'productId' => $product->id, 'quantity' => $quantity, 'modifiers' => [],
            ]],
            'orderDiscount' => ['type' => 'fixed', 'value' => 2, 'reasonCode' => 'promotion'],
            'payments' => [$payment], 'customerId' => $customerId,
        ];

        return $this->withToken($token)->withHeader('Idempotency-Key', 'sale-'.$method)
            ->postJson('/api/v1/orders', $payload)->assertCreated()->json('data');
    }

    private function openSession(string $token): array
    {
        return $this->withToken($token)->postJson('/api/v1/cash-sessions', ['openingFloat' => 100])
            ->assertCreated()->json('data');
    }

    /** @return array{Store, User, string, Product} */
    private function fixture(): array
    {
        $tenant = Tenant::create(['company_code' => 'cash-control', 'name' => 'POS', 'owner_name' => 'Owner', 'owner_email' => 'owner@cash.test', 'plan' => 'trial', 'status' => 'active']);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => 'Store', 'currency' => 'ILS']);
        $user = User::create(['tenant_id' => $tenant->id, 'name' => 'Owner', 'username' => 'owner', 'password' => 'password123', 'active' => true]);
        $user->stores()->attach($store->id, ['role' => 'owner']);
        $category = Category::create(['store_id' => $store->id, 'name' => 'Products', 'sort_order' => 0, 'active' => true]);
        $product = Product::create(['store_id' => $store->id, 'category_id' => $category->id, 'name' => 'Coffee', 'price' => 10, 'cost' => 4, 'active' => true, 'track_stock' => true, 'stock_qty' => 10, 'low_stock_threshold' => 2, 'unit' => 'piece', 'product_type' => 'retail_item']);
        $token = $this->postJson('/api/v1/auth/login', ['companyCode' => 'cash-control', 'username' => 'owner', 'password' => 'password123'])
            ->assertOk()->json('data.token');

        return [$store, $user, $token, $product];
    }
}
