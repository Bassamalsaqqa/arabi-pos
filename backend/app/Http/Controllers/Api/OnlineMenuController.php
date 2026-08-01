<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Store;
use App\Models\StoreOnlineMenu;
use App\Support\OnlineMenuPayload;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class OnlineMenuController extends Controller
{
    private const RESERVED = ['api', 'admin', 'login', 'pos', 'www', 'menu', 'assets', 'health'];

    public function show(Store $store): JsonResponse
    {
        $menu = $store->onlineMenu ?? new StoreOnlineMenu([
            'slug' => '', 'enabled' => false, 'default_locale' => 'ar', 'timezone' => 'Asia/Hebron',
            'service_modes' => ['pickup'], 'schedule' => self::defaultSchedule(),
            'availability_override' => 'schedule',
        ]);
        return response()->json(['data' => OnlineMenuPayload::configuration($menu)]);
    }

    public function update(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('settings.manage'), 403);
        $menu = $store->onlineMenu;
        $data = $request->validate([
            'slug' => ['required', 'string', 'min:3', 'max:60', 'regex:/^[a-z0-9]+(?:-[a-z0-9]+)*$/', Rule::notIn(self::RESERVED), Rule::unique('store_online_menus', 'slug')->ignore($menu?->id)],
            'enabled' => ['required', 'boolean'], 'whatsappNumber' => ['nullable', 'regex:/^[1-9][0-9]{7,14}$/'],
            'defaultLocale' => ['required', Rule::in(['ar', 'en'])], 'timezone' => ['required', 'timezone'],
            'serviceModes' => ['array', 'max:3'], 'serviceModes.*' => [Rule::in(['pickup', 'delivery', 'dine_in'])],
            'menuNote' => ['nullable', 'string', 'max:500'], 'menuNoteAr' => ['nullable', 'string', 'max:500'],
            'orderingNote' => ['nullable', 'string', 'max:500'], 'orderingNoteAr' => ['nullable', 'string', 'max:500'],
            'schedule' => ['array'], 'availabilityOverride' => ['required', Rule::in(['schedule', 'open', 'closed'])],
        ]);
        if ($menu?->published_at && $menu->slug !== $data['slug']) {
            throw ValidationException::withMessages(['slug' => ['A published menu slug cannot be changed.']]);
        }
        if ($data['enabled'] && empty($data['whatsappNumber'])) {
            throw ValidationException::withMessages(['whatsappNumber' => ['A WhatsApp number is required before publishing.']]);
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
        }
        $map = ['whatsappNumber' => 'whatsapp_number', 'defaultLocale' => 'default_locale', 'serviceModes' => 'service_modes',
            'menuNote' => 'menu_note', 'menuNoteAr' => 'menu_note_ar', 'orderingNote' => 'ordering_note',
            'orderingNoteAr' => 'ordering_note_ar', 'availabilityOverride' => 'availability_override'];
        $attributes = [];
        foreach ($data as $key => $value) $attributes[$map[$key] ?? $key] = $value;
        if ($data['enabled'] && ! $menu?->published_at) $attributes['published_at'] = now();

        $menu = StoreOnlineMenu::query()->updateOrCreate(['store_id' => $store->id], $attributes);
        return response()->json(['data' => OnlineMenuPayload::configuration($menu)]);
    }

    private static function defaultSchedule(): array
    {
        return collect(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])
            ->mapWithKeys(fn ($day) => [$day => [['open' => '09:00', 'close' => '22:00']]])->all();
    }
}
