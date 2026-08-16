<?php

namespace App\Support;

use App\Models\Store;
use Carbon\CarbonImmutable;
use DateTimeZone;

final class StoreTime
{
    public const DEFAULT_TIMEZONE = 'Asia/Hebron';

    public static function timezone(Store $store): string
    {
        $timezone = data_get(array_replace_recursive(
            StoreDefaults::settings($store),
            $store->settings ?? [],
        ), 'localization.timezone', self::DEFAULT_TIMEZONE);

        try {
            new DateTimeZone((string) $timezone);

            return (string) $timezone;
        } catch (\Throwable) {
            return self::DEFAULT_TIMEZONE;
        }
    }

    /** @return array{CarbonImmutable, CarbonImmutable} */
    public static function rangeBoundsUtc(Store $store, CarbonImmutable $from, CarbonImmutable $to): array
    {
        $timezone = self::timezone($store);

        return [
            $from->setTimezone($timezone)->startOfDay()->utc(),
            $to->setTimezone($timezone)->endOfDay()->utc(),
        ];
    }

    /** @return array{CarbonImmutable, CarbonImmutable} */
    public static function todayBoundsUtc(Store $store): array
    {
        $today = CarbonImmutable::now(self::timezone($store));

        return self::rangeBoundsUtc($store, $today, $today);
    }

    public static function today(Store $store): string
    {
        return CarbonImmutable::now(self::timezone($store))->toDateString();
    }
}
