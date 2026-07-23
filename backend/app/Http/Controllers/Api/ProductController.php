<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Product;
use App\Models\Store;
use App\Support\ApprovalService;
use App\Support\CatalogPayload;
use App\Support\StockService;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class ProductController extends Controller
{
    public function index(Request $request, Store $store): JsonResponse
    {
        $query = $store->products()->with('modifierGroups:id');
        $this->applyFilters($query, $request);

        return response()->json(['data' => $query->orderBy('name')->get()->map(CatalogPayload::product(...))->values()]);
    }

    public function findByCode(Request $request, Store $store): JsonResponse
    {
        $code = trim((string) $request->query('code'));
        $product = $code === '' ? null : $store->products()->with('modifierGroups:id')->where('active', true)
            ->where(fn (Builder $query) => $query->whereRaw('LOWER(sku) = ?', [mb_strtolower($code)])
                ->orWhereRaw('LOWER(barcode) = ?', [mb_strtolower($code)]))->first();

        return response()->json(['data' => $product ? CatalogPayload::product($product) : null]);
    }

    public function lowStock(Store $store): JsonResponse
    {
        $products = $store->products()->with('modifierGroups:id')->where('active', true)->where('track_stock', true)
            ->whereColumn('stock_qty', '<=', 'low_stock_threshold')->orderBy('stock_qty')->get();

        return response()->json(['data' => $products->map(CatalogPayload::product(...))->values()]);
    }

    public function store(Request $request, Store $store, StockService $stock): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $data = $this->validated($request, $store);
        $this->assertRelations($store, $data);

        $product = DB::transaction(function () use ($data, $store, $request, $stock): Product {
            $initialStock = (float) ($data['stockQty'] ?? 0);
            $product = $store->products()->create($this->attributes($data, 0));
            $product->modifierGroups()->sync($data['modifierGroupIds'] ?? []);
            if (($data['trackStock'] ?? false) && $initialStock !== 0.0) {
                $stock->adjust($product, $initialStock, 'correction', 'Initial stock', $request->user());
            }

            return $product->refresh()->load('modifierGroups:id');
        });

        return response()->json(['data' => CatalogPayload::product($product)], 201);
    }

    public function update(Request $request, Store $store, string $productId, StockService $stock): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $product = $store->products()->whereKey($productId)->firstOrFail();
        $data = $this->validated($request, $store, $product);
        $this->assertRelations($store, $data);

        $product = DB::transaction(function () use ($data, $product, $request, $stock): Product {
            $locked = Product::query()->whereKey($product->id)->lockForUpdate()->firstOrFail();
            $requestedStock = array_key_exists('stockQty', $data) ? (float) $data['stockQty'] : null;
            if ($requestedStock !== null && round($requestedStock - (float) $locked->stock_qty, 3) !== 0.0) {
                abort_unless($request->user()->tokenCan('inventory.adjust'), 403);
                $stock->adjust($locked, round($requestedStock - (float) $locked->stock_qty, 3), 'correction', 'Product edit correction', $request->user());
            }
            $locked->update($this->attributes($data));
            if (array_key_exists('modifierGroupIds', $data)) {
                $locked->modifierGroups()->sync($data['modifierGroupIds']);
            }

            return $locked->refresh()->load('modifierGroups:id');
        });

        return response()->json(['data' => CatalogPayload::product($product)]);
    }

    public function duplicate(Request $request, Store $store, string $productId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $source = $store->products()->with('modifierGroups:id')->whereKey($productId)->firstOrFail();
        $copy = DB::transaction(function () use ($source): Product {
            $copy = $source->replicate(['sku', 'barcode', 'stock_qty']);
            $copy->name = $source->name.' (Copy)';
            $copy->sku = null;
            $copy->barcode = null;
            $copy->stock_qty = 0;
            $copy->save();
            $copy->modifierGroups()->sync($source->modifierGroups->pluck('id'));

            return $copy->load('modifierGroups:id');
        });

        return response()->json(['data' => CatalogPayload::product($copy)], 201);
    }

    public function archive(Request $request, Store $store, string $productId): JsonResponse
    {
        return $this->setActive($request, $store, $productId, false);
    }

    public function restore(Request $request, Store $store, string $productId): JsonResponse
    {
        return $this->setActive($request, $store, $productId, true);
    }

    public function movements(Request $request, Store $store, string $productId): JsonResponse
    {
        $product = $store->products()->whereKey($productId)->firstOrFail();
        $limit = min(max((int) $request->query('limit', 50), 1), 200);

        return response()->json(['data' => $product->stockMovements()->with('product:id,name')->latest()->limit($limit)
            ->get()->map(CatalogPayload::stockMovement(...))->values()]);
    }

    public function adjustStock(
        Request $request,
        Store $store,
        string $productId,
        StockService $stock,
        ApprovalService $approvals,
    ): JsonResponse {
        $data = $request->validate([
            'delta' => ['required', 'numeric', 'not_in:0'],
            'reason' => ['required', Rule::in(['restock', 'correction', 'damage', 'waste', 'return', 'sale'])],
            'note' => ['nullable', 'string', 'max:500'],
        ]);
        $movement = DB::transaction(function () use ($request, $store, $productId, $stock, $approvals, $data) {
            $approvals->authorize($request, $store, 'inventory.adjust');
            $product = $store->products()->whereKey($productId)->firstOrFail();

            return $stock->adjust(
                $product,
                (float) $data['delta'],
                $data['reason'],
                $data['note'] ?? null,
                $request->user(),
            );
        }, 3);

        return response()->json(['data' => CatalogPayload::stockMovement($movement)], 201);
    }

    private function setActive(Request $request, Store $store, string $productId, bool $active): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $product = $store->products()->whereKey($productId)->firstOrFail();
        $product->update(['active' => $active]);

        return response()->json(['data' => CatalogPayload::product($product->refresh())]);
    }

    private function validated(Request $request, Store $store, ?Product $product = null): array
    {
        $sometimes = $product ? 'sometimes' : 'required';

        return $request->validate([
            'name' => [$sometimes, 'string', 'max:160'], 'categoryId' => [$sometimes, 'string'],
            'price' => [$sometimes, 'numeric', 'min:0', 'max:9999999999.99'], 'cost' => ['nullable', 'numeric', 'min:0'],
            'sku' => ['nullable', 'string', 'max:80', Rule::unique('products')->where('store_id', $store->id)->ignore($product?->id)],
            'barcode' => ['nullable', 'string', 'max:80', Rule::unique('products')->where('store_id', $store->id)->ignore($product?->id)],
            'imageUrl' => ['nullable', 'string', 'max:500'], 'active' => ['sometimes', 'boolean'],
            'modifierGroupIds' => ['sometimes', 'array'], 'modifierGroupIds.*' => ['string'],
            'trackStock' => ['sometimes', 'boolean'], 'stockQty' => ['sometimes', 'numeric'],
            'lowStockThreshold' => ['sometimes', 'numeric', 'min:0'],
            'unit' => ['sometimes', Rule::in(['piece', 'box', 'kg', 'liter'])],
            'productType' => ['sometimes', Rule::in(['retail_item', 'prepared_item', 'service'])],
            'recipe' => ['nullable', 'array'],
        ]);
    }

    private function assertRelations(Store $store, array $data): void
    {
        if (isset($data['categoryId']) && ! $store->categories()->whereKey($data['categoryId'])->exists()) {
            throw ValidationException::withMessages(['categoryId' => ['The selected category is invalid for this store.']]);
        }
        if (isset($data['modifierGroupIds'])) {
            $count = $store->modifierGroups()->whereKey($data['modifierGroupIds'])->count();
            if ($count !== count(array_unique($data['modifierGroupIds']))) {
                throw ValidationException::withMessages(['modifierGroupIds' => ['A selected modifier group is invalid for this store.']]);
            }
        }
    }

    private function attributes(array $data, ?float $stockQty = null): array
    {
        $map = [
            'categoryId' => 'category_id', 'imageUrl' => 'image_url', 'trackStock' => 'track_stock',
            'lowStockThreshold' => 'low_stock_threshold', 'productType' => 'product_type',
        ];
        $attributes = [];
        foreach (Arr::except($data, ['modifierGroupIds', 'stockQty']) as $key => $value) {
            $attributes[$map[$key] ?? $key] = $value;
        }
        if ($stockQty !== null) {
            $attributes['stock_qty'] = $stockQty;
        }

        return $attributes;
    }

    private function applyFilters(Builder|HasMany $query, Request $request): void
    {
        if ($categoryId = $request->query('categoryId')) {
            $query->where('category_id', $categoryId);
        }
        if ($search = trim((string) $request->query('search'))) {
            $query->where(fn (Builder $q) => $q->where('name', 'like', "%{$search}%")
                ->orWhere('sku', 'like', "%{$search}%")->orWhere('barcode', 'like', "%{$search}%"));
        }
        if ($request->query('active') === 'active') {
            $query->where('active', true);
        } elseif ($request->query('active') === 'inactive') {
            $query->where('active', false);
        } elseif ($request->boolean('includeInactive') === false && $request->has('includeInactive')) {
            $query->where('active', true);
        }
        if ($request->boolean('lowStock')) {
            $query->where('track_stock', true)->whereColumn('stock_qty', '<=', 'low_stock_threshold');
        }
    }
}
