<?php

namespace Tests\Feature;

use App\Models\Category;
use App\Models\Product;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use App\Support\OnlineMenuPayload;
use App\Support\PlatformBillingService;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Tests\TestCase;

class OnlineMenuApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_owner_can_publish_menu_and_published_slug_is_immutable(): void
    {
        [$store, $token] = $this->merchant();
        $this->withToken($token)->getJson('/api/v1/store/online-menu')
            ->assertOk()->assertJsonPath('data.enabled', false)->assertJsonPath('data.timezone', 'Asia/Hebron')
            ->assertJsonPath('data.appearance.primary', '#166534');

        $this->withToken($token)->patchJson('/api/v1/store/online-menu', $this->menuPayload())
            ->assertOk()->assertJsonPath('data.slug', 'test-store')->assertJsonPath('data.enabled', true);
        $this->assertDatabaseHas('store_online_menus', ['store_id' => $store->id, 'slug' => 'test-store', 'enabled' => true]);

        $this->withToken($token)->patchJson('/api/v1/store/online-menu', [...$this->menuPayload(), 'slug' => 'changed'])
            ->assertUnprocessable()->assertJsonPath('error.code', 'validation_failed');
    }

    public function test_practice_cannot_publish_or_expose_a_saved_menu_even_on_an_eligible_plan(): void
    {
        [$store, $token] = $this->merchant();
        $store->tenant->update(['is_practice' => true]);
        $path = '/api/v1/store/online-menu';
        $this->withToken($token)->patchJson($path, $this->menuPayload())->assertForbidden();
        $this->assertDatabaseCount('store_online_menus', 0);

        // Even an enabled configuration imported outside the settings API must remain private.
        $store->onlineMenu()->create(['slug' => 'demo', 'enabled' => true, 'whatsapp_number' => '970599123456']);
        $this->getJson($path)->assertOk()->assertJsonPath('data.available', false)->assertJsonPath('data.enabled', false)
            ->assertJsonPath('data.publicUrl', '')->assertJsonPath('data.whatsappNumber', null);
        $this->getJson('/api/v1/public/menu/demo')->assertNotFound();
        $this->postJson('/api/v1/public/menu/demo/check', [])->assertNotFound();
    }

    public function test_showcase_is_selected_by_store_id_without_changing_merchant_data(): void
    {
        [$store, $token] = $this->merchant();
        $this->withToken($token)->patchJson('/api/v1/store/online-menu', $this->menuPayload())->assertOk();
        $path = '/api/v1/public/menu/test-store';
        $normal = $this->getJson($path)->assertOk()->assertJsonPath('data.simulation', false)
            ->assertJsonPath('data.whatsappNumber', '970599123456');
        config(['app.menu_showcase_store_id' => $store->id]);
        $preview = $this->getJson($path, ['If-None-Match' => $normal->headers->get('ETag')]);
        $check = $this->postJson($path.'/check', ['lines' => [['key' => $store->id, 'quantity' => 1]]]);
        foreach ([$preview, $check] as $response) {
            $response->assertOk()->assertJsonPath('data.simulation', true)
                ->assertJsonPath('data.store.name', 'Al-Manara Branch')->assertJsonPath('data.store.nameAr', 'فرع المنارة')
                ->assertJsonPath('data.whatsappNumber', null)->assertJsonMissingPath('data.store.phone')
                ->assertJsonPath('data.menuNote', 'Practice menu · No request will be sent')
                ->assertJsonPath('data.menuNoteAr', 'قائمة تجريبية · لن يُرسل طلب');
            $this->assertStringNotContainsString('970599123456', $response->getContent());
        }
        config(['app.menu_showcase_store_id' => 'another-store']);
        $this->assertSame($normal->getContent(), $this->getJson($path)->getContent());
    }

    public function test_public_menu_is_allow_listed_and_hides_unavailable_catalog(): void
    {
        [$store, $token] = $this->merchant();
        $visible = Category::create(['store_id' => $store->id, 'name' => 'Food', 'name_ar' => 'طعام', 'sort_order' => 1, 'active' => true, 'menu_visible' => true]);
        $hidden = Category::create(['store_id' => $store->id, 'name' => 'Internal', 'sort_order' => 2, 'active' => true, 'menu_visible' => false]);
        Product::create(['store_id' => $store->id, 'category_id' => $visible->id, 'name' => 'Falafel', 'name_ar' => 'فلافل', 'price' => 8, 'cost' => 3, 'sku' => 'SECRET', 'stock_qty' => 99, 'active' => true, 'menu_visible' => true, 'sold_out' => false]);
        Product::create(['store_id' => $store->id, 'category_id' => $hidden->id, 'name' => 'Hidden', 'price' => 1, 'active' => true, 'menu_visible' => true, 'sold_out' => false]);
        Product::create(['store_id' => $store->id, 'category_id' => $visible->id, 'name' => 'Sold out', 'price' => 1, 'active' => true, 'menu_visible' => true, 'sold_out' => true]);
        $this->withToken($token)->patchJson('/api/v1/store/online-menu', $this->menuPayload())->assertOk();

        $response = $this->getJson('/api/v1/public/menu/test-store')->assertOk()
            ->assertJsonPath('data.categories.0.products.0.name', 'Falafel')
            ->assertJsonPath('data.store.theme.primary', '#14532d')
            ->assertJsonPath('data.store.theme.background', '#fff7ed')
            ->assertJsonCount(1, 'data.categories')->assertJsonCount(1, 'data.categories.0.products');
        $json = $response->getContent();
        $this->assertStringNotContainsString('SECRET', $json);
        $this->assertStringNotContainsString('stockQty', $json);
        $this->assertStringNotContainsString('cost', $json);
        $this->assertNotEmpty($response->headers->get('ETag'));
    }

    public function test_public_menu_revalidates_weak_and_multiple_etags_only_while_published(): void
    {
        [$store, $token] = $this->merchant();
        $this->withToken($token)->patchJson('/api/v1/store/online-menu', $this->menuPayload())->assertOk();
        $this->flushHeaders();

        $path = '/api/v1/public/menu/test-store';
        $menu = $this->getJson($path)->assertOk()->assertHeader('Cache-Control', 'no-cache, public');
        $etag = $menu->headers->get('ETag');
        $this->assertMatchesRegularExpression('/^"[a-f0-9]{64}"$/', $etag);

        foreach ([$etag, 'W/'.$etag, '"stale", W/'.$etag] as $validator) {
            $this->getJson($path, ['If-None-Match' => $validator])->assertNoContent(304)
                ->assertHeader('ETag', $etag)->assertHeader('Cache-Control', 'no-cache, public');
        }

        $this->getJson($path, ['If-None-Match' => 'W/"stale"'])->assertOk()
            ->assertHeader('ETag', $etag)->assertContent($menu->getContent());

        $store->onlineMenu->update(['enabled' => false]);
        $this->getJson($path, ['If-None-Match' => 'W/'.$etag])->assertNotFound();
    }

    public function test_menu_offers_pos_thumbnails_only_for_bundled_product_photos(): void
    {
        config(['app.url' => 'https://pos.test/']);
        [$store, $token] = $this->merchant();
        $store->update(['logo_url' => '/showcase/falafel-sandwich.png']);
        $category = Category::create(['store_id' => $store->id, 'name' => 'Food']);
        $item = ['store_id' => $store->id, 'category_id' => $category->id, 'price' => 8];
        $falafel = Product::create([...$item, 'name' => 'Falafel', 'image_url' => '/showcase/falafel-sandwich.png']);
        Product::create([...$item, 'name' => 'Musakhan', 'image_url' => '/showcase/musakhan-roll.png']);
        $external = 'https://merchant.test/showcase/musakhan-roll.png';
        Product::create([...$item, 'name' => 'Other', 'image_url' => $external]);
        $this->withToken($token)->patchJson('/api/v1/store/online-menu', $this->menuPayload())->assertOk();

        $this->getJson('/api/v1/public/menu/test-store')->assertOk()
            ->assertJsonPath('data.store.logoUrl', 'https://pos.test/showcase/falafel-sandwich.png')
            ->assertJsonPath('data.categories.0.products.0.imageUrl', 'https://pos.test/showcase/falafel-sandwich.png')
            ->assertJsonPath('data.categories.0.products.0.thumbnailUrl', 'https://pos.test/showcase/falafel-sandwich.webp')
            ->assertJsonPath('data.categories.0.products.1.thumbnailUrl', 'https://pos.test/showcase/musakhan-roll.webp')
            ->assertJsonPath('data.categories.0.products.2.imageUrl', $external)
            ->assertJsonMissingPath('data.categories.0.products.2.thumbnailUrl');
        $this->postJson('/api/v1/public/menu/test-store/check', ['lines' => [['key' => $falafel->id, 'quantity' => 1]]])
            ->assertOk()->assertJsonPath('data.categories.0.products.0.thumbnailUrl', 'https://pos.test/showcase/falafel-sandwich.webp');
        $this->assertSame('/showcase/falafel-sandwich.png', $falafel->refresh()->image_url);
    }

    public function test_billing_pause_hides_menu_and_basket_check_but_keeps_publication_for_renewal(): void
    {
        [$store, $token] = $this->merchant();
        $sub = app(PlatformBillingService::class)->initialSubscription($store->tenant);
        $this->withToken($token)->patchJson('/api/v1/store/online-menu', $this->menuPayload())->assertOk();
        $sub->update(['status' => 'suspended']);
        $this->getJson('/api/v1/public/menu/test-store')->assertNotFound();
        $this->postJson('/api/v1/public/menu/test-store/check', [])->assertNotFound();
        $sub->update(['status' => 'active']);
        $this->getJson('/api/v1/public/menu/test-store')->assertOk();
    }

    public function test_disabled_or_suspended_store_menu_is_not_public(): void
    {
        [$store, $token] = $this->merchant();
        $this->getJson('/api/v1/public/menu/test-store')->assertNotFound();
        $this->withToken($token)->patchJson('/api/v1/store/online-menu', $this->menuPayload())->assertOk();
        $store->tenant->update(['status' => 'suspended']);
        $this->getJson('/api/v1/public/menu/test-store')->assertNotFound();
    }

    public function test_plan_entitlement_is_enforced_without_deleting_configuration(): void
    {
        [$store, $token] = $this->merchant();
        $this->withToken($token)->patchJson('/api/v1/store/online-menu', $this->menuPayload())->assertOk();
        $store->tenant->update(['plan' => 'basic']);

        $this->withToken($token)->getJson('/api/v1/store/online-menu')->assertOk()->assertJsonPath('data.available', false);
        $this->withToken($token)->patchJson('/api/v1/store/online-menu', $this->menuPayload())->assertForbidden();
        $this->getJson('/api/v1/public/menu/test-store')->assertNotFound();
        $this->assertDatabaseHas('store_online_menus', ['store_id' => $store->id, 'slug' => 'test-store', 'enabled' => true]);

        $store->tenant->update(['plan' => 'pro']);
        $this->getJson('/api/v1/public/menu/test-store')->assertOk();
    }

    public function test_publication_rejects_missing_service_mode_and_overlapping_schedule(): void
    {
        [, $token] = $this->merchant();
        $this->withToken($token)->patchJson('/api/v1/store/online-menu', [...$this->menuPayload(), 'serviceModes' => []])
            ->assertUnprocessable()->assertJsonPath('error.code', 'validation_failed');
        $schedule = $this->menuPayload()['schedule'];
        $schedule['mon'] = [['open' => '09:00', 'close' => '13:00'], ['open' => '12:00', 'close' => '17:00']];
        $this->withToken($token)->patchJson('/api/v1/store/online-menu', [...$this->menuPayload(), 'schedule' => $schedule])
            ->assertUnprocessable()->assertJsonPath('error.code', 'validation_failed');
        $this->withToken($token)->patchJson('/api/v1/store/online-menu', [...$this->menuPayload(), 'appearance' => [...$this->menuPayload()['appearance'], 'primary' => 'red']])
            ->assertUnprocessable()->assertJsonPath('error.code', 'validation_failed');
    }

    public function test_opening_times_cross_midnight_without_cross_day_or_week_overlap(): void
    {
        [$store, $token] = $this->merchant();
        $night = [['open' => '20:00', 'close' => '02:00']];
        $input = ['schedule' => ['thu' => $night, 'sun' => $night], 'availabilityOverride' => 'schedule'] + $this->menuPayload();
        $path = '/api/v1/store/online-menu';
        $this->withToken($token)->patchJson($path, $input)->assertOk();
        $menu = $store->onlineMenu;
        foreach (['2026-12-17 19:59' => false, '2026-12-17 20:00' => true,
            '2026-12-18 01:59' => true, '2026-12-18 02:00' => false, '2026-12-21 01:59' => true] as $time => $open) {
            $at = CarbonImmutable::parse($time, 'Asia/Hebron')->utc();
            $this->assertSame($open, OnlineMenuPayload::isOpen($menu, $at), $time);
        }
        foreach (['fri', 'mon'] as $day) {
            $schedule = $input['schedule'] + [$day => [['open' => '01:59', 'close' => '03:00']]];
            $this->patchJson($path, compact('schedule') + $input)->assertUnprocessable()->assertJsonValidationErrors('schedule', 'error.fields');
            $schedule[$day][0]['open'] = '02:00';
            $this->patchJson($path, compact('schedule') + $input)->assertOk();
        }
        foreach ([['open' => '20:00', 'close' => '20:00'], ['open' => '25:00', 'close' => '02:00'],
            ['open' => ['08:00'], 'close' => '09:00'], ['open' => '09:00', 'close' => '13:00', 'extra' => 'no']] as $slot) {
            $this->patchJson($path, ['schedule' => ['mon' => [$slot]]] + $input)->assertUnprocessable();
        }
        $now = CarbonImmutable::parse('2026-12-18 01:59', 'Asia/Hebron');
        $this->patchJson($path, ['availabilityOverride' => 'closed'] + $input)->assertOk();
        $this->assertFalse(OnlineMenuPayload::isOpen($menu->refresh(), $now));
        $this->patchJson($path, ['availabilityOverride' => 'open'] + $input)->assertOk();
        $this->assertTrue(OnlineMenuPayload::isOpen($menu->refresh(), $now->addHours(5)));
    }

    public function test_basket_checks_use_current_catalog_and_combined_stock_without_posting_a_sale(): void
    {
        [$store, $token] = $this->merchant();
        $path = '/api/v1/public/menu/test-store';
        $category = $store->categories()->create(['name' => 'Tea', 'sort_order' => 1, 'active' => true]);
        $product = $store->products()->create(['category_id' => $category->id, 'name' => 'Mint', 'cost' => 2,
            'price' => 3, 'active' => true, 'track_stock' => true, 'stock_qty' => 1, 'unit' => 'piece']);
        $this->withToken($token)->patchJson('/api/v1/store/online-menu', $this->menuPayload())->assertOk();
        $this->flushHeaders();
        $etag = $this->getJson($path)->assertOk()->assertJsonPath('data.categories.0.products.0.name', 'Mint')->headers->get('ETag');
        $this->getJson($path, ['If-None-Match' => $etag])->assertStatus(304);
        $line = ['key' => $product->id, 'quantity' => 1];
        $check = fn (array $lines) => $this->postJson($path.'/check', compact('lines'));
        $both = $check([$line, $line])->assertOk()->assertJsonPath('data.unavailable', [$product->id]);
        $this->assertStringContainsString('no-store', $both->headers->get('Cache-Control'));
        $this->assertStringNotContainsString('stockQty', $both->getContent());
        $this->assertStringNotContainsString('cost', $both->getContent());
        $product->update(['price' => 3.50]);
        $check([$line])->assertOk()->assertJsonPath('data.unavailable', [])->assertJsonPath('data.categories.0.products.0.price', 3.5);
        $product->update(['stock_qty' => 0]);
        $this->getJson($path, ['If-None-Match' => $etag])->assertOk()->assertJsonCount(0, 'data.categories');
        $check([$line])->assertOk()->assertJsonPath('data.unavailable', [$product->id])->assertJsonCount(0, 'data.categories');
        foreach ([[], [['key' => $product->id, 'quantity' => 100]], array_fill(0, 31, $line),
            [['key' => $product->id, 'quantity' => 1.25]], [['key' => $product->id, 'quantity' => 1, 'cost' => 5]]] as $invalid) {
            $check($invalid)->assertUnprocessable();
        }
        $product->update(['track_stock' => false]);
        $check([$line])->assertOk()->assertJsonPath('data.unavailable', []);
        $store->onlineMenu->update(['availability_override' => 'closed']);
        $check([$line])->assertOk()->assertJsonPath('data.availability.isOpen', false);
        $store->onlineMenu->update(['enabled' => false]);
        $check([$line])->assertNotFound();
        $store->onlineMenu->update(['enabled' => true]);
        $store->tenant->update(['plan' => 'basic']);
        $check([$line])->assertNotFound();
        $this->assertEquals(0, $product->refresh()->stock_qty);
        foreach (['orders', 'payments', 'cash_drawer_events', 'stock_movements'] as $table) {
            $this->assertDatabaseCount($table, 0);
        }
    }

    public function test_phone_digits_private_drafts_and_lost_publish_responses_are_handled_explicitly(): void
    {
        [$store, $token] = $this->merchant();
        $path = '/api/v1/store/online-menu';
        $input = ['enabled' => false, 'whatsappNumber' => null, 'serviceModes' => []] + $this->menuPayload();
        $this->withToken($token)->patchJson($path, ['slug' => 'admin'] + $input)->assertUnprocessable();
        $draft = $this->patchJson($path, $input)->assertOk()->assertJsonPath('data.publishedAt', null)->json('data');
        $this->getJson('/api/v1/public/menu/test-store')->assertNotFound();
        $this->patchJson($path, ['serviceModes' => ['pickup', 'pickup']] + $this->menuPayload())->assertUnprocessable();
        $publish = ['revision' => $draft['revision'], 'whatsappNumber' => '+٩٧٠ ٥٩۹-١٢٣۴۵٦'] + $this->menuPayload();
        $saved = $this->patchJson($path, $publish)->assertOk()->assertJsonPath('data.whatsappNumber', '970599123456')->json('data');
        $this->patchJson($path, $publish)->assertOk()->assertJsonPath('data.revision', $saved['revision']);
        $this->patchJson($path, ['enabled' => false] + $publish)->assertUnprocessable()->assertJsonValidationErrors('revision', 'error.fields');
        $this->patchJson($path, ['enabled' => false, 'revision' => $saved['revision']] + $publish)->assertOk()
            ->assertJsonPath('data.publishedAt', $saved['publishedAt']);
        $this->patchJson($path, ['slug' => 'brand-new'] + $input)->assertUnprocessable();
        $this->getJson('/api/v1/public/menu/test-store')->assertNotFound();
        $this->assertSame(1, $store->onlineMenu()->count());
    }

    public function test_publish_retry_ignores_object_key_order_but_preserves_lists_and_translations(): void
    {
        [, $token] = $this->merchant();
        $path = '/api/v1/store/online-menu';
        $revision = $this->withToken($token)->getJson($path)->assertOk()->json('data.revision');
        $slots = [['open' => '08:00', 'close' => '12:00'], ['open' => '14:00', 'close' => '18:00']];
        $publish = [
            'revision' => $revision, 'serviceModes' => ['pickup', 'delivery'],
            'menuNote' => 'Welcome', 'menuNoteAr' => 'أهلاً وسهلاً',
            'schedule' => ['mon' => $slots, 'fri' => []],
        ] + $this->menuPayload();
        $saved = $this->patchJson($path, $publish)->assertOk()->json('data');

        $retry = $publish;
        $retry['schedule'] = ['fri' => [], 'mon' => [array_reverse($slots[0]), $slots[1]]];
        $this->patchJson($path, $retry)->assertOk()->assertJsonPath('data.revision', $saved['revision'])
            ->assertJsonPath('data.menuNote', 'Welcome')->assertJsonPath('data.menuNoteAr', 'أهلاً وسهلاً');

        foreach ([
            ['serviceModes' => ['delivery', 'pickup']],
            ['schedule' => ['mon' => array_reverse($slots), 'fri' => []]],
            ['menuNoteAr' => 'تم التعديل'],
        ] as $change) {
            $this->patchJson($path, $change + $publish)->assertUnprocessable()->assertJsonValidationErrors('revision', 'error.fields');
        }
    }

    public function test_legacy_revision_allows_an_edit_only_while_the_saved_menu_is_current(): void
    {
        [, $token] = $this->merchant();
        $path = '/api/v1/store/online-menu';
        $saved = $this->withToken($token)->patchJson($path, $this->menuPayload())->assertOk()->json('data');
        unset($saved['revision'], $saved['available']);
        $legacy = hash('sha256', json_encode($saved, JSON_THROW_ON_ERROR));
        $edit = ['revision' => $legacy, 'orderingNoteAr' => 'اتصل عند الوصول'] + $this->menuPayload();
        $this->patchJson($path, $edit)->assertOk()->assertJsonPath('data.orderingNoteAr', $edit['orderingNoteAr']);
        $this->patchJson($path, ['enabled' => false] + $edit)->assertUnprocessable()->assertJsonValidationErrors('revision', 'error.fields');
    }

    public function test_cashiers_cannot_read_or_edit_owner_menu_drafts(): void
    {
        [$store, $token] = $this->merchant();
        $this->withToken($token)->patchJson('/api/v1/store/online-menu', ['enabled' => false] + $this->menuPayload())->assertOk();
        $staff = User::create(['tenant_id' => $store->tenant_id, 'name' => 'Employee', 'username' => 'employee', 'password' => 'example-test-357', 'active' => true]);
        $staff->stores()->attach($store->id, ['role' => 'cashier']);
        $auth = $this->postJson('/api/v1/auth/login', ['companyCode' => 'menu-shop', 'username' => 'employee', 'password' => 'example-test-357'])->assertOk();
        Auth::forgetGuards();
        $this->withToken($auth->json('data.token'))->getJson('/api/v1/store/online-menu')->assertForbidden();
        $this->patchJson('/api/v1/store/online-menu', $this->menuPayload())->assertForbidden();
    }

    private function menuPayload(): array
    {
        $schedule = collect(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])->mapWithKeys(fn ($day) => [$day => [['open' => '09:00', 'close' => '22:00']]])->all();

        return ['slug' => 'test-store', 'enabled' => true, 'whatsappNumber' => '970599123456', 'defaultLocale' => 'ar', 'timezone' => 'Asia/Hebron', 'serviceModes' => ['pickup'], 'appearance' => ['primary' => '#14532d', 'accent' => '#f59e0b', 'background' => '#fff7ed', 'surface' => '#ffffff', 'text' => '#1c1917'], 'schedule' => $schedule, 'availabilityOverride' => 'open'];
    }

    private function merchant(): array
    {
        app(PlatformBillingService::class)->ensurePlans();
        $tenant = Tenant::create(['company_code' => 'menu-shop', 'name' => 'Shop', 'owner_name' => 'Owner', 'owner_email' => 'owner@menu.test', 'plan' => 'trial', 'status' => 'active']);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => 'Store', 'currency' => 'ILS']);
        $user = User::create(['tenant_id' => $tenant->id, 'name' => 'Owner', 'username' => 'owner', 'password' => 'password123', 'active' => true]);
        $user->stores()->attach($store->id, ['role' => 'owner']);
        $token = $this->postJson('/api/v1/auth/login', ['companyCode' => 'menu-shop', 'username' => 'owner', 'password' => 'password123'])->assertOk()->json('data.token');

        return [$store, $token];
    }
}
