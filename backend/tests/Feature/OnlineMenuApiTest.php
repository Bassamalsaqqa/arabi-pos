<?php

namespace Tests\Feature;

use App\Models\Category;
use App\Models\Product;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use App\Support\PlatformBillingService;
use Illuminate\Foundation\Testing\RefreshDatabase;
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
