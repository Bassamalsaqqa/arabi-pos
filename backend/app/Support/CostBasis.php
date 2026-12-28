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

    public function columns(): array
    {
        return ['cost_basis_cents' => $this->cents, 'cost_basis_units' => $this->units];
    }
}
