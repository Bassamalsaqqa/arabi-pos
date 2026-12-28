<?php

namespace App\Support;

use App\Models\InventoryTransferItem;
use App\Models\OrderItem;
use App\Models\Product;
use App\Models\PurchaseReceiptItem;

/** Retain net cents per thousandths of a unit only when the legacy unit price loses precision. */
final readonly class CostBasis
{
    private function __construct(public ?float $cost, private ?int $cents = null, private ?int $units = null) {}

    public static function receipt(PurchaseReceiptItem $line): self
    {
        // An undiscounted fractional delivery keeps its quoted price, even if the line rounded.
        if (! $line->discount_amount) {
            return new self($line->unit_cost);
        }
        $net = PurchaseAmounts::net($line);
        $units = StockQuantity::units($line->accepted_quantity);
        $cost = Money::decimal(Money::prorate($net, 1000, $units));

        return ($net * 1000) % $units === 0 ? new self($cost) : new self($cost, $net, $units);
    }

    public static function snapshot(Product|OrderItem|InventoryTransferItem $source): self
    {
        $cost = $source instanceof Product ? $source->cost : $source->unit_cost_snapshot;

        return new self($cost, $source->cost_basis_cents, $source->cost_basis_units);
    }

    public function matchesPreview(mixed $expected): bool
    {
        if ($this->units === null) {
            return $expected === ($this->cost === null ? null : Money::cents($this->cost));
        }

        return is_array($expected) && count($expected) === 2
            && ($expected['amountCents'] ?? null) === $this->cents
            && ($expected['quantityUnits'] ?? null) === $this->units;
    }

    public function adjustedCents(int $basisPoints): int
    {
        $factor = 10000 + $basisPoints;
        if ($this->units === null) {
            return Money::prorate(Money::cents($this->cost), $factor, 10000);
        }

        // Cancel 1000 quantity units against the percentage divisor before multiplying.
        // At most 999999999999 cents × 1010000 plus half the divisor fits a signed 64-bit integer.
        return intdiv($this->cents * $factor + 5 * $this->units, 10 * $this->units);
    }

    public function columns(): array
    {
        return ['cost_basis_cents' => $this->cents, 'cost_basis_units' => $this->units];
    }
}
