<?php

namespace App\Support;

use App\Models\InventoryTransfer;
use App\Models\InventoryTransferItem;

final class TransferBalance
{
    private array $totals = [];

    public function __construct(InventoryTransfer $transfer)
    {
        foreach ($transfer->resolutions as $event) {
            $id = $event->inventory_transfer_item_id;
            $units = StockQuantity::units($event->quantity);
            $this->totals[$id][$event->action] = ($this->totals[$id][$event->action] ?? 0) + $units;
            if ($event->from_rejected) {
                $this->totals[$id]['rejected'] = ($this->totals[$id]['rejected'] ?? 0) - $units;
            }
        }
    }

    /** A rejection is still in transit until the sender records its actual outcome. */
    public function line(InventoryTransferItem $item): array
    {
        $totals = ($this->totals[$item->id] ?? []) + ['rejected' => 0, 'returned' => 0, 'damaged' => 0, 'missing' => 0];
        $transit = StockQuantity::units($item->sent_quantity) - StockQuantity::units($item->received_quantity)
            - $totals['returned'] - $totals['damaged'] - $totals['missing'];

        return $totals + ['inTransit' => $transit, 'receivable' => $transit - $totals['rejected']];
    }

    public static function advance(InventoryTransfer $transfer): void
    {
        $transfer->load(['resolutions' => fn ($query) => $query->lockForUpdate()]);
        $balance = new self($transfer);
        $finished = $transfer->items->every(fn ($item) => $balance->line($item)['inTransit'] === 0);
        $transfer->update([
            'status' => $finished ? ($transfer->resolutions->isEmpty() ? 'received' : 'resolved') : 'partially_received',
            'revision' => $transfer->revision + 1, 'received_at' => $finished ? now() : null,
        ]);
    }
}
