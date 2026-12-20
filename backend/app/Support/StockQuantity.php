<?php

namespace App\Support;

use Illuminate\Validation\ValidationException;

final class StockQuantity
{
    public const SIGNED = 'regex:/^-?\d{1,9}(?:\.\d{1,3})?$/D';

    public static function units(int|float|string $quantity): int
    {
        return (int) round((float) $quantity * 1000);
    }

    public static function fits(string $unit, int $thousandths): bool
    {
        return abs($thousandths) <= 999_999_999_999 && (in_array($unit, ['kg', 'liter'], true) || $thousandths % 1000 === 0);
    }

    public static function check(string $field, string $unit, int $thousandths): void
    {
        if (! self::fits($unit, $thousandths)) {
            throw ValidationException::withMessages([$field => ['Use a valid quantity for the product unit.']]);
        }
    }
}
