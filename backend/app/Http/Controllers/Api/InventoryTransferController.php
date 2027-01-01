<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\InventoryTransfer;
use App\Models\Store;
use App\Support\BranchAction;
use App\Support\Money;
use App\Support\Posting;
use App\Support\StockService;
use App\Support\TicketInput;
use App\Support\TransferCosts;
use App\Support\TransferPayload;
use App\Support\TransferProducts;
use App\Support\TransferStock;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class InventoryTransferController extends Controller
{
    public function __construct(private TransferStock $posting, private StockService $stock) {}

    private function visible(Store $store): Builder
    {
        return InventoryTransfer::where('tenant_id', $store->tenant_id)
            ->where(fn ($q) => $q->where('source_store_id', $store->id)->orWhere(fn ($inbound) => $inbound->where('destination_store_id', $store->id)->whereNotNull('sent_at')));
    }

    public function index(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);
        $query = $this->visible($store)->latest()->orderByDesc('id');
        if (! $request->boolean('summary')) {
            $rows = DB::transaction(function () use ($query, $store) {
                $transfers = $query->with(TransferPayload::RELATIONS)->get();
                $costs = TransferCosts::forTransfers($store, $transfers);

                return $transfers->map(fn ($t) => TransferPayload::detail($t, $store, $costs));
            });

            return response()->json(['data' => $rows->values()]);
        }
        $page = $query->with(['sourceStore', 'destinationStore'])->cursorPaginate(25);

        return response()->json(['data' => [
            'rows' => $page->getCollection()->map(fn ($t) => TransferPayload::summary($t, $store))->values(),
            'nextCursor' => $page->nextCursor()?->encode(),
        ]]);
    }

    public function show(Request $request, Store $store, string $transferId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);

        $transfer = DB::transaction(fn () => $this->visible($store)->with(TransferPayload::RELATIONS)->whereKey($transferId)->firstOrFail());

        return response()->json(['data' => TransferPayload::detail($transfer, $store)]);
    }

    public function store(Request $request, Store $store): JsonResponse
    {
        return $this->saveDraft($request, $store);
    }

    public function update(Request $request, Store $store, string $transferId): JsonResponse
    {
        return $this->saveDraft($request, $store, $transferId);
    }

    private function saveDraft(Request $request, Store $store, ?string $id = null): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);
        $data = $request->validate([
            'destinationStoreId' => ['required', 'ulid'], 'expectedRevision' => ['sometimes', 'integer', 'min:1'], 'note' => ['nullable', 'string', 'max:2000'],
            'items' => ['required', 'array', 'min:1', 'max:200'], 'items.*.productId' => ['required', 'ulid', 'distinct'],
            'items.*.quantity' => ['required', 'numeric', Money::QUANTITY, 'gt:0'],
            'items.*.expectedSaleUnit' => ['sometimes', 'string', 'in:piece,box,kg,liter'],
            'items.*.scannedCodes' => ['sometimes', 'array', 'list', 'min:1', 'max:2'],
            'items.*.scannedCodes.*' => ['required', 'string', 'max:80'],
        ]);
        $action = $id ? 'inventory_transfer.updated' : 'inventory_transfer.created';
        $log = BranchAction::record($request, $store, $action, 'inventory_transfer', function () use ($request, $store, $id, $data) {
            $destination = $this->destination($request, $store, $data['destinationStoreId']);
            $values = ['destination_store_id' => $destination->id, 'note' => $data['note'] ?? null];
            $outgoing = $this->visible($store)->where('source_store_id', $store->id);
            if ($id) {
                $transfer = $outgoing->whereKey($id)->lockForUpdate()->firstOrFail();
                abort_unless($transfer->status === 'draft', 409);
                $this->check($transfer, $data);
                $transfer->update($values + ['revision' => $transfer->revision + 1]);
                $transfer->items()->delete();
            } else {
                $last = $outgoing->orderByRaw('length(transfer_number) desc')->orderByDesc('transfer_number')->value('transfer_number');
                $number = $last ? (int) substr($last, 3) + 1 : 1;
                $transfer = InventoryTransfer::create($values + [
                    'tenant_id' => $store->tenant_id, 'source_store_id' => $store->id, 'created_by_user_id' => $request->user()->id,
                    'status' => 'draft', 'transfer_number' => 'TR-'.str_pad((string) $number, 6, '0', STR_PAD_LEFT),
                ]);
            }
            TransferProducts::draft($store, $destination, $transfer, $data['items']);

            return [$transfer->id, ['destinationStoreId' => $destination->id]];
        });

        return $this->writeResult($store, $log->target_id, ! $id && $log->wasRecentlyCreated);
    }

    public function send(Request $request, Store $store, string $transferId): JsonResponse
    {
        return $this->transition($request, $store, $transferId, 'sent');
    }

    public function cancel(Request $request, Store $store, string $transferId): JsonResponse
    {
        return $this->transition($request, $store, $transferId, 'cancelled');
    }

    private function transition(Request $request, Store $store, string $id, string $status): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);
        $data = $request->validate(['expectedRevision' => ['sometimes', 'integer', 'min:1'], 'reason' => ['nullable', 'string', 'max:300']]);
        DB::transaction(function () use ($store, $request, $id, $status, $data) {
            $source = Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $outgoing = $this->visible($source)->where('source_store_id', $source->id)->whereKey($id);
            // Settings lock the destination before checking transfers. Take that lock in the same order.
            $to = $status === 'sent' ? (clone $outgoing)->where('status', 'draft')->value('destination_store_id') : null;
            $destination = $to ? $this->destination($request, $source, $to, lock: true) : null;
            $transfer = $outgoing->lockForUpdate()->firstOrFail();
            if ($transfer->status === $status) {
                return;
            }
            abort_unless($transfer->status === 'draft', 409, 'Only draft transfers can be sent or cancelled.');
            $this->check($transfer, $data);
            if ($status === 'sent') {
                abort_unless($destination?->id === $transfer->destination_store_id, 409, 'Review the latest transfer first.');
                TransferProducts::dispatch($source, $destination, $transfer, $this->stock, $request->user());
            }
            $transfer->update(['status' => $status, $status.'_at' => now(), 'revision' => $transfer->revision + 1]);
            $this->audit($request, $source, 'inventory_transfer.'.$status, $id, [
                'destinationStoreId' => $transfer->destination_store_id, 'reason' => $data['reason'] ?? null,
                ...($status === 'sent' ? ['currency' => $source->currency] : []),
            ]);
        }, 3);

        return $this->writeResult($store, $id);
    }

    public function receive(Request $request, Store $store, string $transferId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);
        $key = TicketInput::key($request);
        $data = $request->validate([
            'items' => ['required', 'array', 'min:1', 'max:200'], 'items.*.itemId' => ['required', 'ulid', 'distinct'],
            'items.*.quantity' => ['required', 'numeric', Money::QUANTITY, 'gt:0'], 'note' => ['nullable', 'string', 'max:2000'],
            'expectedRevision' => ['sometimes', 'integer', 'min:1'],
        ]);
        $hash = Posting::hash($request, 'transfer_receipt/'.$transferId, $data);
        $created = DB::transaction(function () use ($request, $store, $transferId, $key, $data, $hash) {
            $destination = Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $transfer = $this->visible($destination)->where('destination_store_id', $destination->id)->whereKey($transferId)->lockForUpdate()->firstOrFail();
            if ($prior = $transfer->receipts()->where('idempotency_key', $key)->lockForUpdate()->first()) {
                Posting::assertRetry($prior->request_hash, $hash, $prior->received_by_user_id === $request->user()->id ? $data : null);

                return false;
            }
            abort_unless(in_array($transfer->status, ['sent', 'partially_received'], true), 409);
            $this->check($transfer, $data);
            // Dispatch fixes both currencies. Locking the sender here would reverse the store and transfer lock order.
            // Older dispatches have no currency snapshot, so require both branches to agree.
            $sourceCurrency = $transfer->sourceStore()->where('tenant_id', $destination->tenant_id)->value('currency');
            $dispatch = BusinessAuditLog::where('store_id', $transfer->source_store_id)
                ->where('target_type', 'inventory_transfer')->where('target_id', $transfer->id)
                ->where('action', 'inventory_transfer.sent')->sharedLock()->first(['metadata']);
            if ($sourceCurrency !== $destination->currency || ($dispatch?->metadata['currency'] ?? $sourceCurrency) !== $destination->currency) {
                throw ValidationException::withMessages(['transferCurrency' => ['Check the original dispatch currency and both branch currencies.']]);
            }
            $receiptId = $this->posting->receive($destination, $transfer, $request->user(), $data, $key, $hash);
            $this->audit($request, $destination, 'inventory_transfer.received', $transferId, ['receiptId' => $receiptId]);

            return true;
        }, 3);

        return $this->writeResult($store, $transferId, $created);
    }

    public function resolve(Request $request, Store $store, string $transferId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);
        $data = $request->validate([
            'itemId' => ['required', 'ulid'], 'quantity' => ['required', 'numeric', Money::QUANTITY, 'gt:0'],
            'action' => ['required', Rule::in(['returned', 'damaged', 'rejected', 'missing'])], 'fromRejected' => ['sometimes', 'boolean'],
            'reason' => ['required', 'string', 'max:300'], 'expectedRevision' => ['required', 'integer', 'min:1'],
        ]);
        $log = BranchAction::record($request, $store, 'inventory_transfer.'.$data['action'], 'inventory_transfer', function () use ($request, $store, $transferId, $data) {
            $transfer = $this->visible($store)->whereKey($transferId)->lockForUpdate()->firstOrFail();
            abort_unless(in_array($transfer->status, ['sent', 'partially_received'], true), 409);
            $this->check($transfer, $data);
            $eventId = $this->posting->resolve($store, $transfer, $request->user(), $data);

            return [$transferId, ['resolutionId' => $eventId] + $data];
        });

        return $this->writeResult($store, $transferId, $log->wasRecentlyCreated);
    }

    private function check(InventoryTransfer $transfer, array $data): void
    {
        abort_if(isset($data['expectedRevision']) && (int) $data['expectedRevision'] !== $transfer->revision, 409, 'Review the latest transfer first.');
    }

    private function destination(Request $request, Store $source, string $id, bool $lock = false): Store
    {
        $destination = $request->user()->stores()->where('stores.tenant_id', $source->tenant_id)->whereKey($id)
            ->when($lock, fn ($query) => $query->sharedLock())->firstOrFail();
        if ($destination->id === $source->id || $destination->currency !== $source->currency) {
            throw ValidationException::withMessages(['destinationStoreId' => ['Choose another branch with the same currency.']]);
        }

        return $destination;
    }

    private function writeResult(Store $store, string $id, bool $created = false): JsonResponse
    {
        // The other branch can commit after our transaction takes its first snapshot.
        // Read the current revision and all its quantities together, including on retries.
        $lock = static fn ($relation) => $relation->sharedLock();
        $transfer = $this->visible($store)->whereKey($id)->sharedLock()->with([
            'items' => $lock, 'resolutions' => $lock,
            'receipts' => $lock, 'receipts.items' => $lock,
        ])->firstOrFail();

        return response()->json(['data' => TransferPayload::detail($transfer, $store)], $created ? 201 : 200);
    }

    private function audit(Request $request, Store $store, string $action, string $id, array $metadata): void
    {
        BusinessAuditLog::create([
            'store_id' => $store->id, 'user_id' => $request->user()->id, 'action' => $action,
            'target_type' => 'inventory_transfer', 'target_id' => $id, 'metadata' => $metadata,
        ]);
    }
}
