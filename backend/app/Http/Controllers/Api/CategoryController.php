<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Store;
use App\Support\CatalogAction;
use App\Support\CatalogPayload;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class CategoryController extends Controller
{
    private const COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899'];

    public function index(Request $request, Store $store): JsonResponse
    {
        $query = $store->categories()->orderBy('sort_order')->orderBy('name');
        if ($request->query('active') === 'active') {
            $query->where('active', true);
        }
        if ($request->query('active') === 'inactive') {
            $query->where('active', false);
        }

        return response()->json(['data' => $query->get()->map(CatalogPayload::category(...))->values()]);
    }

    public function colors(): JsonResponse
    {
        return response()->json(['data' => self::COLORS]);
    }

    public function store(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'], 'nameAr' => ['nullable', 'string', 'max:120'], 'color' => ['nullable', 'string', 'max:40', 'regex:/^(?:#[a-f0-9A-F]{6}|[0-9]{1,3} [0-9]{1,3}% [0-9]{1,3}%)$/D'],
            'sortOrder' => ['sometimes', 'integer', 'between:-999999999,999999999'], 'active' => ['sometimes', 'boolean'],
            'menuVisible' => ['sometimes', 'boolean'], 'menuSortOrder' => ['sometimes', 'integer', 'between:-999999999,999999999'],
        ]);
        $log = CatalogAction::record($request, $store, 'catalog.category_created', 'category', function () use ($store, $data) {
            $category = $store->categories()->create([
                'name' => $data['name'], 'name_ar' => $data['nameAr'] ?? null, 'color' => $data['color'] ?? null,
                'sort_order' => $data['sortOrder'] ?? 0, 'active' => $data['active'] ?? true,
                'menu_visible' => $data['menuVisible'] ?? true, 'menu_sort_order' => $data['menuSortOrder'] ?? 0,
            ]);

            return [$category->id, ['name' => $category->name]];
        });
        $category = $store->categories()->whereKey($log->target_id)->firstOrFail();

        return response()->json(['data' => CatalogPayload::category($category)], $log->wasRecentlyCreated ? 201 : 200);
    }

    public function update(Request $request, Store $store, string $categoryId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $category = $store->categories()->whereKey($categoryId)->firstOrFail();
        $data = $request->validate([
            'name' => ['sometimes', 'string', 'max:120'], 'nameAr' => ['sometimes', 'nullable', 'string', 'max:120'], 'color' => ['nullable', 'string', 'max:40', 'regex:/^(?:#[a-f0-9A-F]{6}|[0-9]{1,3} [0-9]{1,3}% [0-9]{1,3}%)$/D'],
            'sortOrder' => ['sometimes', 'integer', 'between:-999999999,999999999'], 'active' => ['sometimes', 'boolean'],
            'menuVisible' => ['sometimes', 'boolean'], 'menuSortOrder' => ['sometimes', 'integer', 'between:-999999999,999999999'],
        ]);
        DB::transaction(function () use ($store, $category, $data): void {
            Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            if (array_key_exists('active', $data) && ! $data['active']) {
                $this->ensureNoActiveProducts($store, $category->id);
            }
            $category->update(collect($data)->mapWithKeys(fn ($value, $key) => [match ($key) {
                'sortOrder' => 'sort_order', 'nameAr' => 'name_ar', 'menuVisible' => 'menu_visible',
                'menuSortOrder' => 'menu_sort_order', default => $key,
            } => $value])->all());
        });

        return response()->json(['data' => CatalogPayload::category($category->refresh())]);
    }

    public function destroy(Request $request, Store $store, string $categoryId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $category = $store->categories()->whereKey($categoryId)->firstOrFail();
        DB::transaction(function () use ($store, $category): void {
            Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $this->ensureNoActiveProducts($store, $category->id);
            $category->update(['active' => false]);
            if (! $store->products()->where('category_id', $category->id)->exists()) {
                $category->delete();
            }
        });

        return response()->json(['data' => ['ok' => true]]);
    }

    private function ensureNoActiveProducts(Store $store, string $categoryId): void
    {
        if ($store->products()->where('category_id', $categoryId)->where('active', true)->exists()) {
            throw ValidationException::withMessages(['categoryId' => ['Move active products before archiving this category.']]);
        }
    }
}
