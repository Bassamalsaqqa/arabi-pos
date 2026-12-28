<?php

namespace App\Support;

use App\Models\PurchaseReceiptItem;
use Illuminate\Validation\ValidationException;

final class PurchaseAmounts
{
    public static function checkSupplierCost(bool $reviewRequired, bool $entered): void
    {
        if ($reviewRequired && ! $entered) {
            throw ValidationException::withMessages(['supplierCost' => ['Enter the supplier unit cost before discount.']]);
        }
    }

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
}
