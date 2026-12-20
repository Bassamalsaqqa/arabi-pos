<?php

namespace App\Support;

use App\Models\PurchaseOrder;
use App\Models\PurchaseReceipt;
use App\Models\Store;
use App\Models\User;
use Illuminate\Validation\ValidationException;

final class PurchaseReceiving
{
    public function __construct(private StockService $stock) {}

    /** Caller locks the store, order and all affected products in that order. */
    public function receive(Store $store, PurchaseOrder $order, User $user, array $data, string $key, string $hash): PurchaseReceipt
    {
        abort_unless(in_array($order->status, ['sent', 'partial'], true), 409, 'Purchase order is not open for receiving.');
        $invoice = $data['supplierInvoiceNumber'] ?? null;
        $createBill = (bool) ($data['createBill'] ?? false);
        if ($createBill && ($invoice === null || $store->supplierBills()->where('supplier_id', $order->supplier_id)->where('invoice_number', $invoice)->exists())) {
            throw ValidationException::withMessages(['supplierInvoiceNumber' => ['Use a new invoice number for this supplier.']]);
        }
        $items = $order->items->keyBy('id');
        $total = 0;
        $rows = [];
        foreach ($data['items'] as $index => $input) {
            $item = $items->get($input['itemId']);
            if (! $item) {
                throw ValidationException::withMessages(["items.$index.itemId" => ['Choose a line on this order.']]);
            }
            $counts = [];
            foreach (['accepted', 'damaged', 'rejected', 'backordered'] as $kind) {
                $counts[$kind] = StockQuantity::units($input[$kind.'Quantity']);
                StockQuantity::check("items.$index.".$kind.'Quantity', $item->unit, $counts[$kind]);
            }
            if (array_sum($counts) <= 0 || array_sum($counts) > $item->outstanding()) {
                throw ValidationException::withMessages(["items.$index" => ['Enter positive quantities within the outstanding order.']]);
            }
            $price = Money::cents($input['unitCost']);
            $gross = PurchaseAmounts::gross($price, $counts['accepted']);
            $total = PurchaseAmounts::bounded($total + $gross);
            $rows[] = compact('item', 'counts', 'price', 'gross');
        }

        $discount = Money::cents($data['discountAmount'] ?? 0);
        $net = PurchaseAmounts::bounded($total - $discount);
        if (($createBill && ! $net) || (isset($data['billTotal']) && Money::cents($data['billTotal']) !== $net)) {
            throw ValidationException::withMessages(['billTotal' => ['Check the bill against the accepted stock after discount.']]);
        }
        $receipt = $order->receipts()->create([
            'store_id' => $store->id, 'received_by_user_id' => $user->id, 'currency' => $store->currency, 'received_at' => now(),
            'idempotency_key' => $key, 'request_hash' => $hash, 'supplier_invoice_number' => $invoice,
            'discount_amount' => Money::decimal($discount), 'note' => $data['note'] ?? null,
        ]);
        $running = $allocated = 0;
        foreach ($rows as ['item' => $item,'counts' => $counts,'price' => $price,'gross' => $gross]) {
            $running += $gross;
            $target = $total ? Money::prorate($discount, $running, $total) : 0;
            $share = $target - $allocated;
            $allocated = $target;
            $line = $receipt->items()->create([
                'purchase_order_item_id' => $item->id, 'product_id' => $item->product_id,
                'accepted_quantity' => $counts['accepted'] / 1000, 'damaged_quantity' => $counts['damaged'] / 1000,
                'rejected_quantity' => $counts['rejected'] / 1000, 'backordered_quantity' => $counts['backordered'] / 1000,
                'unit_cost' => Money::decimal($price), 'discount_amount' => Money::decimal($share), 'net_amount' => Money::decimal($gross - $share),
            ]);
            foreach (['accepted', 'damaged', 'rejected'] as $kind) {
                $column = $kind.'_quantity';
                $item->$column = (StockQuantity::units($item->$column) + $counts[$kind]) / 1000;
            }
            $item->save();
            if ($counts['accepted']) {
                $product = $item->product;
                $product->update(['cost' => PurchaseAmounts::unitCost($line)]);
                $this->stock->adjust($product, $counts['accepted'] / 1000, 'purchase_receipt', $order->order_number, $user, 'purchase_receipt', $receipt->id);
            }
        }
        $complete = $items->every(fn ($item) => $item->outstanding() === 0);
        $order->update(['status' => $complete ? 'received' : 'partial', 'received_at' => $complete ? now() : null, 'revision' => $order->revision + 1]);
        if ($createBill) {
            $store->supplierBills()->create([
                'supplier_id' => $order->supplier_id, 'purchase_order_id' => $order->id, 'purchase_receipt_id' => $receipt->id,
                'supplier_name' => $order->supplier_name, 'invoice_number' => $invoice, 'total_amount' => Money::decimal($net),
                'paid_amount' => 0, 'credited_amount' => 0, 'remaining_amount' => Money::decimal($net), 'due_date' => $data['billDueDate'] ?? null,
                'status' => 'unpaid',
            ]);
        }

        return $receipt;
    }
}
