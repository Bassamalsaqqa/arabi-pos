<?php

namespace App\Support;

use App\Models\StockMovement;
use App\Models\Store;

class CatalogPresetService
{
    private const PRESETS = [
        'cafe' => [
            'categories' => [['Hot drinks', '20 80% 45%'], ['Cold drinks', '212 90% 50%'], ['Snacks', '38 92% 50%']],
            'products' => [
                ['Espresso', 8, 3, 0, 'CAFE-001', '7290000001011', false, 0, 0, 'prepared_item'],
                ['Cappuccino', 12, 4, 0, 'CAFE-002', '7290000001028', false, 0, 0, 'prepared_item'],
                ['Iced coffee', 13, 4, 1, 'CAFE-010', '7290000001035', false, 0, 0, 'prepared_item'],
                ['Sandwich', 18, 7, 2, 'CAFE-020', '7290000001042', false, 0, 0, 'prepared_item'],
            ],
        ],
        'market' => [
            'categories' => [['Beverages', '212 90% 50%'], ['Snacks', '38 92% 50%'], ['Dry goods', '168 76% 36%']],
            'products' => [
                ['Bottled water', 4, 1, 0, 'MKT-100', '6281007030011', true, 96, 24, 'retail_item'],
                ['Soda can', 6, 2, 0, 'MKT-101', '6281007030028', true, 60, 12, 'retail_item'],
                ['Chips', 5, 2, 1, 'MKT-200', '6281007030035', true, 40, 10, 'retail_item'],
                ['Biscuits', 7, 3, 1, 'MKT-201', '6281007030042', true, 30, 10, 'retail_item'],
                ['Rice 1kg', 9, 5, 2, 'MKT-300', '6281007030059', true, 24, 8, 'retail_item'],
            ],
        ],
        'bakery' => [
            'categories' => [['Bread', '38 92% 50%'], ['Pastries', '20 80% 45%'], ['Cakes', '286 70% 50%']],
            'products' => [
                ['Loaf of bread', 6, 2, 0, 'BKY-001', '7290000002011', true, 30, 8, 'retail_item'],
                ['Croissant', 9, 3, 1, 'BKY-100', '7290000002028', true, 24, 8, 'retail_item'],
                ['Cinnamon roll', 10, 4, 1, 'BKY-101', '7290000002035', true, 18, 6, 'retail_item'],
                ['Chocolate cake', 18, 7, 2, 'BKY-200', '7290000002042', true, 6, 3, 'retail_item'],
            ],
        ],
    ];

    public function seed(Store $store, string $preset): void
    {
        if ($preset === 'blank' || ! isset(self::PRESETS[$preset])) {
            return;
        }

        $definition = self::PRESETS[$preset];
        $categories = collect($definition['categories'])->map(fn (array $category, int $index) => $store->categories()->create([
            'name' => $category[0], 'color' => $category[1], 'sort_order' => $index + 1, 'active' => true,
        ]));

        foreach ($definition['products'] as $row) {
            [$name, $price, $cost, $categoryIndex, $sku, $barcode, $trackStock, $quantity, $threshold, $type] = $row;
            $product = $store->products()->create([
                'category_id' => $categories[$categoryIndex]->id, 'name' => $name, 'price' => $price,
                'cost' => $cost, 'sku' => $sku, 'barcode' => $barcode, 'active' => true,
                'track_stock' => $trackStock, 'stock_qty' => $quantity, 'low_stock_threshold' => $threshold,
                'unit' => 'piece', 'product_type' => $type,
            ]);
            if ($trackStock && $quantity > 0) {
                StockMovement::create([
                    'store_id' => $store->id, 'product_id' => $product->id, 'delta' => $quantity,
                    'balance_after' => $quantity, 'unit_cost_snapshot' => $cost,
                    'reason' => 'correction', 'note' => 'Starter preset opening stock',
                ]);
            }
        }
    }
}
