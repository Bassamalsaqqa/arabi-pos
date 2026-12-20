<?php

namespace App\Support;

use App\Models\StockMovement;
use App\Models\Store;

class CatalogPresetService
{
    public function seed(Store $store, string $preset): void
    {
        $presets = json_decode(file_get_contents(resource_path('catalog-presets.json')), true, flags: JSON_THROW_ON_ERROR);
        if (! isset($presets[$preset])) {
            return;
        }

        $definition = $presets[$preset];
        $categories = collect($definition['categories'])->map(fn (array $category, int $index) => $store->categories()->create([
            'name' => $category['name'], 'name_ar' => $category['nameAr'], 'color' => $category['color'], 'sort_order' => $index + 1, 'active' => true,
        ]));

        foreach ($definition['products'] as $row) {
            $product = $store->products()->create([
                'category_id' => $categories[$row['categoryIndex']]->id, 'name' => $row['name'], 'name_ar' => $row['nameAr'],
                'price' => $row['price'], 'cost' => $row['cost'], 'sku' => $row['sku'], 'barcode' => $row['barcode'], 'active' => true,
                'track_stock' => $row['trackStock'], 'stock_qty' => $row['stockQty'], 'low_stock_threshold' => $row['lowStockThreshold'],
                'unit' => 'piece', 'product_type' => $row['productType'],
            ]);
            if ($row['trackStock'] && $row['stockQty'] > 0) {
                StockMovement::create([
                    'store_id' => $store->id, 'product_id' => $product->id, 'delta' => $row['stockQty'],
                    'balance_after' => $row['stockQty'], 'unit_cost_snapshot' => $row['cost'],
                    'reason' => 'correction', 'reference_type' => 'opening', 'reference_id' => $product->id,
                ]);
            }
        }
    }
}
