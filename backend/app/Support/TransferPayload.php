<?php

namespace App\Support;

use App\Models\InventoryTransfer;
use App\Models\Store;

final class TransferPayload
{
    public const RELATIONS = ['sourceStore', 'destinationStore', 'items', 'receipts.items', 'resolutions'];

    public static function summary(InventoryTransfer $transfer, Store $selectedStore): array
    {
        return [
            'id' => $transfer->id,
            'transferNumber' => $transfer->transfer_number,
            'sourceStoreId' => $transfer->source_store_id,
            'sourceStoreName' => $transfer->sourceStore->name,
            'destinationStoreId' => $transfer->destination_store_id,
            'destinationStoreName' => $transfer->destinationStore->name,
            'direction' => $transfer->source_store_id === $selectedStore->id ? 'outbound' : 'inbound',
            'status' => $transfer->status,
            'note' => $transfer->note,
            'createdAt' => $transfer->created_at->toISOString(),
            'sentAt' => $transfer->sent_at?->toISOString(),
            'receivedAt' => $transfer->received_at?->toISOString(),
            'cancelledAt' => $transfer->cancelled_at?->toISOString(),
            'revision' => $transfer->revision,
            'sourceStoreNameAr' => $transfer->sourceStore->name_ar, 'destinationStoreNameAr' => $transfer->destinationStore->name_ar,
        ];
    }

    public static function detail(InventoryTransfer $transfer, Store $selectedStore, ?array $costs = null): array
    {
        $transfer->loadMissing(self::RELATIONS);
        $costs ??= TransferCosts::forTransfers($selectedStore, [$transfer]);
        $balance = new TransferBalance($transfer);

        return self::summary($transfer, $selectedStore) + [
            'resolutions' => $transfer->resolutions->map(fn ($event) => [
                'id' => $event->id, 'itemId' => $event->inventory_transfer_item_id, 'storeId' => $event->store_id,
                'action' => $event->action, 'quantity' => $event->quantity, 'fromRejected' => $event->from_rejected,
                'reason' => $event->reason, 'createdAt' => $event->created_at->toISOString(),
            ])->values(),
            'items' => $transfer->items->map(fn ($item) => [
                'id' => $item->id,
                'sourceProductId' => $item->source_product_id,
                'destinationProductId' => $item->destination_product_id,
                'productName' => $item->product_name, 'productNameAr' => $item->product_name_ar,
                'sku' => $item->sku,
                'barcode' => $item->barcode,
                'unit' => $item->unit,
                'unitCostSnapshot' => $costs[$item->id],
                ...($item->cost_basis_units ? ['costRounded' => true] : []),
                'requestedQuantity' => $item->requested_quantity,
                'sentQuantity' => $item->sent_quantity,
                'receivedQuantity' => $item->received_quantity,
                'destinationMatched' => $item->destination_product_id !== null,
            ] + collect($balance->line($item))->mapWithKeys(fn ($units, $key) => [$key.'Quantity' => $units / 1000])->all())->values(),
            'receipts' => $transfer->receipts->map(fn ($receipt) => [
                'id' => $receipt->id,
                'receivedAt' => $receipt->received_at->toISOString(),
                'note' => $receipt->note,
                'items' => $receipt->items->map(fn ($item) => [
                    'itemId' => $item->inventory_transfer_item_id,
                    'destinationProductId' => $item->destination_product_id,
                    'quantity' => $item->quantity,
                ])->values(),
            ])->values(),
        ];
    }
}
