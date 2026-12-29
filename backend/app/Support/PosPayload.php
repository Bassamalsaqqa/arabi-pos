<?php

namespace App\Support;

use App\Models\CashSession;
use App\Models\Customer;
use App\Models\CustomerDebtMovement;
use App\Models\CustomerStoreCreditMovement;
use App\Models\HeldOrder;
use App\Models\Order;

class PosPayload
{
    public static function cashSession(CashSession $session): array
    {
        return [
            'id' => $session->id, 'storeId' => $session->store_id,
            'openedByName' => $session->opened_by_name, 'closedByName' => $session->closed_by_name, 'approvedByName' => $session->approved_by_name,
            'openedByUserId' => $session->opened_by_user_id, 'openedAt' => $session->opened_at->toISOString(),
            'closedByUserId' => $session->closed_by_user_id, 'closedAt' => $session->closed_at?->toISOString(), 'openingFloat' => $session->opening_float,
            'closingAmount' => $session->closing_amount, 'expectedCash' => $session->expected_cash,
            'difference' => $session->difference, 'status' => $session->status, 'notes' => $session->notes,
            'denominationCounts' => $session->denomination_counts,
            'closingMethod' => $session->closing_method,
            'varianceReason' => $session->variance_reason,
            'closeApprovedByUserId' => $session->close_approved_by_user_id,
        ];
    }

    public static function customerLabel(Customer $customer): array
    {
        $digits = preg_replace('/[^0-9]/', '', ProductCode::digits((string) $customer->phone));

        return [
            'name' => $customer->name,
            'phoneEnding' => strlen($digits) >= 7 ? substr($digits, -4) : null,
            'code' => strtoupper(substr($customer->id, -6)),
        ];
    }

    public static function customer(Customer $customer): array
    {
        $aging = $customer->getAttribute('aging');

        return [
            'id' => $customer->id, 'storeId' => $customer->store_id, 'name' => $customer->name,
            'phone' => $customer->phone, 'email' => $customer->email, 'address' => $customer->address,
            'note' => $customer->note, 'totalDebt' => $customer->total_debt,
            'storeCreditBalance' => $customer->store_credit_balance,
            'creditLimit' => $customer->credit_limit, 'paymentTermsDays' => $customer->payment_terms_days,
            'active' => $customer->active, 'aging' => $aging,
            'createdAt' => $customer->created_at?->toISOString(),
        ];
    }

    public static function debt(CustomerDebtMovement $movement): array
    {
        $snapshot = $movement->receipt_snapshot;
        if (! $snapshot) {
            $movement->loadMissing('customer:id,name');
        }

        return [
            'id' => $movement->id, 'storeId' => $movement->store_id, 'customerId' => $movement->customer_id,
            'customerName' => $snapshot['customerName'] ?? $movement->customer?->name,
            'operatorName' => $snapshot['operatorName'] ?? null, 'branchName' => $snapshot['branchName'] ?? null,
            'branchNameAr' => $snapshot['branchNameAr'] ?? null, 'branchTimezone' => $snapshot['branchTimezone'] ?? null,
            'historicalIdentity' => ! $snapshot, 'originalReference' => $snapshot['originalReference'] ?? null,
            'type' => $movement->type, 'currency' => $movement->currency,
            'amount' => $movement->amount, 'orderId' => $movement->order_id,
            'balanceAfter' => $movement->balance_after,
            'referenceNumber' => $movement->reference_number,
            'source' => $movement->source ?? ($movement->order_id ? ($movement->type === 'charge' ? 'sale' : 'order_reversal') : 'legacy'),
            'method' => $movement->method, 'cashSessionId' => $movement->cash_session_id,
            'effectiveDate' => $movement->effective_date, 'reversalOfId' => $movement->reversal_of_id,
            'terminalReference' => $movement->terminal_reference, 'createdByUserId' => $movement->created_by_user_id,
            'dueAt' => $movement->due_at?->toISOString(),
            'createdAt' => $movement->created_at->toISOString(), 'note' => $movement->note,
        ];
    }

    public static function storeCredit(CustomerStoreCreditMovement $movement): array
    {
        return [
            'id' => $movement->id,
            'storeId' => $movement->store_id,
            'customerId' => $movement->customer_id,
            'orderId' => $movement->order_id,
            'type' => $movement->type,
            'amount' => $movement->amount,
            'balanceAfter' => $movement->balance_after,
            'createdAt' => $movement->created_at->toISOString(),
            'note' => $movement->note,
        ];
    }

