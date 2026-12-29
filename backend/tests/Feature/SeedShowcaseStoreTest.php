<?php

namespace Tests\Feature;

use App\Models\Store;
use App\Models\Tenant;
use App\Support\StockService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use LogicException;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

class SeedShowcaseStoreTest extends TestCase
{
    use RefreshDatabase;

    private const TARGET = ['companyCode' => 'showcase', 'storeName' => 'Counter', '--force' => true];

    private function branch(bool $practice, string $code = 'showcase'): Store
    {
        $tenant = Tenant::create([
            'company_code' => $code, 'name' => 'Showcase', 'owner_name' => 'Owner',
            'owner_email' => "$code@example.test", 'is_practice' => $practice,
        ]);

        return $tenant->stores()->create(['name' => 'Counter']);
    }

    private function snapshot(): array
    {
        $state = [];
        foreach (['tenants', 'stores', 'store_online_menus', 'categories', 'products', 'modifier_groups', 'modifier_options', 'stock_movements'] as $table) {
            $state[$table] = DB::table($table)->orderBy('id')->get()->map(fn ($row) => (array) $row)->all();
        }
        $state['links'] = DB::table('product_modifier_group')->orderBy('product_id')->orderBy('modifier_group_id')
            ->get()->map(fn ($row) => (array) $row)->all();

        return $state;
    }

    private function assertRefusedWithoutChanges(): void
    {
        $before = $this->snapshot();
        $this->artisan('app:seed-showcase-store', self::TARGET)->assertFailed();
        $this->assertSame($before, $this->snapshot());
    }

    public function test_force_cannot_seed_an_empty_unmarked_trial(): void
    {
        $this->branch(false);
        $this->assertRefusedWithoutChanges();
    }

    public function test_force_preserves_the_unmarked_published_catalog_and_classification(): void
    {
        $store = $this->branch(false);
        $store->onlineMenu()->create(['enabled' => true, 'slug' => 'legacy', 'published_at' => now()]);
        $store->products()->create([
            'sku' => 'PS-WAT-001', 'name' => 'Existing water', 'price' => 5, 'cost' => 1.42, 'track_stock' => true, 'stock_qty' => 19,
        ]);

        $this->assertRefusedWithoutChanges();
    }

    public function test_force_cannot_seed_an_empty_practice_branch_with_a_published_menu(): void
    {
        $this->branch(true)->onlineMenu()->create(['enabled' => true, 'slug' => 'published', 'published_at' => now()]);
        $this->assertRefusedWithoutChanges();
    }

    public function test_force_cannot_choose_between_two_matching_practice_branches(): void
    {
        $store = $this->branch(true);
        $store->tenant->stores()->create(['name' => $store->name]);

        $this->assertRefusedWithoutChanges();
    }

    public function test_a_missing_branch_cannot_fall_back_to_a_different_tenant_or_branch(): void
    {
        $this->branch(true)->update(['name' => 'Another counter']);
        $this->branch(true, 'other');

        $this->assertRefusedWithoutChanges();
    }

