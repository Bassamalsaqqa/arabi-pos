<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Product;
use App\Models\StoreOnlineMenu;
use App\Support\OnlineMenuPayload;
use App\Support\PlanEntitlements;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class PublicMenuController extends Controller
{
    public function show(Request $request, string $slug): JsonResponse
    {
        $payload = $this->catalog($this->published($slug));
        $response = response()->json(['data' => $payload])
            ->setEtag(hash('sha256', json_encode($payload, JSON_THROW_ON_ERROR)))
            ->header('Cache-Control', 'public, no-cache');
        $response->isNotModified($request);

        return $response;
    }

    /** A fresh, read-only check before composing a request. Never reserve or post stock. */
    public function check(Request $request, string $slug): JsonResponse
    {
        $menu = $this->published($slug);
        $data = $request->validate([
            'lines' => ['required', 'array', 'list', 'min:1', 'max:30'],
            'lines.*' => ['array:key,quantity'],
            'lines.*.key' => ['required', 'string', 'ulid'],
            'lines.*.quantity' => ['required', 'integer', 'min:1', 'max:99'],
        ]);
        $quantities = [];
        foreach ($data['lines'] as $line) {
            $key = $line['key'];
            $quantities[$key] = ($quantities[$key] ?? 0) + $line['quantity'];
        }

        return response()->json(['data' => $this->catalog($menu, $quantities)])->header('Cache-Control', 'no-store');
    }

    private function published(string $slug): StoreOnlineMenu
    {
        $menu = StoreOnlineMenu::query()->where('slug', $slug)->where('enabled', true)
            ->whereHas('store.tenant', fn ($tenant) => $tenant->whereIn('status', ['active', 'trial']))
            ->with('store.tenant')->firstOrFail();
        abort_unless(PlanEntitlements::onlineMenu($menu->store->tenant), 404);

        return $menu;
    }

    private function catalog(StoreOnlineMenu $menu, array $quantities = []): array
    {
        $store = $menu->store;
        $categories = $store->categories()->where('active', true)->where('menu_visible', true)
            ->orderBy('menu_sort_order')->orderBy('sort_order')->orderBy('id')->get(['id', 'name', 'name_ar', 'color']);
        $products = $store->products()->where('active', true)->where('menu_visible', true)->where('sold_out', false)
            ->where(fn ($query) => $query->where('track_stock', false)->orWhere('stock_qty', '>=', 1))
            ->whereIn('category_id', $categories->modelKeys())
            ->when($quantities, fn ($query) => $query->whereKey(array_keys($quantities)))
            ->with(['modifierGroups' => fn ($query) => $query->where('modifier_groups.store_id', $store->id)
                ->with('options')->orderBy('modifier_groups.id')])
            ->orderBy('menu_sort_order')->orderBy('name')->orderBy('id')
            ->get(['id', 'category_id', 'name', 'name_ar', 'description', 'description_ar', 'price', 'image_url', 'unit', 'track_stock', 'stock_qty']);
        $byCategory = $products->groupBy('category_id');

        $payload = [
            'slug' => $menu->slug,
            'store' => ['name' => $store->name, 'nameAr' => $store->name_ar, 'currency' => $store->currency,
                'phone' => $store->phone, 'address' => $store->address, 'logoUrl' => $this->publicAssetUrl($store->logo_url),
                'theme' => OnlineMenuPayload::appearance($menu, $store->settings ?? [])],
            'defaultLocale' => $menu->default_locale, 'whatsappNumber' => $menu->whatsapp_number,
            'serviceModes' => $menu->service_modes ?? [], 'menuNote' => $menu->menu_note, 'menuNoteAr' => $menu->menu_note_ar,
            'orderingNote' => $menu->ordering_note, 'orderingNoteAr' => $menu->ordering_note_ar,
            'availability' => ['isOpen' => OnlineMenuPayload::isOpen($menu)],
            'categories' => $categories->filter(fn ($category) => $byCategory->has($category->id))
                ->map(fn ($category) => [
                    'key' => $category->id, 'name' => $category->name, 'nameAr' => $category->name_ar, 'color' => $category->color,
                    'products' => $byCategory[$category->id]->map(fn ($product) => $this->product($product))->values(),
                ])->values(),
        ];
        // A public training display is separate from private practice tenants, which cannot publish.
        $payload['simulation'] = $store->id === config('app.menu_showcase_store_id');
        if ($payload['simulation']) {
            $payload['store'] = [
                'name' => 'Al-Manara Branch', 'nameAr' => 'فرع المنارة',
                'currency' => $store->currency, 'theme' => $payload['store']['theme'],
            ];
            $payload['whatsappNumber'] = null;
            $payload['menuNote'] = 'Practice menu · No request will be sent';
            $payload['menuNoteAr'] = 'قائمة تجريبية · لن يُرسل طلب';
            $payload['orderingNote'] = $payload['orderingNoteAr'] = null;
        }

        if ($quantities) {
            $available = $products->filter(fn ($product) => isset($quantities[$product->id])
                && (! $product->track_stock || $product->stock_qty >= $quantities[$product->id]))->modelKeys();
            $payload['unavailable'] = array_values(array_diff(array_keys($quantities), $available));
        }

        return $payload;
    }

    private function product(Product $product): array
    {
        $thumbnail = match ($product->image_url) {
            '/showcase/falafel-sandwich.png' => '/showcase/falafel-sandwich.webp',
            '/showcase/musakhan-roll.png' => '/showcase/musakhan-roll.webp',
            default => null,
        };

        return [
            'key' => $product->id, 'categoryKey' => $product->category_id, 'name' => $product->name, 'nameAr' => $product->name_ar,
            'description' => $product->description, 'descriptionAr' => $product->description_ar,
            'price' => (float) $product->price, 'unit' => $product->unit, 'imageUrl' => $this->publicAssetUrl($product->image_url),
            ...($thumbnail ? ['thumbnailUrl' => $this->publicAssetUrl($thumbnail)] : []),
            'modifierGroups' => $product->modifierGroups->map(fn ($group) => [
                'key' => $group->id, 'name' => $group->name, 'nameAr' => $group->name_ar,
                'selectionType' => $group->selection_type, 'required' => $group->required,
                'minSelect' => $group->min_select, 'maxSelect' => $group->max_select,
                'options' => $group->options->map(fn ($option) => [
                    'key' => $option->id, 'name' => $option->name, 'nameAr' => $option->name_ar, 'priceDelta' => (float) $option->price_delta,
                ])->values(),
            ])->values(),
        ];
    }

    private function publicAssetUrl(?string $url): ?string
    {
        return $url && str_starts_with($url, '/') ? rtrim((string) config('app.url'), '/').$url : $url;
    }
}