    public static function order(Order $order): array
    {
        $order->loadMissing(['items.modifiers', 'payments']);
        $seller = $order->seller_snapshot;
        $customer = $seller['customerLabel'] ?? null;
        unset($seller['customerLabel']);

        return [
            'id' => $order->id, 'storeId' => $order->store_id, 'receiptNumber' => $order->receipt_number,
            'cashierName' => $order->cashier_name, 'seller' => $seller, 'customerLabel' => $customer,
            'originalReceiptNumber' => $order->seller_snapshot['originalReceiptNumber'] ?? null,
            'replacementReceiptNumber' => $order->seller_snapshot['replacementReceiptNumber'] ?? null,
            'registerId' => $order->register_id, 'heldOrderId' => $order->held_order_id,
            'cashSessionId' => $order->cash_session_id, 'cashierId' => $order->cashier_id,
            'items' => $order->items->map(fn ($item) => [
                'id' => $item->id, 'productId' => $item->product_id, 'name' => $item->name, 'nameAr' => $item->name_ar, 'unit' => $item->unit,
                'sku' => $item->sku_snapshot, 'barcode' => $item->barcode_snapshot,
                'unitPrice' => $item->unit_price, 'quantity' => $item->quantity,
                'discountShare' => $item->discount_share, 'lineTotal' => $item->line_total, 'refundOfOrderItemId' => $item->refund_of_order_item_id,
                'returnDisposition' => $item->return_disposition, 'stockTracked' => $item->stock_tracked,
                'lineDiscount' => $item->line_discount,
                'orderDiscountShare' => $item->order_discount_share,
                'discount' => self::discount($item),
                'modifiers' => $item->modifiers->map(fn ($modifier) => [
                    'groupId' => $modifier->group_id, 'optionId' => $modifier->option_id,
                    'name' => $modifier->name, 'nameAr' => $modifier->name_ar, 'priceDelta' => $modifier->price_delta,
                ])->values()->all(),
            ])->values()->all(),
            'subtotal' => $order->subtotal, 'discount' => $order->discount, 'total' => $order->total,
            'orderDiscount' => self::discount($order),
            'discountApprovedByUserId' => $order->discount_approved_by_user_id,
            'payments' => $order->payments->map(fn ($payment) => [
                'id' => $payment->id, 'terminalReference' => $payment->terminal_reference, 'method' => $payment->method, 'amount' => $payment->amount,
                'tenderedAmount' => $payment->tendered_amount, 'changeAmount' => $payment->change_amount,
                'customerId' => $payment->customer_id,
            ])->values()->all(),
            'status' => $order->status, 'customerId' => $order->customer_id,
            'createdAt' => $order->created_at->toISOString(), 'note' => $order->note,
            'refundOfOrderId' => $order->refund_of_order_id, 'refundedAmount' => $order->refunded_amount,
            'voidReason' => $order->void_reason, 'voidedAt' => $order->voided_at?->toISOString(),
            'refundReason' => $order->refund_reason,
            'returnReasonCode' => $order->return_reason_code,
            'returnMode' => $order->return_mode,
            'exchangeOrderId' => $order->exchange_order_id,
        ];
    }

    public static function heldOrder(HeldOrder $order): array
    {
        $order->loadMissing(['items.modifiers', 'activeClaim']);
        $claim = $order->activeClaim;

        return [
            'id' => $order->id, 'storeId' => $order->store_id,
            'claim' => $claim ? ['id' => $claim->id, 'operator' => $claim->operator_name, 'register' => $claim->register_name, 'claimedAt' => $claim->created_at->toISOString()] : null,
            'ticketLabel' => $order->ticket_label, 'heldByUserId' => $order->held_by_user_id,
            'customerId' => $order->customer_id, 'paymentMethod' => $order->payment_method,
            'items' => $order->items->map(fn ($item) => [
                'id' => $item->id, 'productId' => $item->product_id, 'name' => $item->name, 'nameAr' => $item->name_ar, 'unit' => $item->unit,
                'sku' => $item->sku_snapshot, 'barcode' => $item->barcode_snapshot,
                'scannedCodes' => $item->scanned_codes, 'chosenCodes' => $item->chosen_codes, 'unitPrice' => $item->unit_price, 'quantity' => $item->quantity,
                'lineTotal' => $item->line_total,
                'lineDiscount' => $item->line_discount,
                'orderDiscountShare' => $item->order_discount_share,
                'discount' => self::discount($item),
                'modifiers' => $item->modifiers->map(fn ($modifier) => [
                    'groupId' => $modifier->group_id, 'optionId' => $modifier->option_id,
                    'name' => $modifier->name, 'nameAr' => $modifier->name_ar, 'priceDelta' => $modifier->price_delta,
                ])->values()->all(),
            ])->values()->all(),
            'subtotal' => $order->subtotal, 'discount' => $order->discount,
            'orderDiscount' => self::discount($order),
            'discountApprovedByUserId' => $order->discount_approved_by_user_id,
            'total' => $order->total, 'status' => $order->status,
            'note' => $order->note, 'heldAt' => $order->created_at->toISOString(),
            'consumedAt' => $order->consumed_at?->toISOString(),
            'cancelledAt' => $order->cancelled_at?->toISOString(),
        ];
    }

    private static function discount(object $model): ?array
    {
        if (! $model->discount_type) {
            return null;
        }

        return [
            'type' => $model->discount_type,
            'value' => $model->discount_value,
            'reasonCode' => $model->discount_reason_code,
            'reasonNote' => $model->discount_reason_note,
        ];
    }
}
