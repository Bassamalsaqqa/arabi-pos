<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Product;
use App\Models\StockCount;
use App\Models\Store;
use App\Support\ApprovalService;
use App\Support\Money;
use App\Support\StockService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class StockCountController extends Controller
{
    public function index(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.read'), 403);

        return response()->json(['data' => $store->stockCounts()->with('items')->latest()->get()->map($this->payload(...))->values()]);
    }

    public function store(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);
        $data = $request->validate([
            'name' => ['required', 'string', 'max:160'], 'type' => ['required', Rule::in(['full', 'cycle'])],
            'notes' => ['nullable', 'string', 'max:1000'], 'productIds' => ['array'], 'productIds.*' => ['string'],
        ]);
        $count = DB::transaction(function () use ($store, $request, $data) {
            $query = $store->products()->where('active', true)->where('track_stock', true);
            if ($data['type'] === 'cycle') {
                $query->whereKey($data['productIds'] ?? []);
            }
            $products = $query->orderBy('name')->get();
            if ($products->isEmpty()) {
                throw ValidationException::withMessages(['productIds' => ['Select at least one tracked product.']]);
            }
            $count = $store->stockCounts()->create([
                'name' => $data['name'], 'type' => $data['type'], 'status' => 'counting',
                'notes' => $data['notes'] ?? null, 'created_by_user_id' => $request->user()->id, 'started_at' => now(),
            ]);
            foreach ($products as $product) {
                $count->items()->create([
                    'product_id' => $product->id, 'product_name' => $product->name, 'sku' => $product->sku,
                    'barcode' => $product->barcode, 'unit' => $product->unit, 'expected_quantity' => $product->stock_qty,
                ]);
            }

            return $count->load('items');
        });

        return response()->json(['data' => $this->payload($count)], 201);
    }

    public function updateItem(Request $request, Store $store, string $countId, string $itemId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.read'), 403);
        $data = $request->validate(['countedQuantity' => ['required', 'numeric', Money::QUANTITY, 'min:0']]);
        $count = DB::transaction(function () use ($store, $countId, $itemId, $data) {
            $count = $store->stockCounts()->whereKey($countId)->lockForUpdate()->firstOrFail();
            abort_unless($count->status === 'counting', 409, 'Stock count is no longer editable.');
            $item = $count->items()->whereKey($itemId)->lockForUpdate()->firstOrFail();
            $quantity = round((float) $data['countedQuantity'], 3);
            $item->update(['counted_quantity' => $quantity, 'variance' => round($quantity - $item->expected_quantity, 3)]);

            return $count->load('items');
        }, 3);

        return response()->json(['data' => $this->payload($count)]);
    }

    public function submit(Request $request, Store $store, string $countId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.read'), 403);
        $count = DB::transaction(function () use ($request, $store, $countId) {
            $count = $store->stockCounts()->with('items')->whereKey($countId)->lockForUpdate()->firstOrFail();
            abort_unless($count->status === 'counting', 409, 'Stock count is no longer editable.');
            if ($count->items->contains(fn ($item) => $item->counted_quantity === null)) {
                throw ValidationException::withMessages(['items' => ['Every item must be counted before review.']]);
            }
            $count->update(['status' => 'review', 'submitted_by_user_id' => $request->user()->id, 'submitted_at' => now()]);

            return $count->fresh('items');
        }, 3);

        return response()->json(['data' => $this->payload($count)]);
    }

    public function approve(Request $request, Store $store, string $countId, ApprovalService $approvals, StockService $stock): JsonResponse
    {
        $count = DB::transaction(function () use ($request, $store, $countId, $approvals, $stock) {
            $count = $store->stockCounts()->with('items')->whereKey($countId)->lockForUpdate()->firstOrFail();
            if ($count->status === 'approved') {
                return $count;
            }
            if ($count->status !== 'review') {
                abort(409, 'Stock count is not ready for approval.');
            }
            $grant = $approvals->authorize($request, $store, 'inventory.adjust');
            foreach ($count->items as $item) {
                $delta = round((float) $item->counted_quantity - (float) $item->expected_quantity, 3);
                if ($delta === 0.0) {
                    continue;
                }
                $product = Product::query()->where('store_id', $store->id)->whereKey($item->product_id)->firstOrFail();
                $stock->adjust($product, $delta, 'correction', 'Stock count: '.$count->name, $request->user(), 'stock_count', $count->id);
            }
            $count->update(['status' => 'approved', 'approved_by_user_id' => $grant?->approved_by_user_id ?? $request->user()->id, 'approved_at' => now()]);

            return $count->fresh('items');
        }, 3);

        return response()->json(['data' => $this->payload($count)]);
    }

    public function cancel(Request $request, Store $store, string $countId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);
        $count = DB::transaction(function () use ($store, $countId) {
            $count = $store->stockCounts()->whereKey($countId)->lockForUpdate()->firstOrFail();
            abort_unless(in_array($count->status, ['counting', 'review'], true), 409, 'Stock count cannot be cancelled.');
            $count->update(['status' => 'cancelled', 'cancelled_at' => now()]);

            return $count->fresh('items');
        }, 3);

        return response()->json(['data' => $this->payload($count)]);
    }

    private function payload(StockCount $count): array
    {
        return [
            'id' => $count->id, 'storeId' => $count->store_id, 'name' => $count->name, 'type' => $count->type,
            'status' => $count->status, 'notes' => $count->notes, 'createdAt' => $count->created_at->toISOString(),
            'startedAt' => $count->started_at?->toISOString(), 'submittedAt' => $count->submitted_at?->toISOString(),
            'approvedAt' => $count->approved_at?->toISOString(), 'items' => $count->items->map(fn ($item) => [
                'id' => $item->id, 'productId' => $item->product_id, 'productName' => $item->product_name,
                'sku' => $item->sku, 'barcode' => $item->barcode, 'unit' => $item->unit,
                'expectedQuantity' => $item->expected_quantity, 'countedQuantity' => $item->counted_quantity, 'variance' => $item->variance,
            ])->values(),
        ];
    }
}
