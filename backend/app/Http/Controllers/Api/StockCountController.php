<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\StockCount;
use App\Models\Store;
use App\Support\ApprovalService;
use App\Support\CatalogAction;
use App\Support\Money;
use App\Support\StockCountPayload;
use App\Support\StockCountService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class StockCountController extends Controller
{
    public function __construct(private StockCountService $counts) {}

    public function index(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.read'), 403);
        $query = $store->stockCounts()->latest()->orderByDesc('id');
        if (! $request->boolean('summary')) {
            return response()->json(['data' => $query->get()->map(StockCountPayload::detail(...))->values()]);
        }
        $page = $query->withCount(['items as total_lines', 'items as counted_lines' => fn ($q) => $q->whereNotNull('counted_quantity')])
            ->cursorPaginate(25);

        return response()->json(['data' => [
            'rows' => $page->getCollection()->map(fn (StockCount $row) => StockCountPayload::summary($row))->values(),
            'nextCursor' => $page->nextCursor()?->encode(),
        ]]);
    }

    public function show(Request $request, Store $store, string $countId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.read'), 403);

        return $this->detail($store->stockCounts()->whereKey($countId)->firstOrFail());
    }

    public function store(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);
        $data = $request->validate([
            'name' => ['required', 'string', 'max:160'], 'type' => ['required', Rule::in(['full', 'cycle'])],
            'notes' => ['nullable', 'string', 'max:1000'], 'productIds' => ['required_if:type,cycle', 'array'],
            'productIds.*' => ['ulid', 'distinct'],
        ]);
        $log = CatalogAction::record($request, $store, 'stock_count.started', 'stock_count', function () use ($request, $store, $data) {
            $count = $this->counts->begin($store, $data, $request->user());

            return [$count->id, ['type' => $count->type]];
        });

        return $this->detail($store->stockCounts()->whereKey($log->target_id)->firstOrFail(), $log->wasRecentlyCreated ? 201 : 200);
    }

    public function updateItem(Request $request, Store $store, string $countId, string $itemId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.read'), 403);
        $data = $request->validate([
            'scannedCodes' => ['sometimes', 'array', 'max:2'],
            'scannedCodes.*' => ['required', 'string', 'max:120'],
            'countedQuantity' => ['required', 'numeric', Money::QUANTITY, 'min:0'],
            'revision' => ['required', 'integer', 'min:0'], 'stockVersion' => ['required', 'integer', 'min:0'],
        ]);
        CatalogAction::record($request, $store, 'stock_count.observed', 'stock_count_item', function () use ($store, $request, $countId, $itemId, $data) {
            $count = $store->stockCounts()->whereKey($countId)->lockForUpdate()->firstOrFail();
            abort_unless($count->status === 'counting', 409);
            $item = $count->items()->whereKey($itemId)->lockForUpdate()->firstOrFail();
            $this->counts->observe($store, $item, $data, $request->user());

            return [$item->id, [
                'countId' => $count->id, 'revision' => $item->revision, 'atCount' => $item->stock_at_count,
                'scannedCodes' => $data['scannedCodes'] ?? [], 'observed' => $item->counted_quantity, 'stockVersion' => $item->counted_version,
            ]];
        });
        $count = $store->stockCounts()->whereKey($countId)->firstOrFail();
        if ($request->boolean('line')) {
            return response()->json(['data' => StockCountPayload::line($count, $itemId)]);
        }

        return $this->detail($count);
    }

    public function submit(Request $request, Store $store, string $countId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.read'), 403);

        return $this->transition($request, $store, $countId, 'review', ['counting'], function (StockCount $count) use ($request) {
            $this->counts->complete($count);

            return ['submitted_by_user_id' => $request->user()->id, 'submitted_at' => now(), 'review_version' => $count->review_version + 1];
        });
    }

    public function approve(Request $request, Store $store, string $countId, ApprovalService $approvals): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.read'), 403);

        return $this->transition($request, $store, $countId, 'approved', ['review'], function (StockCount $count) use ($request, $store, $approvals) {
            $grant = $approvals->authorize($request, $store, 'inventory.adjust');
            $this->counts->apply($store, $count, $request->user());

            return ['approved_by_user_id' => $grant?->approved_by_user_id ?? $request->user()->id, 'approved_at' => now()];
        });
    }

    public function reopen(Request $request, Store $store, string $countId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);

        return $this->transition($request, $store, $countId, 'counting', ['review'], fn () => [
            'submitted_by_user_id' => null, 'submitted_at' => null,
        ]);
    }

    public function cancel(Request $request, Store $store, string $countId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);

        return $this->transition($request, $store, $countId, 'cancelled', ['counting', 'review'], fn () => ['cancelled_at' => now()]);
    }

    private function transition(Request $request, Store $store, string $id, string $status, array $from, callable $changes): JsonResponse
    {
        $count = DB::transaction(function () use ($request, $store, $id, $status, $from, $changes) {
            Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $count = $store->stockCounts()->whereKey($id)->lockForUpdate()->firstOrFail();
            if ($count->status === $status) {
                return $count;
            }
            abort_unless(in_array($count->status, $from, true), 409);
            if (($count->review_version > 1 || $request->has('reviewVersion')) && $request->integer('reviewVersion', -1) !== $count->review_version) {
                throw ValidationException::withMessages(['reviewVersion' => ['Review the latest submission.']]);
            }
            $count->update(['status' => $status, ...$changes($count)]);
            BusinessAuditLog::create([
                'store_id' => $store->id, 'user_id' => $request->user()->id, 'target_type' => 'stock_count',
                'target_id' => $id, 'action' => 'stock_count.'.$status,
                'metadata' => ['version' => $count->review_version, 'approvedByUserId' => $count->approved_by_user_id],
            ]);

            return $count;
        }, 3);

        return $this->detail($count);
    }

    private function detail(StockCount $count, int $status = 200): JsonResponse
    {
        return response()->json(['data' => StockCountPayload::detail($count)], $status);
    }
}
