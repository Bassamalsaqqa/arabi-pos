<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\StockCount;
use App\Models\Store;
use App\Support\ApprovalService;
use App\Support\BranchAction;
use App\Support\Money;
use App\Support\StockCountPayload;
use App\Support\StockCountService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

class StockCountController extends Controller
{
    private const OBSERVATION = [
        // Legacy exact retries omit this field. Require it inside the locked write callback.
        'reviewVersion' => ['sometimes', 'integer:strict', 'min:0'],
        'scannedCodes' => ['sometimes', 'array', 'max:2'],
        'scannedCodes.*' => ['required', 'string', 'max:120'],
        'countedQuantity' => ['required', 'numeric', Money::QUANTITY, 'min:0'],
        'revision' => ['required', 'integer', 'min:0'], 'stockVersion' => ['required', 'integer', 'min:0'],
    ];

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
        $log = BranchAction::record($request, $store, 'stock_count.started', 'stock_count', function () use ($request, $store, $data) {
            $count = $this->counts->begin($store, $data, $request->user());

            return [$count->id, ['type' => $count->type]];
        });

        return $this->detail($store->stockCounts()->whereKey($log->target_id)->firstOrFail(), $log->wasRecentlyCreated ? 201 : 200);
    }

    public function updateItem(Request $request, Store $store, string $countId, string $itemId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.read'), 403);
        $data = $request->validate(self::OBSERVATION);
        BranchAction::record($request, $store, 'stock_count.observed', 'stock_count_item', function () use ($store, $request, $countId, $itemId, $data) {
            $count = $store->stockCounts()->whereKey($countId)->lockForUpdate()->firstOrFail();

            return $this->observe($request, $store, $count, $itemId, $data);
        });
        $count = $store->stockCounts()->whereKey($countId)->firstOrFail();
        if ($request->boolean('line')) {
            return response()->json(['data' => StockCountPayload::line($count, $itemId)]);
        }

        return $this->detail($count);
    }

    public function updateItems(Request $request, Store $store, string $countId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.read'), 403);
        $lines = $this->batchLines($request);
        // EnsureSubscriptionAccess holds the store lock and commits only a successful response.
        $count = $store->stockCounts()->whereKey($countId)->lockForUpdate()->firstOrFail();
        $ids = [];
        $stopped = null;
        foreach ($lines as ['itemId' => $id, 'key' => $key, 'input' => $input]) {
            try {
                $audit = BranchAction::recordObservation($request, $store, $id, $key, $input,
                    fn () => $this->observe($request, $store, $count, $id, $input));
                $ids[] = $audit->target_id;
            } catch (ValidationException $e) {
                $fields = $e->errors();
                if (isset($fields['items.0.scannedCodes'])) {
                    $fields['scannedCodes'] = $fields['items.0.scannedCodes'];
                    unset($fields['items.0.scannedCodes']);
                }
                $stopped = ['itemId' => $id, 'status' => 422, 'fields' => (object) $fields];
                break;
            } catch (HttpExceptionInterface $e) {
                if ($e->getStatusCode() !== 409) {
                    throw $e;
                }
                $stopped = ['itemId' => $id, 'status' => 409, 'fields' => (object) []];
                break;
            }
        }

        return response()->json(['data' => ['items' => StockCountPayload::observed($count, $ids), 'stopped' => $stopped]]);
    }

    private function batchLines(Request $request): array
    {
        // Bound the list before expanding wildcard rules. Only the server supplies the line query.
        if ($request->query->count() || $request->hasHeader('Idempotency-Key')) {
            throw ValidationException::withMessages(['lines' => ['Send only the individual line commands.']]);
        }
        validator(['body' => $request->all()], [
            'body' => ['required', 'array:lines'],
            'body.lines' => ['required', 'list', 'max:50'],
        ])->validate();
        $rules = [
            'lines.*' => ['required', 'array:itemId,key,input'],
            'lines.*.itemId' => ['bail', 'required', 'string', 'ulid', 'lowercase', 'distinct:strict'],
            'lines.*.key' => ['bail', 'required', 'string', 'regex:/^[ -~]{1,100}$/D'],
            'lines.*.input' => ['required', 'array:countedQuantity,revision,stockVersion,scannedCodes,reviewVersion'],
        ];
        foreach (self::OBSERVATION as $field => $rule) {
            $rules['lines.*.input.'.$field] = $rule;
        }
        $rules['lines.*.input.scannedCodes'][] = 'list';
        $rules['lines.*.input.countedQuantity'][] = 'numeric:strict';
        $rules['lines.*.input.revision'][] = 'integer:strict';
        $rules['lines.*.input.stockVersion'][] = 'integer:strict';
        $lines = $request->validate($rules)['lines'];
        $keys = array_map('strtolower', array_column($lines, 'key'));
        if (count(array_unique($keys)) !== count($lines)) {
            throw ValidationException::withMessages(['lines' => ['Use a distinct key for each observation.']]);
        }

        return $lines;
    }

    private function observe(Request $request, Store $store, StockCount $count, string $itemId, array $data): array
    {
        abort_unless($count->status === 'counting', 409);
        $item = $count->items()->whereKey($itemId)->lockForUpdate()->firstOrFail();
        if (($data['reviewVersion'] ?? null) !== $count->review_version) {
            throw ValidationException::withMessages(['reviewVersion' => ['Review the latest submission.']]);
        }
        $this->counts->observe($store, $item, $data, $request->user());

        return [$item->id, [
            'countId' => $count->id, 'revision' => $item->revision, 'atCount' => $item->stock_at_count,
            'scannedCodes' => $data['scannedCodes'] ?? [], 'observed' => $item->counted_quantity, 'stockVersion' => $item->counted_version,
        ]];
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
