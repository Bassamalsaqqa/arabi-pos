<?php

namespace App\Support;

use App\Models\PurchaseOrder;
use App\Models\PurchaseReceipt;
use App\Models\Store;
use App\Models\SupplierBill;
use Illuminate\Validation\ValidationException;

final class PurchaseBills
{
    public static function create(Store $store, PurchaseOrder $order, PurchaseReceipt $receipt, string $invoice, int $net, ?string $dueDate): SupplierBill
    {
        if ($store->supplierBills()->where('supplier_id', $order->supplier_id)->where('invoice_number', $invoice)->exists()) {
            throw ValidationException::withMessages(['supplierInvoiceNumber' => ['Use a new invoice number or match the existing bill.']]);
        }

        return $store->supplierBills()->create([
            'supplier_id' => $order->supplier_id, 'purchase_order_id' => $order->id, 'purchase_receipt_id' => $receipt->id,
            'supplier_name' => $order->supplier_name, 'invoice_number' => $invoice, 'total_amount' => Money::decimal($net),
            'paid_amount' => 0, 'credited_amount' => 0, 'remaining_amount' => Money::decimal($net), 'due_date' => $dueDate,
            'status' => 'unpaid',
        ]);
    }

    /** A match is an explicit decision. A reference by itself is never permission to spend credit. */
    public static function attach(Store $store, PurchaseOrder $order, string $receiptId, array $data): SupplierBill
    {
        $receipt = $order->receipts()->whereKey($receiptId)->lockForUpdate()->firstOrFail();
        abort_if($receipt->bill()->exists(), 409, 'There is already a linked bill.');
        $net = $receipt->items->sum(PurchaseAmounts::net(...));
        $invoice = $data['invoiceNumber'];
        if ($net !== Money::cents($data['amount']) || ($receipt->currency && $receipt->currency !== $store->currency)
            || ($receipt->supplier_invoice_number !== null && $receipt->supplier_invoice_number !== $invoice)) {
            throw ValidationException::withMessages(['billTotal' => ['Check the delivery reference, amount and currency.']]);
        }
        $sources = new PurchaseSources($order);
        foreach ($receipt->items as $line) {
            if ($sources->remaining($line) !== StockQuantity::units($line->accepted_quantity)) {
                throw ValidationException::withMessages(['reconcile' => ['Review earlier returns with the supplier before matching a bill.']]);
            }
        }
        if (! isset($data['billId'])) {
            return self::create($store, $order, $receipt, $invoice, $net, $data['billDueDate'] ?? null);
        }
        $bill = $store->supplierBills()->whereKey($data['billId'])->lockForUpdate()->firstOrFail();
        if ($bill->supplier_id !== $order->supplier_id || $bill->invoice_number !== $invoice || $bill->purchase_receipt_id || $bill->purchase_order_id ||
            Money::cents($bill->total_amount) !== $net) {
            throw ValidationException::withMessages(['billId' => ['Choose the original supplier invoice.']]);
        }
        $bill->update(['purchase_order_id' => $order->id, 'purchase_receipt_id' => $receipt->id]);

        return $bill;
    }

    public static function checkHistory(SupplierBill $bill): void
    {
        if ($bill->purchase_order_id && $bill->unverifiedReturns()->exists()) {
            throw ValidationException::withMessages(['reconcile' => ['Review the earlier supplier returns first.']]);
        }
    }
}
