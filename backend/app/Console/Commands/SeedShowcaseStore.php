<?php

namespace App\Console\Commands;

use App\Models\Store;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

class SeedShowcaseStore extends Command
{
    protected $signature = 'app:seed-showcase-store {companyCode=test} {storeName=main} {--force}';

    protected $description = 'Idempotently install the reviewed Palestinian showcase catalog in one store';

    public function handle(): int
    {
        if (app()->isProduction() && ! $this->option('force')) {
            $this->error('Use --force in production after confirming the target company and store.');

            return self::FAILURE;
        }

        $store = Store::query()->where('name', $this->argument('storeName'))
            ->whereHas('tenant', fn ($query) => $query->where('company_code', $this->argument('companyCode')))
            ->first();
        if (! $store) {
            $this->error('Target store was not found; no data was changed.');

            return self::FAILURE;
        }

        DB::transaction(fn () => $this->seed($store), 3);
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
            $category = $store->categories()->withTrashed()->firstOrNew(['name' => $seed['name']]);
            $category->fill($seed + ['active' => true]);
            $category->deleted_at = null;
            $category->save();
            $categories[$seed['name']] = $category;
        }

        $size = $store->modifierGroups()->withTrashed()->firstOrNew(['name' => 'Size']);
        $size->fill(['name_ar' => 'الحجم', 'selection_type' => 'single', 'required' => true, 'min_select' => 1, 'max_select' => 1]);
        $size->deleted_at = null;
        $size->save();
        foreach ([['Regular', 'عادي', 0], ['Large', 'كبير', 8]] as [$name, $nameAr, $price]) {
            $option = $size->options()->withTrashed()->firstOrNew(['name' => $name]);
            $option->fill(['name_ar' => $nameAr, 'price_delta' => $price]);
            $option->deleted_at = null;
            $option->save();
        }

        $extras = $store->modifierGroups()->withTrashed()->firstOrNew(['name' => 'Palestinian Extras']);
        $extras->fill(['name_ar' => 'إضافات', 'selection_type' => 'multiple', 'required' => false, 'min_select' => 0, 'max_select' => 3]);
        $extras->deleted_at = null;
        $extras->save();
        foreach ([['Extra pickles', 'مخلل إضافي', 1], ['Tahini', 'طحينية', 2], ['Sumac onions', 'بصل بالسماق', 3]] as [$name, $nameAr, $price]) {
            $option = $extras->options()->withTrashed()->firstOrNew(['name' => $name]);
            $option->fill(['name_ar' => $nameAr, 'price_delta' => $price]);
            $option->deleted_at = null;
            $option->save();
        }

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
            $product = $store->products()->withTrashed()->firstOrNew(['sku' => $sku]);
            $product->fill([
                'category_id' => $categories[$category]->id, 'name' => $name, 'name_ar' => $nameAr,
                'description' => $description, 'description_ar' => $descriptionAr, 'price' => $price, 'cost' => $cost,
                'image_url' => $image, 'active' => true, 'sold_out' => false, 'track_stock' => $tracked,
                'stock_qty' => $stock, 'low_stock_threshold' => $tracked ? 8 : 0, 'unit' => 'piece',
                'product_type' => $tracked ? 'retail_item' : 'prepared_item',
            ]);
            $product->deleted_at = null;
            $product->save();
            $product->modifierGroups()->sync($groups);
        }
    }
}
