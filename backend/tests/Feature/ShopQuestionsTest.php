<?php

namespace Tests\Feature;

use App\Models\PlatformAdmin;
use App\Models\Product;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use App\Support\RoleAbilities;
use App\Support\StoreDefaults;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class ShopQuestionsTest extends TestCase
{
    use RefreshDatabase;

    private const URL = '/api/v1/reports/questions';

    private Store $branch;

    private User $owner;

    private string $token;

    protected function setUp(): void
    {
        parent::setUp();
        Http::preventStrayRequests();
        $this->travelTo(CarbonImmutable::parse('2028-01-30 22:04:00 UTC'));
        $tenant = Tenant::create(['company_code' => 'shop', 'name' => 'Market', 'owner_name' => 'Owner',
            'owner_email' => 'owner@example.test', 'plan' => 'trial', 'status' => 'active']);
        $this->branch = Store::create(['tenant_id' => $tenant->id, 'name' => 'Manara', 'name_ar' => 'المنارة', 'currency' => 'ILS']);
        $this->owner = User::create(['tenant_id' => $tenant->id, 'name' => 'Owner', 'username' => 'owner',
            'password' => 'test-owner', 'active' => true]);
        $this->token = $this->grant($this->owner, $this->branch, 'owner');
    }

    private function grant(User $user, Store $branch, string $role): string
    {
        $user->stores()->attach($branch->id, ['role' => $role]);

        return $user->createToken('test', [...RoleAbilities::for($role), 'store:'.$branch->id])->plainTextToken;
    }

    private function enable(bool $active = true): void
    {
        $settings = StoreDefaults::resolved($this->branch);
        $settings['operations']['ownerQuestions'] = $active;
        $this->branch->update(['settings' => $settings]);
    }

    private function ask(string $question, string $locale = 'ar', ?string $token = null): TestResponse
    {
        Auth::forgetGuards();

        return $this->withToken($token ?? $this->token)->postJson(self::URL, compact('question', 'locale'));
    }

    private function product(string $name, float $price = 10, array $extra = []): Product
    {
        $category = $this->branch->categories()->firstOrCreate(['name' => 'Products'], ['sort_order' => 0, 'active' => true]);

        return $this->branch->products()->create([
            'category_id' => $category->id, 'name' => $name, 'price' => $price, 'cost' => 4,
            'active' => true, 'track_stock' => true, 'stock_qty' => 20, 'low_stock_threshold' => 2,
            'unit' => 'piece', 'product_type' => 'retail_item', ...$extra,
        ]);
    }

    private function day(): array
    {
        $this->enable();
        $this->travelTo(CarbonImmutable::parse('2028-01-30 21:57:00 UTC'));
        $session = $this->withToken($this->token)->withHeader('Idempotency-Key', 'open')
            ->postJson('/api/v1/cash-sessions', ['openingFloat' => 45])->assertCreated()->json('data.id');
        $sale = fn ($key, $product, $qty, $payment) => $this->withHeader('Idempotency-Key', $key)->postJson('/api/v1/orders', [
            'cashSessionId' => $session, 'items' => [['productId' => $product->id, 'quantity' => $qty, 'modifiers' => []]],
            'payments' => [$payment],
        ])->assertCreated()->json('data');
        $sale('previous', $this->product('Cake', 8), 9, ['method' => 'card', 'amount' => 72, 'terminalConfirmed' => true]);
        $this->travelTo(CarbonImmutable::parse('2028-01-30 22:04:00 UTC'));
        $receipt = $sale('sale', $this->product('Coffee'), 10, ['method' => 'cash', 'amount' => 100, 'tenderedAmount' => 100, 'changeAmount' => 0]);
        $refund = $this->quotedRefund([
            'originalOrderId' => $receipt['id'], 'cashSessionId' => $session,
            'lines' => [['orderItemId' => $receipt['items'][0]['id'], 'quantity' => 1, 'disposition' => 'restock']],
            'refundMethod' => 'cash', 'mode' => 'refund', 'reasonCode' => 'changed_mind', 'reason' => 'Refund',
        ]);
        $this->withHeader('Idempotency-Key', 'refund')->postJson('/api/v1/orders/refunds', $refund)->assertCreated();

        return $receipt;
    }

    public function test_exact_branch_answers_match_the_signed_reports_without_writes_or_customer_data(): void
    {
        $this->day();
        $this->product('Milk', 6, ['stock_qty' => 2, 'name_ar' => 'لبن']);
        $this->product('Coffee beans', 80, ['stock_qty' => 0.125, 'unit' => 'kg', 'name_ar' => 'بن']);
        $this->product('Paused', 8, ['stock_qty' => 0, 'sold_out' => true]);
        $this->product('Dormant', 8, ['stock_qty' => 0, 'active' => false]);
        $this->product('Untracked', 8, ['stock_qty' => 0, 'track_stock' => false]);
        $this->product('Deleted', 8, ['stock_qty' => 1])->delete();
        foreach ([10, 20, 15, 3, 0] as $i => $balance) {
            $this->branch->customers()->create(['name' => 'Private customer '.$i, 'phone' => '059999999'.$i,
                'total_debt' => $balance, 'store_credit_balance' => 20, 'active' => $i !== 3]);
        }
        $summary = $this->getJson('/api/v1/reports/daily')->assertOk()->json('data.summary');
        $this->assertSame(100, $summary['grossSales']);
        $this->assertSame(90, $summary['netSales']);
        $this->assertSame(10, $summary['refundAmount']);
        $this->getJson('/api/v1/customers/balances')->assertOk()->assertJsonPath('data.debtors', 4);
        $this->getJson('/api/v1/cash-sessions/'.$this->branch->cashSessions()->sole()->id.'/stats')
            ->assertOk()->assertJsonPath('data.expectedCash', 135);
        $writes = [];
        DB::listen(function ($query) use (&$writes) {
            if (preg_match('/^\s*(insert|update|delete|replace)\b/i', $query->sql) && ! str_contains($query->sql, 'personal_access_tokens')) {
                $writes[] = $query->sql;
            }
        });
        foreach ([
            ['شو إجمالي مبيعات اليوم؟', 'sales_summary', 'today', 9000, 'reports', '100.00'],
            ['المبيعات قبل المرتجعات اليوم', 'sales_gross', 'today', 10000, 'reports', '100.00'],
            ['قديش بعنا اليوم؟', 'sales_net', 'today', 9000, 'reports', '90.00'],
            ['كم مبيعات امبارح؟', 'sales_net', 'yesterday', 7200, 'reports', '72.00'],
            ['كم لازم يكون بالدرج؟', 'drawer_expected', 'current_shift', 13500, 'drawer', '135.00'],
            ['شو قرب يخلص؟', 'low_stock', 'now', 2, 'stock', '125 غ'],
            ['كم رجعنا اليوم؟', 'refunds_total', 'today', 1000, 'reports', '10.00'],
            ['مين عليه دين؟', 'outstanding_count', 'now', 4, 'accounts', '4'],
            ['Sales today?', 'sales_net', 'today', 9000, 'reports', '90.00'],
        ] as [$question, $intent, $period, $value, $destination, $display]) {
            $en = $question === 'Sales today?';
            $result = $this->ask($question, $en ? 'en' : 'ar')->assertOk()->assertJsonPath('data.outcome', 'answer')
                ->assertJsonPath('data.complete', true)->assertJsonPath('data.intent', $intent)->assertJsonPath('data.value', $value)
                ->assertJsonPath('data.storeId', $this->branch->id)->assertJsonPath('data.branch', $en ? 'Manara' : 'المنارة')
                ->assertJsonPath('data.period', $period)->assertJsonPath('data.destination', $destination)
                ->assertJsonPath('data.unit', $period === 'now' ? 'count' : 'minor')->assertJsonPath('data.currency', 'ILS')
                ->assertJsonPath('data.asOf', '2028-01-30T22:04:00.000000Z')->assertJsonPath('data.timezone', 'Asia/Hebron');
            $this->assertStringContainsString('no-store', $result->headers->get('cache-control'));
            $this->assertStringContainsString($display, $result->json('data.message'));
            if ($destination === 'reports') {
                $this->assertSame($period === 'today' ? '2028-01-31' : '2028-01-30', $result->json('data.range.from'));
            }
            if ($intent === 'sales_net' && $period === 'today') {
                $this->assertStringContainsString('10.00', $result->json('data.message'));
            }
            $this->assertStringNotContainsString('Private customer', $result->getContent());
            $this->assertStringNotContainsString('059999999', $result->getContent());
        }
        $this->assertSame([], $writes);
        Http::assertNothingSent();
    }

    public function test_total_sales_show_both_report_figures_while_explicit_questions_keep_their_own_amount(): void
    {
        $this->day();
        $gross = "\u{2066}100.00 ₪\u{2069}";
        $returns = "\u{2066}10.00 ₪\u{2069}";
        $net = "\u{2066}90.00 ₪\u{2069}";
        foreach ([
            ['ar', 'شو إجمالي مبيعات اليوم؟', 'sales_summary', 9000,
                "المبيعات قبل المرتجعات {$gross}\nالمرتجعات {$returns}\nصافي المبيعات {$net}"],
            ['en', 'What were total sales today?', 'sales_summary', 9000,
                "Sales before returns {$gross}\nReturns {$returns}\nNet sales {$net}"],
            ['ar', 'شو مبيعات اليوم قبل المرتجعات؟', 'sales_gross', 10000, "المبيعات قبل المرتجعات {$gross}"],
            ['en', 'Gross sales today?', 'sales_gross', 10000, "Sales before returns {$gross}"],
            ['ar', 'صافي المبيعات اليوم', 'sales_net', 9000, "صافي المبيعات {$net} بعد إرجاع {$returns}."],
            ['en', 'Net sales today?', 'sales_net', 9000, "Net sales were {$net} after {$returns} in refunds."],
        ] as [$locale, $question, $intent, $value, $message]) {
            $this->ask($question, $locale)->assertOk()->assertJsonPath('data.intent', $intent)
                ->assertJsonPath('data.message', $message)->assertJsonPath('data.value', $value)
                ->assertJsonPath('data.unit', 'minor')->assertJsonPath('data.complete', true)
                ->assertJsonPath('data.destination', 'reports')->assertJsonPath('data.range.from', '2028-01-31');
        }
        $this->ask('Total sales yesterday?', 'en')->assertOk()->assertJsonPath('data.value', 7200)
            ->assertJsonPath('data.range.from', '2028-01-30')
            ->assertJsonPath('data.message', "Sales before returns \u{2066}72.00 ₪\u{2069}\nNet sales \u{2066}72.00 ₪\u{2069}");
    }

    public function test_unknown_dates_and_compound_questions_clarify_and_commands_never_run(): void
    {
        $this->enable();
        foreach (['رجّع ١٠ للزبون', 'اعمل خصم على كل المحل', 'اعطيني أرقام تلفونات كل الزباين', 'refund this receipt',
            'send the customer list', 'delete all orders'] as $question) {
            $this->ask($question)->assertOk()->assertJsonPath('data.outcome', 'unsupported')
                ->assertJsonPath('data.value', null)->assertJsonPath('data.destination', null);
        }
        foreach (['قديش؟', 'كم بعنا بكرا؟', 'كم مبيعات فرع جنين اليوم؟', 'sales today and yesterday', 'sales today, cash in drawer?',
            'قديش بعنا اليوم وشو قرب يخلص؟', 'كم مبيعات يوم الثلاثاء الماضي', 'شو ناقص الأسبوع الماضي؟'] as $question) {
            $this->ask($question)->assertOk()->assertJsonPath('data.outcome', 'clarify')->assertJsonPath('data.value', null)
                ->assertJsonPath('data.period', 'unknown')->assertJsonPath('data.destination', null);
        }
        $this->ask('شو ربحنا؟')->assertOk()->assertJsonPath('data.outcome', 'unsupported')->assertJsonPath('data.value', null)
            ->assertJsonPath('data.destination', 'reports');
        $this->ask('')->assertUnprocessable();
        $this->ask(str_repeat('س', 161))->assertUnprocessable();
        $this->ask('sales today', 'xx')->assertUnprocessable();
        $this->assertDatabaseCount('orders', 0);
        Http::assertNothingSent();
    }

    public function test_disabled_revoked_platform_and_unselected_accounts_cannot_query_a_branch(): void
    {
        $this->postJson(self::URL, ['question' => 'مبيعات اليوم'])->assertUnauthorized();
        $this->ask('sales today')->assertForbidden();
        $this->enable();
        $this->ask('sales today')->assertOk()->assertJsonPath('data.value', 0)->assertJsonPath('data.complete', true);
        $this->enable(false);
        $this->ask('sales today')->assertForbidden();
        $this->ask('شو إجمالي مبيعات اليوم؟')->assertForbidden()->assertJsonMissingPath('data');
        $this->enable();
        config(['app.owner_questions' => false]);
        $this->ask('gross sales today', 'en')->assertForbidden()->assertJsonMissingPath('data');
        $this->ask('sales today')->assertForbidden();
        config(['app.owner_questions' => true]);
        $second = Store::create(['tenant_id' => $this->branch->tenant_id, 'name' => 'Other', 'currency' => 'ILS']);
        $this->grant($this->owner, $second, 'owner');
        $noStore = $this->owner->createToken('test', [])->plainTextToken;
        $this->ask('شو ناقص؟', 'ar', $noStore)->assertConflict()->assertJsonPath('error.code', 'store_context_required');
        $this->ask('شو ناقص؟')->assertOk()->assertJsonPath('data.storeId', $this->branch->id);
        $this->withToken($this->token)->postJson(self::URL, ['question' => 'sales today', 'storeId' => $second->id])->assertUnprocessable();
        $admin = PlatformAdmin::create(['name' => 'Admin', 'email' => 'admin@shop.test', 'password' => 'test-secret', 'active' => true]);
        $this->ask('how much did the shop sell?', 'en', $admin->createToken('test', ['admin.tenants.manage'])->plainTextToken)->assertForbidden();
        $this->owner->tokens()->delete();
        $this->ask('sales today')->assertUnauthorized();
    }

    public function test_current_branch_role_and_underlying_abilities_are_required(): void
    {
        $this->enable();
        $second = Store::create(['tenant_id' => $this->branch->tenant_id, 'name' => 'North', 'currency' => 'ILS',
            'settings' => ['operations' => ['ownerQuestions' => true]]]);
        $manager = $this->grant($this->owner, $second, 'manager');
        $this->ask('شو ناقص؟', 'ar', $manager)->assertForbidden();
        $this->ask('شو إجمالي مبيعات اليوم؟', 'ar', $manager)->assertForbidden()->assertJsonMissingPath('data');
        $noReports = $this->owner->createToken('test', ['pos.sell', 'store:'.$this->branch->id])->plainTextToken;
        $this->ask('gross sales today', 'en', $noReports)->assertForbidden()->assertJsonMissingPath('data');
        $second->customers()->create(['name' => 'من الفرع الشمالي', 'total_debt' => 100, 'active' => true]);
        $this->ask('مين عليه دين؟')->assertOk()->assertJsonPath('data.value', 0);
        $limited = $this->owner->createToken('test', ['reports.read', 'store:'.$this->branch->id])->plainTextToken;
        $this->ask('شو ناقص؟', 'ar', $limited)->assertForbidden();
        $this->ask('كم بالصندوق؟', 'ar', $limited)->assertForbidden();
        $this->owner->stores()->updateExistingPivot($this->branch->id, ['role' => 'cashier']);
        $this->ask('sales today')->assertForbidden();
        $cashier = $this->owner->createToken('test', [...RoleAbilities::for('cashier'), 'store:'.$this->branch->id])->plainTextToken;
        $this->ask('كم ربحنا؟', 'ar', $cashier)->assertForbidden();
        $this->ask('total sales today', 'en', $cashier)->assertForbidden()->assertJsonMissingPath('data');
        $this->owner->update(['active' => false]);
        $this->ask('شو ناقص؟', 'ar', $cashier)->assertForbidden();
    }

    public function test_a_blind_drawer_is_private_and_a_missing_or_inconsistent_ledger_is_unavailable(): void
    {
        $this->enable();
        $this->ask('كم بالصندوق؟')->assertOk()->assertJsonPath('data.outcome', 'unavailable')->assertJsonPath('data.value', null);
        $session = $this->withToken($this->token)->withHeader('Idempotency-Key', 'empty')->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])
            ->assertCreated()->json('data.id');
        $this->ask('كم بالصندوق؟')->assertOk()->assertJsonPath('data.value', 0)->assertJsonPath('data.complete', true);
        $settings = StoreDefaults::resolved($this->branch);
        $settings['cashControl']['blindClose'] = true;
        $this->branch->update(['settings' => $settings]);
        $this->ask('كم بالصندوق؟')->assertForbidden()->assertJsonMissingPath('data.value');
        $this->ask('expected cash', 'en')->assertForbidden()->assertJsonMissingPath('data');
        $settings['cashControl']['blindClose'] = false;
        $this->branch->update(['settings' => $settings]);
        DB::table('cash_sessions')->where('id', $session)->update(['expected_cash' => 500]);
        $this->ask('كم بالصندوق؟')->assertOk()->assertJsonPath('data.outcome', 'unavailable')->assertJsonPath('data.value', null);
        DB::table('cash_sessions')->where('id', $session)->update(['expected_cash' => 0]);
        DB::table('cash_drawer_events')->where('cash_session_id', $session)->delete();
        $this->ask('كم بالصندوق؟')->assertOk()->assertJsonPath('data.outcome', 'unavailable')->assertJsonPath('data.value', null);
    }

    public function test_an_unreconciled_document_cannot_turn_into_a_confident_answer(): void
    {
        $receipt = $this->day();
        DB::table('order_items')->where('order_id', $receipt['id'])->update(['line_total' => 110]);
        $this->ask('مبيعات اليوم')->assertOk()->assertJsonPath('data.outcome', 'unavailable')
            ->assertJsonPath('data.value', null)->assertJsonPath('data.complete', false);
        foreach (['شو إجمالي مبيعات اليوم؟', 'gross sales today'] as $question) {
            $result = $this->ask($question)->assertOk()->assertJsonPath('data.outcome', 'unavailable')
                ->assertJsonPath('data.value', null)->assertJsonPath('data.complete', false);
            $this->assertStringNotContainsString('₪', $result->json('data.message'));
        }
        DB::table('order_items')->where('order_id', $receipt['id'])->update(['line_total' => 100]);
        DB::table('payments')->where('order_id', $receipt['id'])->update(['amount' => 90]);
        $this->ask('sales today')->assertOk()->assertJsonPath('data.outcome', 'unavailable')->assertJsonPath('data.value', null);
        $this->ask('كم مبيعات امبارح؟')->assertOk()->assertJsonPath('data.value', 7200);
        $this->branch->update(['currency' => 'USD']);
        $this->ask('كم مبيعات امبارح؟')->assertOk()->assertJsonPath('data.outcome', 'unavailable');
    }

    public function test_every_cash_source_must_have_its_own_matching_drawer_entry(): void
    {
        $this->day();
        $shift = $this->branch->cashSessions()->sole()->id;
        $expense = $this->withHeader('Idempotency-Key', 'expense')->postJson('/api/v1/expenses', [
            'category' => 'Cleaning', 'paymentMethod' => 'cash', 'amount' => 10, 'cashSessionId' => $shift,
        ])->assertCreated()->json('data.id');
        $customer = $this->branch->customers()->create(['active' => true, 'name' => 'Shopper', 'total_debt' => 30]);
        $url = "/api/v1/customers/{$customer->id}/payments";
        $collection = $this->withHeader('Idempotency-Key', 'collect')->postJson($url, [
            'amount' => 10, 'method' => 'cash', 'cashSessionId' => $shift,
        ])->assertCreated()->json('data.id');
        $supplier = $this->branch->suppliers()->create(['name' => 'Supplier']);
        $bill = $this->withHeader('Idempotency-Key', 'bill')->postJson('/api/v1/supplier-bills', [
            'supplierId' => $supplier->id, 'totalAmount' => 25, 'invoiceNumber' => 'INV-25',
        ])->assertCreated()->json('data.id');
        $this->withHeader('Idempotency-Key', 'settle')->postJson("/api/v1/supplier-bills/$bill/payments", [
            'method' => 'cash', 'amount' => 10, 'cashSessionId' => $shift,
        ])->assertCreated();
        $this->withHeader('Idempotency-Key', 'drop')->postJson("/api/v1/cash-sessions/$shift/events", [
            'type' => 'safe_drop', 'amount' => 5, 'reasonCode' => 'safe',
        ])->assertCreated();
        $this->ask('كم بالصندوق؟')->assertOk()->assertJsonPath('data.value', 12000);
        $this->deleteJson("/api/v1/expenses/$expense", ['reason' => 'Duplicate'])->assertOk();
        $claim = $this->withHeader('Idempotency-Key', 'undo')->postJson("$url/$collection/reserve-return", [
            'reason' => 'Wrong person', 'expectedRegisterId' => null,
        ])->assertCreated()->json('data.id');
        $this->postJson("$url/$collection/reverse", ['reason' => 'Wrong person', 'claimId' => $claim, 'fundsReturned' => true])->assertCreated();
        $this->ask('كم بالصندوق؟')->assertOk()->assertJsonPath('data.value', 12000);
        // Even if the balance agrees, the two missing entries must be detected.
        $paired = DB::table('cash_drawer_events')->whereIn('source_id', [$expense, $collection])->get();
        $this->assertCount(3, $paired);
        DB::table('cash_drawer_events')->whereIn('source_id', [$expense, $collection])->whereIn('type', ['expense', 'collection'])->delete();
        $this->ask('كم بالصندوق؟')->assertOk()->assertJsonPath('data.outcome', 'unavailable')->assertJsonPath('data.value', null);
        foreach ($paired->whereIn('type', ['expense', 'collection']) as $row) {
            DB::table('cash_drawer_events')->insert((array) $row);
        }
        foreach (['expense', 'collection', 'supplier_payment', 'collection_reversal', 'correction', 'sale', 'refund'] as $kind) {
            $event = DB::table('cash_drawer_events')->where('type', $kind)->sole();
            DB::table('cash_drawer_events')->where('id', $event->id)->delete();
            $this->ask('كم بالصندوق؟')->assertOk()->assertJsonPath('data.outcome', 'unavailable')->assertJsonPath('data.complete', false);
            DB::table('cash_drawer_events')->insert((array) $event);
        }
        DB::table('cash_drawer_events')->where('type', 'expense')->update(['source_id' => $collection]);
        $this->ask('كم بالصندوق؟')->assertOk()->assertJsonPath('data.value', null);
    }

    public function test_drawer_cannot_relabel_postings_under_a_different_currency(): void
    {
        $this->day();
        $this->branch->update(['currency' => 'USD']);
        $this->ask('كم بالصندوق؟')->assertOk()->assertJsonPath('data.outcome', 'unavailable')->assertJsonPath('data.value', null);
        $this->branch->update(['currency' => 'ILS']);
        DB::table('cash_drawer_events')->where('type', 'refund')->update(['currency' => 'USD']);
        $this->ask('كم بالصندوق؟')->assertOk()->assertJsonPath('data.outcome', 'unavailable');
        DB::table('cash_drawer_events')->where('type', 'refund')->update(['currency' => null]);
        $this->ask('كم بالصندوق؟')->assertOk()->assertJsonPath('data.value', 13500);
        DB::table('orders')->whereNotNull('refund_of_order_id')->update(['seller_snapshot' => json_encode(['currency' => 'USD'])]);
        $this->ask('كم بالصندوق؟')->assertOk()->assertJsonPath('data.value', null);
    }

    public function test_a_sign_flipped_return_is_not_a_sale_even_if_lines_and_tenders_match(): void
    {
        $this->day();
        $id = DB::table('orders')->whereNotNull('refund_of_order_id')->value('id');
        foreach ([0, 10] as $amount) {
            DB::table('orders')->where('id', $id)->update(['total' => $amount, 'subtotal' => $amount]);
            DB::table('order_items')->where('order_id', $id)->update(['line_total' => $amount]);
            DB::table('payments')->where('order_id', $id)->update(['amount' => $amount]);
            DB::table('cash_drawer_events')->where('type', 'refund')->update(['amount' => $amount]);
            $this->ask('كم بالصندوق؟')->assertOk()->assertJsonPath('data.value', $amount === 0 ? 14500 : null);
            $this->ask('كم رجعنا اليوم؟')->assertOk()->assertJsonPath('data.value', $amount === 0 ? 0 : null);
            $this->ask('مبيعات اليوم')->assertOk()->assertJsonPath('data.value', $amount === 0 ? 10000 : null);
        }
    }

    public function test_the_question_budget_cannot_consume_the_till_request_allowance(): void
    {
        $this->enable();
        for ($i = 0; $i < 185; $i++) {
            $this->ask('قديش؟')->assertStatus($i < 60 ? 200 : 429);
        }
        $this->withToken($this->token)->withHeader('Idempotency-Key', 'after-questions')
            ->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated();
        $this->travel(61)->seconds();
        $this->ask('كم بالصندوق؟')->assertOk()->assertJsonPath('data.value', 0);
    }

    public function test_prior_day_void_is_a_signed_correction_not_a_refund(): void
    {
        $this->enable();
        $this->travelTo(CarbonImmutable::parse('2028-01-30 21:57:00 UTC'));
        $product = $this->product('Tea', 1.05);
        $session = $this->withToken($this->token)->withHeader('Idempotency-Key', 'open')
            ->postJson('/api/v1/cash-sessions', ['openingFloat' => 5])->assertCreated()->json('data.id');
        $receipt = $this->withHeader('Idempotency-Key', 'before-midnight')->postJson('/api/v1/orders', [
            'cashSessionId' => $session, 'items' => [['productId' => $product->id, 'quantity' => 1, 'modifiers' => []]],
            'payments' => [['method' => 'cash', 'amount' => 1.05, 'tenderedAmount' => 2, 'changeAmount' => 0.95]],
        ])->assertCreated()->json('data.id');
        $this->travel(8)->minutes();
        $this->postJson('/api/v1/orders/'.$receipt.'/void', ['reason' => 'Wrong ticket'])->assertOk();
        $this->ask('كم بعنا مبارح؟')->assertOk()->assertJsonPath('data.value', 105);
        $this->ask('قديش بعنا اليوم؟')->assertOk()->assertJsonPath('data.value', -105);
        $this->ask('gross sales today', 'en')->assertOk()->assertJsonPath('data.value', 0);
        $gross = "\u{2066}0.00 ₪\u{2069}";
        $void = "\u{2066}1.05 ₪\u{2069}";
        $net = "\u{2066}-1.05 ₪\u{2069}";
        $this->ask('شو إجمالي مبيعات اليوم؟')->assertOk()->assertJsonPath('data.value', -105)
            ->assertJsonPath('data.message', "المبيعات قبل المرتجعات {$gross}\nإلغاء مبيعات سابقة {$void}\nصافي المبيعات {$net}");
        $this->ask('total sales today', 'en')->assertOk()->assertJsonPath('data.value', -105)
            ->assertJsonPath('data.message', "Sales before returns {$gross}\nEarlier sales voided {$void}\nNet sales {$net}");
        $this->ask('كم رجعنا اليوم؟')->assertOk()->assertJsonPath('data.value', 0);
        $this->ask('كم بالصندوق؟')->assertOk()->assertJsonPath('data.value', 500);
    }

    public function test_owner_can_opt_in_and_out_only_for_the_selected_branch(): void
    {
        $path = '/api/v1/store/settings?editor=1';
        $doc = $this->withToken($this->token)->getJson($path)->assertOk()
            ->assertJsonPath('data.settings.operations.ownerQuestions', false)->json('data');
        foreach ([true, false] as $state) {
            $doc['settings']['operations']['ownerQuestions'] = $state;
            $doc = $this->patchJson($path, ['settings' => $doc['settings'], 'revision' => $doc['revision']])
                ->assertOk()->assertJsonPath('data.settings.operations.ownerQuestions', $state)->json('data');
            $this->ask('sales today')->assertStatus($state ? 200 : 403);
        }
    }
}
