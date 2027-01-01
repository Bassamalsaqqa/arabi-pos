<?php

namespace Tests\Feature;

use App\Models\BusinessAuditLog;
use App\Models\InventoryTransfer;
use App\Models\Product;
use App\Models\StockMovement;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

class InventoryTransferApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_transfer_moves_stock_out_on_send_and_in_on_idempotent_partial_receipts(): void
    {
        [$source, $destination, $token] = $this->merchantWithTwoStores();
        [$sourceProduct, $destinationProduct] = $this->matchingProducts($source, $destination);
        $token = $this->selectStore($token, $source);

        $transfer = $this->withToken($token)->withHeader('Idempotency-Key', 'transfer-draft')->postJson('/api/v1/inventory-transfers', [
            'destinationStoreId' => $destination->id,
            'items' => [['productId' => $sourceProduct->id, 'quantity' => 6]],
            'note' => 'Replenish branch',
        ])->assertCreated()
            ->assertJsonPath('data.transferNumber', 'TR-000001')
            ->assertJsonPath('data.status', 'draft')
            ->assertJsonPath('data.direction', 'outbound')
            ->assertJsonPath('data.items.0.destinationMatched', true)
            ->json('data');

        $this->withToken($token)->postJson("/api/v1/inventory-transfers/{$transfer['id']}/send")
            ->assertOk()
            ->assertJsonPath('data.status', 'sent')
            ->assertJsonPath('data.items.0.sentQuantity', 6);
        $this->assertDatabaseHas('products', ['id' => $sourceProduct->id, 'stock_qty' => 4]);
        $this->assertDatabaseHas('products', ['id' => $destinationProduct->id, 'stock_qty' => 2]);
        $this->assertDatabaseHas('stock_movements', ['product_id' => $sourceProduct->id, 'reason' => 'transfer_out', 'delta' => -6]);

        $token = $this->selectStore($token, $destination);
        $this->withToken($token)->getJson('/api/v1/inventory-transfers')
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.direction', 'inbound');

        $partial = ['items' => [['itemId' => $transfer['items'][0]['id'], 'quantity' => 2]], 'note' => 'First box'];
        $this->withToken($token)->withHeader('Idempotency-Key', 'transfer-receipt-1')
            ->postJson("/api/v1/inventory-transfers/{$transfer['id']}/receipts", $partial)
            ->assertCreated()
            ->assertJsonPath('data.status', 'partially_received')
            ->assertJsonPath('data.items.0.receivedQuantity', 2);
        $this->withToken($token)->withHeader('Idempotency-Key', 'transfer-receipt-1')
            ->postJson("/api/v1/inventory-transfers/{$transfer['id']}/receipts", $partial)
            ->assertOk();
        $this->assertDatabaseCount('inventory_transfer_receipts', 1);
        $this->assertDatabaseHas('products', ['id' => $destinationProduct->id, 'stock_qty' => 4, 'cost' => 1]);

        $this->withToken($token)->withHeader('Idempotency-Key', 'transfer-over-receipt')
            ->postJson("/api/v1/inventory-transfers/{$transfer['id']}/receipts", [
                'items' => [['itemId' => $transfer['items'][0]['id'], 'quantity' => 5]],
            ])->assertUnprocessable();

        $this->withToken($token)->withHeader('Idempotency-Key', 'transfer-receipt-2')
            ->postJson("/api/v1/inventory-transfers/{$transfer['id']}/receipts", [
                'items' => [['itemId' => $transfer['items'][0]['id'], 'quantity' => 4]],
            ])->assertCreated()
            ->assertJsonPath('data.status', 'received')
            ->assertJsonPath('data.items.0.receivedQuantity', 6);
        $this->assertDatabaseHas('products', ['id' => $destinationProduct->id, 'stock_qty' => 8]);
        $this->assertDatabaseHas('stock_movements', ['product_id' => $destinationProduct->id, 'reason' => 'transfer_in', 'delta' => 4]);
        $this->assertDatabaseCount('inventory_transfer_receipts', 2);
        $this->assertDatabaseHas('business_audit_logs', ['action' => 'inventory_transfer.sent', 'target_id' => $transfer['id']]);
        $this->assertDatabaseHas('business_audit_logs', ['action' => 'inventory_transfer.received', 'target_id' => $transfer['id']]);
    }

    public function test_send_requires_destination_match_and_transfer_is_tenant_scoped(): void
    {
        [$source, $destination, $token] = $this->merchantWithTwoStores('primary');
        [$foreignSource, , $foreignToken] = $this->merchantWithTwoStores('foreign');
        $sourceProduct = Product::create([
            'store_id' => $source->id, 'name' => 'Unique stock', 'sku' => 'NO-MATCH',
            'price' => 3, 'cost' => 1, 'active' => true, 'track_stock' => true,
            'stock_qty' => 5, 'low_stock_threshold' => 1, 'unit' => 'piece', 'product_type' => 'retail_item',
        ]);
        $token = $this->selectStore($token, $source);
        $transfer = $this->withToken($token)->withHeader('Idempotency-Key', 'transfer-draft')->postJson('/api/v1/inventory-transfers', [
            'destinationStoreId' => $destination->id,
            'items' => [['productId' => $sourceProduct->id, 'quantity' => 2]],
        ])->assertCreated()->assertJsonPath('data.items.0.destinationMatched', false)->json('data');

        $this->withToken($token)->postJson("/api/v1/inventory-transfers/{$transfer['id']}/send")
            ->assertUnprocessable()
            ->assertJsonPath('error.code', 'validation_failed')
            ->assertJsonStructure(['error' => ['fields' => ['items']]]);
        $this->assertDatabaseHas('products', ['id' => $sourceProduct->id, 'stock_qty' => 5]);

        $foreignToken = $this->selectStore($foreignToken, $foreignSource);
        $this->withToken($foreignToken)->getJson('/api/v1/inventory-transfers')->assertOk()->assertJsonCount(0, 'data');
        $this->withToken($foreignToken)->postJson("/api/v1/inventory-transfers/{$transfer['id']}/send")->assertNotFound();

        $token = $this->selectStore($token, $source);
        $this->withToken($token)->postJson("/api/v1/inventory-transfers/{$transfer['id']}/cancel")
            ->assertOk()->assertJsonPath('data.status', 'cancelled');
    }

    public function test_transfer_cannot_target_an_inaccessible_branch_in_the_same_tenant(): void
    {
        [$source, , $token] = $this->merchantWithTwoStores('restricted');
        $inaccessible = Store::create(['tenant_id' => $source->tenant_id, 'name' => 'Restricted', 'currency' => 'ILS']);
        $product = Product::create([
            'store_id' => $source->id, 'name' => 'Stock', 'sku' => 'RESTRICTED-SKU',
            'price' => 2, 'cost' => 1, 'active' => true, 'track_stock' => true,
            'stock_qty' => 5, 'low_stock_threshold' => 1, 'unit' => 'piece', 'product_type' => 'retail_item',
        ]);
        $token = $this->selectStore($token, $source);

        $this->withToken($token)->withHeader('Idempotency-Key', 'transfer-draft')->postJson('/api/v1/inventory-transfers', [
            'destinationStoreId' => $inaccessible->id,
            'items' => [['productId' => $product->id, 'quantity' => 1]],
        ])->assertNotFound();
        $this->assertDatabaseCount('inventory_transfers', 0);
    }

    #[TestWith([0, null], 'unknown at dispatch')]
    #[TestWith([null, 0], 'verified free at dispatch')]
    #[TestWith([1.25, 1.25], 'priced at dispatch')]
    public function test_five_sent_three_received_and_two_rejected_do_not_create_sellable_stock_until_returned(int|float|null $draftCost, int|float|null $cost): void
    {
        [$source,$destination,$token,$out,$in,$path,$item] = $this->dispatch($draftCost, $cost);
        $out->update(['cost' => 9]);
        $this->withToken($token)->postJson($path.'/cancel')->assertConflict();
        $this->postJson($path.'/send')->assertOk()->assertJsonPath('data.items.0.unitCostSnapshot', $cost);
        $this->assertDatabaseHas('stock_movements', ['reason' => 'transfer_out', 'product_id' => $out->id, 'unit_cost_snapshot' => $cost]);
        $token = $this->selectStore($token, $destination);
        $receipt = ['items' => [['itemId' => $item, 'quantity' => 3]], 'expectedRevision' => 2];
        $this->withToken($token)->withHeader('Idempotency-Key', 'accept')->postJson($path.'/receipts', $receipt)->assertCreated()
            ->assertJsonPath('data.items.0.inTransitQuantity', 2)->assertJsonPath('data.items.0.receivableQuantity', 2)
            ->assertJsonPath('data.items.0.unitCostSnapshot', $cost);
        $this->postJson($path.'/receipts', $receipt)->assertOk();
        $this->assertEquals(5, $in->fresh()->stock_qty);
        $this->assertDatabaseHas('products', ['id' => $in->id, 'cost' => 1, 'price' => 4]);
        $this->assertDatabaseHas('stock_movements', ['reason' => 'transfer_in', 'product_id' => $in->id, 'unit_cost_snapshot' => $cost]);
        $this->getJson("/api/v1/products/{$in->id}/stock-movements")->assertOk()
            ->assertJsonStructure(['data' => [['unitCostSnapshot']]])->assertJsonPath('data.0.unitCostSnapshot', $cost);
        $decision = ['itemId' => $item, 'quantity' => 2, 'action' => 'rejected', 'reason' => 'Incorrect pack', 'expectedRevision' => 3];
        $this->withHeader('Idempotency-Key', 'reject')->postJson($path.'/resolutions', $decision)->assertCreated()
            ->assertJsonPath('data.items.0.inTransitQuantity', 2)->assertJsonPath('data.items.0.receivableQuantity', 0)
            ->assertJsonPath('data.items.0.rejectedQuantity', 2);
        $this->postJson($path.'/resolutions', $decision)->assertOk();
        $this->getJson("/api/v1/products/{$in->id}/stock-balance")->assertOk()->assertJsonPath('data.incoming', 2)
            ->assertJsonPath('data.outgoing', 0)->assertJsonPath('data.changes.transfer_in', 3)->assertJsonPath('data.unexplained', 2);
        $this->postJson($path.'/resolutions', ['reason' => 'Changed'] + $decision)->assertUnprocessable();
        $this->withHeader('Idempotency-Key', 'duplicate')->postJson($path.'/receipts', ['items' => [['itemId' => $item, 'quantity' => 1]]])->assertUnprocessable();
        $this->assertEquals(5, $out->fresh()->stock_qty);
        $this->assertDatabaseCount('stock_movements', 2);
        $returned = ['action' => 'returned', 'fromRejected' => true, 'expectedRevision' => 4] + $decision;
        $this->withHeader('Idempotency-Key', 'wrong-side')->postJson($path.'/resolutions', $returned)->assertForbidden();
        $token = $this->selectStore($token, $source);
        $this->withToken($token)->withHeader('Idempotency-Key', 'back')->postJson($path.'/resolutions', $returned)->assertCreated()
            ->assertJsonPath('data.status', 'resolved')->assertJsonPath('data.items.0.inTransitQuantity', 0)
            ->assertJsonPath('data.items.0.returnedQuantity', 2)->assertJsonCount(2, 'data.resolutions');
        $this->postJson($path.'/resolutions', $returned)->assertOk();
        $this->assertEquals(7, $out->fresh()->stock_qty);
        $this->assertEquals(5, $in->fresh()->stock_qty);
        $this->assertDatabaseHas('stock_movements', ['product_id' => $out->id, 'reason' => 'transfer_return', 'delta' => 2, 'unit_cost_snapshot' => $cost]);
        $this->assertDatabaseHas('products', ['id' => $out->id, 'cost' => 9, 'price' => 3]);
        $this->assertDatabaseHas('products', ['id' => $in->id, 'cost' => 1, 'price' => 4]);
        $this->getJson($path)->assertOk()->assertJsonPath('data.items.0.unitCostSnapshot', $cost);
        $this->getJson("/api/v1/products/{$out->id}/stock-movements")->assertOk()
            ->assertJsonCount(2, 'data')->assertJsonStructure(['data' => ['*' => ['unitCostSnapshot']]])
            ->assertJsonPath('data.0.unitCostSnapshot', $cost)->assertJsonPath('data.1.unitCostSnapshot', $cost);
        $this->assertDatabaseCount('stock_movements', 3);
        $this->assertDatabaseCount('inventory_transfer_resolutions', 2);
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.inventoryLosses', 0);
        $this->getJson("/api/v1/products/{$out->id}/stock-balance")->assertOk()->assertJsonPath('data.outgoing', 0)
            ->assertJsonPath('data.changes.transfer_out', -5)->assertJsonPath('data.changes.transfer_return', 2)
            ->assertJsonPath('data.net', -3)->assertJsonPath('data.unexplained', 10);
        $this->assertDatabaseHas('business_audit_logs', ['action' => 'inventory_transfer.rejected', 'store_id' => $destination->id]);
        $this->assertDatabaseHas('business_audit_logs', ['action' => 'inventory_transfer.returned', 'store_id' => $source->id]);
    }

    public function test_subcent_dispatch_is_neither_free_nor_unknown_and_keeps_its_basis_after_repricing(): void
    {
        [$source, $destination, $token] = $this->merchantWithTwoStores();
        [$out, $in] = $this->matchingProducts($source, $destination);
        $token = $this->selectStore($token, $source);
        $order = $this->withToken($token)->withHeader('Idempotency-Key', 'draft')->postJson('/api/v1/inventory-transfers', [
            'destinationStoreId' => $destination->id, 'items' => [['productId' => $out->id, 'quantity' => 5]],
        ])->assertCreated()->json('data');
        $path = '/api/v1/inventory-transfers/'.$order['id'];
        $basis = ['cost_basis_cents' => 1, 'cost_basis_units' => 6000];
        $out->forceFill(['cost' => 0] + $basis)->save();
        $this->postJson("$path/send")->assertOk()->assertJsonPath('data.items.0.costRounded', true);
        $out->update(['cost' => 9]);
        $token = $this->selectStore($token, $destination);
        $this->withToken($token)->withHeader('Idempotency-Key', 'receive')->postJson("$path/receipts", [
            'items' => [['itemId' => $order['items'][0]['id'], 'quantity' => 5]],
        ])->assertCreated()->assertJsonPath('data.items.0.unitCostSnapshot', 0)->assertJsonPath('data.items.0.costRounded', true);
        $this->getJson("/api/v1/products/{$in->id}/stock-movements")->assertOk()
            ->assertJsonPath('data.0.unitCostSnapshot', 0)->assertJsonPath('data.0.costRounded', true);
        $this->assertDatabaseHas('stock_movements', ['reason' => 'transfer_in', 'product_id' => $in->id] + $basis);
        $this->assertEquals(1, $in->fresh()->cost);
        $this->assertNull($in->fresh()->cost_basis_units);
    }

    public function test_legacy_zeroes_need_matching_dispatch_evidence_and_do_not_use_current_costs(): void
    {
        [$source, $destination, $token] = $this->merchantWithTwoStores();
        [$out, $in] = $this->matchingProducts($source, $destination);
        $owner = $source->users()->firstOrFail();
        $base = '/api/v1/inventory-transfers';
        $lines = [];
        foreach (['unknown', 'free', 'missing', 'draft'] as $number) {
            $sent = $number !== 'draft';
            $transfer = InventoryTransfer::create([
                'tenant_id' => $source->tenant_id, 'created_by_user_id' => $owner->id, 'transfer_number' => $number,
                'source_store_id' => $source->id, 'destination_store_id' => $destination->id,
                'status' => $sent ? 'sent' : 'draft', 'sent_at' => $sent ? now() : null,
            ]);
            $lines[$number] = $transfer->items()->create([
                'source_product_id' => $out->id, 'destination_product_id' => $in->id, 'sku' => $out->sku, 'barcode' => $out->barcode,
                'unit' => $out->unit, 'product_name' => $out->name, 'requested_quantity' => 5, 'sent_quantity' => $sent ? 5 : 0,
                'unit_cost_snapshot' => 0,
            ]);
            if ($sent) {
                StockMovement::create([
                    'store_id' => $number === 'missing' ? $destination->id : $source->id,
                    'product_id' => $out->id, 'reason' => 'transfer_out', 'reference_type' => 'inventory_transfer',
                    'reference_id' => $transfer->id, 'delta' => -5, 'balance_after' => 5, 'unit_cost_snapshot' => $number === 'unknown' ? null : 0,
                ]);
            }
        }

        $token = $this->selectStore($token, $source);
        $this->withToken($token)->getJson($base.'/'.$lines['draft']->inventory_transfer_id)->assertOk()
            ->assertJsonPath('data.items.0.unitCostSnapshot', null);
        $token = $this->selectStore($token, $destination);
        $queries = 0;
        DB::listen(function ($event) use (&$queries) {
            if (str_contains($event->sql, 'stock_movements')) {
                $queries++;
            }
        });
        $rows = $this->withToken($token)->getJson($base)->assertOk()->assertJsonCount(3, 'data')->json('data');
        $this->assertSame(1, $queries);
        $byNumber = collect($rows)->keyBy('transferNumber');
        $receipts = [];
        foreach (['unknown' => null, 'free' => 0, 'missing' => null] as $number => $expected) {
            $this->assertSame($expected, $byNumber[$number]['items'][0]['unitCostSnapshot']);
            $line = $lines[$number];
            $path = $base.'/'.$line->inventory_transfer_id;
            $this->withHeader('Idempotency-Key', 'receive-'.$number)->postJson($path.'/receipts', [
                'items' => [['itemId' => $line->id, 'quantity' => 3]],
            ])->assertCreated()->assertJsonPath('data.items.0.unitCostSnapshot', $expected);
            $this->assertSame(0.0, $line->fresh()->unit_cost_snapshot);
            $receipts[$number] = $line->transfer->receipts()->sole()->id;
            $this->assertDatabaseHas('stock_movements', [
                'reference_id' => $receipts[$number], 'reason' => 'transfer_in', 'unit_cost_snapshot' => $expected,
            ]);
        }

        // Simulate a receipt already posted by the old release. Keep the original row intact on read.
        $legacy = StockMovement::where('reference_id', $receipts['unknown'])->sole();
        $legacy->update(['unit_cost_snapshot' => 0]);
        $history = $this->getJson("/api/v1/products/{$in->id}/stock-movements")->assertOk()->json('data');
        $history = collect($history)->keyBy('referenceId');
        $this->assertNull($history[$receipts['unknown']]['unitCostSnapshot']);
        $this->assertSame(0, $history[$receipts['free']]['unitCostSnapshot']);
        $this->assertSame(0.0, $legacy->fresh()->unit_cost_snapshot);

        $token = $this->selectStore($token, $source);
        $line = $lines['unknown'];
        $this->withToken($token)->withHeader('Idempotency-Key', 'return-unknown')
            ->postJson($base.'/'.$line->inventory_transfer_id.'/resolutions', [
                'action' => 'returned', 'expectedRevision' => 2, 'reason' => 'Returned', 'itemId' => $line->id, 'quantity' => 2,
            ])->assertCreated();
        $returned = StockMovement::where('reason', 'transfer_return')->sole();
        $this->assertNull($returned->unit_cost_snapshot);
        $returned->update(['unit_cost_snapshot' => 0]);
        $history = $this->getJson("/api/v1/products/{$out->id}/stock-movements")->assertOk()->json('data');
        $this->assertNull(collect($history)->keyBy('id')[$returned->id]['unitCostSnapshot']);
        $this->assertSame(0.0, $returned->fresh()->unit_cost_snapshot);
    }

    #[TestWith([null])]
    #[TestWith([0])]
    public function test_transit_loss_uses_resolution_day_and_requires_evidence_for_legacy_zeroes(?int $cost): void
    {
        $this->travelTo(now()->setDate(2026, 3, 12)->setTime(12, 0));
        [, , $token, , , $path, $item] = $this->dispatch(cost: $cost);
        $this->travel(1)->day();
        $decision = ['action' => 'missing', 'reason' => 'Lost', 'quantity' => 5, 'itemId' => $item, 'expectedRevision' => 2];
        $this->withToken($token)->withHeader('Idempotency-Key', 'lost')->postJson($path.'/resolutions', $decision)->assertCreated();
        $this->postJson($path.'/resolutions', $decision)->assertOk();
        $this->getJson('/api/v1/reports/daily?date=2026-03-12')->assertOk()->assertJsonPath('data.inventoryLosses', 0);
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.inventoryLosses', $cost);
        DB::table('inventory_transfer_items')->where('id', $item)->update(['unit_cost_known' => null]);
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.inventoryLosses', $cost);
    }

    public function test_missing_and_damaged_require_a_reason_and_do_not_move_either_shelf(): void
    {
        [$source,$destination,$token,$out,$in,$path,$item] = $this->dispatch();
        $out->update(['cost' => 9]);
        $token = $this->selectStore($token, $destination);
        $payload = ['action' => 'damaged', 'quantity' => 2, 'itemId' => $item, 'expectedRevision' => 2];
        $this->withToken($token)->withHeader('Idempotency-Key', 'damage')->postJson($path.'/resolutions', $payload)->assertUnprocessable();
        $this->postJson($path.'/resolutions', ['reason' => 'Broken'] + $payload)->assertCreated()->assertJsonPath('data.items.0.damagedQuantity', 2);
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.inventoryLosses', 0);
        $token = $this->selectStore($token, $source);
        $this->withToken($token)->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.inventoryLosses', 2.5);
        $missing = ['action' => 'missing', 'reason' => 'Lost in transit', 'quantity' => 3, 'itemId' => $item, 'expectedRevision' => 3];
        $this->withToken($token)->withHeader('Idempotency-Key', 'lost')->postJson($path.'/resolutions', ['quantity' => 4] + $missing)->assertUnprocessable();
        $this->postJson($path.'/resolutions', $missing)->assertCreated()->assertJsonPath('data.items.0.missingQuantity', 3)->assertJsonPath('data.status', 'resolved');
        $this->getJson('/api/v1/reports/daily')->assertOk()->assertJsonPath('data.inventoryLosses', 6.25)
            ->assertJsonPath('data.estimatedProfitAfterLosses', -6.25);
        $this->assertEquals(5, $out->fresh()->stock_qty);
        $this->assertEquals(2, $in->fresh()->stock_qty);
        $this->assertDatabaseCount('stock_movements', 1);
        $this->getJson("/api/v1/products/{$out->id}/stock-balance")->assertOk()->assertJsonPath('data.outgoing', 0)
            ->assertJsonPath('data.lost', 3)->assertJsonPath('data.broken', 2);
    }

    public function test_detects_identifier_conflicts_changed_units_and_destination_changes_before_and_after_dispatch(): void
    {
        [$source,$destination,$token] = $this->merchantWithTwoStores();
        [$out,$in] = $this->matchingProducts($source, $destination);
        $token = $this->selectStore($token, $source);
        $payload = ['destinationStoreId' => $destination->id, 'items' => [['productId' => $out->id, 'quantity' => 5]]];
        $this->withToken($token)->withHeader('Idempotency-Key', 'create')->postJson('/api/v1/inventory-transfers', ['items' => [['productId' => $out->id, 'quantity' => 0.1]]] + $payload)->assertUnprocessable();
        $transfer = $this->postJson('/api/v1/inventory-transfers', $payload)->assertCreated()->json('data');
        $this->postJson('/api/v1/inventory-transfers', $payload)->assertOk()->assertJsonPath('data.id', $transfer['id']);
        $path = '/api/v1/inventory-transfers/'.$transfer['id'];
        $in->update(['barcode' => null]);
        $conflict = $in->replicate();
        $conflict->fill(['sku' => 'other', 'barcode' => $out->barcode])->save();
        $this->postJson($path.'/send')->assertUnprocessable();
        $conflict->update(['barcode' => 'changed']);
        $in->update(['unit' => 'box', 'barcode' => $out->barcode]);
        $this->postJson($path.'/send')->assertUnprocessable();
        $in->update(['unit' => 'piece']);
        $this->assertDatabaseCount('stock_movements', 0);
        $this->postJson($path.'/send')->assertOk();
        $token = $this->selectStore($token, $destination);
        $in->update(['sku' => 'NEW', 'barcode' => null]);
        $data = ['items' => [['itemId' => $transfer['items'][0]['id'], 'quantity' => 1]]];
        $this->withToken($token)->withHeader('Idempotency-Key', 'receive')->postJson($path.'/receipts', $data)->assertUnprocessable();
        $this->assertDatabaseCount('inventory_transfer_receipts', 0);
        $this->assertEquals(2, $in->fresh()->stock_qty);
        $this->assertEquals(5, $out->fresh()->stock_qty);
    }

    public function test_transfer_drafts_are_versioned_scoped_and_hidden_from_cashiers(): void
    {
        [$source,$destination,$token] = $this->merchantWithTwoStores();
        [$out] = $this->matchingProducts($source, $destination);
        $token = $this->selectStore($token, $source);
        $payload = ['destinationStoreId' => $destination->id, 'items' => [['productId' => $out->id, 'quantity' => 1]]];
        $id = $this->withToken($token)->withHeader('Idempotency-Key', 'draft')->postJson('/api/v1/inventory-transfers', $payload)->assertCreated()->json('data.id');
        $path = '/api/v1/inventory-transfers/'.$id;
        $this->getJson('/api/v1/inventory-transfers?summary=1')->assertOk()->assertJsonCount(1, 'data.rows')->assertJsonMissingPath('data.rows.0.items');
        $this->getJson($path)->assertOk()->assertJsonPath('data.revision', 1);
        $data = ['note' => 'Updated', 'expectedRevision' => 1] + $payload;
        $this->withHeader('Idempotency-Key', 'update')->patchJson($path, $data)->assertOk()->assertJsonPath('data.revision', 2);
        $this->patchJson($path, $data)->assertOk();
        $this->postJson($path.'/send', ['expectedRevision' => 1])->assertConflict();
        $this->postJson($path.'/cancel', ['expectedRevision' => 2])->assertOk();
        $this->postJson($path.'/cancel', ['expectedRevision' => 2])->assertOk();
        $this->assertDatabaseCount('stock_movements', 0);
        $user = User::create(['tenant_id' => $source->tenant_id, 'name' => 'Staff', 'username' => 'staff', 'password' => 'password123', 'active' => true]);
        $user->stores()->attach($source->id, ['role' => 'cashier']);
        $cashier = $this->postJson('/api/v1/auth/login', ['companyCode' => 'transfer-main', 'username' => 'staff', 'password' => 'password123'])->assertOk()->json('data.token');
        Auth::forgetGuards();
        $this->withToken($cashier)->getJson('/api/v1/inventory-transfers')->assertForbidden();
        $this->getJson($path)->assertForbidden();
    }

    public function test_dispatch_fixes_both_currencies_and_receipt_rechecks_the_sent_currency_after_replay_lookup(): void
    {
        [$source, $destination, $token] = $this->merchantWithTwoStores();
        [$out, $in] = $this->matchingProducts($source, $destination);
        $token = $this->selectStore($token, $source);
        $draft = $this->withToken($token)->postJson('/api/v1/inventory-transfers', [
            'destinationStoreId' => $destination->id, 'items' => [['productId' => $out->id, 'quantity' => 5]],
        ], ['Idempotency-Key' => 'draft'])->assertCreated()->json('data');
        $path = '/api/v1/inventory-transfers/'.$draft['id'];
        $editor = '/api/v1/store/settings?editor=1';
        $form = $this->getJson($editor)->assertOk()->assertJsonPath('data.currencyLocked', false)->json('data');
        $form['settings']['currency']['code'] = 'USD';
        $form = $this->patchJson($editor, $form)->assertOk()->json('data');
        $this->postJson($path.'/send')->assertUnprocessable()->assertJsonValidationErrors('destinationStoreId', 'error.fields');
        $this->assertDatabaseCount('stock_movements', 0);
        $form['settings']['currency']['code'] = 'ILS';
        $form = $this->patchJson($editor, $form)->assertOk()->json('data');
        $this->postJson($path.'/send')->assertOk();
        $this->getJson($editor)->assertOk()->assertJsonPath('data.currencyLocked', true);
        $form['settings']['currency']['code'] = 'USD';
        $this->patchJson($editor, $form)->assertUnprocessable()->assertJsonValidationErrors('settings.currency.code', 'error.fields');

        $token = $this->selectStore($token, $destination);
        $form = $this->withToken($token)->getJson($editor)->assertOk()->assertJsonPath('data.currencyLocked', true)->json('data');
        $form['settings']['currency']['code'] = 'USD';
        $this->patchJson('/api/v1/store/settings', ['settings' => $form['settings']])->assertUnprocessable()
            ->assertJsonValidationErrors('settings.currency.code', 'error.fields');
        $receipt = ['items' => [['itemId' => $draft['items'][0]['id'], 'quantity' => 1]], 'expectedRevision' => 2];
        $key = ['Idempotency-Key' => 'first-box'];
        $this->postJson($path.'/receipts', $receipt, $key)->assertCreated()->assertJsonPath('data.status', 'partially_received');
        $this->patchJson($editor, $form)->assertUnprocessable()->assertJsonValidationErrors('settings.currency.code', 'error.fields');

        // Even matching branch currencies cannot relabel an earlier dispatch.
        $source->update(['currency' => 'USD']);
        $destination->update(['currency' => 'USD']);
        $this->postJson($path.'/receipts', $receipt, $key)->assertOk();
        $receipt['expectedRevision'] = 3;
        $this->postJson($path.'/receipts', $receipt, ['Idempotency-Key' => 'second-box'])->assertUnprocessable()
            ->assertJsonValidationErrors('transferCurrency', 'error.fields');
        $this->assertDatabaseCount('inventory_transfer_receipts', 1);
        $this->assertEquals(3, $in->fresh()->stock_qty);
    }

    public function test_legacy_dispatch_requires_matching_branches_and_does_not_require_sender_membership(): void
    {
        [$source, $destination, $token, , , $path, $item] = $this->dispatch();
        $token = $this->selectStore($token, $destination);
        $source->users()->detach();
        BusinessAuditLog::where('store_id', $source->id)->where('action', 'inventory_transfer.sent')->sole()
            ->update(['metadata' => ['destinationStoreId' => $destination->id]]);
        $source->update(['currency' => 'USD']);
        $receipt = ['items' => [['itemId' => $item, 'quantity' => 5]], 'expectedRevision' => 2];
        $key = ['Idempotency-Key' => 'delivery'];
        $this->withToken($token)->postJson($path.'/receipts', $receipt, $key)->assertUnprocessable()
            ->assertJsonValidationErrors('transferCurrency', 'error.fields');
        $source->update(['currency' => 'ILS']);
        $this->postJson($path.'/receipts', $receipt, $key)->assertCreated()->assertJsonPath('data.status', 'received');
        $this->getJson('/api/v1/store/settings?editor=1')->assertOk()->assertJsonPath('data.currencyLocked', true);
    }

    public function test_transfer_rechecks_every_scan_on_create_and_edit_but_replays_the_exact_saved_requests(): void
    {
        [$source, $destination, $token] = $this->merchantWithTwoStores();
        [$out, $in] = $this->matchingProducts($source, $destination);
        $out->update(['barcode' => '000123']);
        $in->update(['barcode' => '000123']);
        $this->withToken($this->selectStore($token, $source));
        $base = '/api/v1/inventory-transfers';
        $line = ['productId' => $out->id, 'quantity' => 3, 'expectedSaleUnit' => 'piece', 'scannedCodes' => ['cola-case', '000123']];
        $data = ['destinationStoreId' => $destination->id, 'items' => [$line]];
        $create = ['Idempotency-Key' => 'scanned-draft'];
        $edit = ['Idempotency-Key' => 'scanned-edit'];

        // The old picker still resolves both codes to the original product.
        $out->update(['barcode' => '000124']);
        $other = $out->replicate();
        $other->fill(['sku' => 'OTHER', 'barcode' => '000123'])->save();
        $this->postJson($base, $data, $create)->assertUnprocessable()->assertJsonValidationErrors('items.0.scannedCodes', 'error.fields');
        $this->assertDatabaseCount('inventory_transfers', 0);

        $other->update(['barcode' => null]);
        $out->update(['barcode' => '000123']);
        $draft = $this->postJson($base, $data, $create)->assertCreated()->json('data');
        $path = $base.'/'.$draft['id'];
        $changes = ['expectedRevision' => 1, 'note' => 'Second shelf'] + $data;
        $updated = $this->patchJson($path, $changes, $edit)->assertOk()->assertJsonPath('data.revision', 2)->json('data');
        $out->update(['barcode' => '000124']);
        $other->update(['barcode' => '000123']);
        $this->postJson($base, $data, $create)->assertOk()->assertJsonPath('data.id', $draft['id']);
        $this->patchJson($path, $changes, $edit)->assertOk()->assertJsonPath('data.revision', 2);
        $different = $changes;
        $different['items'][0]['scannedCodes'] = ['000124'];
        $this->patchJson($path, $different, $edit)->assertUnprocessable()->assertJsonValidationErrors('idempotencyKey', 'error.fields');
        $this->patchJson($path, ['expectedRevision' => 2] + $data, ['Idempotency-Key' => 'fresh-edit'])
            ->assertUnprocessable()->assertJsonValidationErrors('items.0.scannedCodes', 'error.fields');
        $this->getJson($path)->assertOk()->assertJsonPath('data.revision', 2)
            ->assertJsonPath('data.items.0.id', $updated['items'][0]['id'])->assertJsonPath('data.items.0.barcode', '000123');
        $this->postJson("$path/send")->assertUnprocessable();
        $this->assertDatabaseCount('inventory_transfers', 1);
        $this->assertDatabaseCount('stock_movements', 0);
        $this->assertEquals(10, $out->fresh()->stock_qty);
        $this->assertEquals(10, $other->fresh()->stock_qty);
    }

    public function test_transfer_rejects_a_stale_sale_unit_even_for_a_whole_quantity(): void
    {
        [$source, $destination, $token] = $this->merchantWithTwoStores();
        [$out] = $this->matchingProducts($source, $destination);
        $this->withToken($this->selectStore($token, $source));
        $line = ['productId' => $out->id, 'quantity' => 1, 'expectedSaleUnit' => 'piece'];
        $payload = ['destinationStoreId' => $destination->id, 'items' => [$line]];
        $base = '/api/v1/inventory-transfers';
        $id = $this->postJson($base, $payload, ['Idempotency-Key' => 'original'])->assertCreated()->json('data.id');
        $out->update(['unit' => 'box']);
        $this->postJson($base, $payload, ['Idempotency-Key' => 'stale-unit-create'])
            ->assertUnprocessable()->assertJsonValidationErrors('items.0.expectedSaleUnit', 'error.fields');
        $this->patchJson("$base/$id", ['expectedRevision' => 1] + $payload, ['Idempotency-Key' => 'stale-unit-edit'])
            ->assertUnprocessable()->assertJsonValidationErrors('items.0.expectedSaleUnit', 'error.fields');
        $this->getJson("$base/$id")->assertOk()->assertJsonPath('data.revision', 1)->assertJsonPath('data.items.0.unit', 'piece');
        $this->postJson("$base/$id/send")->assertUnprocessable();
        $this->assertDatabaseCount('stock_movements', 0);
    }

    public function test_dispatch_rechecks_source_ownership_if_another_active_sku_now_matches_the_barcode(): void
    {
        [$source, $destination, $token] = $this->merchantWithTwoStores();
        [$out] = $this->matchingProducts($source, $destination);
        $this->withToken($this->selectStore($token, $source));
        $payload = ['destinationStoreId' => $destination->id, 'items' => [
            ['productId' => $out->id, 'quantity' => 3, 'scannedCodes' => [$out->barcode], 'expectedSaleUnit' => 'piece'],
        ]];
        $id = $this->postJson('/api/v1/inventory-transfers', $payload, ['Idempotency-Key' => 'scanned'])->assertCreated()->json('data.id');
        $other = $out->replicate();
        $other->fill(['sku' => $out->barcode, 'barcode' => null])->save();
        $path = "/api/v1/inventory-transfers/$id/send";
        $this->postJson($path)->assertUnprocessable();
        $this->assertDatabaseCount('stock_movements', 0);
        $this->assertEquals(10, $out->fresh()->stock_qty);
        $other->update(['active' => false]);
        $this->postJson($path)->assertOk()->assertJsonPath('data.status', 'sent');
        $other->update(['active' => true]);
        $this->postJson($path)->assertOk();
        $this->assertDatabaseCount('stock_movements', 1);
        $this->assertEquals(7, $out->fresh()->stock_qty);
    }

    private function dispatch(int|float|null $draftCost = 1.25, int|float|null $cost = 1.25): array
    {
        [$source,$destination,$token] = $this->merchantWithTwoStores();
        [$out,$in] = $this->matchingProducts($source, $destination);
        $token = $this->selectStore($token, $source);
        $payload = ['destinationStoreId' => $destination->id, 'items' => [['productId' => $out->id, 'quantity' => 5]]];
        $in->update(['price' => 4]);
        $out->update(['cost' => $draftCost]);
        $transfer = $this->withToken($token)->withHeader('Idempotency-Key', 'draft')->postJson('/api/v1/inventory-transfers', $payload)
            ->assertCreated()->assertJsonStructure(['data' => ['items' => [['unitCostSnapshot']]]])
            ->assertJsonPath('data.items.0.unitCostSnapshot', $draftCost)->json('data');
        $path = '/api/v1/inventory-transfers/'.$transfer['id'];
        $out->update(['cost' => $cost]);
        $this->getJson($path)->assertOk()->assertJsonPath('data.items.0.unitCostSnapshot', $draftCost);
        $this->postJson($path.'/send')->assertOk()->assertJsonPath('data.items.0.unitCostSnapshot', $cost);

        return [$source, $destination, $token, $out, $in, $path, $transfer['items'][0]['id']];
    }

    private function merchantWithTwoStores(string $suffix = 'main'): array
    {
        $tenant = Tenant::create([
            'company_code' => "transfer-$suffix", 'name' => 'Transfer Shop', 'owner_name' => 'Owner',
            'owner_email' => "$suffix@transfer.test", 'plan' => 'trial', 'status' => 'active',
        ]);
        $source = Store::create(['tenant_id' => $tenant->id, 'name' => 'Source', 'currency' => 'ILS']);
        $destination = Store::create(['tenant_id' => $tenant->id, 'name' => 'Destination', 'currency' => 'ILS']);
        $user = User::create([
            'tenant_id' => $tenant->id, 'name' => 'Owner', 'username' => 'owner',
            'password' => 'password123', 'active' => true,
        ]);
        $user->stores()->attach($source->id, ['role' => 'owner']);
        $user->stores()->attach($destination->id, ['role' => 'owner']);
        $token = $this->postJson('/api/v1/auth/login', [
            'companyCode' => $tenant->company_code, 'username' => 'owner', 'password' => 'password123',
        ])->assertOk()->json('data.token');

        return [$source, $destination, $token];
    }

    private function matchingProducts(Store $source, Store $destination): array
    {
        $base = [
            'name' => 'Cola case', 'sku' => 'COLA-CASE', 'barcode' => '123456789',
            'price' => 3, 'active' => true, 'track_stock' => true,
            'low_stock_threshold' => 1, 'unit' => 'piece', 'product_type' => 'retail_item',
        ];

        return [
            Product::create([...$base, 'store_id' => $source->id, 'cost' => 1.25, 'stock_qty' => 10]),
            Product::create([...$base, 'store_id' => $destination->id, 'cost' => 1, 'stock_qty' => 2]),
        ];
    }

    private function selectStore(string $token, Store $store): string
    {
        Auth::forgetGuards();
        $selected = $this->withToken($token)->postJson('/api/v1/auth/select-store', ['storeId' => $store->id])->assertOk()->json('data.token');
        Auth::forgetGuards();

        return $selected;
    }
}
