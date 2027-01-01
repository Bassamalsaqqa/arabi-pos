<?php

namespace Tests\Feature;

use App\Models\BusinessAuditLog;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use App\Support\PlatformBillingService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Testing\TestResponse;
use RuntimeException;
use Tests\TestCase;

final class StockCountBatchTest extends TestCase
{
    use RefreshDatabase;

    private Store $store;

    private User $owner;

    private string $path;

    private function open(int $size = 3): array
    {
        $tenant = Tenant::create(['company_code' => 'count', 'name' => 'Shop', 'owner_name' => 'Owner',
            'owner_email' => 'count@example.test', 'plan' => 'pro', 'status' => 'trial']);
        $this->store = $tenant->stores()->create(['name' => 'Main', 'currency' => 'ILS']);
        $this->owner = $tenant->users()->create(['name' => 'Owner', 'username' => 'owner', 'password' => 'example-test', 'active' => true]);
        $this->store->users()->attach($this->owner, ['role' => 'owner']);
        $this->signIn($this->owner, ['inventory.read', 'inventory.adjust']);
        foreach (range(1, $size) as $i) {
            $this->store->products()->create(['name' => "Item $i", 'sku' => "A$i", 'price' => 3, 'active' => true,
                'track_stock' => true, 'stock_qty' => 10, 'unit' => 'piece', 'product_type' => 'retail_item']);
        }
        $count = $this->postJson('/api/v1/stock-counts', ['name' => 'Shelf', 'type' => 'full'], ['Idempotency-Key' => 'start'])
            ->assertCreated()->json('data');
        $this->path = '/api/v1/stock-counts/'.$count['id'].'/items';

        return array_map(fn ($row) => ['itemId' => $row['id'], 'key' => 'count-'.$row['sku'],
            'input' => ['revision' => 0, 'reviewVersion' => 0, 'stockVersion' => 0, 'countedQuantity' => 7],
        ], array_reverse($count['items']));
    }

    private function signIn(User $user, array $abilities = ['inventory.read']): void
    {
        Auth::forgetGuards();
        $this->flushHeaders()->withToken($user->createToken('counter', [...$abilities, 'store:'.$this->store->id])->plainTextToken);
    }

    private function batch(array $lines): TestResponse
    {
        return $this->patchJson($this->path, ['lines' => $lines]);
    }

    private function single(array $line, string $query = '?line=1'): TestResponse
    {
        return $this->patchJson($this->path.'/'.$line['itemId'].$query, $line['input'], ['Idempotency-Key' => $line['key']]);
    }

