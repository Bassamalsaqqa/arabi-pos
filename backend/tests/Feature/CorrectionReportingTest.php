<?php

namespace Tests\Feature;

use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use App\Support\RoleAbilities;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class CorrectionReportingTest extends TestCase
{
    use RefreshDatabase;

    private const FIRST = 'from=2028-01-30&to=2028-01-30';

    private const SECOND = 'from=2028-01-31&to=2028-01-31';

    private const CORRECTION = ['reason' => 'Duplicate entry, no payout', 'confirmedUnpaid' => true, 'expectedRemainingAmount' => 30];

    private Store $store;

    private string $session;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo(CarbonImmutable::parse('2028-01-30 23:59:30', 'Asia/Hebron')->utc());
        $tenant = Tenant::create(['company_code' => 'ledger', 'name' => 'Market', 'owner_name' => 'Owner',
            'owner_email' => 'owner@ledger.test', 'plan' => 'trial', 'status' => 'active']);
        $this->store = Store::create(['tenant_id' => $tenant->id, 'name' => 'Shop', 'currency' => 'ILS',
            'settings' => ['operations' => ['ownerQuestions' => true]]]);
        $owner = User::create(['tenant_id' => $tenant->id, 'name' => 'Owner', 'username' => 'owner',
            'password' => 'test-owner', 'active' => true]);
        $owner->stores()->attach($this->store->id, ['role' => 'owner']);
        $this->withToken($owner->createToken('test', [...RoleAbilities::for('owner'), 'store:'.$this->store->id])->plainTextToken);
        $this->session = $this->postJson('/api/v1/cash-sessions', ['openingFloat' => 100], ['Idempotency-Key' => 'open'])
            ->assertCreated()->json('data.id');
    }

    private function bill(): array
    {
        $supplier = $this->store->suppliers()->create(['name' => 'Mill']);
        $id = $this->postJson('/api/v1/supplier-bills', [
            'supplierId' => $supplier->id, 'invoiceNumber' => 'INV-40', 'totalAmount' => 40,
        ], ['Idempotency-Key' => 'bill'])->assertCreated()->json('data.id');

        return [$id, $supplier->id];
    }

    private function pay(string $bill, string $method = 'cash'): string
    {
        return $this->postJson("/api/v1/supplier-bills/$bill/payments", [
            'amount' => 10, 'method' => $method, 'cashSessionId' => $this->session,
        ], ['Idempotency-Key' => 'pay'])->assertCreated()->assertJsonPath('data.remainingAmount', 30)->json('data.payments.0.id');
    }

    public function test_retry_preserves_both_signed_postings_and_reconciles_the_drawer_and_exports(): void
    {
        config(['app.owner_questions' => true]);
        [$bill, $supplier] = $this->bill();
        $payment = $this->pay($bill);
        $drawer = "/api/v1/cash-sessions/{$this->session}";
        $this->getJson("$drawer/stats")->assertOk()->assertJsonPath('data.expectedCash', 90)->assertJsonPath('data.supplierPayments', 10);
        $this->travel(1)->second();
        $path = "/api/v1/supplier-bills/$bill/payments/$payment/reverse";
        $headers = ['Idempotency-Key' => 'correct'];
        $payments = $this->postJson($path, self::CORRECTION, $headers)->assertCreated()
            ->assertJsonPath('data.remainingAmount', 40)->assertJsonPath('data.paidAmount', 0)->json('data.payments');
        $reversal = collect($payments)->sole('reversalOfId', $payment)['id'];
        $this->postJson($path, self::CORRECTION, $headers)->assertOk()->assertJsonCount(2, 'data.payments');
        $this->getJson("$drawer/events")->assertOk()
            ->assertJsonFragment(['type' => 'supplier_payment', 'sourceId' => $payment, 'amount' => -10])
            ->assertJsonFragment(['type' => 'supplier_payment_reversal', 'sourceType' => 'supplier_bill_reversal',
                'sourceId' => $reversal, 'amount' => 10, 'reasonCode' => 'supplier_payment_reversal', 'reasonNote' => self::CORRECTION['reason']]);
        $this->getJson("$drawer/stats")->assertOk()->assertJsonPath('data.expectedCash', 100)
            ->assertJsonPath('data.supplierPayments', 0)->assertJsonPath('data.movementCount', 3)->assertJsonPath('data.corrections', 0);
        $question = ['question' => 'Expected cash', 'locale' => 'en'];
        $this->postJson('/api/v1/reports/questions', $question)->assertOk()
            ->assertJsonPath('data.outcome', 'answer')->assertJsonPath('data.value', 10000);

        $range = self::FIRST;
        foreach (['daily?date=2028-01-30', "range?$range"] as $report) {
            $this->getJson('/api/v1/reports/'.$report)->assertOk()->assertJsonPath('data.summary.supplierPayments', 0)
                ->assertJsonPath('data.summary.supplierPaymentCount', 2)->assertJsonPath('data.current.outstandingBills', 40);
        }
        $csv = $this->getJson("/api/v1/reports/range.csv?$range")->assertOk()->json('data.content');
        $this->assertStringContainsString('supplierPaymentCount,2,0,', $csv);
        $this->assertStringContainsString('supplierPayments,0.00,0.00,', $csv);
        $this->getJson("/api/v1/reports/entries?type=supplier&$range")->assertOk()->assertJsonCount(2, 'data.rows')
            ->assertJsonPath('data.rows.0.documentId', $bill)->assertJsonPath('data.rows.0.amount', -10)
            ->assertJsonPath('data.rows.0.reversed', true)->assertJsonPath('data.rows.1.amount', 10)
            ->assertJsonPath('data.rows.1.reversed', false)->assertJsonPath('data.nextCursor', null);

        $export = "/api/v1/reports/accountant.csv?$range";
        $file = $this->getJson($export)->assertOk()
            ->assertJsonPath('data.controlTotalsCents.ILS.2028-01-30.supplier_payment.cash', -1000)
            ->assertJsonPath('data.controlTotalsCents.ILS.2028-01-30.supplier_payment_reversal.cash', 1000)->json('data.content');
        $this->assertSame($file, $this->get($export.'&download=1')->assertOk()->assertDownload()->streamedContent());
        $this->assertSame(3, substr_count($file, "\r\n"));
        foreach ([[$payment, $bill, 'supplier_payment', '-10.00'], [$reversal, $payment, 'supplier_payment_reversal', '10.00']] as [$id, $link, $type, $amount]) {
            $this->assertStringContainsString("supplier-$id,{$this->store->id},2028-01-30,", $file);
            $this->assertStringContainsString(",$type,$id,$link,INV-40,$supplier,{$this->session},cash,ILS,$amount\r\n", $file);
        }
        $controls = $this->getJson($export.'&controls=1')->assertOk()->json('data.content');
        $this->assertSame(3, substr_count($controls, "\r\n"));
        $this->assertStringContainsString('2028-01-30,ILS,supplier_payment,cash,-10.00', $controls);
        $this->assertStringContainsString('2028-01-30,ILS,supplier_payment_reversal,cash,10.00', $controls);

        // An unchanged balance is insufficient evidence when the event points to the wrong posting.
        DB::table('cash_drawer_events')->where('store_id', $this->store->id)->where('source_id', $reversal)
            ->update(['source_id' => $payment]);
        $this->postJson('/api/v1/reports/questions', $question)->assertOk()->assertJsonPath('data.outcome', 'unavailable');
    }

    public function test_open_drawer_correction_after_local_midnight_leaves_the_previous_day_intact(): void
    {
        [$bill] = $this->bill();
        $payment = $this->pay($bill);
        $export = '/api/v1/reports/accountant.csv?';
        $before = $this->getJson($export.self::FIRST)->assertOk()->json('data.content');
        $this->travel(1)->minute();
        $this->postJson("/api/v1/supplier-bills/$bill/payments/$payment/reverse", self::CORRECTION, ['Idempotency-Key' => 'correct'])
            ->assertCreated();
        $this->assertSame($before, $this->getJson($export.self::FIRST)->assertOk()->json('data.content'));
        $this->getJson($export.self::SECOND)->assertOk()
            ->assertJsonPath('data.controlTotalsCents.ILS.2028-01-31.supplier_payment_reversal.cash', 1000)
            ->assertJsonMissingPath('data.controlTotalsCents.ILS.2028-01-31.supplier_payment');
        $this->getJson('/api/v1/reports/range?'.self::SECOND)->assertOk()
            ->assertJsonPath('data.summary.supplierPayments', -10)->assertJsonPath('data.summary.supplierPaymentCount', 1)
            ->assertJsonPath('data.comparison.summary.supplierPayments', 10)->assertJsonPath('data.comparison.summary.supplierPaymentCount', 1);
        foreach ([[self::FIRST, 10, false], [self::SECOND, -10, true]] as [$dates, $amount, $reversed]) {
            $this->getJson("/api/v1/reports/entries?type=supplier&$dates")->assertOk()->assertJsonCount(1, 'data.rows')
                ->assertJsonPath('data.rows.0.amount', $amount)->assertJsonPath('data.rows.0.reversed', $reversed);
        }
        $this->postJson("/api/v1/cash-sessions/{$this->session}/close", [
            'review' => $this->drawerReview($this->session), 'closingAmount' => 100,
        ], ['Idempotency-Key' => 'close'])->assertOk()->assertJsonPath('data.difference', 0);
        $this->getJson("/api/v1/cash-sessions/{$this->session}/stats")->assertOk()
            ->assertJsonPath('data.supplierPayments', 0)->assertJsonPath('data.expectedCash', 100);
    }

    public function test_transfer_correction_keeps_an_unrelated_payment_and_has_no_drawer_impact(): void
    {
        [$bill] = $this->bill();
        $payment = $this->pay($bill, 'transfer');
        $path = "/api/v1/supplier-bills/$bill/payments";
        $this->postJson("$path/$payment/reverse", self::CORRECTION, ['Idempotency-Key' => 'correct'])->assertCreated();
        $this->postJson($path, ['amount' => 4.25, 'method' => 'card'], ['Idempotency-Key' => 'card'])->assertCreated();
        $this->getJson('/api/v1/reports/range?'.self::FIRST)->assertOk()->assertJsonPath('data.summary.supplierPayments', 4.25)
            ->assertJsonPath('data.summary.supplierPaymentCount', 3)->assertJsonPath('data.current.outstandingBills', 35.75);
        $this->getJson('/api/v1/reports/accountant.csv?'.self::FIRST)->assertOk()
            ->assertJsonPath('data.controlTotalsCents.ILS.2028-01-30.supplier_payment.transfer', -1000)
            ->assertJsonPath('data.controlTotalsCents.ILS.2028-01-30.supplier_payment_reversal.transfer', 1000)
            ->assertJsonPath('data.controlTotalsCents.ILS.2028-01-30.supplier_payment.card', -425);
        $this->getJson("/api/v1/cash-sessions/{$this->session}/stats")->assertOk()->assertJsonPath('data.movementCount', 1)
            ->assertJsonPath('data.supplierPayments', 0)->assertJsonPath('data.expectedCash', 100);
    }

    public function test_cash_collection_lines_match_the_selected_day_and_keep_signed_rows_across_pages(): void
    {
        $buyer = $this->store->customers()->create(['name' => 'Mira', 'active' => true, 'total_debt' => 50]);
        $path = "/api/v1/customers/{$buyer->id}/payments";
        $cash = ['method' => 'cash', 'cashSessionId' => $this->session];
        $this->postJson($path, $cash + ['amount' => 1], ['Idempotency-Key' => 'prior'])->assertCreated();
        $this->travel(1)->minute();
        $twenty = $this->postJson($path, $cash + ['amount' => 20], ['Idempotency-Key' => 'cash'])->assertCreated()->json('data.id');
        $this->travel(1)->second();
        $this->postJson($path, ['amount' => 7, 'method' => 'transfer'], ['Idempotency-Key' => 'transfer'])->assertCreated();
        $this->travel(1)->second();
        $five = $this->postJson($path, $cash + ['amount' => 5], ['Idempotency-Key' => 'five'])->assertCreated()->json('data.id');
        $this->travel(2)->seconds();
        $input = ['reason' => 'Duplicate collection', 'expectedRegisterId' => null];
        $headers = ['Idempotency-Key' => 'return'];
        $claim = $this->postJson("$path/$five/reserve-return", $input, $headers)->assertCreated()->json('data.id');
        $returned = $this->postJson("$path/$five/reverse", $input + ['claimId' => $claim, 'fundsReturned' => true], $headers)
            ->assertCreated()->json('data.id');

        $other = Store::create(['tenant_id' => $this->store->tenant_id, 'name' => 'Other', 'currency' => 'ILS']);
        $other->customers()->create(['name' => 'Elsewhere', 'active' => true])->debtMovements()->create([
            'store_id' => $other->id, 'type' => 'payment', 'amount' => 99, 'balance_after' => 0, 'method' => 'cash', 'source' => 'collection',
        ]);
        $range = self::SECOND;
        $entries = "/api/v1/reports/entries?$range&type=";
        $this->getJson("/api/v1/reports/range?$range")->assertOk()->assertJsonPath('data.summary.collectionCount', 4)
            ->assertJsonPath('data.summary.cashCollected', 20)->assertJsonPath('data.summary.transferCollected', 7)
            ->assertJsonPath('data.summary.collections', 27);
        $all = $this->getJson($entries.'collection')->assertOk()->assertJsonCount(4, 'data.rows')->json('data.rows');
        $this->assertSame([-5, 5, 7, 20], array_column($all, 'amount'));
        $this->assertSame(27, array_sum(array_column($all, 'amount')));
        $url = $entries.'cash_collection';
        $rows = $this->getJson($url)->assertOk()->assertJsonCount(3, 'data.rows')
            ->assertJsonPath('data.nextCursor', null)->json('data.rows');
        $this->assertSame(["collection_reversal-$returned", "collection-$five", "collection-$twenty"], array_column($rows, 'id'));
        $this->assertSame([-5, 5, 20], array_column($rows, 'amount'));
        $this->assertSame([true, false, false], array_column($rows, 'reversed'));
        $this->assertSame(20, array_sum(array_column($rows, 'amount')));
        $this->getJson('/api/v1/reports/entries?type=cash_collection&'.self::FIRST)->assertOk()
            ->assertJsonCount(1, 'data.rows')->assertJsonPath('data.rows.0.amount', 1);
        $this->getJson("/api/v1/reports/accountant.csv?$range")->assertOk()
            ->assertJsonPath('data.controlTotalsCents.ILS.2028-01-31.collection.cash', 2500)
            ->assertJsonPath('data.controlTotalsCents.ILS.2028-01-31.collection.transfer', 700)
            ->assertJsonPath('data.controlTotalsCents.ILS.2028-01-31.collection_reversal.cash', -500);

        // Forty tied, offsetting postings between the collection and its return force a cursor boundary.
        $this->travelTo(now()->subSecond());
        $second = $this->store->customers()->create(['name' => 'Sam', 'active' => true, 'total_debt' => 1]);
        $base = ['store_id' => $this->store->id, 'cash_session_id' => $this->session, 'method' => 'cash', 'amount' => 1, 'currency' => 'ILS'];
        for ($i = 0; $i < 20; $i++) {
            $posted = $second->debtMovements()->create($base + ['type' => 'payment', 'source' => 'collection', 'balance_after' => 0]);
            $second->debtMovements()->create($base + ['type' => 'charge', 'source' => 'collection_reversal',
                'reversal_of_id' => $posted->id, 'balance_after' => 1]);
        }
        $this->travel(2)->seconds();
        $first = $this->getJson($url)->assertOk()->assertJsonCount(40, 'data.rows')->json('data');
        $this->assertSame($rows[0], $first['rows'][0]);
        $this->assertNotEmpty($first['nextCursor']);
        $last = $this->getJson($url.'&cursor='.$first['nextCursor'])->assertOk()->assertJsonCount(3, 'data.rows')
            ->assertJsonPath('data.nextCursor', null)->json('data.rows');
        $this->assertSame($rows[1], $last[1]);
        $lines = collect([...$first['rows'], ...$last]);
        $this->assertCount(43, $lines->unique('id'));
        $this->assertSame(['cash'], $lines->pluck('method')->unique()->values()->all());
        $this->assertSame($rows, $lines->where('documentId', $buyer->id)->values()->all());
        $this->assertSame(20, $lines->sum('amount'));
        $this->getJson("/api/v1/reports/range?$range")->assertOk()->assertJsonPath('data.summary.collectionCount', 44)
            ->assertJsonPath('data.summary.cashCollected', 20)->assertJsonPath('data.summary.collections', 27);
    }
}
