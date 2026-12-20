<?php

namespace App\Support;

use Carbon\CarbonImmutable;
use DateTimeInterface;

/** Contracts use calendar dates in the platform timezone, independently of branch preferences. */
final class BillingCalendar
{
    public static function today(): CarbonImmutable
    {
        return CarbonImmutable::today(StoreTime::DEFAULT_TIMEZONE);
    }

    public static function day(string $date): CarbonImmutable
    {
        return CarbonImmutable::createFromFormat('!Y-m-d', $date, StoreTime::DEFAULT_TIMEZONE);
    }

    public static function date(?DateTimeInterface $instant): ?string
    {
        return $instant ? CarbonImmutable::instance($instant)->setTimezone(StoreTime::DEFAULT_TIMEZONE)->toDateString() : null;
    }

    public static function next(CarbonImmutable $start, string $interval, ?string $anchor = null): CarbonImmutable
    {
        $day = $anchor ? self::day($anchor)->day : $start->day;
        // Clamp each anniversary separately so a short February never shifts a March renewal.
        if (min($day, $start->daysInMonth) !== $start->day) {
            $day = $start->day;
        }
        $next = $start->startOfMonth()->addMonths($interval === 'yearly' ? 12 : 1);

        return $next->day(min($day, $next->daysInMonth));
    }
}
