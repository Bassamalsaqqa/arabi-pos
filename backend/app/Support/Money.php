<?php

namespace App\Support;

final class Money
{
    public static function cents(int|float|string $amount): int
    {
        return (int) round((float) $amount * 100, 0, PHP_ROUND_HALF_UP);
    }

    public static function decimal(int $cents): float
    {
        return round($cents / 100, 2);
    }
}
