<?php

namespace App\Support;

use App\Models\Category;
use App\Models\ModifierGroup;
use App\Models\ModifierOption;
use App\Models\Product;
use App\Models\StockMovement;
use Illuminate\Support\Arr;

class CatalogPayload
{
    public static function attributes(array $data, ?float $stockQty = null): array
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

    public static function category(Category $category): array
    {
        return [
            'id' => $category->id, 'storeId' => $category->store_id, 'name' => $category->name, 'nameAr' => $category->name_ar,
            'color' => $category->color, 'sortOrder' => $category->sort_order, 'active' => $category->active,
            'menuVisible' => $category->menu_visible, 'menuSortOrder' => $category->menu_sort_order,
        ];
    }

    // Import previews must distinguish receipts that round to the same unit cost.
    public static function cost(Product $product): array
    {
        $data = ['cost' => $product->cost];
        if ($product->cost_basis_units) {
            $data['costBasis'] = ['amount' => Money::decimal($product->cost_basis_cents), 'quantity' => $product->cost_basis_units / 1000];
        }

        return $data;
    }

    public static function product(Product $product): array
    {
        $product->loadMissing('modifierGroups:id');

        return [
            'id' => $product->id, 'storeId' => $product->store_id, 'categoryId' => $product->category_id,
            'name' => $product->name, 'nameAr' => $product->name_ar,
            'description' => $product->description, 'descriptionAr' => $product->description_ar,
            'price' => $product->price, ...self::cost($product),
            'sku' => $product->sku, 'barcode' => $product->barcode, 'imageUrl' => $product->image_url,
            'active' => $product->active, 'menuVisible' => $product->menu_visible,
            'menuSortOrder' => $product->menu_sort_order, 'soldOut' => $product->sold_out,
            'modifierGroupIds' => $product->modifierGroups->pluck('id')->values()->all(),
            'trackStock' => $product->track_stock, 'stockQty' => $product->stock_qty,
            'lowStockThreshold' => $product->low_stock_threshold, 'unit' => $product->unit,
            'productType' => $product->product_type, 'recipe' => $product->recipe,
        ];
    }

    public static function modifierGroup(ModifierGroup $group): array
    {
        $group->loadMissing('options');

        $data = [
            'id' => $group->id, 'storeId' => $group->store_id, 'name' => $group->name, 'nameAr' => $group->name_ar,
            'selectionType' => $group->selection_type, 'required' => $group->required,
            'minSelect' => $group->min_select, 'maxSelect' => $group->max_select,
            'options' => $group->options->sortBy('id')->map(self::modifierOption(...))->values()->all(),
        ];

        return [...$data, 'version' => hash('sha256', json_encode($data, JSON_THROW_ON_ERROR))];
    }

    public static function modifierOption(ModifierOption $option): array
    {
        return [
            'id' => $option->id, 'groupId' => $option->modifier_group_id,
            'name' => $option->name, 'nameAr' => $option->name_ar, 'priceDelta' => $option->price_delta,
        ];
    }

    public static function stockMovement(StockMovement $movement): array
    {
        $movement->loadMissing(['product:id,name,name_ar,unit', 'user:id,name']);

        return [
            'id' => $movement->id, 'storeId' => $movement->store_id,
            'productId' => $movement->product_id, 'productName' => $movement->product->name,
            'productNameAr' => $movement->product->name_ar, 'unit' => $movement->product->unit,
            'balanceAfter' => $movement->balance_after, 'createdByName' => $movement->user?->name,
            'referenceType' => $movement->reference_type, 'referenceId' => $movement->reference_id,
            'delta' => $movement->delta, 'reason' => $movement->reason, 'note' => $movement->note,
            'createdAt' => $movement->created_at->toISOString(),
            'createdByUserId' => $movement->created_by_user_id,
        ];
    }
}
