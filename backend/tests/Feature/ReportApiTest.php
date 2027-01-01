<?php

namespace Tests\Feature;

use App\Models\Category;
use App\Models\Customer;
use App\Models\Expense;
use App\Models\IntegrationIncident;
use App\Models\Product;
use App\Models\StockMovement;
use App\Models\Store;
use App\Models\Supplier;
use App\Models\SupplierBill;
use App\Models\Tenant;
use App\Models\User;
use App\Support\StoreTime;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ReportApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_daily_report_uses_snapshots_and_nets_refunds_and_expenses(): void
    {
        [$token, $product] = $this->fixture();
        $session = $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/cash-sessions', ['openingFloat' => 100])->assertCreated()->json('data');
        $sale = $this->withToken($token)->withHeader('Idempotency-Key', 'report-sale')->postJson('/api/v1/orders', [
            'cashSessionId' => $session['id'],
            'items' => [['productId' => $product->id, 'quantity' => 2, 'modifiers' => []]],
            'orderDiscount' => ['type' => 'fixed', 'value' => 2, 'reasonCode' => 'promotion'],
            'payments' => [['method' => 'cash', 'amount' => 18, 'tenderedAmount' => 20, 'changeAmount' => 2]],
        ])->assertCreated()->json('data');
        $this->withToken($token)->withHeader('Idempotency-Key', 'report-refund')->postJson('/api/v1/orders/refunds', $this->quotedRefund([
            'originalOrderId' => $sale['id'], 'cashSessionId' => $session['id'],
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']], 'refundMethod' => 'cash',
            'reasonCode' => 'changed_mind', 'mode' => 'refund',
        ]))->assertCreated();
        $this->withToken($token)->withHeader('Idempotency-Key', 'expense-report')->postJson('/api/v1/expenses', [
            'category' => 'Internet', 'amount' => 3, 'paymentMethod' => 'card', 'reference' => 'CARD1',
        ])->assertCreated();

        $date = StoreTime::today($product->store);
        $this->withToken($token)->getJson('/api/v1/reports/daily?date='.$date)->assertOk()
            ->assertJsonPath('data.totalSales', 9)->assertJsonPath('data.totalOrders', 1)
            ->assertJsonPath('data.totalCash', 9)->assertJsonPath('data.totalCard', 0)
            ->assertJsonPath('data.totalDiscount', 2)->assertJsonPath('data.totalExpenses', 3)
            ->assertJsonPath('data.estimatedProfit', 2)->assertJsonPath('data.topProducts.0.quantity', 1)
            ->assertJsonPath('data.topProducts.0.total', 9);
        // A completed refund stays in activity and the audit trail without crowding out alerts.
        $this->getJson('/api/v1/reports/exceptions?date='.$date)->assertOk()
            ->assertJsonFragment(['type' => 'refund']);
        $this->getJson('/api/v1/reports/exceptions?dashboard=1&date='.$date)->assertOk()
            ->assertJsonMissing(['type' => 'refund'])->assertJsonPath('data.counts.total', 0);
        $previous = $product->fresh()->stock_qty;
        $product->update(['stock_qty' => -1]);
        $this->getJson('/api/v1/reports/exceptions?dashboard=1&date='.$date)->assertOk()
            ->assertJsonPath('data.counts.total', 1)->assertJsonPath('data.items.0.type', 'negative_stock');
        $product->update(['stock_qty' => $previous]);
        $range = $this->withToken($token)->getJson('/api/v1/reports/range?from='.$date.'&to='.$date)
            ->assertOk()
            ->assertJsonPath('data.summary.netSales', 9)
            ->assertJsonPath('data.summary.grossSales', 18)
            ->assertJsonPath('data.summary.refundAmount', 9)
            ->assertJsonPath('data.summary.grossMargin', 5)
            ->assertJsonPath('data.summary.estimatedProfit', 2)
            ->assertJsonPath('data.payments.0.method', 'cash')
            ->assertJsonPath('data.payments.0.amount', 9)
            ->assertJsonPath('data.products.0.quantity', 1)
            ->assertJsonPath('data.products.0.sales', 9)
            ->assertJsonPath('data.categories.0.name', 'Products')
            ->assertJsonPath('data.categories.0.sales', 9)
            ->assertJsonPath('data.categories.0.quantity', 1)
            ->assertJsonPath('data.categories.0.unit', 'piece')
            ->assertJsonPath('data.cashiers.0.name', 'Owner')
            ->assertJsonPath('data.cashiers.0.sales', 9)
            ->assertJsonPath('data.exceptions.counts.total', 1)
            ->assertJsonPath('data.exceptions.items.0.type', 'refund')
            ->json('data');
        $this->assertSame(
            $range['summary']['netSales'],
            array_sum(array_column($range['payments'], 'amount')),
        );
        $this->assertSame(
            $range['summary']['netSales'],
            array_sum(array_column($range['products'], 'sales')),
        );

        $this->postJson("/api/v1/products/{$product->id}/stock-movements", ['reason' => 'damage', 'delta' => -1],
            ['Idempotency-Key' => 'damage'])->assertCreated();
        $product->update(['price' => 100, 'cost' => 90]);
        $this->withToken($token)->getJson('/api/v1/reports/daily?date='.$date)
            ->assertOk()->assertJsonPath('data.totalSales', 9)->assertJsonPath('data.estimatedProfit', 2)
            ->assertJsonPath('data.inventoryLosses', 4)->assertJsonPath('data.estimatedProfitAfterLosses', -2);
        $csv = $this->withToken($token)->getJson('/api/v1/reports/daily.csv?date='.$date)->assertOk()->json('data');
        $this->assertStringStartsWith("\xEF\xBB\xBF", $csv['content']);
        $this->assertStringContainsString("'=SUM(1,1)", $csv['content']);
        $rangeCsv = $this->withToken($token)->getJson('/api/v1/reports/range.csv?from='.$date.'&to='.$date)->assertOk()->json('data');
        foreach ([$csv, $rangeCsv] as $export) {
            foreach (['grossSales,18.00', 'discountAmount,2.00', 'refundAmount,9.00', 'netSales,9.00',
                'inventoryLosses,4.00', 'estimatedProfitAfterLosses,-2.00'] as $metric) {
                $this->assertStringContainsString("\r\n".$metric, $export['content']);
            }
        }
        $this->assertStringContainsString('categories', $rangeCsv['content']);
        $this->assertStringContainsString('exceptions', $rangeCsv['content']);
    }

    public function test_product_names_come_from_one_receipt_line_after_a_rename(): void
    {
        [$token, $product] = $this->fixture();
        $session = $this->withToken($token)->withHeader('Idempotency-Key', 'open')
            ->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated()->json('data');
        $this->freezeTime();
        foreach ([['Zest', 'أول'], ['Apple', 'تفاح']] as [$name, $arabic]) {
            $product->category->update(['name' => $name, 'name_ar' => $arabic]);
            User::where('tenant_id', $product->store->tenant_id)->update(['name' => $name]);
            auth()->forgetGuards();
            $product->update(['name' => $name, 'name_ar' => $arabic]);
            $this->withHeader('Idempotency-Key', 'sale-'.$name)->postJson('/api/v1/orders', [
                'cashSessionId' => $session['id'],
                'items' => [['productId' => $product->id, 'quantity' => 1]],
                'payments' => [['method' => 'cash', 'amount' => 10, 'tenderedAmount' => 10, 'changeAmount' => 0]],
            ])->assertCreated();
        }
        $product->update(['name' => 'Current', 'name_ar' => 'حالي']);
        $this->getJson('/api/v1/reports/range')->assertOk()->assertJsonCount(1, 'data.products')
            ->assertJsonPath('data.products.0.name', 'Apple')->assertJsonPath('data.products.0.nameAr', 'تفاح')
            ->assertJsonPath('data.categories.0.name', 'Apple')->assertJsonPath('data.categories.0.nameAr', null)
            ->assertJsonPath('data.cashiers.0.name', 'Apple')
            ->assertJsonPath('data.products.0.sales', 20);
        $this->getJson('/api/v1/reports/daily')->assertOk()
            ->assertJsonPath('data.topProducts.0.name', 'Apple')->assertJsonPath('data.topProducts.0.nameAr', 'تفاح');
        $this->assertStringContainsString(',Apple,2,20.00,12.00,تفاح,piece', $this->getJson('/api/v1/reports/range.csv')->assertOk()->json('data.content'));
        $product->store->orders()->orderByDesc('id')->firstOrFail()->items()->update(['name_ar' => null]);
        $this->getJson('/api/v1/reports/range')->assertOk()
            ->assertJsonPath('data.products.0.name', 'Apple')->assertJsonPath('data.products.0.nameAr', null);
    }

    public function test_discount_is_applied_once_and_cash_excludes_change(): void
    {
        [$token, $product] = $this->fixture();
        $product->update(['price' => 100]);
        $session = $this->withToken($token)->withHeader('Idempotency-Key', 'open')
            ->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated()->json('data');
        $this->withHeader('Idempotency-Key', 'discount-sale')->postJson('/api/v1/orders', [
            'cashSessionId' => $session['id'],
            'items' => [['productId' => $product->id, 'quantity' => 1]],
            'orderDiscount' => ['type' => 'fixed', 'value' => 10, 'reasonCode' => 'promotion'],
            'payments' => [['method' => 'cash', 'amount' => 90, 'tenderedAmount' => 100, 'changeAmount' => 10]],
        ])->assertCreated();
        $summary = $this->getJson('/api/v1/reports/range')->assertOk()->json('data.summary');
        foreach (['daily', 'range'] as $type) {
            $csv = $this->getJson("/api/v1/reports/$type.csv")->assertOk()->json('data.content');
            foreach (['grossSales' => 90, 'discountAmount' => 10, 'cashReceived' => 90, 'netSales' => 90] as $key => $amount) {
                $this->assertSame($amount, $summary[$key]);
                $this->assertStringContainsString("\r\n$key,$amount.00", $csv);
            }
        }
    }

    public function test_empty_period_exports_keep_average_order_value_in_money_format(): void
    {
        [$token] = $this->fixture();
        $daily = $this->withToken($token)->getJson('/api/v1/reports/daily.csv')->assertOk()->json('data.content');
        $range = $this->getJson('/api/v1/reports/range.csv')->assertOk()->json('data.content');

        $this->assertStringContainsString("\r\naverageOrderValue,0.00\r\n", $daily);
        $this->assertStringContainsString("\r\naverageOrderValue,0.00,0.00,\r\n", $range);
        $this->assertStringContainsString("\r\norderCount,0,0,\r\n", $range);
    }

    public function test_reports_keep_money_but_only_total_comparable_quantities(): void
    {
        [$token, $piece] = $this->fixture();
        $category = $piece->category;
        $category->update(['name_ar' => 'منتجات']);
        $piece->update(['name' => 'Bread', 'name_ar' => 'خبز']);
        $weight = $piece->replicate()->fill(['name' => 'Cheese', 'name_ar' => 'جبنة', 'price' => 24, 'cost' => 8, 'unit' => 'kg']);
        $weight->save();
        $session = $this->withToken($token)->withHeader('Idempotency-Key', 'open')
            ->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated()->json('data');
        $sale = $this->withHeader('Idempotency-Key', 'mixed')->postJson('/api/v1/orders', [
            'cashSessionId' => $session['id'],
            'items' => [['productId' => $piece->id, 'quantity' => 1], ['productId' => $weight->id, 'quantity' => 0.125]],
            'payments' => [['method' => 'cash', 'amount' => 13, 'tenderedAmount' => 13, 'changeAmount' => 0]],
        ])->assertCreated()->json('data');
        $weight->update(['stock_qty' => -0.125]);
        $this->getJson('/api/v1/reports/range')->assertOk()
            ->assertJsonPath('data.summary.netSales', 13)
            ->assertJsonPath('data.products.0.unit', 'piece')
            ->assertJsonPath('data.products.1.unit', 'kg')
            ->assertJsonPath('data.products.1.quantity', 0.125)
            ->assertJsonCount(1, 'data.categories')
            ->assertJsonPath('data.categories.0.nameAr', 'منتجات')
            ->assertJsonPath('data.categories.0.sales', 13)
            ->assertJsonPath('data.categories.0.margin', 8)
            ->assertJsonStructure(['data' => ['categories' => [['quantity', 'unit']]]])
            ->assertJsonPath('data.categories.0.quantity', null)
            ->assertJsonPath('data.categories.0.unit', null)
            ->assertJsonPath('data.exceptions.items.0.type', 'negative_stock')
            ->assertJsonPath('data.exceptions.items.0.label', 'Cheese')
            ->assertJsonPath('data.exceptions.items.0.nameAr', 'جبنة')
            ->assertJsonPath('data.exceptions.items.0.unit', 'kg')
            ->assertJsonPath('data.exceptions.items.0.value', -0.125);
        $csv = $this->getJson('/api/v1/reports/range.csv')->assertOk()->json('data.content');
        $this->assertStringContainsString('id,name,quantity,sales,margin,nameAr,unit', $csv);
        $this->assertStringContainsString($piece->id.',Bread,1,10.00,6.00,خبز,piece', $csv);
        $this->assertStringContainsString($weight->id.',Cheese,0.125,3.00,2.00,جبنة,kg', $csv);
        $this->assertStringContainsString($category->id.',Products,,13.00,8.00,منتجات,'."\r\n", $csv);
        $this->assertStringContainsString('negative_stock,high,'.$weight->id.',Cheese,-0.125,', $csv);
        $this->assertStringContainsString(',current,جبنة,kg', $csv);
        $daily = $this->getJson('/api/v1/reports/daily.csv')->assertOk()->json('data.content');
        $this->assertStringContainsString('productId,name,quantity,total,nameAr,unit', $daily);
        $this->assertStringContainsString($weight->id.',Cheese,0.125,3.00,جبنة,kg', $daily);

        // A legacy row with no unit must not inherit one from its neighbours.
        $category->update(['name' => 'Bakery', 'name_ar' => 'مخبوزات']);
        $items = $piece->store->orders()->findOrFail($sale['id'])->items();
        (clone $items)->where('product_id', $weight->id)->update(['unit' => null]);
        $this->getJson('/api/v1/reports/range')->assertOk()
            ->assertJsonPath('data.categories.0.name', 'Products')
            ->assertJsonPath('data.categories.0.nameAr', null)
            ->assertJsonPath('data.categories.0.quantity', null)
            ->assertJsonPath('data.categories.0.unit', null)
            ->assertJsonPath('data.categories.0.sales', 13)
            ->assertJsonPath('data.products.1.quantity', null)
            ->assertJsonPath('data.products.1.sales', 3);
        $items->update(['unit' => null]);
        $this->getJson('/api/v1/reports/range')->assertOk()
            ->assertJsonPath('data.categories.0.quantity', null)
            ->assertJsonPath('data.categories.0.sales', 13);
    }

    public function test_corrections_follow_local_posting_dates_and_preserve_fractional_costs_and_unknowns(): void
    {
        $this->travelTo(CarbonImmutable::parse('2026-03-12 21:59:00 UTC'));
        [$token, $product] = $this->fixture();
        $this->withToken($token);
        $base = ['store_id' => $product->store_id, 'product_id' => $product->id, 'balance_after' => 10,
            'reason' => 'correction', 'reference_type' => 'manual', 'delta' => -1, 'unit_cost_snapshot' => null];
        foreach (['opening', 'catalog_import'] as $type) {
            StockMovement::create(['reference_type' => $type, 'delta' => 5] + $base);
        }
        // Three units cost one cent in total, despite the rounded unit price of zero.
        $basis = ['unit_cost_snapshot' => 0, 'cost_basis_units' => 3000, 'cost_basis_cents' => 1];
        foreach (['manual', 'stock_count', 'manual'] as $type) {
            StockMovement::create(['reference_type' => $type] + $basis + $base);
        }
        $this->travel(2)->minutes();
        StockMovement::create(['delta' => 3] + $basis + $base);
        $this->getJson('/api/v1/reports/range?from=2026-03-13&to=2026-03-13')->assertOk()
            ->assertJsonPath('data.summary.inventoryLosses', -0.01)->assertJsonPath('data.summary.estimatedProfitAfterLosses', 0.01)
            ->assertJsonPath('data.comparison.summary.inventoryLosses', 0.01)->assertJsonPath('data.comparison.changes.inventoryLosses', -200);
        $this->getJson('/api/v1/reports/range?from=2026-03-12&to=2026-03-13')->assertOk()
            ->assertJsonPath('data.summary.inventoryLosses', 0)->assertJsonPath('data.hasInventoryAdjustments', true);
        StockMovement::create(['reason' => 'waste'] + $base);
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonStructure(['data' => ['inventoryLosses', 'estimatedProfitAfterLosses']])
            ->assertJsonPath('data.estimatedProfit', 0)->assertJsonPath('data.inventoryLosses', null)
            ->assertJsonPath('data.estimatedProfitAfterLosses', null);
        $csv = $this->getJson('/api/v1/reports/daily.csv')->assertOk()->json('data.content');
        $this->assertStringContainsString("\r\ninventoryLosses,\r\nestimatedProfitAfterLosses,\r\n", $csv);
        $this->getJson('/api/v1/reports/daily?date=2026-03-12')->assertOk()->assertJsonPath('data.inventoryLosses', 0.01);
    }

    public function test_large_count_gains_cannot_overflow_the_result_after_a_sale(): void
    {
        [$token, $product] = $this->fixture();
        $drawer = $this->withToken($token)->withHeader('Idempotency-Key', 'open')->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated()->json('data');
        $this->withHeader('Idempotency-Key', 'sale')->postJson('/api/v1/orders', [
            'cashSessionId' => $drawer['id'],
            'items' => [['productId' => $product->id, 'quantity' => 1, 'modifiers' => []]],
            'payments' => [['method' => 'cash', 'amount' => 10, 'tenderedAmount' => 10, 'changeAmount' => 0]],
        ])->assertCreated();
        // The gain fits integer cents. Adding the sale margin would overflow.
        foreach ([[9223372, '9999999999.99'], [1, '368639991.79']] as [$delta, $cost]) {
            StockMovement::create(['store_id' => $product->store_id, 'product_id' => $product->id,
                'balance_after' => $delta, 'reason' => 'correction', 'reference_type' => 'manual',
                'delta' => $delta, 'unit_cost_snapshot' => $cost]);
        }
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.estimatedProfit', 6)
            ->assertJsonPath('data.inventoryLosses', null)->assertJsonPath('data.estimatedProfitAfterLosses', null);
    }

    public function test_an_unrepresentable_stock_loss_does_not_break_the_sales_report(): void
    {
        [$token, $product] = $this->fixture();
        StockMovement::create(['store_id' => $product->store_id, 'product_id' => $product->id,
            'balance_after' => 0, 'reason' => 'damage', 'reference_type' => 'manual',
            'delta' => -999999999, 'unit_cost_snapshot' => 9999999999.99]);
        $this->withToken($token)->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.estimatedProfit', 0)
            ->assertJsonPath('data.inventoryLosses', null)->assertJsonPath('data.estimatedProfitAfterLosses', null);
    }

    public function test_a_damaged_return_does_not_recover_cost_and_a_missing_snapshot_hides_profit(): void
    {
        [$token,$product] = $this->fixture();
        $session = $this->withToken($token)->withHeader('Idempotency-Key', 'open')->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated()->json('data');
        $sale = $this->withHeader('Idempotency-Key', 'sale')->postJson('/api/v1/orders', [
            'cashSessionId' => $session['id'], 'items' => [['productId' => $product->id, 'quantity' => 2, 'modifiers' => []]],
            'payments' => [['method' => 'cash', 'amount' => 20, 'tenderedAmount' => 20, 'changeAmount' => 0]],
        ])->assertCreated()->json('data');
        $this->withHeader('Idempotency-Key', 'return')->postJson('/api/v1/orders/refunds', $this->quotedRefund([
            'originalOrderId' => $sale['id'], 'cashSessionId' => $session['id'],
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'damaged']],
            'refundMethod' => 'cash', 'reasonCode' => 'damaged', 'mode' => 'refund',
        ]))->assertCreated();
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.estimatedProfit', 2)
            ->assertJsonPath('data.inventoryLosses', 0)->assertJsonPath('data.estimatedProfitAfterLosses', 2);
        $this->getJson("/api/v1/products/{$product->id}/stock-balance")->assertOk()->assertJsonPath('data.returnedDamaged', 1)
            ->assertJsonMissingPath('data.changes.return');
        $product->store->orders()->findOrFail($sale['id'])->items()->update(['unit_cost_snapshot' => null]);
        $this->getJson('/api/v1/reports/range')->assertOk()->assertJsonPath('data.summary.costKnownLines', 1)->assertJsonPath('data.summary.costLines', 2)
            ->assertJsonPath('data.summary.grossMargin', null)->assertJsonPath('data.summary.estimatedProfit', null)->assertJsonPath('data.products.0.margin', null);
        $this->getJson('/api/v1/reports/daily')->assertJsonPath('data.estimatedProfit', null)->assertJsonPath('data.estimatedProfitAfterLosses', null);
    }

    public function test_cashier_cannot_read_manager_figures_or_exports(): void
    {
        [, $product] = $this->fixture();
        $store = $product->store;
        $user = User::create(['tenant_id' => $store->tenant_id, 'name' => 'Till', 'username' => 'cash', 'password' => 'password123', 'active' => true]);
        $user->stores()->attach($store->id, ['role' => 'cashier']);
        $token = $this->postJson('/api/v1/auth/login', ['companyCode' => 'reports', 'username' => 'cash', 'password' => 'password123'])->assertOk()->json('data.token');
        foreach (['daily', 'exceptions', 'range', 'daily.csv', 'range.csv', 'accountant.csv', 'entries?type=expense'] as $name) {
            $this->withToken($token)->getJson('/api/v1/reports/'.$name)->assertForbidden();
        }
    }

    public function test_historical_period_excludes_present_debts_and_uses_both_hebron_hours_at_clock_change(): void
    {
        [$token,$product] = $this->fixture();
        $store = $product->store;
        $owner = $store->users()->firstOrFail();
        $store->customers()->create(['name' => 'Still due', 'total_debt' => 20, 'active' => true]);
        $timezone = new \DateTimeZone('Asia/Hebron');
        $fall = $timezone->getTransitions(strtotime('2025-01-01 UTC'), strtotime('2026-01-01 UTC'))[2]['ts'];
        $local = CarbonImmutable::createFromTimestampUTC($fall)->setTimezone($timezone);
        foreach ([-1800, 1800] as $n => $offset) {
            $order = $store->orders()->create(['receipt_number' => 'DST-'.$n, 'idempotency_key' => 'dst-'.$n, 'request_hash' => hash('sha256', 'dst'.$n),
                'cashier_id' => $owner->id, 'cashier_name' => 'Owner', 'subtotal' => 3, 'discount' => 0, 'total' => 3, 'status' => 'completed', 'refunded_amount' => 0]);
            $order->forceFill(['created_at' => CarbonImmutable::createFromTimestampUTC($fall + $offset)])->saveQuietly();
        }
        $from = $local->toDateString();
        $to = $local->addDay()->toDateString();
        $this->withToken($token)->getJson("/api/v1/reports/range?from=$from&to=$to")->assertOk()
            ->assertJsonCount(1, 'data.hours')->assertJsonPath('data.hours.0.hour', $local->format('H:00'))->assertJsonPath('data.hours.0.sales', 6)
            ->assertJsonPath('data.comparison.range.from', $local->subDays(2)->toDateString())
            ->assertJsonPath('data.exceptions.counts.total', 0)->assertJsonPath('data.current', null)
            ->assertJsonPath('data.summary.grossMargin', null);
    }

    public function test_daily_export_includes_products_beyond_top_five_and_retains_zero_cost(): void
    {
        [$token,$product] = $this->fixture();
        $session = $this->withToken($token)->withHeader('Idempotency-Key', 'open')->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated()->json('data');
        $items = [];
        foreach (range(1, 7) as $index) {
            $copy = $product->replicate()->fill(['name' => $index === 7 ? "\t @sum" : 'Water '.$index, 'cost' => 0, 'price' => 8 - $index]);
            $copy->save();
            $items[] = ['productId' => $copy->id, 'quantity' => 1, 'modifiers' => []];
        }
        $this->withHeader('Idempotency-Key', 'all-products')->postJson('/api/v1/orders', [
            'cashSessionId' => $session['id'], 'items' => $items,
            'payments' => [['method' => 'cash', 'amount' => 28, 'tenderedAmount' => 28, 'changeAmount' => 0]],
        ])->assertCreated();
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonCount(5, 'data.topProducts')
            ->assertJsonPath('data.summary.costKnownLines', 7)->assertJsonPath('data.estimatedProfit', 28);
        $csv = $this->getJson('/api/v1/reports/daily.csv')->assertOk()->json('data.content');
        $this->assertStringContainsString("'\t @sum", $csv);
        $this->assertStringContainsString('Water 6', $csv);
    }

    public function test_a_later_void_is_posted_on_its_own_day_without_rewriting_the_original_export(): void
    {
        [$token,$product] = $this->fixture();
        $store = $product->store;
        $start = CarbonImmutable::parse('2026-01-03 23:55:00', 'Asia/Hebron')->utc();
        $this->travelTo($start);
        $session = $this->withToken($token)->withHeader('Idempotency-Key', 'open')->postJson('/api/v1/cash-sessions', ['openingFloat' => 50])->assertCreated()->json('data.id');
        $sale = $this->withHeader('Idempotency-Key', 'late')->postJson('/api/v1/orders', [
            'cashSessionId' => $session, 'items' => [['productId' => $product->id, 'quantity' => 1, 'modifiers' => []]],
            'payments' => [['method' => 'cash', 'amount' => 10, 'tenderedAmount' => 10, 'changeAmount' => 0]],
        ])->assertCreated()->json('data');
        $exports = '/api/v1/reports/accountant.csv?';
        $before = 'from=2026-01-03&to=2026-01-03';
        $after = 'from=2026-01-04&to=2026-01-04';
        $first = $this->getJson($exports.$before)->assertOk()->json('data.content');
        $this->travelTo($start->addMinutes(10));
        $this->postJson('/api/v1/orders/'.$sale['id'].'/void', ['reason' => 'Wrong ticket'])->assertOk();
        $this->assertSame($first, $this->getJson($exports.$before)->assertOk()->json('data.content'));
        $last = $this->getJson($exports.$after)->assertOk()->json('data.content');
        $this->assertSame($last, $this->getJson($exports.$after)->assertOk()->json('data.content'));
        $this->assertStringContainsString('void-'.$sale['payments'][0]['id'], $last);
        $this->assertStringContainsString('ILS,-10.00', $last);
        $this->getJson('/api/v1/reports/range?'.$before)->assertOk()->assertJsonPath('data.summary.netSales', 10)->assertJsonPath('data.summary.voidAmount', 0);
        $this->getJson('/api/v1/reports/range?'.$after)->assertOk()->assertJsonPath('data.summary.netSales', -10)
            ->assertJsonPath('data.summary.voidAmount', 10)->assertJsonPath('data.summary.refundCount', 0)
            ->assertJsonPath('data.summary.cashReturned', 0)->assertJsonPath('data.summary.orderCount', 0)->assertJsonPath('data.summary.grossMargin', -6)
            ->assertJsonPath('data.payments.0.amount', -10)->assertJsonPath('data.products.0.sales', -10)
            ->assertJsonPath('data.categories.0.margin', -6)->assertJsonPath('data.hours.0.sales', -10)
            ->assertJsonPath('data.comparison.summary.netSales', 10);
        // Only the comparison period contains a reversal from an earlier day.
        $this->getJson('/api/v1/reports/range?from=2026-01-05&to=2026-01-05')->assertOk()
            ->assertJsonPath('data.summary.netSales', 0)
            ->assertJsonPath('data.comparison.summary.priorVoidAmount', 10)
            ->assertJsonPath('data.comparison.summary.grossMargin', -6);
        $this->getJson('/api/v1/reports/range?from=2026-01-03&to=2026-01-04')->assertOk()->assertJsonPath('data.summary.netSales', 0)
            ->assertJsonPath('data.summary.voidAmount', 10)->assertJsonPath('data.summary.refundCount', 0);
        $this->getJson('/api/v1/orders?page=true&status=voided&'.$after)->assertOk()
            ->assertJsonPath('data.control.matchedAmount', 10)->assertJsonPath('data.control.netSales', 0)
            ->assertJsonPath('data.rows.0.postedAt', $start->addMinutes(10)->utc()->toISOString());
        $this->getJson('/api/v1/orders?page=true&kind=posted&'.$after)->assertJsonPath('data.control.matchedAmount', -10)
            ->assertJsonPath('data.rows.0.postedAt', $start->addMinutes(10)->utc()->toISOString());
        $this->getJson('/api/v1/orders?page=true&kind=sale&'.$before)->assertJsonPath('data.control.matchedAmount', 10);
        $this->getJson('/api/v1/cash-sessions/'.$session.'/stats')->assertJsonPath('data.expectedCash', 50);
        $this->travelBack();
    }

    public function test_legacy_restocks_discounts_and_unknown_tender_are_reconciled_only_with_evidence(): void
    {
        [$token,$product] = $this->fixture();
        $store = $product->store;
        $session = $this->withToken($token)->withHeader('Idempotency-Key', 'open')->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated()->json('data.id');
        $sale = $this->withHeader('Idempotency-Key', 'old')->postJson('/api/v1/orders', [
            'cashSessionId' => $session, 'items' => [['productId' => $product->id, 'quantity' => 1, 'modifiers' => []]],
            'orderDiscount' => ['type' => 'fixed', 'value' => 2, 'reasonCode' => 'promotion'],
            'payments' => [['method' => 'cash', 'amount' => 8, 'tenderedAmount' => 8, 'changeAmount' => 0]],
        ])->assertCreated()->json('data');
        $refund = $this->withHeader('Idempotency-Key', 'old-return')->postJson('/api/v1/orders/refunds', $this->quotedRefund([
            'originalOrderId' => $sale['id'], 'cashSessionId' => $session,
            'lines' => [['orderItemId' => $sale['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']],
            'refundMethod' => 'cash', 'reasonCode' => 'changed_mind', 'mode' => 'refund',
        ]))->assertCreated()->json('data');
        $store->orders()->findOrFail($refund['id'])->items()->update(['return_disposition' => null]);
        $store->orders()->findOrFail($sale['id'])->items()->update(['order_discount_share' => 0]);
        $customer = $store->customers()->create(['name' => 'Customer', 'total_debt' => 0, 'active' => true]);
        foreach ([null, $refund['id']] as $orderId) {
            $customer->debtMovements()->create(['store_id' => $store->id, 'type' => 'payment', 'amount' => 4, 'balance_after' => 0, 'order_id' => $orderId]);
        }
        $this->getJson('/api/v1/reports/range')->assertOk()->assertJsonPath('data.summary.grossMargin', 0)->assertJsonPath('data.products.0.margin', 0)
            ->assertJsonPath('data.discounts.0.reasonCode', 'unclassified')->assertJsonPath('data.discounts.0.amount', 2)
            ->assertJsonPath('data.summary.collections', 4)->assertJsonPath('data.summary.unclassifiedCollected', 4)
            ->assertJsonPath('data.summary.cashCollected', 0);
        $csv = $this->getJson('/api/v1/reports/accountant.csv')->assertOk()->json('data.content');
        $this->assertSame(1, substr_count($csv, ',collection,'));
        $this->assertStringContainsString(',unknown,UNKNOWN,4.00', $csv);
        StockMovement::where('store_id', $store->id)->where('reference_id', $refund['id'])->update(['delta' => 0.5]);
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.estimatedProfit', null);
    }

    public function test_first_posting_fixes_the_reporting_day_for_consecutive_exports_and_controls(): void
    {
        [$token, $product] = $this->fixture();
        $start = CarbonImmutable::parse('2026-01-03 23:55:00', 'Asia/Hebron')->utc();
        $this->travelTo($start);
        $editor = '/api/v1/store/settings?editor=1';
        $form = $this->withToken($token)->getJson($editor)->assertOk()->assertJsonPath('data.timezoneLocked', false)->json('data');
        foreach (['UTC', 'Asia/Hebron'] as $zone) {
            $form['settings']['localization']['timezone'] = $zone;
            $form = $this->patchJson($editor, $form)->assertOk()->assertJsonPath('data.settings.localization.timezone', $zone)->json('data');
        }
        $export = fn (string $day, int $controls) => $this->getJson("/api/v1/reports/accountant.csv?from=$day&to=$day&controls=$controls")
            ->assertOk()->assertJsonPath('data.timezone', 'Asia/Hebron')->json('data.content');
        $previous = [$export('2026-01-03', 0), $export('2026-01-03', 1)];
        $this->travelTo($start->addMinutes(35));
        $id = $this->postJson('/api/v1/cash-sessions', ['openingFloat' => 0], ['Idempotency-Key' => 'open'])->assertCreated()->json('data.id');
        $payment = $this->postJson('/api/v1/orders', [
            'cashSessionId' => $id, 'items' => [['productId' => $product->id, 'quantity' => 4]],
            'payments' => [['method' => 'cash', 'amount' => 40, 'tenderedAmount' => 40]],
        ], ['Idempotency-Key' => 'late'])->assertCreated()->json('data.payments.0.id');
        $this->postJson("/api/v1/cash-sessions/$id/close", ['review' => $this->drawerReview($id), 'closingAmount' => 40])->assertOk();
        $form['settings']['localization']['timezone'] = 'UTC';
        $this->patchJson($editor, $form)->assertUnprocessable()->assertJsonValidationErrors('settings.localization.timezone', 'error.fields');
        $this->patchJson('/api/v1/store/settings', ['settings' => $form['settings']])->assertUnprocessable()
            ->assertJsonValidationErrors('settings.localization.timezone', 'error.fields');
        $this->getJson($editor)->assertOk()->assertJsonPath('data.timezoneLocked', true)
            ->assertJsonPath('data.settings.localization.timezone', 'Asia/Hebron');

        $this->assertSame($previous, [$export('2026-01-03', 0), $export('2026-01-03', 1)]);
        $next = [$export('2026-01-04', 0), $export('2026-01-04', 1)];
        $this->assertSame(1, substr_count($next[0], 'payment-'.$payment));
        $this->assertStringContainsString('2026-01-04,ILS,sale,cash,40.00', $next[1]);
        $this->assertSame($next, [$export('2026-01-04', 0), $export('2026-01-04', 1)]);
        $this->travelBack();
    }

    public function test_existing_receipt_values_cannot_be_relabelled_with_another_currency(): void
    {
        [$token,$product] = $this->fixture();
        $store = $product->store;
        $session = $this->withToken($token)->withHeader('Idempotency-Key', 'open')->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated()->json('data.id');
        $this->withHeader('Idempotency-Key', 'sale')->postJson('/api/v1/orders', [
            'cashSessionId' => $session, 'items' => [['productId' => $product->id, 'quantity' => 1, 'modifiers' => []]],
            'payments' => [['method' => 'cash', 'amount' => 10, 'tenderedAmount' => 10, 'changeAmount' => 0]],
        ])->assertCreated();
        $this->withHeader('Idempotency-Key', 'expense')->postJson('/api/v1/expenses', [
            'category' => 'Rent', 'paymentMethod' => 'cash', 'cashSessionId' => $session, 'amount' => 2,
        ])->assertCreated();
        $settings = $this->getJson('/api/v1/store/settings')->assertOk()->json('data');
        $settings['currency']['code'] = 'USD';
        $this->patchJson('/api/v1/store/settings', ['settings' => $settings])->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['settings.currency.code']]]);
        $store->update(['currency' => 'USD']);
        $csv = $this->getJson('/api/v1/reports/accountant.csv')->assertOk()->json('data.content');
        $this->assertStringContainsString(',ILS,10.00', $csv);
        $this->assertStringContainsString(',ILS,-2.00', $csv);
        $this->assertStringNotContainsString(',USD,', $csv);
        $this->assertStringContainsString(',ILS', $this->getJson('/api/v1/orders.csv')->assertOk()->json('data.content'));
    }

    public function test_entries_include_reversals_without_paging_another_branch_or_repeating_a_row(): void
    {
        [$token, $product] = $this->fixture();
        $store = $product->store;
        $other = Store::create(['tenant_id' => $store->tenant_id, 'name' => 'Other', 'currency' => 'ILS']);
        $author = $store->users()->firstOrFail();
        foreach (range(1, 43) as $index) {
            $row = Expense::create(['created_by_user_id' => $author->id, 'category' => $index === 43 ? 'Other' : 'Postage', 'amount' => 1, 'payment_method' => 'cash', 'store_id' => $index === 43 ? $other->id : $store->id]);
            $row->delete();
        }
        $entries = '/api/v1/reports/entries?type=expense';
        $this->withToken($token)->getJson($entries.'&cursor=invalid')->assertUnprocessable();
        $response = $this->getJson($entries)->assertOk()->assertJsonCount(40, 'data.rows')->json('data');
        $all = $response['rows'];
        foreach ([40, 4] as $size) {
            $this->assertNotNull($response['nextCursor']);
            $response = $this->getJson($entries.'&cursor='.$response['nextCursor'])->assertOk()->assertJsonCount($size, 'data.rows')->json('data');
            $all = [...$all, ...$response['rows']];
        }
        $this->assertNull($response['nextCursor']);
        $this->assertSame(['Postage'], array_unique(array_column($all, 'label')));
        $this->assertCount(84, array_unique(array_column($all, 'id')));
        $this->assertSame(0, array_sum(array_column($all, 'amount')));
    }

    public function test_explicit_csv_download_is_a_real_file_with_the_same_rows(): void
    {
        [$token] = $this->fixture();
        foreach (['reports/daily.csv', 'reports/range.csv', 'reports/accountant.csv', 'orders.csv'] as $path) {
            $content = $this->withToken($token)->getJson('/api/v1/'.$path)->assertOk()->json('data.content');
            $download = $this->get('/api/v1/'.$path.'?download=1')->assertOk()->assertDownload();
            $this->assertSame($content, $download->streamedContent());
        }
    }

    public function test_arabic_and_literal_question_marks_survive_storage_json_and_csv(): void
    {
        [$token, $product] = $this->fixture();
        $product->category->update(['name_ar' => 'مشروبات نابلس']);
        $product->update(['name_ar' => 'قهوة بالهيل', 'sku' => 'ACCEPTANCE-001']);
        $this->assertSame('مشروبات نابلس', $product->fresh()->category->name_ar);
        $this->assertSame('قهوة بالهيل', $product->fresh()->name_ar);
        $copy = $product->replicate()->fill(['name_ar' => '?????', 'sku' => 'OTHER']);
        $copy->save();
        $session = $this->withToken($token)->withHeader('Idempotency-Key', 'open')->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated()->json('data.id');
        $this->withHeader('Idempotency-Key', 'unicode')->postJson('/api/v1/orders', [
            'cashSessionId' => $session,
            'items' => [['productId' => $product->id, 'quantity' => 1], ['productId' => $copy->id, 'quantity' => 1]],
            'payments' => [['method' => 'cash', 'amount' => 20, 'tenderedAmount' => 20, 'changeAmount' => 0]],
        ])->assertCreated();
        $url = '/api/v1/reports/range.csv';
        $csv = $this->getJson($url)->assertOk()->json('data.content');
        $this->assertStringStartsWith("\xEF\xBB\xBF", $csv);
        foreach (['مشروبات نابلس', 'قهوة بالهيل', '?????'] as $label) {
            $this->assertStringContainsString($label, $csv);
        }
        $this->assertSame($csv, $this->get($url.'?download=1')->assertOk()->streamedContent());
        $copy->update(['name_ar' => 'مياه']);
        $this->assertDatabaseHas('order_items', ['product_id' => $copy->id, 'name_ar' => '?????']);
        $this->assertSame('مياه', $copy->fresh()->name_ar);
    }

    public function test_practice_reports_mark_json_and_streamed_filenames_without_changing_rows(): void
    {
        [$token, $product] = $this->fixture();
        $product->store->tenant->forceFill(['is_practice' => true])->save();
        foreach (['orders.csv?', 'reports/daily.csv?', 'reports/range.csv?', 'reports/accountant.csv?', 'reports/accountant.csv?controls=1&'] as $path) {
            $url = '/api/v1/'.$path;
            $file = $this->withToken($token)->getJson($url)->assertOk()->json('data');
            $this->assertStringStartsWith('practice-only-', $file['filename']);
            $stream = $this->get($url.'download=1')->assertOk()->assertDownload($file['filename']);
            $this->assertSame($file['content'], $stream->streamedContent());
        }
    }

    public function test_daily_report_rejects_invalid_date(): void
    {
        [$token] = $this->fixture();
        $this->withToken($token)->getJson('/api/v1/reports/daily?date=21-07-2026')->assertUnprocessable();
        $this->withToken($token)->getJson('/api/v1/reports/range?from=2026-07-22&to=2026-07-21')->assertUnprocessable();
        $this->withToken($token)->getJson('/api/v1/reports/range?from=2025-01-01&to=2026-07-21')->assertUnprocessable();
    }

    public function test_store_timezone_controls_business_day_reports_and_today_lists(): void
    {
        [$token, $product] = $this->fixture();
        $store = $product->store;
        $store->update(['settings' => [
            'localization' => ['defaultLocale' => 'ar', 'availableLocales' => ['ar', 'en'], 'timezone' => 'Asia/Hebron'],
        ]]);
        $owner = User::where('tenant_id', $store->tenant_id)->firstOrFail();
        $outside = CarbonImmutable::parse('2026-07-20 23:30:00', 'Asia/Hebron')->utc();
        $inside = CarbonImmutable::parse('2026-07-21 00:30:00', 'Asia/Hebron')->utc();

        $outsideOrder = $store->orders()->create([
            'receipt_number' => 'R-TZ-OUT', 'idempotency_key' => 'tz-out',
            'request_hash' => hash('sha256', 'tz-out'), 'cashier_id' => $owner->id,
            'cashier_name' => $owner->name, 'subtotal' => 11, 'discount' => 0,
            'total' => 11, 'status' => 'completed', 'refunded_amount' => 0,
        ]);
        $outsideOrder->forceFill(['created_at' => $outside, 'updated_at' => $outside])->saveQuietly();
        $insideOrder = $store->orders()->create([
            'receipt_number' => 'R-TZ-IN', 'idempotency_key' => 'tz-in',
            'request_hash' => hash('sha256', 'tz-in'), 'cashier_id' => $owner->id,
            'cashier_name' => $owner->name, 'subtotal' => 22, 'discount' => 0,
            'total' => 22, 'status' => 'completed', 'refunded_amount' => 0,
        ]);
        $insideOrder->forceFill(['created_at' => $inside, 'updated_at' => $inside])->saveQuietly();

        foreach ([[$outside, 3], [$inside, 4]] as [$createdAt, $amount]) {
            $expense = Expense::create([
                'store_id' => $store->id, 'created_by_user_id' => $owner->id,
                'category' => 'Timezone fixture', 'amount' => $amount,
                'payment_method' => 'card',
            ]);
            $expense->forceFill(['created_at' => $createdAt, 'updated_at' => $createdAt])->saveQuietly();
        }

        CarbonImmutable::setTestNow(CarbonImmutable::parse('2026-07-21 12:00:00', 'Asia/Hebron')->utc());
        try {
            $this->withToken($token)->getJson('/api/v1/reports/daily?date=2026-07-21')
                ->assertOk()
                ->assertJsonPath('data.totalSales', 22)
                ->assertJsonPath('data.totalOrders', 1)
                ->assertJsonPath('data.totalExpenses', 4);
            $this->withToken($token)->getJson('/api/v1/orders?today=true')
                ->assertOk()
                ->assertJsonCount(1, 'data')
                ->assertJsonPath('data.0.receiptNumber', 'R-TZ-IN');
            $this->withToken($token)->getJson('/api/v1/expenses?today=true')
                ->assertOk()
                ->assertJsonCount(1, 'data')
                ->assertJsonPath('data.0.amount', 4);
        } finally {
            CarbonImmutable::setTestNow();
        }
    }

    public function test_exception_inbox_is_store_scoped_and_uses_persisted_sources(): void
    {
        [$token, $product] = $this->fixture();
        $store = $product->store;
        $product->update(['stock_qty' => -2]);
        $customer = Customer::create(['store_id' => $store->id, 'name' => 'Debt customer', 'total_debt' => 15]);
        $supplier = Supplier::create(['store_id' => $store->id, 'name' => 'Supplier']);
        $bill = SupplierBill::create([
            'store_id' => $store->id, 'supplier_id' => $supplier->id, 'supplier_name' => $supplier->name,
            'total_amount' => 30, 'paid_amount' => 0, 'remaining_amount' => 30,
            'due_date' => now()->subDay(), 'status' => 'unpaid',
        ]);
        $incident = IntegrationIncident::create([
            'store_id' => $store->id, 'integration' => 'receipt-printer',
            'operation' => 'print', 'message' => 'Printer unavailable', 'occurred_at' => now(),
        ]);
        $order = $store->orders()->create([
            'receipt_number' => 'R-EXCEPTION', 'idempotency_key' => 'exception-order',
            'request_hash' => hash('sha256', 'exception'), 'cashier_id' => User::where('tenant_id', $store->tenant_id)->firstOrFail()->id,
            'cashier_name' => 'Owner', 'subtotal' => 100, 'discount' => 20,
            'total' => 80, 'status' => 'completed', 'refunded_amount' => 0,
        ]);

        $date = StoreTime::today($product->store);
        $items = $this->withToken($token)->getJson('/api/v1/reports/range?from='.$date.'&to='.$date)
            ->assertOk()->assertJsonPath('data.exceptions.counts.high', 3)
            ->assertJsonPath('data.exceptions.counts.medium', 2)
            ->json('data.exceptions.items');
        $this->getJson('/api/v1/reports/exceptions?date='.$date)->assertOk()
            ->assertJsonPath('data.counts.high', 3)->assertJsonPath('data.counts.medium', 2)
            ->assertJsonPath('data.items', $items);
        $this->getJson('/api/v1/reports/exceptions?date=2025-01-01')->assertOk()
            ->assertJsonPath('data.counts.total', 0);
        $types = collect($items)->pluck('type');
        $this->assertContains('negative_stock', $types);
        $this->assertContains('high_discount', $types);
        $this->assertContains('customer_debt', $types);
        $this->assertContains('overdue_bill', $types);
        $this->assertContains('integration_failure', $types);
        $this->assertDatabaseHas('integration_incidents', ['id' => $incident->id, 'resolved_at' => null]);
        $this->assertSame($customer->id, collect($items)->firstWhere('type', 'customer_debt')['entityId']);
        $this->assertSame($bill->id, collect($items)->firstWhere('type', 'overdue_bill')['entityId']);
        $this->assertSame($order->id, collect($items)->firstWhere('type', 'high_discount')['entityId']);
    }

    /** @return array{string, Product} */
    private function fixture(): array
    {
        $tenant = Tenant::create(['company_code' => 'reports', 'name' => 'POS', 'owner_name' => 'Owner', 'owner_email' => 'owner@reports.test', 'plan' => 'trial', 'status' => 'active']);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => 'Store', 'currency' => 'ILS']);
        $user = User::create(['tenant_id' => $tenant->id, 'name' => 'Owner', 'username' => 'owner', 'password' => 'password123', 'active' => true]);
        $user->stores()->attach($store->id, ['role' => 'owner']);
        $category = Category::create(['store_id' => $store->id, 'name' => 'Products', 'sort_order' => 0, 'active' => true]);
        $product = Product::create(['store_id' => $store->id, 'category_id' => $category->id, 'name' => '=SUM(1,1)', 'price' => 10, 'cost' => 4, 'active' => true, 'track_stock' => true, 'stock_qty' => 10, 'low_stock_threshold' => 2, 'unit' => 'piece', 'product_type' => 'retail_item']);
        $token = $this->postJson('/api/v1/auth/login', ['companyCode' => 'reports', 'username' => 'owner', 'password' => 'password123'])->assertOk()->json('data.token');

        return [$token, $product];
    }
}
