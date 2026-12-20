<?php

namespace App\Support;

use App\Models\Store;
use Carbon\CarbonImmutable;
use DateTimeZone;
use Illuminate\Validation\ValidationException;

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

    public static function date(Store $store, mixed $value, string $field = 'date'): CarbonImmutable
    {
        try {
            $date = is_string($value) ? CarbonImmutable::createFromFormat('!Y-m-d', $value, self::timezone($store)) : null;
        } catch (\Throwable) {
            $date = null;
        }
        if (! $date || $date->format('Y-m-d') !== $value) {
            throw ValidationException::withMessages([$field => ['Date must use YYYY-MM-DD format.']]);
        }

        return $date;
    }

    /** Count calendar days independent of the elapsed hours at a DST transition. */
    public static function days(CarbonImmutable $from, CarbonImmutable $to): int
    {
        return (int) $from->shiftTimezone('UTC')->startOfDay()->diffInDays($to->shiftTimezone('UTC')->startOfDay(), false) + 1;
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
