<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\InventoryTransfer;
use App\Models\Product;
use App\Models\Store;
use App\Support\Money;
use App\Support\StockService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class InventoryTransferController extends Controller
{
    public function index(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.read'), 403);

        $transfers = InventoryTransfer::query()
            ->where('tenant_id', $store->tenant_id)
            ->where(fn ($query) => $query->where('source_store_id', $store->id)->orWhere('destination_store_id', $store->id))
            ->with($this->relations())
            ->latest()
            ->get();

        return response()->json(['data' => $transfers->map(fn ($transfer) => $this->payload($transfer, $store))->values()]);
    }

    public function store(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);
        $data = $this->validateDraft($request);

        $transfer = DB::transaction(function () use ($request, $store, $data) {
            $destination = $this->accessibleDestination($request, $store, $data['destinationStoreId']);
            if ($destination->id === $store->id) {
                throw ValidationException::withMessages(['destinationStoreId' => ['Source and destination stores must be different.']]);
            }

            Store::query()->whereKey($store->id)->lockForUpdate()->firstOrFail();
            $last = InventoryTransfer::query()->where('source_store_id', $store->id)->lockForUpdate()->max('transfer_number');
            $sequence = $last ? ((int) substr($last, 3)) + 1 : 1;
            $transfer = InventoryTransfer::create([
                'tenant_id' => $store->tenant_id,
                'source_store_id' => $store->id,
                'destination_store_id' => $destination->id,
                'created_by_user_id' => $request->user()->id,
                'transfer_number' => 'TR-'.str_pad((string) $sequence, 6, '0', STR_PAD_LEFT),
                'status' => 'draft',
                'note' => $data['note'] ?? null,
            ]);
            $this->replaceItems($store, $destination, $transfer, $data['items']);
            $this->audit($request, $store, 'inventory_transfer.created', $transfer->id, ['destinationStoreId' => $destination->id]);

            return $transfer->fresh($this->relations());
        }, 3);

        return response()->json(['data' => $this->payload($transfer, $store)], 201);
    }

    public function update(Request $request, Store $store, string $transferId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);
        $data = $this->validateDraft($request);

        $transfer = DB::transaction(function () use ($request, $store, $transferId, $data) {
            $transfer = InventoryTransfer::query()->where('source_store_id', $store->id)->whereKey($transferId)->lockForUpdate()->firstOrFail();
            abort_unless($transfer->status === 'draft', 409, 'Only draft transfers can be edited.');
            $destination = $this->accessibleDestination($request, $store, $data['destinationStoreId']);
            if ($destination->id === $store->id) {
                throw ValidationException::withMessages(['destinationStoreId' => ['Source and destination stores must be different.']]);
            }

            $transfer->update(['destination_store_id' => $destination->id, 'note' => $data['note'] ?? null]);
            $transfer->items()->delete();
            $this->replaceItems($store, $destination, $transfer, $data['items']);
            $this->audit($request, $store, 'inventory_transfer.updated', $transfer->id, ['destinationStoreId' => $destination->id]);

            return $transfer->fresh($this->relations());
        }, 3);

        return response()->json(['data' => $this->payload($transfer, $store)]);
    }

    public function send(Request $request, Store $store, string $transferId, StockService $stock): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);

        $transfer = DB::transaction(function () use ($request, $store, $transferId, $stock) {
            $transfer = InventoryTransfer::query()->where('source_store_id', $store->id)->whereKey($transferId)->lockForUpdate()->firstOrFail();
            abort_unless($transfer->status === 'draft', 409, 'Only a draft transfer can be sent.');
            $destination = $this->accessibleDestination($request, $store, $transfer->destination_store_id);

            foreach ($transfer->items()->lockForUpdate()->get() as $item) {
                $sourceProduct = Product::query()->where('store_id', $store->id)->whereKey($item->source_product_id)->lockForUpdate()->firstOrFail();
                abort_unless($sourceProduct->active && $sourceProduct->track_stock, 409, 'Transfer products must be active and stock tracked.');
                $destinationProduct = $this->destinationMatch($destination, $sourceProduct);
                if (! $destinationProduct || ! $destinationProduct->track_stock) {
                    throw ValidationException::withMessages(['items' => ["{$sourceProduct->name} has no active stock-tracked SKU/barcode match at the destination."]]);
                }
                $quantity = round((float) $item->requested_quantity, 3);
                $item->update([
                    'destination_product_id' => $destinationProduct->id,
                    'sent_quantity' => $quantity,
                    'unit_cost_snapshot' => round((float) $sourceProduct->cost, 2),
                ]);
                $stock->adjust($sourceProduct, -$quantity, 'transfer_out', $transfer->transfer_number, $request->user(), 'inventory_transfer', $transfer->id);
            }

            $transfer->update(['status' => 'sent', 'sent_at' => now()]);
            $this->audit($request, $store, 'inventory_transfer.sent', $transfer->id, ['destinationStoreId' => $destination->id]);

            return $transfer->fresh($this->relations());
        }, 3);

        return response()->json(['data' => $this->payload($transfer, $store)]);
    }

    public function receive(Request $request, Store $store, string $transferId, StockService $stock): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);
        $key = $this->idempotencyKey($request);
        $data = $request->validate([
            'items' => ['required', 'array', 'min:1'],
            'items.*.itemId' => ['required', 'string', 'ulid'],
            'items.*.quantity' => ['required', 'numeric', Money::QUANTITY, 'gt:0'],
            'note' => ['nullable', 'string', 'max:2000'],
        ]);
        $hash = hash('sha256', json_encode($data, JSON_THROW_ON_ERROR));

        [$transfer, $created] = DB::transaction(function () use ($request, $store, $transferId, $stock, $key, $data, $hash) {
            $transfer = InventoryTransfer::query()->where('destination_store_id', $store->id)->whereKey($transferId)->lockForUpdate()->firstOrFail();
            $existing = $transfer->receipts()->where('idempotency_key', $key)->first();
            if ($existing) {
                if (! hash_equals($existing->request_hash, $hash)) {
                    throw ValidationException::withMessages(['idempotencyKey' => ['This key was used for a different transfer receipt.']]);
                }

                return [$transfer->fresh($this->relations()), false];
            }
            abort_unless(in_array($transfer->status, ['sent', 'partially_received'], true), 409, 'Transfer is not open for receiving.');
            $receipt = $transfer->receipts()->create([
                'destination_store_id' => $store->id,
                'received_by_user_id' => $request->user()->id,
                'idempotency_key' => $key,
                'request_hash' => $hash,
                'note' => $data['note'] ?? null,
                'received_at' => now(),
            ]);
            $seen = [];
            foreach ($data['items'] as $input) {
                if (in_array($input['itemId'], $seen, true)) {
                    throw ValidationException::withMessages(['items' => ['Each transfer item may appear only once per receipt.']]);
                }
                $seen[] = $input['itemId'];
                $item = $transfer->items()->whereKey($input['itemId'])->lockForUpdate()->firstOrFail();
                $quantity = round((float) $input['quantity'], 3);
                $remaining = round((float) $item->sent_quantity - (float) $item->received_quantity, 3);
                if ($quantity > $remaining) {
                    throw ValidationException::withMessages(['items' => ['Receipt quantity cannot exceed stock still in transit.']]);
                }
                $destinationProduct = Product::query()
                    ->where('store_id', $store->id)
                    ->whereKey($item->destination_product_id)
                    ->where('active', true)
                    ->lockForUpdate()
                    ->firstOrFail();
                abort_unless($destinationProduct->track_stock, 409, 'Destination transfer products must remain stock tracked.');
                $destinationProduct->update(['cost' => $item->unit_cost_snapshot]);
                $receipt->items()->create([
                    'inventory_transfer_item_id' => $item->id,
                    'destination_product_id' => $destinationProduct->id,
                    'quantity' => $quantity,
                ]);
                $item->update(['received_quantity' => round((float) $item->received_quantity + $quantity, 3)]);
                $stock->adjust($destinationProduct, $quantity, 'transfer_in', $transfer->transfer_number, $request->user(), 'inventory_transfer_receipt', $receipt->id);
            }

            $complete = ! $transfer->items()->get()->contains(fn ($item) => (float) $item->received_quantity < (float) $item->sent_quantity);
            $transfer->update(['status' => $complete ? 'received' : 'partially_received', 'received_at' => $complete ? now() : null]);
            $this->audit($request, $store, 'inventory_transfer.received', $transfer->id, ['receiptId' => $receipt->id]);

            return [$transfer->fresh($this->relations()), true];
        }, 3);

        return response()->json(['data' => $this->payload($transfer, $store)], $created ? 201 : 200);
    }

    public function cancel(Request $request, Store $store, string $transferId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);
        $transfer = DB::transaction(function () use ($request, $store, $transferId) {
            $transfer = InventoryTransfer::query()->where('source_store_id', $store->id)->whereKey($transferId)->lockForUpdate()->firstOrFail();
            abort_unless($transfer->status === 'draft', 409, 'Only draft transfers can be cancelled.');
            $transfer->update(['status' => 'cancelled', 'cancelled_at' => now()]);
            $this->audit($request, $store, 'inventory_transfer.cancelled', $transfer->id);

            return $transfer->fresh($this->relations());
        });

        return response()->json(['data' => $this->payload($transfer, $store)]);
    }

    private function validateDraft(Request $request): array
    {
        return $request->validate([
            'destinationStoreId' => ['required', 'string', 'ulid'],
            'note' => ['nullable', 'string', 'max:2000'],
            'items' => ['required', 'array', 'min:1'],
            'items.*.productId' => ['required', 'string', 'ulid'],
            'items.*.quantity' => ['required', 'numeric', Money::QUANTITY, 'gt:0'],
        ]);
    }

    private function replaceItems(Store $source, Store $destination, InventoryTransfer $transfer, array $inputs): void
    {
        $seen = [];
        foreach ($inputs as $input) {
            if (in_array($input['productId'], $seen, true)) {
                throw ValidationException::withMessages(['items' => ['Each product may appear only once.']]);
            }
            $seen[] = $input['productId'];
            $product = $source->products()->whereKey($input['productId'])->where('active', true)->where('track_stock', true)->firstOrFail();
            $match = $this->destinationMatch($destination, $product);
            $transfer->items()->create([
                'source_product_id' => $product->id,
                'destination_product_id' => $match?->id,
                'product_name' => $product->name,
                'sku' => $product->sku,
                'barcode' => $product->barcode,
                'unit' => $product->unit,
                'unit_cost_snapshot' => round((float) $product->cost, 2),
                'requested_quantity' => round((float) $input['quantity'], 3),
            ]);
        }
    }

    private function destinationMatch(Store $destination, Product $source): ?Product
    {
        $query = $destination->products()->where('active', true);
        if ($source->sku) {
            $match = (clone $query)->whereRaw('LOWER(sku) = ?', [mb_strtolower($source->sku)])->first();
            if ($match) {
                return $match;
            }
        }

        return $source->barcode ? (clone $query)->where('barcode', $source->barcode)->first() : null;
    }

    private function accessibleDestination(Request $request, Store $source, string $destinationId): Store
    {
        return $request->user()->stores()
            ->where('stores.tenant_id', $source->tenant_id)
            ->whereKey($destinationId)
            ->firstOrFail();
    }

    private function idempotencyKey(Request $request): string
    {
        $key = trim((string) $request->header('Idempotency-Key'));
        if ($key === '' || strlen($key) > 100) {
            throw ValidationException::withMessages(['idempotencyKey' => ['A valid Idempotency-Key header is required.']]);
        }

        return $key;
    }

    private function relations(): array
    {
        return ['sourceStore', 'destinationStore', 'items', 'receipts.items'];
    }

    private function payload(InventoryTransfer $transfer, Store $selectedStore): array
    {
        $transfer->loadMissing($this->relations());

        return [
            'id' => $transfer->id,
            'transferNumber' => $transfer->transfer_number,
            'sourceStoreId' => $transfer->source_store_id,
            'sourceStoreName' => $transfer->sourceStore->name,
            'destinationStoreId' => $transfer->destination_store_id,
            'destinationStoreName' => $transfer->destinationStore->name,
            'direction' => $transfer->source_store_id === $selectedStore->id ? 'outbound' : 'inbound',
            'status' => $transfer->status,
            'note' => $transfer->note,
            'createdAt' => $transfer->created_at->toISOString(),
            'sentAt' => $transfer->sent_at?->toISOString(),
            'receivedAt' => $transfer->received_at?->toISOString(),
            'cancelledAt' => $transfer->cancelled_at?->toISOString(),
            'items' => $transfer->items->map(fn ($item) => [
                'id' => $item->id,
                'sourceProductId' => $item->source_product_id,
                'destinationProductId' => $item->destination_product_id,
                'productName' => $item->product_name,
                'sku' => $item->sku,
                'barcode' => $item->barcode,
                'unit' => $item->unit,
                'unitCostSnapshot' => $item->unit_cost_snapshot,
                'requestedQuantity' => $item->requested_quantity,
                'sentQuantity' => $item->sent_quantity,
                'receivedQuantity' => $item->received_quantity,
                'destinationMatched' => $item->destination_product_id !== null,
            ])->values(),
            'receipts' => $transfer->receipts->map(fn ($receipt) => [
                'id' => $receipt->id,
                'receivedAt' => $receipt->received_at->toISOString(),
                'note' => $receipt->note,
                'items' => $receipt->items->map(fn ($item) => [
                    'itemId' => $item->inventory_transfer_item_id,
                    'destinationProductId' => $item->destination_product_id,
                    'quantity' => $item->quantity,
                ])->values(),
            ])->values(),
        ];
    }

    private function audit(Request $request, Store $store, string $action, string $targetId, array $metadata = []): void
    {
        BusinessAuditLog::create([
            'store_id' => $store->id,
            'user_id' => $request->user()->id,
            'action' => $action,
            'target_type' => 'inventory_transfer',
            'target_id' => $targetId,
            'metadata' => $metadata,
            'ip_address' => $request->ip(),
            'user_agent' => $request->userAgent(),
        ]);
    }
}