    public function test_an_empty_practice_branch_gets_the_catalog_and_one_costed_opening_in_isolation(): void
    {
        $other = $this->branch(false, 'other');
        $existing = $other->products()->create(['sku' => 'PS-WAT-001', 'name' => 'Existing water', 'price' => 6, 'cost' => 2])->refresh();
        $store = $this->branch(true);
        $sibling = $store->tenant->stores()->create(['name' => 'Another counter']);
        $drinks = $sibling->categories()->create(['name' => 'Drinks'])->refresh();

        $this->artisan('app:seed-showcase-store', self::TARGET)->assertSuccessful();

        $this->assertSame($existing->getAttributes(), $existing->fresh()->getAttributes());
        $this->assertSame($drinks->getAttributes(), $drinks->fresh()->getAttributes());
        $this->assertDatabaseCount('categories', 5);
        $this->assertDatabaseCount('modifier_groups', 2);
        $this->assertDatabaseCount('products', 8);
        $this->assertSame(4, $store->categories()->count());
        $this->assertSame(2, $store->modifierGroups()->count());
        $products = $store->products()->get()->keyBy('sku');
        $this->assertEqualsCanonicalizing([
            'PS-MUS-001', 'PS-FAL-001', 'PS-HAL-001', 'PS-PIZ-001', 'PS-LEM-001', 'PS-COF-001', 'PS-WAT-001',
        ], $products->keys()->all());

        $size = $products['PS-PIZ-001']->modifierGroups()->sole();
        $this->assertTrue($size->required);
        $this->assertSame(['Large' => 8.0, 'Regular' => 0.0], $size->options()->orderBy('name')->pluck('price_delta', 'name')->all());
        $extras = $products['PS-FAL-001']->modifierGroups()->sole();
        $this->assertFalse($extras->required);
        $this->assertSame(['Extra pickles' => 1.0, 'Sumac onions' => 3.0, 'Tahini' => 2.0],
            $extras->options()->orderBy('name')->pluck('price_delta', 'name')->all());

        $water = $products['PS-WAT-001'];
        $this->assertSame($store->id, $water->category->store_id);
        $this->assertSame([$water->id], $products->where('track_stock', true)->pluck('id')->all());
        $this->assertSame(48.0, $water->stock_qty);
        $this->assertSame(1.0, $water->cost);
        $this->assertDatabaseCount('stock_movements', 1);
        $this->assertDatabaseHas('stock_movements', [
            'store_id' => $store->id, 'product_id' => $water->id, 'reason' => 'correction',
            'reference_type' => 'opening', 'reference_id' => $water->id,
            'delta' => 48, 'balance_after' => 48, 'unit_cost_snapshot' => 1,
        ]);
    }

    public function test_rerun_preserves_sales_adjusted_stock_costs_prices_and_archived_skus(): void
    {
        $store = $this->branch(true);
        $this->artisan('app:seed-showcase-store', self::TARGET)->assertSuccessful();
        $water = $store->products()->where('sku', 'PS-WAT-001')->sole();
        app(StockService::class)->adjust($water, -5, 'sale', null, null);
        $this->assertSame(43.0, $water->refresh()->stock_qty);
        $water->update(['cost' => 1.27, 'price' => 4.5]);
        $store->products()->where('sku', 'PS-COF-001')->sole()->delete();

        $this->assertRefusedWithoutChanges();
    }

    #[TestWith(['product'])]
    #[TestWith(['category'])]
    #[TestWith(['modifier'])]
    public function test_archived_catalog_records_alone_block_seeding(string $kind): void
    {
        $store = $this->branch(true);
        $record = match ($kind) {
            'product' => $store->products()->create(['sku' => 'PS-WAT-001', 'name' => 'Archived', 'price' => 6, 'cost' => 2]),
            'category' => $store->categories()->create(['name' => 'Drinks']),
            'modifier' => $store->modifierGroups()->create(['name' => 'Size', 'selection_type' => 'single']),
        };
        $record->delete();

        $this->assertRefusedWithoutChanges();
    }

    public function test_an_interrupted_opening_rolls_back_the_whole_catalog_and_allows_retry(): void
    {
        $this->branch(true);
        $before = $this->snapshot();
        $interrupted = false;
        DB::listen(function ($query) use (&$interrupted): void {
            if (! $interrupted && str_starts_with(strtolower($query->sql), 'insert into') && str_contains($query->sql, 'stock_movements')) {
                $interrupted = true;
                throw new LogicException('Interrupted opening');
            }
        });

        try {
            $this->artisan('app:seed-showcase-store', self::TARGET)->assertFailed();
        } catch (LogicException $exception) {
            $this->assertSame('Interrupted opening', $exception->getMessage());
        }
        $this->assertTrue($interrupted, 'No opening movement was written.');
        $this->assertSame($before, $this->snapshot());

        $this->artisan('app:seed-showcase-store', self::TARGET)->assertSuccessful();
        $this->assertDatabaseCount('products', 7);
        $this->assertDatabaseCount('stock_movements', 1);
    }
}
