<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\Product;
use App\Models\Store;
use App\Support\ApprovalService;
use App\Support\CatalogAction;
use App\Support\CatalogPayload;
use App\Support\Money;
use App\Support\ProductCode;
use App\Support\StockQuantity;
use App\Support\StockService;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class ProductController extends Controller
{
    public function index(Request $request, Store $store): JsonResponse
    {
        $query = $store->products()->with('modifierGroups:id');
        $this->applyFilters($query, $request);
        if ($request->boolean('till') || ! $request->user()->tokenCan('catalog.write')) {
            return $this->tillProducts($store, $query);
        }

        return response()->json(['data' => $query->orderBy('name')->get()->map(CatalogPayload::product(...))->values()]);
    }

    /** Avoid hydrating the complete editing model and its relationships for each button. */
    private function tillProducts(Store $store, HasMany $query): JsonResponse
    {
        $groups = DB::table('product_modifier_group as pm')
            ->join('modifier_groups as mg', 'mg.id', '=', 'pm.modifier_group_id')
            ->join('products as p', 'p.id', '=', 'pm.product_id')
            ->where('p.store_id', $store->id)->where('mg.store_id', $store->id)
            ->whereNull('mg.deleted_at')->whereNull('p.deleted_at')
            ->get(['pm.product_id', 'pm.modifier_group_id'])->groupBy('product_id');
        $rows = $query->orderBy('name')->orderBy('id')->toBase()->get([
            'id', 'store_id', 'category_id', 'name', 'name_ar', 'sku', 'barcode', 'price', 'image_url',
            'active', 'sold_out', 'track_stock', 'stock_qty', 'low_stock_threshold', 'unit', 'product_type',
        ]);

        return response()->json(['data' => $rows->map(fn ($row) => [
            'id' => $row->id, 'storeId' => $row->store_id, 'categoryId' => $row->category_id,
            'name' => $row->name, 'nameAr' => $row->name_ar, 'sku' => $row->sku, 'barcode' => $row->barcode,
            'price' => (float) $row->price, 'imageUrl' => $row->image_url, 'active' => (bool) $row->active,
            'soldOut' => (bool) $row->sold_out, 'trackStock' => (bool) $row->track_stock,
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
                unset($payload['cost'], $payload['recipe']);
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
        $products = $store->products()->with('modifierGroups:id')->where('active', true)->where('track_stock', true)
            ->whereColumn('stock_qty', '<=', 'low_stock_threshold')->orderBy('stock_qty')->get();

        return response()->json(['data' => $products->map(CatalogPayload::product(...))->values()]);
    }

    public function previewImport(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $rows = $request->validate(['rows' => ['required', 'array', 'min:1', 'max:1000'], 'rows.*' => ['array']])['rows'];

        return response()->json(['data' => $this->inspectImportRows($store, $rows)]);
    }

    public function applyImport(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $rows = $request->validate(['rows' => ['required', 'array', 'min:1', 'max:1000'], 'rows.*' => ['array']])['rows'];
        $key = trim((string) $request->header('Idempotency-Key'));
        if ($key === '' || mb_strlen($key) > 120) {
            throw ValidationException::withMessages(['idempotencyKey' => ['A valid Idempotency-Key header is required.']]);
        }
        $hash = hash('sha256', json_encode($rows, JSON_THROW_ON_ERROR));

        $result = DB::transaction(function () use ($store, $rows, $request, $key, $hash): array {
            Store::query()->whereKey($store->id)->lockForUpdate()->firstOrFail();
            $existing = DB::table('catalog_import_batches')->where('store_id', $store->id)
                ->where('idempotency_key', $key)->first();
            if ($existing) {
                if (! hash_equals($existing->request_hash, $hash)) {
                    throw ValidationException::withMessages(['idempotencyKey' => ['This key was already used for a different catalog import.']]);
                }

                $saved = json_decode($existing->result, true, flags: JSON_THROW_ON_ERROR);
                $saved['products'] = $store->products()->whereKey($saved['productIds'])->with('modifierGroups:id')
                    ->get()->map(CatalogPayload::product(...))->values()->all();
                unset($saved['productIds']);

                return $saved;
            }
            $preview = $this->inspectImportRows($store, $rows);
            if ($preview['summary']['invalid'] > 0) {
                throw ValidationException::withMessages(['rows' => ['Import contains conflicts or invalid rows. Preview and correct it before applying.']]);
            }
            $result = [];
            foreach ($preview['rows'] as $row) {
                $data = $row['data'];
                $attributes = $this->attributes($data);
                if ($row['productId']) {
                    $product = $store->products()->whereKey($row['productId'])->lockForUpdate()->firstOrFail();
                    $product->update($attributes);
                } else {
                    $product = $store->products()->create($attributes);
                }
                $result[] = CatalogPayload::product($product->refresh()->load('modifierGroups:id'));
            }
            BusinessAuditLog::query()->create([
                'store_id' => $store->id,
                'user_id' => $request->user()->id,
                'action' => 'catalog.products_imported',
                'target_type' => 'catalog',
                'target_id' => $store->id,
                'metadata' => $preview['summary'],
            ]);
            DB::table('catalog_import_batches')->insert([
                'id' => (string) Str::ulid(),
                'store_id' => $store->id,
                'created_by_user_id' => $request->user()->id,
                'idempotency_key' => $key,
                'request_hash' => $hash,
                'result' => json_encode(['productIds' => collect($result)->pluck('id')->all(), 'summary' => $preview['summary']], JSON_THROW_ON_ERROR),
                'created_at' => now(),
            ]);

            return ['products' => $result, 'summary' => $preview['summary']];
        }, 3);

        return response()->json(['data' => $result]);
    }

    public function bulkUpdate(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $data = $request->validate([
            'productIds' => ['required', 'array', 'min:1', 'max:500'],
            'productIds.*' => ['required', 'ulid', 'distinct'],
            'operation' => ['required', Rule::in(['set_price', 'set_cost', 'adjust_price_percent', 'adjust_cost_percent', 'set_sold_out'])],
            'value' => ['required'],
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

        $log = CatalogAction::record($request, $store, 'catalog.products_bulk_updated', 'catalog', function () use ($store, $data, $percent, $operation): array {
            $products = $store->products()->whereKey($data['productIds'])->where('active', true)->orderBy('id')->lockForUpdate()->get();
            if ($products->count() !== count($data['productIds'])) {
                throw ValidationException::withMessages(['productIds' => ['Choose active products from this store.']]);
            }
            foreach ($products as $product) {
                if ($operation === 'set_sold_out') {
                    $product->update(['sold_out' => $data['value']]);

                    continue;
                }
                $field = str_contains($operation, 'price') ? 'price' : 'cost';
                $value = Money::cents($data['value']);
                if ($percent) {
                    if ($product->{$field} === null) {
                        throw ValidationException::withMessages(['cost' => ['Set missing costs before changing them by a percentage.']]);
                    }
                    $value = Money::prorate(Money::cents($product->{$field}), 10000 + $value, 10000);
                }
                if ($value > Money::MAX_CENTS) {
                    throw ValidationException::withMessages(['value' => ['The resulting amount is too large.']]);
                }
                $product->update([$field => Money::decimal($value)]);
            }

            return [$store->id, [...$data, 'count' => $products->count()]];
        });
        $products = $store->products()->whereKey($log->metadata['productIds'])->with('modifierGroups:id')->get();

        return response()->json(['data' => $products->map(CatalogPayload::product(...))->values()]);
    }

    public function store(Request $request, Store $store, StockService $stock): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $log = CatalogAction::record($request, $store, 'catalog.product_created', 'product', function () use ($store, $request, $stock): array {
            $data = $this->validated($request, $store);
            if (empty($data['categoryId'])) {
                $data['categoryId'] = $store->categories()->firstOrCreate(['name' => 'General', 'active' => true], ['name_ar' => 'عام', 'sort_order' => 0])->id;
            }
            $this->assertRelations($store, $data);
            $initial = StockQuantity::units($data['stockQty'] ?? 0);
            if ($initial && (! ($data['trackStock'] ?? false) || ! ($data['active'] ?? true))) {
                throw ValidationException::withMessages(['stockQty' => ['Opening quantities require an active tracked product.']]);
            }
            $product = $store->products()->create($this->attributes($data, 0));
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
            $data = $this->validated($request, $store, $locked);
            $this->assertRelations($store, $data);
            if (isset($data['stockQty']) && StockQuantity::units($data['stockQty']) !== StockQuantity::units($locked->stock_qty)) {
                throw ValidationException::withMessages(['stockQty' => ['Adjust stock through a stock movement.']]);
            }
            if (isset($data['unit']) && $data['unit'] !== $locked->unit &&
                ($locked->stock_qty != 0 || $locked->stockMovements()->exists() ||
                DB::table('order_items')->join('orders', 'orders.id', '=', 'order_items.order_id')->where('orders.store_id', $store->id)->where('order_items.product_id', $locked->id)->exists())) {
                throw ValidationException::withMessages(['unit' => ['A product with history must keep its unit.']]);
            }
            if (isset($data['trackStock']) && ! $data['trackStock'] && $locked->stock_qty != 0) {
                throw ValidationException::withMessages(['trackStock' => ['Resolve the stock balance before disabling tracking.']]);
            }
            if (($data['active'] ?? false) && ! $locked->active) {
                $this->assertRelations($store, ['categoryId' => $data['categoryId'] ?? $locked->category_id]);
            }
            $locked->update($this->attributes($data));
            if (array_key_exists('modifierGroupIds', $data)) {
                $locked->modifierGroups()->sync($data['modifierGroupIds']);
            }

            return $locked->refresh()->load('modifierGroups:id');
        }, 3);

        return response()->json(['data' => CatalogPayload::product($product)]);
    }

    public function duplicate(Request $request, Store $store, string $productId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $log = CatalogAction::record($request, $store, 'catalog.product_duplicated', 'product', function () use ($store, $productId): array {
            $source = $store->products()->with('modifierGroups:id')->whereKey($productId)->lockForUpdate()->firstOrFail();
            $copy = $source->replicate(['sku', 'barcode', 'stock_qty']);
            $copy->name = mb_substr($source->name, 0, 153).' (Copy)';
            $copy->name_ar = $source->name_ar ? mb_substr($source->name_ar, 0, 153).' (نسخة)' : null;
            $copy->sku = null;
            $copy->barcode = null;
            $copy->stock_qty = 0;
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

    public function movements(Request $request, Store $store, string $productId): JsonResponse
    {
        $product = $store->products()->whereKey($productId)->firstOrFail();
        $limit = min(max((int) $request->query('limit', 50), 1), 200);

        return response()->json(['data' => $product->stockMovements()->where('store_id', $store->id)->with(['product:id,name,name_ar,unit', 'user:id,name'])->latest()->orderByDesc('id')->limit($limit)
            ->get()->map(CatalogPayload::stockMovement(...))->values()]);
    }

    public function adjustStock(
        Request $request, Store $store, string $productId, StockService $stock, ApprovalService $approvals,
    ): JsonResponse {
        $data = $request->validate([
            'delta' => ['required', 'numeric', StockQuantity::SIGNED, 'not_in:0'],
            'reason' => ['required', Rule::in(['restock', 'correction', 'damage', 'waste'])],
            'note' => ['nullable', 'string', 'max:500'],
        ]);
        $delta = StockQuantity::units($data['delta']);
        if ($delta === 0 || ($data['reason'] === 'restock' && $delta < 0) ||
            (in_array($data['reason'], ['damage', 'waste'], true) && $delta > 0)) {
            throw ValidationException::withMessages(['delta' => ['The sign must match the movement type.']]);
        }
        $log = CatalogAction::record($request, $store, 'stock.adjusted', 'stock_movement', function () use ($request, $store, $productId, $stock, $approvals, $data, $delta): array {
            $grant = $approvals->authorize($request, $store, 'inventory.adjust');
            $product = $store->products()->whereKey($productId)->firstOrFail();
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
            'modifierGroupIds' => ['sometimes', 'array'], 'modifierGroupIds.*' => ['string'],
            'trackStock' => ['sometimes', 'boolean'], 'stockQty' => ['sometimes', 'numeric', Money::QUANTITY],
            'lowStockThreshold' => ['sometimes', 'numeric', Money::QUANTITY, 'min:0'],
            'unit' => ['sometimes', Rule::in(['piece', 'box', 'kg', 'liter'])],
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
            $count = $store->modifierGroups()->whereKey($data['modifierGroupIds'])->count();
            if ($count !== count(array_unique($data['modifierGroupIds']))) {
                throw ValidationException::withMessages(['modifierGroupIds' => ['A selected modifier group is invalid for this store.']]);
            }
        }
    }

    private function attributes(array $data, ?float $stockQty = null): array
    {
        $map = [
            'categoryId' => 'category_id', 'nameAr' => 'name_ar', 'descriptionAr' => 'description_ar',
            'imageUrl' => 'image_url', 'trackStock' => 'track_stock',
            'lowStockThreshold' => 'low_stock_threshold', 'productType' => 'product_type', 'soldOut' => 'sold_out',
            'menuVisible' => 'menu_visible', 'menuSortOrder' => 'menu_sort_order',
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
            $query->where('track_stock', true)->whereColumn('stock_qty', '<=', 'low_stock_threshold');
        }
    }

    private function inspectImportRows(Store $store, array $rows): array
    {
        $categories = $store->categories()->where('active', true)->get(['id', 'name']);
        $byName = $categories->keyBy(fn ($category) => mb_strtolower(trim($category->name)));
        $existing = $store->products()->get()->flatMap(function (Product $product): array {
            $keys = [];
            if ($product->sku) {
                $keys['sku:'.mb_strtolower($product->sku)] = $product;
            }
            if ($product->barcode) {
                $keys['barcode:'.mb_strtolower($product->barcode)] = $product;
            }

            return $keys;
        });
        $seen = [];
        $inspected = [];
        $summary = ['create' => 0, 'update' => 0, 'invalid' => 0, 'total' => count($rows)];

        foreach ($rows as $index => $raw) {
            $errors = [];
            $name = trim((string) ($raw['name'] ?? ''));
            $categoryName = trim((string) ($raw['category'] ?? ''));
            $category = $byName->get(mb_strtolower($categoryName));
            $sku = trim((string) ($raw['sku'] ?? '')) ?: null;
            $barcode = trim((string) ($raw['barcode'] ?? '')) ?: null;
            $price = filter_var($raw['price'] ?? null, FILTER_VALIDATE_FLOAT);
            $cost = ($raw['cost'] ?? '') === '' ? null : filter_var($raw['cost'], FILTER_VALIDATE_FLOAT);
            if ($name === '') {
                $errors[] = 'name_required';
            }
            if (! $category) {
                $errors[] = 'category_not_found';
            }
            if ($price === false || $price < 0) {
                $errors[] = 'price_invalid';
            }
            if ($cost === false || $cost < 0) {
                $errors[] = 'cost_invalid';
            }
            foreach (['sku' => $sku, 'barcode' => $barcode] as $field => $code) {
                if (! $code) {
                    continue;
                }
                $key = $field.':'.mb_strtolower($code);
                if (isset($seen[$key])) {
                    $errors[] = $field.'_duplicate_in_file';
                }
                $seen[$key] = true;
            }
            $matches = collect([
                $sku ? $existing->get('sku:'.mb_strtolower($sku)) : null,
                $barcode ? $existing->get('barcode:'.mb_strtolower($barcode)) : null,
            ])->filter()->unique('id');
            if ($matches->count() > 1) {
                $errors[] = 'codes_match_different_products';
            }
            $product = $matches->first();
            $action = $errors ? 'invalid' : ($product ? 'update' : 'create');
            $summary[$action]++;
            $inspected[] = [
                'row' => $index + 2,
                'action' => $action,
                'productId' => $product?->id,
                'errors' => array_values(array_unique($errors)),
                'data' => [
                    'name' => $name, 'categoryId' => $category?->id, 'price' => $price === false ? 0 : $price,
                    'cost' => $cost === false ? null : $cost, 'sku' => $sku, 'barcode' => $barcode,
                    'active' => $this->importBoolean($raw['active'] ?? true),
                    'soldOut' => $this->importBoolean($raw['soldOut'] ?? false),
                    'trackStock' => $this->importBoolean($raw['trackStock'] ?? false),
                    'lowStockThreshold' => max(0, (float) ($raw['lowStockThreshold'] ?? 5)),
                    'unit' => in_array($raw['unit'] ?? '', ['piece', 'box', 'kg', 'liter'], true) ? $raw['unit'] : 'piece',
                    'productType' => in_array($raw['productType'] ?? '', ['retail_item', 'prepared_item', 'service'], true) ? $raw['productType'] : 'retail_item',
                ],
            ];
        }

        return ['rows' => $inspected, 'summary' => $summary];
    }

    private function importBoolean(mixed $value): bool
    {
        return in_array(mb_strtolower(trim((string) $value)), ['1', 'true', 'yes', 'y'], true);
    }
}
