<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\StoreOnlineMenu;
use App\Support\OnlineMenuPayload;
use App\Support\PlanEntitlements;
use Illuminate\Http\JsonResponse;

class PublicMenuController extends Controller
{
    public function show(string $slug): JsonResponse
    {
        $menu = StoreOnlineMenu::query()->where('slug', $slug)->where('enabled', true)
            ->whereHas('store', fn ($query) => $query->whereHas('tenant', fn ($tenant) => $tenant->whereIn('status', ['active', 'trial'])))
            ->with(['store.tenant'])->firstOrFail();
        $store = $menu->store;
        abort_unless(PlanEntitlements::onlineMenu($store->tenant), 404);
        $categories = $store->categories()->where('active', true)->where('menu_visible', true)
            ->orderBy('menu_sort_order')->orderBy('sort_order')->get();
        $categoryIds = $categories->pluck('id');
        $products = $store->products()->where('active', true)->where('menu_visible', true)->where('sold_out', false)
            ->whereIn('category_id', $categoryIds)->with('modifierGroups.options')
            ->orderBy('menu_sort_order')->orderBy('name')->get();
        $settings = $store->settings ?? [];
        $menuAppearance = OnlineMenuPayload::appearance($menu, $settings);

        $payload = [
            'slug' => $menu->slug,
            'store' => ['name' => $store->name, 'nameAr' => $store->name_ar, 'currency' => $store->currency,
                'phone' => $store->phone, 'address' => $store->address, 'logoUrl' => $store->logo_url,
                'theme' => $menuAppearance],
            'defaultLocale' => $menu->default_locale, 'whatsappNumber' => $menu->whatsapp_number,
            'serviceModes' => $menu->service_modes ?? [], 'menuNote' => $menu->menu_note, 'menuNoteAr' => $menu->menu_note_ar,
            'orderingNote' => $menu->ordering_note, 'orderingNoteAr' => $menu->ordering_note_ar,
            'availability' => ['isOpen' => OnlineMenuPayload::isOpen($menu)],
            'categories' => $categories->map(function ($category) use ($products) {
                return ['key' => $category->id, 'name' => $category->name, 'nameAr' => $category->name_ar,
                    'color' => $category->color, 'products' => $products->where('category_id', $category->id)->map(fn ($product) => ['key' => $product->id, 'categoryKey' => $product->category_id,
                        'name' => $product->name, 'nameAr' => $product->name_ar, 'description' => $product->description,
                        'descriptionAr' => $product->description_ar, 'price' => (float) $product->price, 'imageUrl' => $this->publicAssetUrl($product->image_url),
                        'modifierGroups' => $product->modifierGroups->map(fn ($group) => ['key' => $group->id, 'name' => $group->name,
                            'nameAr' => $group->name_ar, 'selectionType' => $group->selection_type, 'required' => $group->required,
                            'minSelect' => $group->min_select, 'maxSelect' => $group->max_select,
                            'options' => $group->options->map(fn ($option) => ['key' => $option->id, 'name' => $option->name,
                                'nameAr' => $option->name_ar, 'priceDelta' => (float) $option->price_delta])->values()])->values()])->values()];
            })->values(),
        ];
        $etag = '"'.hash('sha256', json_encode($payload)).'"';
        if (request()->header('If-None-Match') === $etag) {
            return response()->json(null, 304)->header('ETag', $etag);
        }

        return response()->json(['data' => $payload])->header('ETag', $etag)->header('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
    }

    private function publicAssetUrl(?string $url): ?string
    {
        return $url && str_starts_with($url, '/') ? rtrim((string) config('app.url'), '/').$url : $url;
    }
}
