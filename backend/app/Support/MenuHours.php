<?php

namespace App\Support;

use Carbon\CarbonImmutable;
use Illuminate\Validation\ValidationException;

final class MenuHours
{
    private const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

    private const WEEK = 7 * 1440;

    /** Half-open local wall-clock intervals, in minutes from Monday. */
    public static function ranges(array $schedule): array
    {
        $ranges = [];
        foreach ($schedule as $day => $slots) {
            $index = array_search($day, self::DAYS, true);
            if ($index === false || ! is_array($slots) || ! array_is_list($slots) || count($slots) > 4) {
                self::invalid();
            }
            foreach ($slots as $slot) {
                if (! is_array($slot) || count($slot) !== 2) {
                    self::invalid();
                }
                $start = 1440 * $index + self::minute($slot['open'] ?? null);
                $end = 1440 * $index + self::minute($slot['close'] ?? null);
                if ($start === $end) {
                    self::invalid();
                }
                if ($end < $start) {
                    $end += 1440;
                }
                if ($end > self::WEEK) {
                    $ranges[] = [0, $end - self::WEEK];
                    $end = self::WEEK;
                }
                $ranges[] = [$start, $end];
            }
        }
        sort($ranges);
        $last = 0;
        foreach ($ranges as [$start, $end]) {
            if ($start < $last) {
                self::invalid();
            }
            $last = $end;
        }

        return $ranges;
    }

    public static function includes(array $schedule, CarbonImmutable $local): bool
    {
        $now = ($local->dayOfWeekIso - 1) * 1440 + $local->hour * 60 + $local->minute;
        try {
            foreach (self::ranges($schedule) as [$start, $end]) {
                if ($start <= $now && $now < $end) {
                    return true;
                }
            }
        } catch (ValidationException) {
            // A malformed historical schedule may be corrected by the owner. Keep ordering closed.
            return false;
        }

        return false;
    }

    private static function minute(mixed $value): int
    {
        if (! is_string($value) || ! preg_match('/^([01]\d|2[0-3]):([0-5]\d)$/D', $value, $parts)) {
            self::invalid();
        }

        return (int) $parts[1] * 60 + (int) $parts[2];
    }

    private static function invalid(): never
    {
        throw ValidationException::withMessages(['schedule' => ['Use up to four non-overlapping intervals per day, including overnight hours.']]);
    }
}
