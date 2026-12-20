<?php

namespace App\Support;

final class Money
{
    public const MAX_CENTS = 999_999_999_999;

    public const AMOUNT = 'regex:/^\d{1,10}(?:\.\d{1,2})?$/D';

    public const SIGNED = 'regex:/^-?\d{1,10}(?:\.\d{1,2})?$/D';

    public const QUANTITY = 'regex:/^\d{1,9}(?:\.\d{1,3})?$/D';

    /** Half-up a × b / d without converting a large product to a float. */
    public static function prorate(int $a, int $b, int $d): int
    {
        if ($a < 0 || $b < 0 || $d <= 0 || max($a, $b, $d) > self::MAX_CENTS) {
            throw new \InvalidArgumentException('Invalid allocation bounds.');
        }
        if ($b === 0 || $a <= intdiv(PHP_INT_MAX, $b)) {
            $value = $a * $b;

            return intdiv($value, $d) + (int) (($value % $d) * 2 >= $d);
        }

        // Long division keeps the intermediate remainder smaller than d.
        $whole = $residual = 0;
        foreach (str_split((string) $b) as $digit) {
            $next = $residual * 10 + $a * (int) $digit;
            $whole = $whole * 10 + intdiv($next, $d);
            $residual = $next % $d;
        }

        return $whole + (int) ($residual * 2 >= $d);
    }

    public static function cents(int|float|string $amount): int
    {
        return (int) round((float) $amount * 100, 0, PHP_ROUND_HALF_UP);
    }

    public static function decimal(int $cents): float
    {
        return round($cents / 100, 2);
    }
}