    public function test_reopen_invalidates_unsent_edits_but_preserves_exact_replays(): void
    {
        [$one, $two] = $this->open(2);
        $clerk = $this->store->tenant->users()->create(['name' => 'Clerk', 'username' => 'clerk', 'password' => 'example-test', 'active' => true]);
        $this->store->users()->attach($clerk, ['role' => 'cashier']);
        $this->signIn($clerk);
        $this->batch([$one, $two])->assertOk()->assertJsonCount(2, 'data.items');
        $edit = ['key' => 'unsent'] + $two;
        $edit['input']['revision'] = 1;
        $edit['input']['countedQuantity'] = 8;

        $this->signIn($this->owner, ['inventory.read', 'inventory.adjust']);
        $this->postJson(dirname($this->path).'/submit')->assertOk();
        $this->postJson(dirname($this->path).'/reopen')->assertOk()->assertJsonPath('data.reviewVersion', 1);
        $this->signIn($clerk);
        $this->single($edit)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['reviewVersion']]]);
        $this->batch([$one, $edit])->assertOk()->assertJsonCount(1, 'data.items')
            ->assertJsonStructure(['data' => ['stopped' => ['fields' => ['reviewVersion']]]]);
        $this->single($two)->assertOk()->assertJsonPath('data.revision', 1);
        $this->assertDatabaseMissing('business_audit_logs', ['idempotency_key' => 'unsent']);
        $this->assertDatabaseCount('stock_movements', 0);
        $edit['input']['reviewVersion'] = 1;
        $this->single($edit)->assertOk()->assertJsonPath('data.revision', 2);
    }

    public function test_only_an_exact_legacy_retry_can_omit_the_review_version(): void
    {
        [$line] = $this->open(1);
        $legacy = $line;
        unset($legacy['input']['reviewVersion']);
        $this->single($legacy)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['reviewVersion']]]);
        $this->batch([$legacy])->assertOk()->assertJsonCount(0, 'data.items')
            ->assertJsonStructure(['data' => ['stopped' => ['fields' => ['reviewVersion']]]]);
        $this->single($line)->assertOk();
        // Simulate a pre-upgrade audit for the same actor, register, URL and command.
        $body = [...$legacy['input'], 'line' => '1'];
        ksort($body);
        $target = 'stock_count.observed'.$this->path.'/'.$line['itemId'];
        $hash = hash('sha256', json_encode([$this->owner->id, null, $target, $body], JSON_THROW_ON_ERROR));
        BusinessAuditLog::where('idempotency_key', $line['key'])->update(['request_hash' => $hash]);
        $this->postJson(dirname($this->path).'/submit')->assertOk();
        $this->single($legacy)->assertOk()->assertJsonPath('data.revision', 1);
        $this->batch([$legacy])->assertOk()->assertJsonPath('data.stopped', null);
        $this->single($line)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['idempotencyKey']]]);
        $this->assertSame(1, BusinessAuditLog::where('action', 'stock_count.observed')->count());
    }

    public function test_forty_rows_stop_at_the_first_stale_revision_and_retry_in_a_different_chunk(): void
    {
        $lines = array_slice($this->open(45), 0, 40);
        $other = ['key' => 'competing-edit'] + $lines[20];
        $this->single($other)->assertOk();
        $reply = $this->batch($lines)->assertOk()->assertJsonCount(20, 'data.items')
            ->assertJsonPath('data.stopped.itemId', $lines[20]['itemId'])->assertJsonPath('data.stopped.status', 422)
            ->assertJsonStructure(['data' => ['stopped' => ['fields' => ['recount']]]]);
        $this->assertSame(array_column(array_slice($lines, 0, 20), 'itemId'), $reply->json('data.items.*.id'));
        $this->assertSame(21, BusinessAuditLog::where('action', 'stock_count.observed')->count());
        $this->assertDatabaseHas('stock_count_items', ['id' => $lines[21]['itemId'], 'revision' => 0, 'counted_quantity' => null]);
        $lines[20]['input']['revision'] = 1;
        $lines[20]['key'] = 'recount';
        $retry = array_slice($lines, 10);
        $saved = $this->batch($retry)->assertOk()->assertJsonPath('data.stopped', null)->assertJsonCount(30, 'data.items')
            ->assertJsonPath('data.items.10.revision', 2)->assertJsonPath('data.items.11.revision', 1);
        $this->batch($retry)->assertOk()->assertExactJson($saved->json());
        $this->assertSame(41, BusinessAuditLog::where('action', 'stock_count.observed')->count());
        $this->assertSame(450, (int) $this->store->products()->sum('stock_qty'));
        $this->assertDatabaseCount('stock_movements', 0);
    }

    public function test_single_and_batch_share_exact_keys_and_replay_the_current_snapshot(): void
    {
        [$one, $two, $third] = $this->open();
        $one['input']['scannedCodes'] = ['A3'];
        $this->single($one)->assertOk();
        $this->batch([$one, $two])->assertOk()->assertJsonCount(2, 'data.items')->assertJsonPath('data.stopped', null);
        $this->single($two)->assertOk()->assertJsonPath('data.revision', 1);
        $this->single($two, '')->assertUnprocessable();
        $changed = $two;
        $changed['input']['countedQuantity'] = 9;
        foreach ([$changed, ['key' => $one['key']] + $third, ['key' => 'start'] + $third] as $wrong) {
            $this->batch([$wrong])->assertOk()->assertJsonCount(0, 'data.items')->assertJsonPath('data.stopped.status', 422)
                ->assertJsonStructure(['data' => ['stopped' => ['fields' => ['idempotencyKey']]]]);
        }
        $changed['key'] = 'later';
        $changed['input']['revision'] = 1;
        $this->single($changed)->assertOk();
        $this->batch([$two])->assertOk()->assertJsonPath('data.items.0.revision', 2)->assertJsonPath('data.items.0.countedQuantity', 9);
        BusinessAuditLog::where('idempotency_key', $two['key'])->update(['request_hash' => null]);
        $this->batch([$two])->assertOk()->assertJsonStructure(['data' => ['stopped' => ['fields' => ['idempotencyKey']]]]);
        $this->assertSame(3, BusinessAuditLog::where('action', 'stock_count.observed')->count());
        $this->assertDatabaseCount('stock_movements', 0);
    }

    public function test_conflicting_scans_stock_changes_and_submitted_counts_stop_in_order(): void
    {
        [$one, $two, $three] = $this->open();
        $two['input']['scannedCodes'] = ['A٢'];
        $this->store->products()->where('sku', 'A1')->update(['barcode' => 'A2']);
        $this->batch([$one, $two, $three])->assertOk()->assertJsonCount(1, 'data.items')
            ->assertJsonPath('data.stopped.itemId', $two['itemId'])->assertJsonStructure(['data' => ['stopped' => ['fields' => ['scannedCodes']]]]);
        $this->store->products()->where('sku', 'A1')->update(['barcode' => null, 'stock_version' => 1]);
        $this->batch([$two, $three])->assertOk()->assertJsonCount(1, 'data.items')
            ->assertJsonPath('data.stopped.itemId', $three['itemId'])->assertJsonStructure(['data' => ['stopped' => ['fields' => ['recount']]]]);
        $audit = BusinessAuditLog::where('idempotency_key', $two['key'])->sole();
        $this->assertSame(['A٢'], $audit->metadata['scannedCodes']);
        $this->assertSame($this->owner->id, $audit->user_id);
        $three['input']['stockVersion'] = 1;
        $this->single($three)->assertOk();
        $this->postJson(dirname($this->path).'/submit')->assertOk();
        $this->batch([$two, ['key' => 'new'] + $one])->assertOk()->assertJsonCount(1, 'data.items')
            ->assertJsonPath('data.stopped.status', 409)->assertJsonPath('data.stopped.itemId', $one['itemId'])
            ->assertSee('"fields":{}', false);
        $this->assertDatabaseMissing('business_audit_logs', ['idempotency_key' => 'new']);
        $this->assertDatabaseCount('stock_movements', 0);
    }

    public function test_malformed_envelopes_and_duplicate_commands_fail_before_any_write(): void
    {
        $lines = $this->open(51);
        [$one, $two] = $lines;
        foreach ([[], $lines, [1 => $one], [$one, ['key' => $one['key']] + $two], [$one, ['itemId' => $one['itemId']] + $two],
            [$one, ['key' => str_repeat('k', 101)] + $two], [$one, ['key' => ' '] + $two], [$one, ['path' => '/other'] + $two],
            [$one, ['input' => ['revision' => 0]] + $two], [$one, ['input' => ['line' => '1'] + $two['input']] + $two],
            [$one, ['input' => ['revision' => true] + $two['input']] + $two],
            [$one, ['input' => ['scannedCodes' => ['a', 'b', 'c']] + $two['input']] + $two]] as $invalid) {
            $this->batch($invalid)->assertUnprocessable();
        }
        $this->patchJson($this->path, ['lines' => [$one], 'storeId' => $this->store->id])->assertUnprocessable();
        $this->patchJson($this->path.'?line=1', ['lines' => [$one]])->assertUnprocessable();
        $this->patchJson($this->path, ['lines' => [$one]], ['Idempotency-Key' => 'outer'])->assertUnprocessable();
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'stock_count.observed']);
        $this->batch(array_slice($lines, 0, 50))->assertOk()->assertJsonCount(50, 'data.items')->assertJsonPath('data.stopped', null);
    }

    public function test_foreign_item_aborts_and_rolls_back_the_prefix(): void
    {
        [$one, $two] = $this->open();
        $other = $this->store->tenant->stores()->create(['name' => 'Other', 'currency' => 'ILS']);
        $product = $other->products()->create(['name' => 'Foreign', 'price' => 5, 'active' => true, 'track_stock' => true, 'stock_qty' => 4]);
        $count = $other->stockCounts()->create(['name' => 'Other', 'type' => 'full', 'status' => 'counting']);
        $foreign = $count->items()->create(['product_id' => $product->id, 'product_name' => 'Foreign', 'unit' => 'piece', 'expected_quantity' => 4]);
        $two['itemId'] = $foreign->id;
        $this->batch([$one, $two])->assertNotFound()->assertDontSee('Foreign');
        $this->patchJson("/api/v1/stock-counts/$count->id/items", ['lines' => [$two]])->assertNotFound();
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'stock_count.observed']);
        $this->assertDatabaseHas('stock_count_items', ['id' => $one['itemId'], 'revision' => 0]);
        $this->batch([$one])->assertOk()->assertJsonPath('data.items.0.revision', 1);
    }

    public function test_audit_failure_returns_no_acknowledgement_and_rolls_back_every_line(): void
    {
        $lines = $this->open();
        BusinessAuditLog::creating(function (BusinessAuditLog $audit) use ($lines) {
            if ($audit->idempotency_key === $lines[1]['key']) {
                throw new RuntimeException('Audit unavailable');
            }
        });
        $this->batch($lines)->assertStatus(500)->assertJsonMissingPath('data.items');
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'stock_count.observed']);
        $this->assertDatabaseMissing('stock_count_items', ['revision' => 1]);
    }

    public function test_actor_register_capability_and_subscription_are_enforced(): void
    {
        [$one, $two] = $this->open();
        $this->single($one)->assertOk();
        $register = $this->store->registers()->create(['name' => 'Desk', 'code' => 'R1', 'active' => true]);
        $this->owner->tokens()->update(['register_id' => $register->id]);
        Auth::forgetGuards();
        $this->batch([$one])->assertOk()->assertJsonStructure(['data' => ['stopped' => ['fields' => ['idempotencyKey']]]]);
        $cashier = $this->store->tenant->users()->create(['name' => 'Staff', 'username' => 'staff', 'password' => 'example-test', 'active' => true]);
        $this->store->users()->attach($cashier, ['role' => 'cashier']);
        $this->signIn($cashier, ['pos.sell']);
        $this->batch([$two])->assertForbidden();
        $this->signIn($cashier);
        $this->batch([$one])->assertOk()->assertJsonStructure(['data' => ['stopped' => ['fields' => ['idempotencyKey']]]]);
        $this->batch([$two])->assertOk()->assertJsonPath('data.stopped', null);
        $this->assertDatabaseHas('stock_count_items', ['id' => $two['itemId'], 'counted_by_user_id' => $cashier->id]);
        app(PlatformBillingService::class)->initialSubscription($this->store->tenant)->update(['billing_status' => 'paused']);
        $this->batch([$two])->assertConflict()->assertJsonPath('error.code', 'subscription_restricted');
        $this->single($two)->assertOk();
        Auth::forgetGuards();
        $this->flushHeaders()->patchJson($this->path, ['lines' => [$one]])->assertUnauthorized();
    }
}
