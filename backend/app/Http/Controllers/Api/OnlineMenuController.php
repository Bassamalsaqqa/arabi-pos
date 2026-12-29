<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Store;
use App\Models\StoreOnlineMenu;
use App\Support\MenuHours;
use App\Support\OnlineMenuPayload;
use App\Support\PlanEntitlements;
use App\Support\ProductCode;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class OnlineMenuController extends Controller
{
    private const RESERVED = ['api', 'admin', 'login', 'pos', 'www', 'menu', 'assets', 'health'];

    public function show(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('settings.manage'), 403);
        $available = PlanEntitlements::onlineMenu($store->tenant);
        $menu = $this->configuration($store);

        return response()->json(['data' => [...OnlineMenuPayload::configuration($menu), 'available' => $available]])->header('Cache-Control', 'private, no-store');
    }

    private function configuration(Store $store): StoreOnlineMenu
    {
        $menu = ($store->tenant->is_practice ? null : $store->onlineMenu) ?? new StoreOnlineMenu([
            'slug' => '', 'enabled' => false, 'default_locale' => 'ar', 'timezone' => 'Asia/Hebron',
            'service_modes' => ['pickup'], 'schedule' => self::defaultSchedule(),
            'availability_override' => 'schedule',
        ]);

        return $menu->setRelation('store', $store);
    }

    public function update(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('settings.manage'), 403);
        if (is_string($request->input('whatsappNumber'))) {
            $digits = preg_replace('/[\s()-]/', '', ProductCode::digits($request->input('whatsappNumber')));
            $request->merge(['whatsappNumber' => preg_replace('/^\+/', '', $digits)]);
        }
        try {
            return DB::transaction(fn () => $this->save($request, Store::whereKey($store->id)->lockForUpdate()->firstOrFail()), 3);
        } catch (UniqueConstraintViolationException) {
            throw ValidationException::withMessages(['slug' => ['Choose a different menu link.']]);
        }
    }

    private function save(Request $request, Store $store): JsonResponse
    {
        abort_unless(PlanEntitlements::onlineMenu($store->tenant), 403, 'The current plan does not include the online menu.');
        $menu = $this->configuration($store);
        $data = $request->validate([
            'revision' => ['sometimes', 'string', 'size:64'],
            'slug' => ['required', 'string', 'min:3', 'max:60', 'regex:/^[a-z0-9]+(?:-[a-z0-9]+)*$/', Rule::notIn(self::RESERVED), Rule::unique('store_online_menus', 'slug')->ignore($menu->id)],
            'enabled' => ['required', 'boolean'], 'whatsappNumber' => ['nullable', 'regex:/^[1-9][0-9]{7,14}$/'],
            'defaultLocale' => ['required', Rule::in(['ar', 'en'])], 'timezone' => ['required', 'timezone'],
            'serviceModes' => ['array', 'list', 'max:3'], 'serviceModes.*' => ['distinct', Rule::in(['pickup', 'delivery', 'dine_in'])],
            'menuNote' => ['nullable', 'string', 'max:500'], 'menuNoteAr' => ['nullable', 'string', 'max:500'],
            'orderingNote' => ['nullable', 'string', 'max:500'], 'orderingNoteAr' => ['nullable', 'string', 'max:500'],
            'appearance' => ['required', 'array:primary,accent,background,surface,text'],
            'appearance.primary' => ['required', 'regex:/^#[0-9A-Fa-f]{6}$/'],
            'appearance.accent' => ['required', 'regex:/^#[0-9A-Fa-f]{6}$/'],
            'appearance.background' => ['required', 'regex:/^#[0-9A-Fa-f]{6}$/'],
            'appearance.surface' => ['required', 'regex:/^#[0-9A-Fa-f]{6}$/'],
            'appearance.text' => ['required', 'regex:/^#[0-9A-Fa-f]{6}$/'],
            'schedule' => ['array'], 'availabilityOverride' => ['required', Rule::in(['schedule', 'open', 'closed'])],
        ]);
        if ($menu->published_at && $menu->slug !== $data['slug']) {
            throw ValidationException::withMessages(['slug' => ['A published menu slug cannot be changed.']]);
        }
        if ($data['enabled'] && empty($data['whatsappNumber'])) {
            throw ValidationException::withMessages(['whatsappNumber' => ['A WhatsApp number is required before publishing.']]);
        }
        if ($data['enabled'] && empty($data['serviceModes'])) {
            throw ValidationException::withMessages(['serviceModes' => ['Select at least one service mode before publishing.']]);
        }
        MenuHours::ranges($data['schedule'] ?? []);
        $revision = $data['revision'] ?? null;
        unset($data['revision']);
        $current = OnlineMenuPayload::configuration($menu);
        $map = ['whatsappNumber' => 'whatsapp_number', 'defaultLocale' => 'default_locale', 'serviceModes' => 'service_modes',
            'menuNote' => 'menu_note', 'menuNoteAr' => 'menu_note_ar', 'orderingNote' => 'ordering_note',
            'orderingNoteAr' => 'ordering_note_ar', 'availabilityOverride' => 'availability_override'];
        $attributes = [];
        foreach ($data as $key => $value) {
            $attributes[$map[$key] ?? $key] = $value;
        }
        if ($data['enabled'] && ! $menu->published_at) {
            $attributes['published_at'] = now();
        }

        $menu->fill($attributes);
        $menu->store_id = $store->id;
        if ($revision && ! OnlineMenuPayload::matchesRevision($current, $revision)) {
            $proposed = OnlineMenuPayload::configuration($menu);
            if (! hash_equals($current['revision'], $proposed['revision'])) {
                throw ValidationException::withMessages(['revision' => ['Reload the saved menu before editing.']]);
            }
        }
        $menu->save();

        return response()->json(['data' => [...OnlineMenuPayload::configuration($menu->refresh()), 'available' => true]]);
    }

    private static function defaultSchedule(): array
    {
        return collect(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])
            ->mapWithKeys(fn ($day) => [$day => [['open' => '09:00', 'close' => '22:00']]])->all();
    }
}
