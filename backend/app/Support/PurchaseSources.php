<?php

namespace App\Support;

use App\Models\PurchaseOrder;
use App\Models\PurchaseReceiptItem;
use Illuminate\Validation\ValidationException;

final class PurchaseSources
{
    private array $sources = [];

    private array $returned = [];

    private array $ambiguous = [];

    public function __construct(PurchaseOrder $order)
    {
        $order->loadMissing(['receipts.items', 'receipts.bill', 'returns.items']);
        foreach ($order->receipts as $receipt) {
            $total = 0;
            foreach ($receipt->items as $item) {
                if ($item->accepted_quantity > 0) {
                    $this->sources[$item->purchase_order_item_id][$item->id] = $item;
                    $total += PurchaseAmounts::net($item);
                }
            }
            // Earlier versions rounded the invoice as a whole. Don't spend an inferred cent.
            if ($receipt->bill && $total !== Money::cents($receipt->bill->total_amount)) {
                foreach ($receipt->items as $item) {
                    $this->ambiguous[$item->id] = true;
                }
            }
        }
        foreach ($order->returns as $return) {
            foreach ($return->items as $item) {
                $sources = $this->sources[$item->purchase_order_item_id] ?? [];
                $id = $item->purchase_receipt_item_id;
                if (! $id && count($sources) === 1) {
                    $id = array_key_first($sources);
                }
                if (! isset($sources[$id])) {
                    foreach ($sources as $line) {
                        $this->ambiguous[$line->id] = true;
                    }

                    continue;
                }
                $this->returned[$id] = ($this->returned[$id] ?? 0) + StockQuantity::units($item->quantity);
            }
        }
    }

    public function remaining(PurchaseReceiptItem $item): ?int
    {
        $remaining = StockQuantity::units($item->accepted_quantity) - ($this->returned[$item->id] ?? 0);

        return isset($this->ambiguous[$item->id]) || $remaining < 0 ? null : $remaining;
    }

    /** Price just the next portion of this receipt line, including any cumulative rounding penny. */
    public function quote(string $itemId, ?string $receiptItemId, int $quantity): array
    {
        $sources = $this->sources[$itemId] ?? [];
        $source = $receiptItemId ? ($sources[$receiptItemId] ?? null) : (count($sources) === 1 ? reset($sources) : null);
        if (! $source || ($this->remaining($source) ?? 0) < $quantity) {
            throw ValidationException::withMessages(['items' => ['Choose an original receipt line with enough units left to return.']]);
        }
        $net = PurchaseAmounts::net($source);
        $accepted = StockQuantity::units($source->accepted_quantity);
        $prior = $this->returned[$source->id] ?? 0;
        $amount = Money::prorate($net, $prior + $quantity, $accepted) - Money::prorate($net, $prior, $accepted);

        return [$source, $amount];
    }
}
