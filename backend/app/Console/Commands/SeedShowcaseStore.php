<?php

namespace App\Console\Commands;

use App\Models\StockMovement;
use App\Models\Store;
use App\Models\Tenant;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

class SeedShowcaseStore extends Command
{
    protected $signature = 'app:seed-showcase-store {companyCode} {storeName} {--force : Confirm production use only}';

    protected $description = 'Install the Palestinian showcase catalog in an empty, unpublished practice branch';

    public function handle(): int
    {
        if (app()->isProduction() && ! $this->option('force')) {
            $this->error('Use --force in production after confirming the target company and store.');

            return self::FAILURE;
        }

        $companyCode = $this->argument('companyCode');
        $storeName = $this->argument('storeName');
        if (blank($companyCode) || blank($storeName)) {
            $this->error('Specify the exact company code and branch name.');

            return self::FAILURE;
        }

        $store = DB::transaction(function () use ($companyCode, $storeName): ?Store {
            // Serialize installs with other installs and branch creation for this company.
            $tenant = Tenant::where('company_code', $companyCode)->where('is_practice', true)->lockForUpdate()->first();
            if (! $tenant || $tenant->company_code !== $companyCode) {
                $this->error('The company code must identify a practice company.');

                return null;
            }

            $matches = $tenant->stores()->withTrashed()->where('name', $storeName)->limit(2)->lockForUpdate()->get();
            $store = $matches->first();
            if ($matches->count() !== 1 || $store->trashed() || $store->name !== $storeName) {
                $this->error('Specify one existing branch with a unique name, including archived branches.');

                return null;
            }

            $menu = $store->onlineMenu()->lockForUpdate()->first();
            if ($menu?->enabled || $menu?->published_at) {
                $this->error('A branch with a current or previously published menu cannot receive samples.');

                return null;
            }

            if ($store->categories()->withTrashed()->exists()
                || $store->modifierGroups()->withTrashed()->exists()
                || $store->products()->withTrashed()->exists()
                || StockMovement::where('store_id', $store->id)->exists()
                || $store->stockCounts()->exists()
                || $store->purchaseOrders()->exists()
                || $store->inboundInventoryTransfers()->exists()
                || $store->outboundInventoryTransfers()->exists()) {
                $this->error('Choose an empty practice branch without catalog records or stock history.');

                return null;
            }

            $this->seed($store);

            return $store;
        }, 3);

        if (! $store) {
            return self::FAILURE;
        }

        $this->info("Showcase catalog ready for {$store->name} ({$store->id}).");

        return self::SUCCESS;
    }

