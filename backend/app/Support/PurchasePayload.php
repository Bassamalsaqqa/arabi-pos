<?php

namespace App\Support;

use App\Models\PurchaseOrder;

final class PurchasePayload
{
    public const RELATIONS = ['items', 'receipts.items', 'receipts.bill', 'returns.items', 'returns.credit'];

    public static function summary(PurchaseOrder $order): array
    {
        return [
            'id' => $order->id, 'storeId' => $order->store_id, 'orderNumber' => $order->order_number,
            'supplierId' => $order->supplier_id, 'supplierName' => $order->supplier_name, 'status' => $order->status,
            'expectedDate' => $order->expected_date?->format('Y-m-d'), 'estimatedTotal' => $order->estimated_total,
            'note' => $order->note, 'createdAt' => $order->created_at->toISOString(),
            'sentAt' => $order->sent_at?->toISOString(), 'receivedAt' => $order->received_at?->toISOString(),
            'revision' => $order->revision, 'closeReason' => $order->close_reason,
        ];
    }

    public static function detail(PurchaseOrder $order): array
    {
        $order->loadMissing(self::RELATIONS);
        $sources = new PurchaseSources($order);

        return self::summary($order) + [
            'items' => $order->items->map(fn ($item) => [
                'id' => $item->id, 'productId' => $item->product_id, 'productName' => $item->product_name,
                'productNameAr' => $item->product_name_ar, 'sku' => $item->sku, 'barcode' => $item->barcode, 'unit' => $item->unit, 'orderedQuantity' => $item->ordered_quantity,
                'acceptedQuantity' => $item->accepted_quantity, 'damagedQuantity' => $item->damaged_quantity,
                'rejectedQuantity' => $item->rejected_quantity, 'returnedQuantity' => $item->returned_quantity,
                'estimatedUnitCost' => $item->estimated_unit_cost,
            ])->values(),
            'receipts' => $order->receipts->map(fn ($receipt) => [
                'id' => $receipt->id, 'receivedAt' => $receipt->received_at->toISOString(),
                'currency' => $receipt->currency, 'discountAmount' => $receipt->discount_amount,
                'netAmount' => Money::decimal($receipt->items->sum(PurchaseAmounts::net(...))),
                'bill' => $receipt->bill ? ['id' => $receipt->bill->id, 'totalAmount' => $receipt->bill->total_amount, 'remainingAmount' => $receipt->bill->remaining_amount,
                    'paidAmount' => $receipt->bill->paid_amount, 'creditedAmount' => $receipt->bill->credited_amount] : null,
                'supplierInvoiceNumber' => $receipt->supplier_invoice_number ?? $receipt->bill?->invoice_number, 'note' => $receipt->note,
                'items' => $receipt->items->map(fn ($item) => [
                    'id' => $item->id, 'discountAmount' => $item->discount_amount, 'netAmount' => Money::decimal(PurchaseAmounts::net($item)),
                    'returnableQuantity' => $sources->remaining($item) === null ? null : $sources->remaining($item) / 1000,
                    'itemId' => $item->purchase_order_item_id, 'acceptedQuantity' => $item->accepted_quantity,
                    'damagedQuantity' => $item->damaged_quantity, 'rejectedQuantity' => $item->rejected_quantity,
                    'backorderedQuantity' => $item->backordered_quantity, 'unitCost' => $item->unit_cost,
                ])->values(),
            ])->values(),
            'returns' => $order->returns->map(fn ($return) => [
                'id' => $return->id, 'status' => $return->status, 'reason' => $return->reason,
                'returnedAt' => $return->returned_at->toISOString(),
                'creditAmount' => $return->credit ? (float) $return->credit->amount : null,
                'items' => $return->items->map(fn ($item) => ['receiptItemId' => $item->purchase_receipt_item_id, 'amount' => $item->amount, 'itemId' => $item->purchase_order_item_id, 'quantity' => $item->quantity, 'unitCost' => $item->unit_cost])->values(),
            ])->values(),
        ];
    }
}
