<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Store;
use App\Models\StoreOnlineMenu;
use App\Support\OnlineMenuPayload;
use App\Support\PlanEntitlements;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class OnlineMenuController extends Controller
{
    private const RESERVED = ['api', 'admin', 'login', 'pos', 'www', 'menu', 'assets', 'health'];

    public function show(Store $store): JsonResponse
    {
        $available = PlanEntitlements::onlineMenu($store->tenant);
        $menu = $store->onlineMenu ?? new StoreOnlineMenu([
            'slug' => '', 'enabled' => false, 'default_locale' => 'ar', 'timezone' => 'Asia/Hebron',
            'service_modes' => ['pickup'], 'schedule' => self::defaultSchedule(),
            'availability_override' => 'schedule',
        ]);
        $menu->setRelation('store', $store);

        return response()->json(['data' => [...OnlineMenuPayload::configuration($menu), 'available' => $available]]);
    }

    public function update(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('settings.manage'), 403);
        abort_unless(PlanEntitlements::onlineMenu($store->tenant), 403, 'The current plan does not include the online menu.');
        $menu = $store->onlineMenu;
        $data = $request->validate([
            'slug' => ['required', 'string', 'min:3', 'max:60', 'regex:/^[a-z0-9]+(?:-[a-z0-9]+)*$/', Rule::notIn(self::RESERVED), Rule::unique('store_online_menus', 'slug')->ignore($menu?->id)],
            'enabled' => ['required', 'boolean'], 'whatsappNumber' => ['nullable', 'regex:/^[1-9][0-9]{7,14}$/'],
            'defaultLocale' => ['required', Rule::in(['ar', 'en'])], 'timezone' => ['required', 'timezone'],
            'serviceModes' => ['array', 'max:3'], 'serviceModes.*' => [Rule::in(['pickup', 'delivery', 'dine_in'])],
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
        if ($menu?->published_at && $menu->slug !== $data['slug']) {
            throw ValidationException::withMessages(['slug' => ['A published menu slug cannot be changed.']]);
        }
        if ($data['enabled'] && empty($data['whatsappNumber'])) {
            throw ValidationException::withMessages(['whatsappNumber' => ['A WhatsApp number is required before publishing.']]);
        }
        if ($data['enabled'] && empty($data['serviceModes'])) {
            throw ValidationException::withMessages(['serviceModes' => ['Select at least one service mode before publishing.']]);
        }
        foreach ($data['schedule'] ?? [] as $day => $intervals) {
            if (! in_array($day, ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], true) || ! is_array($intervals) || count($intervals) > 4) {
                throw ValidationException::withMessages(['schedule' => ['The weekly schedule is invalid.']]);
            }
            foreach ($intervals as $interval) {
                if (! is_array($interval) || ! preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $interval['open'] ?? '') || ! preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $interval['close'] ?? '') || $interval['open'] >= $interval['close']) {
                    throw ValidationException::withMessages(['schedule' => ['Each schedule interval must have a valid opening time before its closing time.']]);
                }
            }
            $sorted = collect($intervals)->sortBy('open')->values();
            for ($index = 1; $index < $sorted->count(); $index++) {
                if ($sorted[$index]['open'] < $sorted[$index - 1]['close']) {
                    throw ValidationException::withMessages(['schedule' => ['Schedule intervals cannot overlap.']]);
                }
            }
        }
        $map = ['whatsappNumber' => 'whatsapp_number', 'defaultLocale' => 'default_locale', 'serviceModes' => 'service_modes',
            'menuNote' => 'menu_note', 'menuNoteAr' => 'menu_note_ar', 'orderingNote' => 'ordering_note',
            'orderingNoteAr' => 'ordering_note_ar', 'availabilityOverride' => 'availability_override'];
        $attributes = [];
        foreach ($data as $key => $value) {
            $attributes[$map[$key] ?? $key] = $value;
        }
        if ($data['enabled'] && ! $menu?->published_at) {
            $attributes['published_at'] = now();
        }

        $menu = StoreOnlineMenu::query()->updateOrCreate(['store_id' => $store->id], $attributes);

        return response()->json(['data' => [...OnlineMenuPayload::configuration($menu), 'available' => true]]);
    }

    private static function defaultSchedule(): array
    {
        return collect(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])
            ->mapWithKeys(fn ($day) => [$day => [['open' => '09:00', 'close' => '22:00']]])->all();
    }
}