    private function seed(Store $store): void
    {
        $categorySeeds = [
            ['name' => 'Palestinian Favorites', 'name_ar' => 'أكلات فلسطينية', 'color' => '#16a34a', 'sort_order' => 10],
            ['name' => 'Sandwiches', 'name_ar' => 'سندويشات', 'color' => '#dc2626', 'sort_order' => 20],
            ['name' => 'Pizza', 'name_ar' => 'بيتزا', 'color' => '#f59e0b', 'sort_order' => 30],
            ['name' => 'Drinks', 'name_ar' => 'مشروبات', 'color' => '#0284c7', 'sort_order' => 40],
        ];
        $categories = [];
        foreach ($categorySeeds as $seed) {
            $categories[$seed['name']] = $store->categories()->create($seed + ['active' => true]);
        }

        $size = $store->modifierGroups()->create([
            'name' => 'Size', 'name_ar' => 'الحجم', 'selection_type' => 'single', 'required' => true, 'min_select' => 1, 'max_select' => 1,
        ]);
        $size->options()->createMany([
            ['name' => 'Regular', 'name_ar' => 'عادي', 'price_delta' => 0],
            ['name' => 'Large', 'name_ar' => 'كبير', 'price_delta' => 8],
        ]);

        $extras = $store->modifierGroups()->create([
            'name' => 'Palestinian Extras', 'name_ar' => 'إضافات', 'selection_type' => 'multiple', 'required' => false, 'min_select' => 0, 'max_select' => 3,
        ]);
        $extras->options()->createMany([
            ['name' => 'Extra pickles', 'name_ar' => 'مخلل إضافي', 'price_delta' => 1],
            ['name' => 'Tahini', 'name_ar' => 'طحينية', 'price_delta' => 2],
            ['name' => 'Sumac onions', 'name_ar' => 'بصل بالسماق', 'price_delta' => 3],
        ]);

        $products = [
            ['PS-MUS-001', 'Palestinian Favorites', 'Musakhan Roll', 'مسخن رول', 'Sumac chicken, caramelized onion and toasted pine nuts in taboon bread.', 'دجاج بالسماق والبصل المحمر والصنوبر داخل خبز الطابون.', 22, 9, '/showcase/musakhan-roll.png', false, 0, [$extras->id]],
            ['PS-FAL-001', 'Sandwiches', 'Falafel Sandwich', 'سندويشة فلافل', 'Fresh pita with falafel, salad, pickles and tahini.', 'خبز عربي طازج مع فلافل وسلطة ومخلل وطحينية.', 10, 3.5, '/showcase/falafel-sandwich.png', false, 0, [$extras->id]],
            ['PS-HAL-001', 'Sandwiches', 'Jerusalem Kaak with Halloumi', 'كعك القدس بالحلوم', 'Sesame Jerusalem kaak with grilled halloumi, tomato and zaatar.', 'كعك قدسي بالسمسم مع حلوم مشوي وبندورة وزعتر.', 18, 8, '/showcase/halloumi-kaak.jpg', false, 0, [$extras->id]],
            ['PS-PIZ-001', 'Pizza', 'Jerusalem Vegetable Pizza', 'بيتزا خضار القدس', 'Stone-baked pizza with local vegetables, olives and akkawi cheese.', 'بيتزا مخبوزة على الحجر مع خضار وزيتون وجبنة عكاوي.', 28, 12, '/showcase/jerusalem-pizza.jpg', false, 0, [$size->id]],
            ['PS-LEM-001', 'Drinks', 'Fresh Lemon and Mint', 'ليمون ونعنع طازج', 'Fresh lemon blended with mint; prepared to order.', 'ليمون طازج مع النعنع يحضر عند الطلب.', 12, 3, '/showcase/mint-lemonade.jpg', false, 0, []],
            ['PS-COF-001', 'Drinks', 'Arabic Coffee', 'قهوة عربية', 'Cardamom-scented Arabic coffee, served hot.', 'قهوة عربية بالهيل تقدم ساخنة.', 7, 1.5, '/showcase/arabic-coffee.jpg', false, 0, []],
            ['PS-WAT-001', 'Drinks', 'Mineral Water', 'مياه معدنية', 'Chilled 500 ml bottle.', 'عبوة مبردة 500 مل.', 3, 1, null, true, 48, []],
        ];
        foreach ($products as [$sku, $category, $name, $nameAr, $description, $descriptionAr, $price, $cost, $image, $tracked, $stock, $groups]) {
            $product = $store->products()->create([
                'sku' => $sku, 'category_id' => $categories[$category]->id, 'name' => $name, 'name_ar' => $nameAr,
                'description' => $description, 'description_ar' => $descriptionAr, 'price' => $price, 'cost' => $cost,
                'image_url' => $image, 'active' => true, 'sold_out' => false, 'track_stock' => $tracked,
                'stock_qty' => $stock, 'low_stock_threshold' => $tracked ? 8 : 0, 'unit' => 'piece',
                'product_type' => $tracked ? 'retail_item' : 'prepared_item',
            ]);
            $product->modifierGroups()->attach($groups);
            if ($tracked && $stock > 0) {
                $product->stockMovements()->create([
                    'store_id' => $store->id, 'delta' => $stock, 'balance_after' => $stock,
                    'unit_cost_snapshot' => $cost, 'reason' => 'correction',
                    'reference_type' => 'opening', 'reference_id' => $product->id,
                ]);
            }
        }
    }
}
