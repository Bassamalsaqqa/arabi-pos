<?php

namespace App\Support;

use App\Models\InventoryTransfer;
use App\Models\InventoryTransferItem;
use App\Models\Store;
use App\Models\User;
use Illuminate\Validation\ValidationException;

final class TransferStock
{
    public function __construct(private StockService $stock) {}

    public function receive(Store $destination, InventoryTransfer $transfer, User $user, array $data, string $key, string $hash): string
    {
        $this->lockContents($transfer);
        $balance = new TransferBalance($transfer);
        $costs = TransferCosts::forTransfers($destination, [$transfer]);
        $receipt = $transfer->receipts()->create([
            'destination_store_id' => $destination->id, 'received_by_user_id' => $user->id, 'idempotency_key' => $key, 'request_hash' => $hash,
            'note' => $data['note'] ?? null, 'received_at' => now(),
        ]);
        $items = $transfer->items->keyBy('id');
        $lookup = new TransferProducts($destination, $items->only(array_column($data['items'], 'itemId')));
        foreach ($data['items'] as $input) {
            $item = $items->get($input['itemId']);
            $quantity = self::quantity($item, $balance, $input);
            $product = $lookup->match($item);
            if (! $product || $product->id !== $item->destination_product_id) {
                TransferProducts::unmatched();
            }
            $receipt->items()->create([
                'inventory_transfer_item_id' => $item->id, 'destination_product_id' => $product->id, 'quantity' => $quantity / 1000,
            ]);
            $item->update(['received_quantity' => (StockQuantity::units($item->received_quantity) + $quantity) / 1000]);
            $this->stock->adjust($product, $quantity / 1000, 'transfer_in', $transfer->transfer_number, $user,
                'inventory_transfer_receipt', $receipt->id, unitCostSnapshot: $costs[$item->id] === null ? null : CostBasis::snapshot($item));
        }
        TransferBalance::advance($transfer);

        return $receipt->id;
    }

    public function resolve(Store $store, InventoryTransfer $transfer, User $user, array $data): string
    {
        $action = $data['action'];
        $outbound = $transfer->source_store_id === $store->id;
        $rejected = (bool) ($data['fromRejected'] ?? false);
        if ($outbound) {
            abort_if($action === 'rejected', 403);
        } else {
            abort_unless(in_array($action, ['rejected', 'damaged'], true) && ! $rejected, 403);
        }
        $this->lockContents($transfer);
        $item = $transfer->items->firstWhere('id', $data['itemId']);
        $quantity = self::quantity($item, new TransferBalance($transfer), $data, $rejected);
        $event = $transfer->resolutions()->create([
            'store_id' => $store->id, 'inventory_transfer_item_id' => $item->id, 'created_by_user_id' => $user->id,
            'quantity' => $quantity / 1000, 'action' => $action, 'from_rejected' => $rejected, 'reason' => $data['reason'],
        ]);
        if ($action === 'returned') {
            $product = $store->products()->whereKey($item->source_product_id)->lockForUpdate()->firstOrFail();
            if ($product->unit !== $item->unit) {
                TransferProducts::unmatched();
            }
            $costs = TransferCosts::forTransfers($store, [$transfer]);
            $this->stock->adjust($product, $quantity / 1000, 'transfer_return', $data['reason'], $user,
                'inventory_transfer_resolution', $event->id, unitCostSnapshot: $costs[$item->id] === null ? null : CostBasis::snapshot($item));
        }
        TransferBalance::advance($transfer);

        return $event->id;
    }

    private function lockContents(InventoryTransfer $transfer): void
    {
        // The other branch may have committed a resolution since our transaction began.
        $transfer->load([
            'items' => fn ($query) => $query->lockForUpdate(),
            'resolutions' => fn ($query) => $query->lockForUpdate(),
        ]);
    }

    private static function quantity(?InventoryTransferItem $item, TransferBalance $balance, array $data, bool $fromRejected = false): int
    {
        $units = StockQuantity::units($data['quantity']);
        if (! $item || $units > $balance->line($item)[$fromRejected ? 'rejected' : 'receivable']) {
            throw ValidationException::withMessages(['quantity' => ['Check the quantity still in transit.']]);
        }
        StockQuantity::check('quantity', $item->unit, $units);

        return $units;
    }
}
