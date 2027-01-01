<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\Product;
use App\Models\Store;
use App\Support\ApprovalService;
use App\Support\BranchAction;
use App\Support\CatalogPayload;
use App\Support\CostBasis;
use App\Support\ModifierRules;
use App\Support\Money;
use App\Support\ProductCode;
use App\Support\StockBalance;
use App\Support\StockQuantity;
use App\Support\StockService;
use App\Support\TransferCosts;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class ProductController extends Controller
{
    private const UNITS = ['piece', 'box', 'kg', 'liter'];

    public function index(Request $request, Store $store): JsonResponse
    {
        $query = $store->products()->with('modifierGroups:id');
        $this->applyFilters($query, $request);
        if ($request->boolean('till') || ! $request->user()->tokenCan('catalog.write')) {
            return $this->tillProducts($store, $query, $request->header('X-Checkout-Stock') === '1', $request->filled('search'));
        }

        return response()->json(['data' => $query->orderBy('name')->get()->map(CatalogPayload::product(...))->values()]);
    }

    private function tillGroups(Store $store, ?Collection $rows = null): Collection
    {
        if ($rows?->isEmpty()) {
            return collect();
        }

        $links = DB::table('product_modifier_group as pm')
            ->join('modifier_groups as mg', 'mg.id', '=', 'pm.modifier_group_id')
            ->where('mg.store_id', $store->id)->whereNull('mg.deleted_at');

        if ($rows && $rows->count() <= 500) {
            // These IDs already passed store and soft-delete scopes in the same snapshot.
            $links->whereIn('pm.product_id', $rows->pluck('id'));
        } else {
            $links->join('products as p', 'p.id', '=', 'pm.product_id')
                ->where('p.store_id', $store->id)->whereNull('p.deleted_at');
        }

        return $links->get(['pm.product_id', 'pm.modifier_group_id'])->groupBy('product_id');
    }

    /** Avoid hydrating the complete editing model and its relationships for each button. */
    private function tillProducts(Store $store, HasMany $query, bool $withStockVersion, bool $searching): JsonResponse
    {
        // Keep the established full-catalog plan. Only a search needs matching IDs first.
        // Both reads must see the same prices and modifier links during concurrent edits.
        [$rows, $groups] = DB::transaction(function () use ($store, $query, $searching) {
            $groups = $searching ? null : $this->tillGroups($store);
            $rows = $query->orderBy('name')->orderBy('id')->toBase()->get([
                'id', 'store_id', 'category_id', 'name', 'name_ar', 'sku', 'barcode', 'price', 'image_url',
                'active', 'sold_out', 'track_stock', 'stock_qty', 'stock_version', 'low_stock_threshold', 'unit', 'product_type',
            ]);

            return [$rows, $groups ?? $this->tillGroups($store, $rows)];
        });

        return response()->json(['data' => $rows->map(fn ($row) => [
            'id' => $row->id, 'storeId' => $row->store_id, 'categoryId' => $row->category_id,
            'name' => $row->name, 'nameAr' => $row->name_ar, 'sku' => $row->sku, 'barcode' => $row->barcode,
            'price' => (float) $row->price, 'imageUrl' => $row->image_url, 'active' => (bool) $row->active,
            'soldOut' => (bool) $row->sold_out, 'trackStock' => (bool) $row->track_stock,
            ...($withStockVersion ? ['stockVersion' => (int) $row->stock_version] : []),
            'stockQty' => (float) $row->stock_qty, 'lowStockThreshold' => (float) $row->low_stock_threshold,
            'unit' => $row->unit, 'productType' => $row->product_type,
            'modifierGroupIds' => $groups->get($row->id)?->pluck('modifier_group_id')->all() ?? [],
        ])]);
    }

    public function findByCode(Request $request, Store $store): JsonResponse
    {
        $request->validate(['code' => ['nullable', 'string', 'max:80']]);
        $code = ProductCode::digits((string) $request->query('code'));
        $found = $code === '' ? collect() : ProductCode::matches($store, $code)->where('active', true)->with('modifierGroups:id')->get();
        $matches = $found->map(function (Product $product) use ($request) {
            $payload = CatalogPayload::product($product);
            if (! $request->user()->tokenCan('catalog.write')) {
                unset($payload['cost'], $payload['costBasis'], $payload['recipe']);
            }

            return $payload;
        });
        if ($request->boolean('matches')) {
            return response()->json(['data' => $matches->values()]);
        }
        if ($matches->count() > 1) {
            throw ValidationException::withMessages(['code' => ['Choose which product to use.']]);
        }

        return response()->json(['data' => $matches->first()]);
    }

    public function lowStock(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $products = $store->products()->with('modifierGroups:id')->where('active', true)
            ->lowStock()->orderBy('stock_qty')->orderBy('id')->get();

        return response()->json(['data' => $products->map(CatalogPayload::product(...))->values()]);
    }

    public function bulkUpdate(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $data = $request->validate([
            'productIds' => ['required', 'array', 'min:1', 'max:500'],
            'productIds.*' => ['required', 'ulid', 'distinct'],
            'operation' => ['required', Rule::in(['set_price', 'set_cost', 'adjust_price_percent', 'adjust_cost_percent', 'set_sold_out'])],
            'value' => ['required'],
            'expectedValues' => ['sometimes', 'array', 'max:500'],
            'expectedSaleUnits' => ['sometimes', 'array', 'max:500'],
        ]);
        $operation = $data['operation'];
        $percent = str_ends_with($operation, '_percent');
        if ($operation === 'set_sold_out') {
            if (! is_bool($data['value'])) {
                throw ValidationException::withMessages(['value' => ['The sold-out value must be boolean.']]);
            }
        } else {
            $request->validate(['value' => ['numeric', $percent ? Money::SIGNED : Money::AMOUNT,
                $percent ? 'min:-100' : 'min:0', $percent ? 'max:10000' : 'max:9999999999.99']]);
        }

        $log = BranchAction::record($request, $store, 'catalog.products_bulk_updated', 'catalog', function () use ($store, $data, $percent, $operation): array {
            $products = $store->products()->whereKey($data['productIds'])->where('active', true)->orderBy('id')->lockForUpdate()->get();
            if ($products->count() !== count($data['productIds'])) {
                throw ValidationException::withMessages(['productIds' => ['Choose active products from this store.']]);
            }
            foreach ($products as $product) {
                if (isset($data['expectedSaleUnits']) && (count($data['expectedSaleUnits']) !== $products->count()
                    || ($data['expectedSaleUnits'][$product->id] ?? null) !== $product->unit)) {
                    throw ValidationException::withMessages(['expectedSaleUnits' => ['Review the current sale units.']]);
                }
                $cost = str_contains($operation, 'cost') ? CostBasis::snapshot($product) : null;
                // A rounded legacy preview cannot authorize replacing a fractional cost.
                if (isset($data['expectedValues']) || ($cost && $product->cost_basis_units !== null)) {
                    $expected = $data['expectedValues'] ?? [];
                    $seen = $expected[$product->id] ?? null;
                    $matches = match (true) {
                        $operation === 'set_sold_out' => $seen === (bool) $product->sold_out,
                        $cost !== null => $cost->matchesPreview($seen),
                        default => $seen === Money::cents($product->price),
                    };
                    if (! $matches || count($expected) !== count($data['productIds']) || ! array_key_exists($product->id, $expected)) {
                        throw ValidationException::withMessages(['expectedValues' => ['Review the latest product values.']]);
                    }
                }
                if ($operation === 'set_sold_out') {
                    $product->update(['sold_out' => $data['value']]);

                    continue;
                }
                $field = $cost ? 'cost' : 'price';
                $value = Money::cents($data['value']);
                if ($percent) {
                    if ($product->{$field} === null) {
                        throw ValidationException::withMessages(['cost' => ['Set missing costs before changing them by a percentage.']]);
                    }
                    if ($value === 0) {
                        continue;
                    }
                    $value = $cost ? $cost->adjustedCents($value) : Money::prorate(Money::cents($product->price), 10000 + $value, 10000);
                }
                if ($value > Money::MAX_CENTS) {
                    throw ValidationException::withMessages(['value' => ['The resulting amount is too large.']]);
                }
                if ($cost) {
                    // A manual cent result replaces the exact basis even when the displayed value is unchanged.
                    $product->cost_basis_cents = $product->cost_basis_units = null;
                }
                $product->update([$field => Money::decimal($value)]);
            }

            unset($data['expectedValues'], $data['expectedSaleUnits']);

            return [$store->id, [...$data, 'count' => $products->count()]];
        });
        $products = $store->products()->whereKey($log->metadata['productIds'])->with('modifierGroups:id')->get();

        return response()->json(['data' => $products->map(CatalogPayload::product(...))->values()]);
    }

    public function store(Request $request, Store $store, StockService $stock): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $log = BranchAction::record($request, $store, 'catalog.product_created', 'product', function () use ($store, $request, $stock): array {
            $data = $this->validated($request, $store);
            if (empty($data['categoryId'])) {
                $data['categoryId'] = $store->categories()->firstOrCreate(['name' => 'General', 'active' => true], ['name_ar' => 'عام', 'sort_order' => 0])->id;
            }
            $this->assertRelations($store, $data);
            $initial = StockQuantity::units($data['stockQty'] ?? 0);
            if ($initial && (! ($data['trackStock'] ?? false) || ! ($data['active'] ?? true))) {
                throw ValidationException::withMessages(['stockQty' => ['Opening quantities require an active tracked product.']]);
            }
            $product = $store->products()->create(CatalogPayload::attributes($data, 0));
            $product->modifierGroups()->sync($data['modifierGroupIds'] ?? []);
            if ($initial) {
                abort_unless($request->user()->tokenCan('inventory.adjust'), 403);
                $stock->adjust($product, $initial / 1000, 'correction', null, $request->user(), 'opening', $product->id);
            }

            return [$product->id, ['name' => $product->name, 'opening' => $initial / 1000]];
        });

        return $this->createdProduct($store, $log);
    }

    public function update(Request $request, Store $store, string $productId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $product = DB::transaction(function () use ($store, $productId, $request): Product {
            Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $locked = $store->products()->whereKey($productId)->lockForUpdate()->firstOrFail();
            if ($request->has('expectedSaleUnit') && $request->input('expectedSaleUnit') !== $locked->unit) {
                // A lost response may leave an explicit change to this unit already applied.
                if ($request->input('unit') === $locked->unit && in_array($request->input('expectedSaleUnit'), self::UNITS, true)) {
                    $retry = $this->validated($request, $store, $locked);
                    $locked->fill(CatalogPayload::attributes($retry));
                    if ($this->unchanged($locked, $retry)) {
                        return $locked->loadMissing('modifierGroups:id');
                    }
                }
                throw ValidationException::withMessages(['expectedSaleUnit' => ['Review the current sale unit.']]);
            }
            $data = $this->validated($request, $store, $locked);
            $this->assertRelations($store, $data);
            if (isset($data['stockQty']) && StockQuantity::units($data['stockQty']) !== StockQuantity::units($locked->stock_qty)) {
                throw ValidationException::withMessages(['stockQty' => ['Adjust stock through a stock movement.']]);
            }
            $unitChanged = isset($data['unit']) && $data['unit'] !== $locked->unit;
            if ($unitChanged &&
                ($locked->stock_qty != 0 || $locked->stockMovements()->exists() ||
                DB::table('order_items')->join('orders', 'orders.id', '=', 'order_items.order_id')->where('orders.store_id', $store->id)->where('order_items.product_id', $locked->id)->exists())) {
                throw ValidationException::withMessages(['unit' => ['A product with history must keep its unit.']]);
            }
            if ($unitChanged && ! isset($data['lowStockThreshold'])) {
                if ($data['trackStock'] ?? $locked->track_stock) {
                    throw ValidationException::withMessages(['lowStockThreshold' => ['Set the alert quantity for the new unit.']]);
                }
                $data['lowStockThreshold'] = 0;
            }
            if (isset($data['trackStock']) && ! $data['trackStock'] && $locked->stock_qty != 0) {
                throw ValidationException::withMessages(['trackStock' => ['Resolve the stock balance before disabling tracking.']]);
            }
            if (($data['active'] ?? false) && ! $locked->active) {
                $this->assertRelations($store, ['categoryId' => $data['categoryId'] ?? $locked->category_id]);
            }
            $current = CostBasis::snapshot($locked);
            $replaceBasis = $unitChanged && $locked->cost_basis_units !== null;
            $hasCost = array_key_exists('cost', $data);
            $locked->fill(CatalogPayload::attributes($data));
            if ($replaceBasis || $hasCost) {
                // A legacy echo is safe only while the exact quantity still refers to the same unit.
                $matches = $hasCost && ($request->has('expectedCost')
                    ? $current->matchesPreview($request->input('expectedCost'))
                    : ! $replaceBasis && ! $locked->isDirty('cost'));
                if (! $matches) {
                    // An already applied PATCH is safe to retry only if it would write nothing.
                    if ($this->unchanged($locked, $data)) {
                        return $locked->loadMissing('modifierGroups:id');
                    }
                    throw ValidationException::withMessages(['expectedCost' => ['Review the latest product cost.']]);
                }
                if ($replaceBasis) {
                    // Even the same number of cents is a new price per new unit.
                    $locked->cost_basis_cents = $locked->cost_basis_units = null;
                }
            }
            $locked->save();
            if (array_key_exists('modifierGroupIds', $data)) {
                $locked->modifierGroups()->sync($data['modifierGroupIds']);
            }

            return $locked->refresh()->load('modifierGroups:id');
        }, 3);

        return response()->json(['data' => CatalogPayload::product($product)]);
    }

    private function unchanged(Product $product, array $data): bool
    {
        return $product->isClean() && $product->cost_basis_units === null &&
            (! isset($data['stockQty']) || StockQuantity::units($data['stockQty']) === StockQuantity::units($product->stock_qty)) &&
            (! isset($data['modifierGroupIds']) || collect($data['modifierGroupIds'])->sort()->values()->all() ===
                $product->modifierGroups->pluck('id')->sort()->values()->all());
    }

    public function duplicate(Request $request, Store $store, string $productId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $log = BranchAction::record($request, $store, 'catalog.product_duplicated', 'product', function () use ($store, $productId): array {
            $source = $store->products()->with('modifierGroups:id')->whereKey($productId)->lockForUpdate()->firstOrFail();
            $copy = $source->replicate(['sku', 'barcode', 'stock_qty']);
            $copy->name = mb_substr($source->name, 0, 153).' (Copy)';
            $copy->name_ar = $source->name_ar ? mb_substr($source->name_ar, 0, 153).' (نسخة)' : null;
            $copy->sku = null;
            $copy->barcode = null;
            $copy->stock_qty = 0;
            $copy->stock_version = 0;
            $copy->active = false;
            $copy->menu_visible = false;
            $copy->save();
            $copy->modifierGroups()->sync($source->modifierGroups->pluck('id'));

            return [$copy->id, ['sourceProductId' => $source->id]];
        });

        return $this->createdProduct($store, $log);
    }

    private function createdProduct(Store $store, BusinessAuditLog $log): JsonResponse
    {
        $product = $store->products()->whereKey($log->target_id)->with('modifierGroups:id')->firstOrFail();

        return response()->json(['data' => CatalogPayload::product($product)], $log->wasRecentlyCreated ? 201 : 200);
    }

    public function archive(Request $request, Store $store, string $productId): JsonResponse
    {
        return $this->setActive($request, $store, $productId, false);
    }

    public function restore(Request $request, Store $store, string $productId): JsonResponse
    {
        return $this->setActive($request, $store, $productId, true);
    }

    public function balance(Request $request, Store $store, string $productId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);

        return DB::transaction(function () use ($store, $productId) {
            $product = $store->products()->whereKey($productId)->firstOrFail();

            return response()->json(['data' => StockBalance::forProduct($product)]);
        });
    }

    public function movements(Request $request, Store $store, string $productId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);
        $product = $store->products()->whereKey($productId)->firstOrFail();
        $limit = min(max((int) $request->query('limit', 50), 1), 200);

        $query = $product->stockMovements()->where('store_id', $store->id);
        if ($request->filled('before')) {
            $request->validate(['before' => ['ulid']]);
            $cursor = (clone $query)->whereKey($request->string('before')->toString())->firstOrFail();
            $query->where(fn (Builder $q) => $q->where('created_at', '<', $cursor->created_at)
                ->orWhere(fn (Builder $q) => $q->where('created_at', $cursor->created_at)->where('id', '<', $cursor->id)));
        }

        $movements = $query->with(['product:id,name,name_ar,unit', 'user:id,name'])
            ->latest()->orderByDesc('id')->limit($limit)->get();
        $costs = TransferCosts::forHistory($store, $product, $movements);

        $owner = $store->pivot->role === 'owner';

        return response()->json(['data' => $movements->map(function ($row) use ($costs, $owner) {
            $data = CatalogPayload::stockMovement($row);
            // A legacy transfer zero may be a placeholder. Keep its verified result, even null.
            if (array_key_exists($row->id, $costs)) {
                $data['unitCostSnapshot'] = $costs[$row->id];
            } elseif ($owner) {
                $data['unitCostSnapshot'] = $row->unit_cost_snapshot;
            }
            if ($row->cost_basis_units && isset($data['unitCostSnapshot'])) {
                $data['costRounded'] = true;
                if ($owner) {
                    $data['costBasis'] = ['amount' => Money::decimal($row->cost_basis_cents), 'quantity' => $row->cost_basis_units / 1000];
                }
            }

            return $data;
        })->values()]);
    }

    public function adjustStock(
        Request $request, Store $store, string $productId, StockService $stock, ApprovalService $approvals,
    ): JsonResponse {
        $data = $request->validate([
            'delta' => ['required', 'numeric', StockQuantity::SIGNED, 'not_in:0'],
            'expectedScanCode' => ['sometimes', 'required', 'string', 'max:80'],
            'expectedSaleUnit' => ['sometimes', Rule::in(self::UNITS)],
            'reason' => ['required', Rule::in(['restock', 'correction', 'damage', 'waste'])],
            'note' => ['nullable', 'string', 'max:500'],
        ]);
        $delta = StockQuantity::units($data['delta']);
        if ($delta === 0 || ($data['reason'] === 'restock' && $delta < 0) ||
            (in_array($data['reason'], ['damage', 'waste'], true) && $delta > 0)) {
            throw ValidationException::withMessages(['delta' => ['The sign must match the movement type.']]);
        }
        $log = BranchAction::record($request, $store, 'stock.adjusted', 'stock_movement', function () use ($request, $store, $productId, $stock, $approvals, $data, $delta): array {
            $grant = $approvals->authorize($request, $store, 'inventory.adjust');
            $product = $store->products()->whereKey($productId)->lockForUpdate()->firstOrFail();
            if (isset($data['expectedSaleUnit']) && $data['expectedSaleUnit'] !== $product->unit) {
                throw ValidationException::withMessages(['expectedSaleUnit' => ['Review the current sale unit.']]);
            }
            if (isset($data['expectedScanCode'])) {
                ProductCode::verifyScans($store, [[
                    'productId' => $product->id, 'scannedCodes' => [$data['expectedScanCode']],
                ]], 'expectedScanCode');
            }
            $movement = $stock->adjust($product, $delta / 1000, $data['reason'], $data['note'] ?? null, $request->user(), 'manual', $product->id);

            return [$movement->id, ['productId' => $product->id, 'delta' => $data['delta'], 'reason' => $data['reason'], 'approvedByUserId' => $grant?->approved_by_user_id]];
        });
        $movement = $store->products()->whereKey($productId)->firstOrFail()->stockMovements()->where('store_id', $store->id)->whereKey($log->target_id)->firstOrFail();

        return response()->json(['data' => CatalogPayload::stockMovement($movement)], $log->wasRecentlyCreated ? 201 : 200);
    }

    private function setActive(Request $request, Store $store, string $productId, bool $active): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $product = DB::transaction(function () use ($store, $productId, $active) {
            Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $product = $store->products()->whereKey($productId)->lockForUpdate()->firstOrFail();
            if ($active) {
                $this->assertRelations($store, ['categoryId' => $product->category_id]);
            }
            $product->update(['active' => $active]);

            return $product;
        });

        return response()->json(['data' => CatalogPayload::product($product->refresh())]);
    }

    private function validated(Request $request, Store $store, ?Product $product = null): array
    {
        $sometimes = $product ? 'sometimes' : 'required';

        $data = $request->validate([
            'name' => [$sometimes, 'string', 'max:160'], 'nameAr' => ['nullable', 'string', 'max:160'],
            'description' => ['nullable', 'string', 'max:2000'], 'descriptionAr' => ['nullable', 'string', 'max:2000'],
            'categoryId' => ['sometimes', 'string', 'ulid'],
            'price' => [$sometimes, 'numeric', Money::AMOUNT, 'min:0', 'max:9999999999.99'], 'cost' => ['nullable', 'numeric', Money::AMOUNT, 'min:0', 'max:9999999999.99'],
            'sku' => ['nullable', 'string', 'max:80'],
            'barcode' => ['nullable', 'string', 'max:80'],
            'imageUrl' => ['nullable', 'string', 'max:500'], 'active' => ['sometimes', 'boolean'],
            'menuVisible' => ['sometimes', 'boolean'], 'menuSortOrder' => ['sometimes', 'integer'],
            'soldOut' => ['sometimes', 'boolean'],
            'modifierGroupIds' => ['sometimes', 'array'], 'modifierGroupIds.*' => ['string', 'ulid', 'distinct'],
            'trackStock' => ['sometimes', 'boolean'], 'stockQty' => ['sometimes', 'numeric', Money::QUANTITY],
            'lowStockThreshold' => ['sometimes', 'numeric', Money::QUANTITY, 'min:0'],
            'unit' => ['sometimes', Rule::in(self::UNITS)],
            'productType' => ['sometimes', Rule::in(['retail_item', 'prepared_item', 'service'])],
            'recipe' => ['nullable', 'array'],
        ]);
        foreach (['sku', 'barcode'] as $key) {
            if (isset($data[$key])) {
                $data[$key] = ProductCode::digits($data[$key]);
            }
        }
        ProductCode::check($store, $data, $product?->id);
        foreach (['stockQty', 'lowStockThreshold'] as $key) {
            if (isset($data[$key])) {
                StockQuantity::check($key, $data['unit'] ?? $product?->unit ?? 'piece', StockQuantity::units($data[$key]));
            }
        }

        return $data;
    }

    private function assertRelations(Store $store, array $data): void
    {
        if (isset($data['categoryId']) && ! $store->categories()->whereKey($data['categoryId'])->where('active', true)->exists()) {
            throw ValidationException::withMessages(['categoryId' => ['The selected category is invalid for this store.']]);
        }
        if (isset($data['modifierGroupIds'])) {
            $groups = $store->modifierGroups()->whereKey($data['modifierGroupIds'])->withCount('options')->get();
            foreach ($groups as $group) {
                ModifierRules::check($group, $group->options_count);
            }
            if ($groups->count() !== count($data['modifierGroupIds'])) {
                throw ValidationException::withMessages(['modifierGroupIds' => ['A selected modifier group is invalid for this store.']]);
            }
        }
    }

    private function applyFilters(Builder|HasMany $query, Request $request): void
    {
        if ($categoryId = $request->query('categoryId')) {
            $query->where('category_id', $categoryId);
        }
        $search = trim((string) $request->query('search'));
        if ($search !== '') {
            $query->where(fn (Builder $q) => $q->where('name', 'like', "%{$search}%")->orWhere('name_ar', 'like', "%{$search}%")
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
            $query->lowStock();
        }
    }
}
