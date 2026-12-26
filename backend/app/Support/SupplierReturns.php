<?php

namespace App\Support;

use App\Models\PurchaseOrder;
use App\Models\Store;
use App\Models\SupplierReturn;
use App\Models\User;
use Illuminate\Validation\ValidationException;

final class SupplierReturns
{
    public function __construct(private StockService $stock) {}

    /** One source delivery per return. Cash and paid amounts stay untouched. */
    public function post(Store $store, PurchaseOrder $order, User $user, array $data, string $key, string $hash): SupplierReturn
    {
        abort_unless(in_array($order->status, ['partial', 'received', 'closed'], true), 409, 'Only received stock can be returned.');
        $sources = new PurchaseSources($order);
        $items = $order->items->keyBy('id');
        $receiptId = null;
        $total = 0;
        $lines = [];
        foreach ($data['items'] as $input) {
            $quantity = StockQuantity::units($input['quantity']);
            [$source,$amount] = $sources->quote($input['itemId'], $input['receiptItemId'] ?? null, $quantity);
            $item = $items->get($input['itemId']);
            $receiptId ??= $source->purchase_receipt_id;
            $returned = StockQuantity::units($item->returned_quantity) + $quantity;
            if ($receiptId !== $source->purchase_receipt_id || $returned > StockQuantity::units($item->accepted_quantity)) {
                throw ValidationException::withMessages(['items' => ['Use a single delivery and check the returned quantity.']]);
            }
            StockQuantity::check('items', $item->unit, $quantity);
            $total = PurchaseAmounts::bounded($total + $amount);
            $lines[] = [$item, $source, $quantity, $amount, $returned];
        }
        $receipt = $order->receipts->firstWhere('id', $receiptId);
        $expected = isset($data['expectedAmount']) ? Money::cents($data['expectedAmount']) : null;
        if (($receipt->bill || $expected !== null) && $total !== $expected) {
            throw ValidationException::withMessages(['expectedAmount' => ['Review the return amount before confirming.']]);
        }
        if ($receipt->currency && $receipt->currency !== $store->currency) {
            throw ValidationException::withMessages(['items' => ['Review the currency of this delivery.']]);
        }
        if (! $receipt->bill && $receipt->supplier_invoice_number !== null &&
            $store->supplierBills()->where('supplier_id', $order->supplier_id)->where('invoice_number', $receipt->supplier_invoice_number)->exists()) {
            throw ValidationException::withMessages(['billId' => ['Link the invoice to this delivery before posting a return.']]);
        }
        // A payment changes the credit split without changing the purchase revision.
        // Verify the reviewed balance under lock before creating even the return header.
        $bill = null;
        if ($receipt->bill) {
            $bill = $store->supplierBills()->where('purchase_receipt_id', $receiptId)->where('purchase_order_id', $order->id)
                ->where('supplier_id', $order->supplier_id)->lockForUpdate()->sole();
            PurchaseBills::checkHistory($bill);
            if (! isset($data['expectedRemainingAmount']) || Money::cents($data['expectedRemainingAmount']) !== Money::cents($bill->remaining_amount)) {
                throw ValidationException::withMessages(['expectedRemainingAmount' => ['Review the new bill balance before confirming this return.']]);
            }
        } elseif (isset($data['expectedRemainingAmount'])) {
            throw ValidationException::withMessages(['billId' => ['Check the bill linked to this delivery.']]);
        }

        $return = $order->returns()->create([
            'store_id' => $store->id, 'created_by_user_id' => $user->id, 'idempotency_key' => $key, 'request_hash' => $hash,
            'status' => 'completed', 'reason' => $data['reason'], 'returned_at' => now(),
        ]);
        foreach ($lines as [$item, $source, $quantity, $amount, $returned]) {
            $return->items()->create([
                'purchase_order_item_id' => $item->id, 'purchase_receipt_item_id' => $source->id, 'product_id' => $item->product_id,
                'quantity' => $quantity / 1000, 'unit_cost' => $source->unit_cost, 'amount' => Money::decimal($amount),
            ]);
            $item->update(['returned_quantity' => $returned / 1000]);
            $this->stock->adjust($item->product, -$quantity / 1000, 'supplier_return', $data['reason'], $user,
                'supplier_return', $return->id, unitCostSnapshot: PurchaseAmounts::unitCost($source));
        }
        if ($bill && $total > 0) {
            SupplierCredits::issue($store, $return, $bill, $total, $user);
        }
        $order->increment('revision');

        return $return;
    }
}
