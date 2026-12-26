<?php

namespace Tests\Feature;

use App\Models\BusinessAuditLog;
use App\Models\CashDrawerEvent;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use App\Support\CustomerAccountService;
use App\Support\DrawerReconciliation;
use App\Support\DrawerSummary;
use App\Support\RoleAbilities;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Tests\TestCase;

final class CollectionCorrectionTest extends TestCase
{
    use RefreshDatabase;

    private const FIX = ['reason' => 'Bank confirmed no transfer arrived', 'confirmedUnreceived' => true, 'expectedRegisterId' => null];

    private const RETURN = ['reason' => 'Customer requested a return', 'expectedRegisterId' => null];

    private const KEY = ['Idempotency-Key' => 'correct'];

    private Store $store;

    private string $session;

    private string $account;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo(CarbonImmutable::parse('2028-01-30 23:59:30', 'Asia/Hebron')->utc());
        $tenant = Tenant::create(['company_code' => 'unreceived', 'name' => 'Shop', 'owner_name' => 'Owner',
            'owner_email' => 'owner@shop.test', 'plan' => 'trial', 'status' => 'active']);
        $this->store = $tenant->stores()->create(['name' => 'Main', 'currency' => 'ILS']);
        $this->signIn('owner');
        $this->session = $this->postJson('/api/v1/cash-sessions', ['openingFloat' => 100], ['Idempotency-Key' => 'open'])
            ->assertCreated()->json('data.id');
        $buyer = $this->store->customers()->create(['name' => 'Hala', 'active' => true]);
        $this->account = "/api/v1/customers/{$buyer->id}";
        $this->postJson("$this->account/opening-balance", ['amount' => 100, 'effectiveDate' => '2028-01-30', 'note' => 'Opening'],
            ['Idempotency-Key' => 'opening'])->assertCreated();
    }

    public function test_manager_corrects_an_unreceived_transfer_once_without_a_payout_or_sale(): void
    {
        $cashier = $this->signIn('cashier');
        $paid = $this->collect();
        $path = "$this->account/payments/{$paid['id']}";
        $this->getJson($this->account)->assertJsonPath('data.customer.totalDebt', 80)->assertJsonPath('data.correctableId', null);
        $this->postJson("$path/reverse", self::FIX, self::KEY)->assertForbidden();
        $manager = $this->signIn('manager');
        $this->getJson($this->account)->assertJsonPath('data.correctableId', $paid['id']);
        $range = 'from=2028-01-30&to=2028-01-30';
        $this->getJson("/api/v1/reports/range?$range")->assertJsonPath('data.summary.transferCollected', 20);
        $this->travel(1)->second();
        $fix = $this->postJson("$path/reverse", self::FIX, self::KEY)->assertCreated()
            ->assertJsonPath('data.source', 'collection_correction')->assertJsonPath('data.type', 'charge')
            ->assertJsonPath('data.reversalOfId', $paid['id'])->assertJsonPath('data.originalReference', $paid['referenceNumber'])
            ->assertJsonPath('data.note', self::FIX['reason'])->assertJsonPath('data.balanceAfter', 100)
            ->assertJsonPath('data.amount', 20)->assertJsonPath('data.method', 'transfer')->assertJsonPath('data.currency', 'ILS')
            ->assertJsonPath('data.createdByUserId', $manager->id)->assertJsonPath('data.cashSessionId', null)->json('data');
        $this->assertStringStartsWith('CC-', $fix['referenceNumber']);
        $this->postJson("$path/reverse", ['reason' => 'Changed'] + self::FIX, self::KEY)->assertUnprocessable();
        $this->postJson("$path/reverse", self::FIX, ['Idempotency-Key' => 'again'])->assertUnprocessable();
        $this->postJson("$path/reserve-return", self::RETURN, ['Idempotency-Key' => 'late'])->assertUnprocessable();
        $this->store->update(['name' => 'Renamed']);
        $this->store->customers()->sole()->update(['name' => 'Renamed']);
        $this->travel(1)->minute();
        $this->postJson("$path/reverse", self::FIX, self::KEY)->assertOk()->assertExactJson(['data' => $fix]);
        $this->getJson($this->account)->assertJsonPath('data.customer.totalDebt', 100)->assertJsonCount(3, 'data.movements')
            ->assertJsonPath('data.correctableId', null)->assertJsonPath('data.reversibleId', null)
            ->assertJson(['data' => ['movements' => [$fix, $paid]]]);
        $this->postJson("$this->account/payments/{$fix['id']}/reprints")->assertOk();
        $log = BusinessAuditLog::where('action', 'customer_debt.collection_correction')->sole();
        $this->assertSame($manager->id, $log->user_id);
        $this->assertSame($cashier->id, $log->metadata['originalOperatorId']);
        $this->assertSame($fix['id'], $log->metadata['movementId']);
        $this->assertSame($paid['id'], $log->metadata['reversalOfId']);
        $this->assertSame(self::FIX['reason'], $log->metadata['reason']);
        $this->assertTrue($log->metadata['confirmedUnreceived']);
        $this->assertNull($log->reconciled_ticket);
        $this->assertDatabaseCount('collection_return_claims', 0);
        $this->assertDatabaseCount('cash_drawer_events', 1);
        $this->assertDatabaseCount('orders', 0);
        $this->getJson("/api/v1/cash-sessions/$this->session/stats")->assertJsonPath('data.expectedCash', 100)
            ->assertJsonPath('data.payOuts', 0)->assertJsonPath('data.totalSales', 0);
        $this->getJson("/api/v1/reports/range?$range")->assertOk()->assertJsonPath('data.summary.collections', 0)
            ->assertJsonPath('data.summary.transferCollected', 0)->assertJsonPath('data.summary.collectionCount', 2)
            ->assertJsonPath('data.summary.netSales', 0)->assertJsonPath('data.summary.refundCount', 0);
        $this->getJson("/api/v1/reports/entries?$range&type=collection")->assertJsonCount(2, 'data.rows')
            ->assertJsonPath('data.rows.0.correction', true)->assertJsonPath('data.rows.0.amount', -20)
            ->assertJsonPath('data.rows.1.amount', 20);
        $export = "/api/v1/reports/accountant.csv?$range";
        $csv = $this->getJson($export)->assertOk()->assertJsonPath('data.controlTotalsCents.ILS.2028-01-30.collection.transfer', 2000)
            ->assertJsonPath('data.controlTotalsCents.ILS.2028-01-30.collection_correction.transfer', -2000)->json('data.content');
        $this->assertStringContainsString(",collection_correction,{$fix['id']},{$paid['id']},{$fix['referenceNumber']},{$paid['customerId']},,transfer,ILS,-20.00", $csv);
        $this->assertStringNotContainsString('collection_reversal', $csv);
        $this->assertStringContainsString('2028-01-30,ILS,collection_correction,transfer,-20.00',
            $this->getJson($export.'&controls=1')->assertOk()->json('data.content'));
        $this->signIn('owner');
        $this->postJson("$path/reverse", self::FIX, self::KEY)->assertUnprocessable();
    }

    public function test_a_reserved_return_blocks_correction_and_cancelling_only_releases_the_reservation(): void
    {
        $paid = $this->collect();
        $path = "$this->account/payments/{$paid['id']}";
        $key = ['Idempotency-Key' => 'reserve'];
        $claim = $this->postJson("$path/reserve-return", self::RETURN, $key)->assertCreated()->json('data.id');
        $this->getJson($this->account)->assertJsonPath('data.correctableId', null);
        $this->postJson("$path/reverse", self::FIX, self::KEY)->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['returnClaim']]]);
        $this->postJson("/api/v1/cash-sessions/collection-returns/$claim/resolve", [
            'reason' => 'Stopped till, verified no payout', 'verified' => true, 'stopped' => true, 'decision' => 'cancelled',
        ], ['Idempotency-Key' => 'cancel'])->assertOk();
        $this->getJson($this->account)->assertJsonPath('data.customer.totalDebt', 80)->assertJsonCount(2, 'data.movements');
        $this->postJson("$path/reverse", self::FIX, $key)->assertUnprocessable();
        $this->postJson("$path/reverse", self::RETURN + ['claimId' => $claim, 'fundsReturned' => true], $key)->assertUnprocessable();
        $this->postJson("$path/reverse", self::FIX, self::KEY)->assertCreated()->assertJsonPath('data.balanceAfter', 100);
    }

    public function test_only_the_exact_original_is_correctable_and_only_in_the_authenticated_branch(): void
    {
        $paid = $this->collect();
        $path = "$this->account/payments/{$paid['id']}/reverse";
        $this->postJson($path, self::FIX)->assertUnprocessable();
        $this->postJson($path, self::RETURN, self::KEY)->assertUnprocessable();
        foreach ([['reason' => '   '], ['confirmedUnreceived' => false], ['confirmedUnreceived' => 'yes'], ['amount' => 19],
            ['method' => 'cash'], ['cashSessionId' => $this->session], ['claimId' => (string) str()->ulid()], ['fundsReturned' => true],
            ['terminalReference' => 'fake'], ['terminalConfirmed' => true], ['expectedRegisterId' => (string) str()->ulid()]] as $change) {
            $this->postJson($path, $change + self::FIX, self::KEY)->assertUnprocessable();
        }
        $this->signIn('manager', $this->store->tenant->stores()->create(['name' => 'Other', 'currency' => 'ILS']));
        $this->postJson($path, self::FIX, self::KEY)->assertNotFound();
        $this->signIn('owner');
        $this->postJson("$this->account/payments", ['amount' => 1, 'method' => 'transfer'], ['Idempotency-Key' => 'later'])->assertCreated();
        $this->postJson($path, self::FIX, self::KEY)->assertUnprocessable();
        $this->getJson($this->account)->assertJsonPath('data.customer.totalDebt', 79);
    }

    public function test_a_bank_entry_cannot_be_corrected_past_local_midnight_but_a_real_return_still_works(): void
    {
        $paid = $this->collect();
        $path = "$this->account/payments/{$paid['id']}";
        $this->travel(1)->minute();
        $this->getJson($this->account)->assertJsonPath('data.correctableId', null)->assertJsonPath('data.reversibleId', $paid['id']);
        $this->postJson("$path/reverse", self::FIX, self::KEY)->assertUnprocessable();
        $key = ['Idempotency-Key' => 'payout'];
        $claim = $this->postJson("$path/reserve-return", self::RETURN, $key)->assertCreated()->json('data.id');
        $this->postJson("$path/reverse", self::RETURN + ['claimId' => $claim, 'fundsReturned' => true], $key)
            ->assertCreated()->assertJsonPath('data.source', 'collection_reversal')->assertJsonPath('data.balanceAfter', 100);
    }

    public function test_correction_restores_the_invoice_allocation_without_changing_the_sale_or_stock(): void
    {
        $buyer = $this->store->customers()->create(['name' => 'Mira', 'active' => true]);
        $category = $this->store->categories()->create(['name' => 'Food', 'active' => true]);
        $product = $this->store->products()->create(['category_id' => $category->id, 'name' => 'Coffee',
            'active' => true, 'price' => 100, 'cost' => 30, 'stock_qty' => 4, 'track_stock' => true]);
        $sale = $this->postJson('/api/v1/orders', [
            'cashSessionId' => $this->session, 'customerId' => $buyer->id,
            'items' => [['productId' => $product->id, 'quantity' => 1]],
            'payments' => [['method' => 'debt', 'customerId' => $buyer->id, 'amount' => 100]],
        ], ['Idempotency-Key' => 'invoice'])->assertCreated()->json('data.id');
        $payments = "/api/v1/customers/{$buyer->id}/payments";
        $paid = $this->postJson($payments, ['method' => 'transfer', 'amount' => 20], ['Idempotency-Key' => 'transfer'])
            ->assertCreated()->assertJsonPath('data.balanceAfter', 80)->json('data.id');
        $accounts = app(CustomerAccountService::class);
        $this->assertSame(8000, $accounts->outstandingFor($buyer->fresh(), $sale, 10000));
        $this->postJson("$payments/$paid/reverse", self::FIX, self::KEY)->assertCreated()->assertJsonPath('data.balanceAfter', 100);
        $this->assertSame(10000, $accounts->outstandingFor($buyer->fresh(), $sale, 10000));
        $this->getJson('/api/v1/reports/daily')->assertJsonPath('data.summary.netSales', 100)
            ->assertJsonPath('data.summary.debtAdded', 100)->assertJsonPath('data.summary.collections', 0);
        $this->assertEquals(3, $product->fresh()->stock_qty);
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('cash_drawer_events', 1);
    }

    public function test_a_correction_cannot_settle_a_tender_or_compete_with_a_pending_card_void(): void
    {
        $paid = $this->collect();
        $path = "customers/{$paid['customerId']}/payments/{$paid['id']}/reverse";
        $this->postJson('/api/v1/staff/settlements', [
            'approverUserId' => $paid['createdByUserId'], 'password' => 'example-test', 'verified' => true, 'reason' => 'Checked',
            'operation' => ['path' => $path, 'idempotencyKey' => 'saved', 'body' => self::FIX],
        ])->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['movement']]]);
        $category = $this->store->categories()->create(['name' => 'Food', 'active' => true]);
        $product = $this->store->products()->create(['category_id' => $category->id, 'name' => 'Coffee',
            'active' => true, 'price' => 10, 'cost' => 3, 'stock_qty' => 4, 'track_stock' => true]);
        $sale = $this->postJson('/api/v1/orders', [
            'cashSessionId' => $this->session, 'customerId' => $paid['customerId'],
            'items' => [['productId' => $product->id, 'quantity' => 1]],
            'payments' => [['method' => 'card', 'amount' => 10, 'terminalConfirmed' => true]],
        ], ['Idempotency-Key' => 'sale'])->assertCreated()->json('data.id');
        $this->postJson("/api/v1/orders/$sale/card-return", [
            'kind' => 'void', 'body' => ['reason' => 'Wrong item', 'expectedRegisterId' => null],
        ], ['Idempotency-Key' => 'void'])->assertCreated();
        $this->getJson($this->account)->assertJsonPath('data.correctableId', null);
        $this->postJson("/api/v1/$path", self::FIX, self::KEY)->assertUnprocessable()
            ->assertJsonStructure(['error' => ['fields' => ['cardReturn']]]);
        $this->getJson($this->account)->assertJsonPath('data.customer.totalDebt', 80);
        $this->getJson('/api/v1/cash-sessions/card-returns')->assertOk()->assertJsonCount(1, 'data');
    }

    public function test_a_card_still_requires_a_claim_and_terminal_confirmation(): void
    {
        $paid = $this->collect('card');
        $path = "$this->account/payments/{$paid['id']}";
        $this->getJson($this->account)->assertJsonPath('data.correctableId', null);
        $this->postJson("$path/reverse", self::FIX, self::KEY)->assertUnprocessable();
        $key = ['Idempotency-Key' => 'terminal'];
        $claim = $this->postJson("$path/reserve-return", self::RETURN, $key)->assertCreated()->json('data.id');
        $returned = self::RETURN + ['claimId' => $claim, 'fundsReturned' => true];
        $this->postJson("$path/reverse", $returned, $key)->assertUnprocessable();
        $this->postJson("$path/reverse", $returned + ['terminalConfirmed' => true, 'terminalReference' => 'R-6'], $key)
            ->assertCreated()->assertJsonPath('data.terminalReference', 'R-6')->assertJsonPath('data.source', 'collection_reversal');
    }

    public function test_a_close_blocks_both_transfer_and_cash_even_if_the_drawer_reopens_the_same_day(): void
    {
        $transfer = $this->collect();
        $buyer = $this->store->customers()->create(['name' => 'Mona', 'active' => true, 'total_debt' => 100]);
        $other = "/api/v1/customers/{$buyer->id}";
        $cash = $this->postJson("$other/payments", ['amount' => 20, 'method' => 'cash', 'cashSessionId' => $this->session],
            ['Idempotency-Key' => 'cash'])->assertCreated()->json('data.id');
        $this->postJson("/api/v1/cash-sessions/$this->session/close", ['closingAmount' => 120, 'review' => $this->drawerReview($this->session)])->assertOk();
        $this->postJson('/api/v1/cash-sessions', ['openingFloat' => 120], ['Idempotency-Key' => 'next'])->assertCreated();
        foreach ([[$this->account, $transfer['id']], [$other, $cash]] as [$account, $id]) {
            $this->getJson($account)->assertJsonPath('data.correctableId', null);
            $this->postJson("$account/payments/$id/reverse", self::FIX, self::KEY)->assertUnprocessable();
            $this->getJson($account)->assertJsonPath('data.customer.totalDebt', 80);
        }
    }

    public function test_cash_correction_offsets_only_the_original_open_shift_and_requires_its_exact_event(): void
    {
        $paid = $this->collect('cash');
        $path = "$this->account/payments/{$paid['id']}/reverse";
        $event = CashDrawerEvent::where('source_id', $paid['id'])->sole();
        $event->update(['amount' => 19]);
        $this->postJson($path, self::FIX, self::KEY)->assertUnprocessable();
        $event->update(['amount' => 20]);
        $this->travel(1)->minute();
        $this->getJson($this->account)->assertJsonPath('data.correctableId', $paid['id']);
        $fix = $this->postJson($path, self::FIX, self::KEY)->assertCreated()->assertJsonPath('data.balanceAfter', 100)
            ->assertJsonPath('data.effectiveDate', '2028-01-31')->json('data.id');
        $this->assertDatabaseHas('cash_drawer_events', ['source_id' => $fix, 'type' => 'collection_correction',
            'cash_session_id' => $this->session, 'source_type' => 'customer_debt_movement', 'amount' => -20]);
        $session = $this->store->cashSessions()->sole();
        $stats = DrawerSummary::for($this->store, $session);
        $this->assertEquals(100, $stats['expectedCash']);
        $this->assertEquals(0, $stats['collections']);
        $this->assertEquals(0, $stats['payOuts']);
        $this->assertTrue(DrawerReconciliation::matches($this->store, $session, $stats));
        $this->postJson("/api/v1/cash-sessions/$this->session/close", ['closingAmount' => 100, 'review' => $stats['review']])->assertOk();
        $this->postJson($path, self::FIX, self::KEY)->assertOk()->assertJsonPath('data.id', $fix);
        $this->assertDatabaseCount('cash_drawer_events', 3);
    }

    private function collect(string $method = 'transfer'): array
    {
        $input = ['amount' => 20, 'method' => $method];
        if ($method === 'card') {
            $input['terminalConfirmed'] = true;
        }
        if ($method === 'cash') {
            $input['cashSessionId'] = $this->session;
        }

        return $this->postJson("$this->account/payments", $input, ['Idempotency-Key' => 'collect'])
            ->assertCreated()->assertJsonPath('data.balanceAfter', 80)->json('data');
    }

    private function signIn(string $role, ?Store $store = null): User
    {
        $store ??= $this->store;
        $user = $store->tenant->users()->firstOrCreate(['username' => $role], ['name' => $role, 'password' => 'example-test', 'active' => true]);
        $store->users()->syncWithoutDetaching([$user->id => ['role' => $role]]);
        Auth::forgetGuards();
        $this->flushHeaders()->withToken($user->createToken('counter', [...RoleAbilities::for($role), 'store:'.$store->id])->plainTextToken);

        return $user;
    }
}
