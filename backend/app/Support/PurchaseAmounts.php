<?php

namespace App\Support;

use App\Models\PurchaseReceiptItem;
use Illuminate\Validation\ValidationException;

final class PurchaseAmounts
{
    public static function gross(int $unitCost, int $quantity): int
    {
        if ($quantity > 0 && $unitCost > intdiv(Money::MAX_CENTS * 1000 + 499, $quantity)) {
            throw ValidationException::withMessages(['items' => ['The value of this line is too large.']]);
        }

        return Money::prorate($unitCost, $quantity, 1000);
    }

    public static function bounded(int $amount): int
    {
        if ($amount < 0 || $amount > Money::MAX_CENTS) {
            throw ValidationException::withMessages(['items' => ['Check the total and the discount.']]);
        }

        return $amount;
    }

    public static function net(PurchaseReceiptItem $item): int
    {
        return $item->net_amount === null
            ? self::gross(Money::cents($item->unit_cost), StockQuantity::units($item->accepted_quantity))
            : Money::cents($item->net_amount);
    }

    /** Value inventory at the last net purchase price. Preserve the actual unit price on undiscounted fractional receipts. */
    public static function unitCost(PurchaseReceiptItem $item): float
    {
        $cost = Money::cents($item->unit_cost);
        $discount = Money::cents($item->discount_amount);
        if ($discount === 0) {
            return Money::decimal($cost);
        }
        $net = self::net($item);

        return Money::decimal(Money::prorate($cost, $net, $net + $discount));
    }
}
