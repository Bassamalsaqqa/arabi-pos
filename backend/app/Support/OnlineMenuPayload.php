<?php

namespace App\Support;

use App\Models\StoreOnlineMenu;
use Carbon\CarbonImmutable;
use Illuminate\Support\Arr;

class OnlineMenuPayload
{
    public const DEFAULT_APPEARANCE = [
        'primary' => '#166534', 'accent' => '#f59e0b', 'background' => '#f4f6f2',
        'surface' => '#ffffff', 'text' => '#172019',
    ];

    public static function configuration(StoreOnlineMenu $menu): array
    {
        $data = [
            'slug' => $menu->slug, 'enabled' => $menu->enabled,
            'whatsappNumber' => $menu->whatsapp_number, 'defaultLocale' => $menu->default_locale,
            'timezone' => $menu->timezone, 'serviceModes' => $menu->service_modes ?? [],
            'menuNote' => $menu->menu_note, 'menuNoteAr' => $menu->menu_note_ar,
            'orderingNote' => $menu->ordering_note, 'orderingNoteAr' => $menu->ordering_note_ar,
            'appearance' => self::appearance($menu, $menu->store?->settings ?? []),
            'schedule' => $menu->schedule ?? [], 'availabilityOverride' => $menu->availability_override,
            'publishedAt' => $menu->published_at?->toISOString(),
            'publicUrl' => $menu->slug ? rtrim((string) config('app.menu_url', 'https://menu.palsync.net'), '/').'/'.$menu->slug : '',
        ];

        return $data + ['revision' => self::digest(self::sortObjectKeys($data))];
    }

    public static function matchesRevision(array $current, string $revision): bool
    {
        if (hash_equals($current['revision'], $revision)) {
            return true;
        }

        // Older clients received a digest in the saved configuration's original key order.
        return hash_equals(self::digest(Arr::except($current, 'revision')), $revision);
    }

    private static function digest(array $data): string
    {
        return hash('sha256', json_encode($data, JSON_THROW_ON_ERROR));
    }

    private static function sortObjectKeys(array $data): array
    {
        // JSON storage can reorder object keys. Service modes and time slots are ordered lists.
        if (! array_is_list($data)) {
            ksort($data);
        }

        return array_map(fn ($value) => is_array($value) ? self::sortObjectKeys($value) : $value, $data);
    }

    public static function appearance(StoreOnlineMenu $menu, array $storeSettings = []): array
    {
        $fallback = self::DEFAULT_APPEARANCE;
        $fallback['primary'] = self::hslToHex(Arr::get($storeSettings, 'appearance.primary')) ?? $fallback['primary'];
        $fallback['accent'] = self::hslToHex(Arr::get($storeSettings, 'appearance.accent')) ?? $fallback['accent'];

        return array_replace($fallback, $menu->appearance ?? []);
    }

    public static function isOpen(StoreOnlineMenu $menu, ?CarbonImmutable $at = null): bool
    {
        if ($menu->availability_override === 'open') {
            return true;
        }
        if ($menu->availability_override === 'closed') {
            return false;
        }

        $now = ($at ?? CarbonImmutable::now($menu->timezone))->setTimezone($menu->timezone);

        return MenuHours::includes($menu->schedule ?? [], $now);
    }

    private static function hslToHex(?string $value): ?string
    {
        if (! $value || ! preg_match('/^(\d{1,3})\s+(\d{1,3})%\s+(\d{1,3})%$/', trim($value), $match)) {
            return null;
        }
        [$h, $s, $l] = [(int) $match[1] / 360, (int) $match[2] / 100, (int) $match[3] / 100];
        $hue = function (float $p, float $q, float $t): float {
            if ($t < 0) {
                $t += 1;
            } if ($t > 1) {
                $t -= 1;
            }
            if ($t < 1 / 6) {
                return $p + ($q - $p) * 6 * $t;
            }
            if ($t < 1 / 2) {
                return $q;
            }
            if ($t < 2 / 3) {
                return $p + ($q - $p) * (2 / 3 - $t) * 6;
            }

            return $p;
        };
        if ($s === 0.0) {
            $r = $g = $b = $l;
        } else {
            $q = $l < .5 ? $l * (1 + $s) : $l + $s - $l * $s;
            $p = 2 * $l - $q;
            $r = $hue($p, $q, $h + 1 / 3);
            $g = $hue($p, $q, $h);
            $b = $hue($p, $q, $h - 1 / 3);
        }

        return sprintf('#%02x%02x%02x', round($r * 255), round($g * 255), round($b * 255));
    }
}
