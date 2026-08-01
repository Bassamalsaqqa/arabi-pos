<?php

namespace App\Support;

use App\Models\StoreOnlineMenu;
use Carbon\CarbonImmutable;

class OnlineMenuPayload
{
    public static function configuration(StoreOnlineMenu $menu): array
    {
        return [
            'slug' => $menu->slug, 'enabled' => $menu->enabled,
            'whatsappNumber' => $menu->whatsapp_number, 'defaultLocale' => $menu->default_locale,
            'timezone' => $menu->timezone, 'serviceModes' => $menu->service_modes ?? [],
            'menuNote' => $menu->menu_note, 'menuNoteAr' => $menu->menu_note_ar,
            'orderingNote' => $menu->ordering_note, 'orderingNoteAr' => $menu->ordering_note_ar,
            'schedule' => $menu->schedule ?? [], 'availabilityOverride' => $menu->availability_override,
            'publishedAt' => $menu->published_at?->toISOString(),
            'publicUrl' => $menu->slug ? rtrim((string) config('app.menu_url', 'https://menu.palsync.net'), '/').'/'.$menu->slug : '',
        ];
    }

    public static function isOpen(StoreOnlineMenu $menu, ?CarbonImmutable $at = null): bool
    {
        if ($menu->availability_override === 'open') return true;
        if ($menu->availability_override === 'closed') return false;

        $now = ($at ?? CarbonImmutable::now($menu->timezone))->setTimezone($menu->timezone);
        $key = strtolower($now->format('D'));
        $minutes = ((int) $now->format('H')) * 60 + (int) $now->format('i');
        foreach (($menu->schedule ?? [])[$key] ?? [] as $interval) {
            if (! is_array($interval) || ! isset($interval['open'], $interval['close'])) continue;
            $start = self::minutes((string) $interval['open']);
            $end = self::minutes((string) $interval['close']);
            if ($start !== null && $end !== null && $minutes >= $start && $minutes < $end) return true;
        }
        return false;
    }

    private static function minutes(string $time): ?int
    {
        if (! preg_match('/^(\d{2}):(\d{2})$/', $time, $match)) return null;
        $hour = (int) $match[1]; $minute = (int) $match[2];
        return $hour < 24 && $minute < 60 ? $hour * 60 + $minute : null;
    }
}
