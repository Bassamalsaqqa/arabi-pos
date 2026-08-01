<?php

namespace App\Support;

use App\Models\BusinessAuditLog;
use App\Models\CashSession;
use App\Models\Customer;
use App\Models\CustomerDebtMovement;
use App\Models\Order;
use App\Models\Product;
use App\Models\Store;
use App\Models\StoreReceiptSequence;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class OrderReversalService
{
    public function __construct(
        private readonly StockService $stock,
        private readonly CashDrawerLedger $cashLedger,
        private readonly StoreCreditLedger $storeCredit,
    ) {}

    public function refund(Store $store, User $user, array $input, string $key, array $requestMeta): array
    {
        $hash = hash('sha256', json_encode($input, JSON_THROW_ON_ERROR));

        return DB::transaction(function () use ($store, $user, $input, $key, $hash, $requestMeta): array {
            Store::query()->whereKey($store->id)->lockForUpdate()->firstOrFail();
            if ($existing = $store->orders()->where('idempotency_key', $key)->first()) {
                if (! hash_equals($existing->request_hash, $hash)) {
                    throw ValidationException::withMessages(['idempotencyKey' => ['This idempotency key was already used for a different request.']]);
                }

                return [$existing->load(['items.modifiers', 'payments']), false];
            }
            $original = $store->orders()->whereKey($input['originalOrderId'])->with(['items.modifiers', 'payments'])->lockForUpdate()->firstOrFail();
            if ($original->refund_of_order_id || ! in_array($original->status, ['completed', 'partially_refunded'], true)) {
                throw ValidationException::withMessages(['originalOrderId' => ['This order cannot be refunded.']]);
            }
            $exchangeOrder = null;
            if ($input['mode'] === 'exchange') {
                $exchangeOrder = $store->orders()->whereKey($input['exchangeOrderId'])->lockForUpdate()->first();
                if (! $exchangeOrder || $exchangeOrder->id === $original->id || $exchangeOrder->refund_of_order_id
                    || $exchangeOrder->status !== 'completed') {
                    throw ValidationException::withMessages(['exchangeOrderId' => ['A completed replacement sale from this store is required.']]);
                }
                if ($store->orders()->where('exchange_order_id', $exchangeOrder->id)->exists()) {
                    throw ValidationException::withMessages(['exchangeOrderId' => ['This replacement sale is already linked to an exchange.']]);
                }
            }
            $session = CashSession::query()->where('store_id', $store->id)->whereKey($input['cashSessionId'])->where('status', 'open')->lockForUpdate()->first();
            if (! $session) {
                throw ValidationException::withMessages(['cashSessionId' => ['An open cash session is required.']]);
            }

            $already = DB::table('order_items')->join('orders', 'orders.id', '=', 'order_items.order_id')
                ->where('orders.refund_of_order_id', $original->id)->selectRaw('refund_of_order_item_id, SUM(ABS(quantity)) as qty')
                ->groupBy('refund_of_order_item_id')->pluck('qty', 'refund_of_order_item_id');
            $refundLines = [];
            $refundCents = 0;
            foreach ($input['lines'] as $index => $line) {
                $item = $original->items->firstWhere('id', $line['orderItemId']);
                $quantity = round((float) $line['quantity'], 3);
                if (! $item) {
                    throw ValidationException::withMessages(["lines.$index.orderItemId" => ['The selected order item does not belong to the original order.']]);
                }
                if ($quantity <= 0 || $quantity > round($item->quantity - (float) ($already[$item->id] ?? 0), 3)) {
                    throw ValidationException::withMessages(["lines.$index.quantity" => ['Refund quantity exceeds the remaining quantity.']]);
                }
                $netLineCents = Money::cents($item->line_total) - Money::cents($item->discount_share);
                $lineCents = (int) round($netLineCents * $quantity / $item->quantity, 0, PHP_ROUND_HALF_UP);
                $refundCents += $lineCents;
                $refundLines[] = [$item, $quantity, $lineCents, $line['disposition']];
            }
            if ($refundCents <= 0) {
                throw ValidationException::withMessages(['lines' => ['Refund amount must be positive.']]);
            }
            if ($input['refundMethod'] === 'store_credit') {
                $payments = array_replace_recursive(StoreDefaults::settings($store)['payments'], $store->settings['payments'] ?? []);
                if (! ($payments['storeCreditEnabled'] ?? false)) {
                    throw ValidationException::withMessages(['refundMethod' => ['Store credit is disabled for this store.']]);
                }
            }
            $customer = $this->refundCustomer($store, $original, $input['refundMethod'], $input['customerId'] ?? null, $refundCents);
            $receipt = $this->nextReceipt($store, 'RF');
            $refund = $store->orders()->create([
                'receipt_number' => $receipt, 'idempotency_key' => $key, 'request_hash' => $hash,
                'cash_session_id' => $session->id, 'cashier_id' => $user->id, 'cashier_name' => $user->name, 'customer_id' => $customer?->id,
                'subtotal' => Money::decimal(-$refundCents), 'discount' => 0, 'total' => Money::decimal(-$refundCents),
                'status' => 'completed', 'refund_of_order_id' => $original->id,
                'refund_reason' => $input['reason'] ?? null, 'note' => $input['note'] ?? null,
                'return_reason_code' => $input['reasonCode'], 'return_mode' => $input['mode'],
                'exchange_order_id' => $exchangeOrder?->id,
            ]);
            foreach ($refundLines as [$source, $quantity, $lineCents, $disposition]) {
                $item = $refund->items()->create([
                    'product_id' => $source->product_id,
                    'category_id_snapshot' => $source->category_id_snapshot,
                    'category_name_snapshot' => $source->category_name_snapshot,
                    'name' => $source->name, 'unit_price' => $source->unit_price,
                    'unit_cost_snapshot' => $source->unit_cost_snapshot, 'quantity' => -$quantity,
                    'line_total' => Money::decimal(-$lineCents), 'discount_share' => 0,
                    'refund_of_order_item_id' => $source->id,
                    'return_disposition' => $disposition,
                ]);
                foreach ($source->modifiers as $modifier) {
                    $item->modifiers()->create([
                        'group_id' => $modifier->group_id, 'option_id' => $modifier->option_id,
                        'name' => $modifier->name, 'price_delta' => $modifier->price_delta,
                    ]);
                }
                $product = $source->product_id ? Product::query()->where('store_id', $store->id)->whereKey($source->product_id)->first() : null;
                if ($product?->track_stock && $disposition === 'restock') {
                    $this->stock->adjust($product, $quantity, 'return', 'Refund '.$receipt, $user, 'order', $refund->id);
                }
            }
            $refundPayment = $refund->payments()->create([
                'method' => $input['refundMethod'], 'amount' => Money::decimal(-$refundCents),
                'customer_id' => in_array($input['refundMethod'], ['debt', 'store_credit'], true) ? $customer?->id : null,
            ]);
            if ($input['refundMethod'] === 'cash') {
                $this->cashLedger->record(
                    $session, 'refund', (float) $refundPayment->amount,
                    'payment', $refundPayment->id, $user,
                    registerId: $user->currentAccessToken()?->register_id,
                );
            }
            if ($input['refundMethod'] === 'debt' && $customer) {
                $this->reduceDebt($store, $customer, $refund, $user, $refundCents, 'Refund '.$receipt);
            }
            if ($input['refundMethod'] === 'store_credit' && $customer) {
                $this->storeCredit->issue($store, $customer, $refund, $user, $refundCents, 'Refund '.$receipt);
            }

            $thisRefund = collect($refundLines)->mapWithKeys(fn (array $line) => [$line[0]->id => $line[1]]);
            $fullyRefunded = $original->items->every(fn ($item) => (float) ($already[$item->id] ?? 0) + (float) ($thisRefund[$item->id] ?? 0) >= (float) $item->quantity
            );
            $original->update([
                'status' => $fullyRefunded ? 'refunded' : 'partially_refunded',
                'refunded_amount' => Money::decimal(Money::cents($original->refunded_amount) + $refundCents),
            ]);
            $this->audit($store, $user, $input['mode'] === 'exchange' ? 'order.exchanged' : 'order.refunded', $refund->id, [
                'originalOrderId' => $original->id,
                'exchangeOrderId' => $exchangeOrder?->id,
                'amount' => Money::decimal($refundCents),
                'reasonCode' => $input['reasonCode'],
            ], $requestMeta);

            return [$refund->load(['items.modifiers', 'payments']), true];
        }, 3);
    }

    public function void(Store $store, User $user, Order $order, string $reason, array $requestMeta): Order
    {
        return DB::transaction(function () use ($store, $user, $order, $reason, $requestMeta): Order {
            $order = $store->orders()->whereKey($order->id)->with(['items', 'payments'])->lockForUpdate()->firstOrFail();
            if ($order->status === 'voided') {
                return $order;
            }
            if ($order->status !== 'completed' || $order->refund_of_order_id) {
                throw ValidationException::withMessages(['orderId' => ['This order cannot be voided.']]);
            }
            $session = CashSession::query()->whereKey($order->cash_session_id)->lockForUpdate()->first();
            if (! $session || $session->status !== 'open') {
                throw ValidationException::withMessages(['orderId' => ['Orders from a closed cash session cannot be voided. Use a refund.']]);
            }
            $this->cashLedger->synchronize($session);

            foreach ($order->items as $item) {
                $product = $item->product_id ? Product::query()->where('store_id', $store->id)->whereKey($item->product_id)->first() : null;
                if ($product?->track_stock) {
                    $this->stock->adjust($product, $item->quantity, 'return', 'Void '.$order->receipt_number, $user, 'order_void', $order->id);
                }
            }
            $debtCents = $order->payments->where('method', 'debt')->sum(fn ($payment) => Money::cents($payment->amount));
            if ($debtCents > 0) {
                $customer = Customer::query()->where('store_id', $store->id)->whereKey($order->customer_id)->lockForUpdate()->firstOrFail();
                $this->reduceDebt($store, $customer, $order, $user, $debtCents, 'Void '.$order->receipt_number);
            }
            $creditCents = $order->payments->where('method', 'store_credit')->sum(fn ($payment) => Money::cents($payment->amount));
            if ($creditCents > 0) {
                $customer = Customer::query()->where('store_id', $store->id)->whereKey($order->customer_id)->lockForUpdate()->firstOrFail();
                $this->storeCredit->restore($store, $customer, $order, $user, $creditCents, 'Void '.$order->receipt_number);
            }
            $order->update(['status' => 'voided', 'void_reason' => $reason, 'voided_at' => now(), 'voided_by_user_id' => $user->id]);
            foreach ($order->payments->where('method', 'cash') as $payment) {
                $this->cashLedger->record(
                    $session, 'void', -(float) $payment->amount,
                    'payment_void', $payment->id, $user, reasonCode: 'order_void',
                    reasonNote: $reason, registerId: $user->currentAccessToken()?->register_id,
                );
            }
            $this->audit($store, $user, 'order.voided', $order->id, ['reason' => $reason], $requestMeta);

            return $order->refresh()->load(['items.modifiers', 'payments']);
        }, 3);
    }

    private function refundCustomer(Store $store, Order $order, string $method, ?string $customerId, int $amount): ?Customer
    {
        if (! in_array($method, ['debt', 'store_credit'], true)) {
            return null;
        }
        $id = $customerId ?? $order->customer_id;
        $customer = $id ? Customer::query()->where('store_id', $store->id)->whereKey($id)->lockForUpdate()->first() : null;
        if (! $customer) {
            throw ValidationException::withMessages(['customerId' => ['Debt and store credit refunds require a valid customer.']]);
        }
        if ($method === 'debt' && Money::cents($customer->total_debt) < $amount) {
            throw ValidationException::withMessages(['refundMethod' => ['Debt refund exceeds the current customer balance.']]);
        }

        return $customer;
    }

    private function reduceDebt(Store $store, Customer $customer, Order $order, User $user, int $amount, string $note): void
    {
        $balanceCents = Money::cents($customer->total_debt) - $amount;
        if ($balanceCents < 0) {
            throw ValidationException::withMessages(['customerId' => ['Reversal exceeds the current customer debt.']]);
        }
        $customer->update(['total_debt' => Money::decimal($balanceCents)]);
        CustomerDebtMovement::create([
            'store_id' => $store->id, 'customer_id' => $customer->id, 'order_id' => $order->id,
            'created_by_user_id' => $user->id, 'type' => 'payment', 'amount' => Money::decimal($amount),
            'balance_after' => Money::decimal($balanceCents), 'note' => $note,
        ]);
    }

    private function nextReceipt(Store $store, string $prefix): string
    {
        StoreReceiptSequence::query()->firstOrCreate(['store_id' => $store->id], ['next_number' => 1]);
        $sequence = StoreReceiptSequence::query()->whereKey($store->id)->lockForUpdate()->firstOrFail();
        $receipt = $prefix.'-'.str_pad((string) $sequence->next_number, 6, '0', STR_PAD_LEFT);
        $sequence->increment('next_number');

        return $receipt;
    }

    private function audit(Store $store, User $user, string $action, string $targetId, array $metadata, array $requestMeta): void
    {
        BusinessAuditLog::create([
            'store_id' => $store->id, 'user_id' => $user->id, 'action' => $action,
            'target_type' => 'order', 'target_id' => $targetId, 'metadata' => $metadata,
            'ip_address' => $requestMeta['ip'] ?? null, 'user_agent' => $requestMeta['userAgent'] ?? null,
        ]);
    }
}
