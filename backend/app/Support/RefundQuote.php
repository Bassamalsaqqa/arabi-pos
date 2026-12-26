<?php

namespace App\Support;

use App\Models\CollectionReturnClaim;
use App\Models\Customer;
use App\Models\Order;
use App\Models\Store;
use Illuminate\Validation\ValidationException;

final class RefundQuote
{
    public function __construct(private readonly CustomerAccountService $accounts) {}

    /** Called with the sale locked by the writer. Preview never changes a ledger. */
    public function calculate(Store $store, Order $sale, array $input, bool $lock = false): array
    {
        if ($sale->refund_of_order_id || ! in_array($sale->status, ['completed', 'partially_refunded'], true)) {
            $this->reject('originalOrderId', 'This sale cannot be returned.');
        }

        if ($sale->customer_id && $sale->payments->contains('method', 'debt')) {
            CollectionReturnClaim::ensureClear($store, $sale->customer_id);
        }
        $replacement = null;
        if ($input['mode'] === 'exchange') {
            $replacement = $store->orders()->whereKey($input['exchangeOrderId'])->when($lock, fn ($q) => $q->lockForUpdate())->first();
            if (! $replacement || $replacement->id === $sale->id || $replacement->refund_of_order_id
                || $replacement->status !== 'completed' || ($sale->customer_id && $replacement->customer_id && $sale->customer_id !== $replacement->customer_id)
                || $store->orders()->where('exchange_order_id', $replacement->id)->exists()) {
                $this->reject('exchangeOrderId', 'Choose an unlinked replacement sale from this branch.');
            }
        }
        $original = $sale->items->keyBy('id');
        $history = $store->orders()->where('refund_of_order_id', $sale->id)->with(['items', 'payments'])->orderBy('id')->get();
        $cards = CardReturns::forSale($sale);
        $returned = $credited = $funds = [];
        foreach ($sale->payments as $payment) {
            $cents = Money::cents($payment->amount);
            if ($cents < 0 || ! in_array($payment->method, ['cash', 'card', 'debt', 'store_credit'], true)
                || (in_array($payment->method, ['debt', 'store_credit'], true) && ! $sale->customer_id)
                || ($payment->customer_id && $payment->customer_id !== $sale->customer_id)) {
                $this->inconsistent();
            }
            $funds[$payment->method] = ($funds[$payment->method] ?? 0) + $cents;
        }
        $total = Money::cents($sale->total);
        if (array_sum($funds) !== $total || $total <= 0) {
            $this->inconsistent();
        }
        foreach ($history as $refund) {
            $sum = 0;
            foreach ($refund->items as $item) {
                $id = $item->refund_of_order_item_id;
                if (! $original->has($id) || $item->quantity >= 0 || $item->line_total > 0) {
                    $this->inconsistent();
                }
                $returned[$id] = ($returned[$id] ?? 0) + (int) round(-$item->quantity * 1000);
                $amount = -Money::cents($item->line_total);
                $credited[$id] = ($credited[$id] ?? 0) + $amount;
                $sum += $amount;
            }
            $paid = [];
            foreach ($refund->payments as $payment) {
                if ($payment->amount > 0) {
                    $this->inconsistent();
                }
                $paid[$payment->method] = ($paid[$payment->method] ?? 0) - Money::cents($payment->amount);
            }
            // Before source snapshots, a payout could use a different method.
            // A single original tender is unambiguous. Mixed history must reconcile.
            $sources = $refund->refund_sources ?? (count($funds) === 1 ? [array_key_first($funds) => $sum] : $paid);
            if (! is_array($sources) || (isset($sources['cardSources']) && ! $cards)) {
                $this->inconsistent();
            }
            unset($sources['cardSources']);
            foreach ($sources as $method => $amount) {
                if (! is_int($amount) || $amount < 0 || ($funds[$method] ?? 0) < $amount) {
                    $this->inconsistent();
                }
                $funds[$method] -= $amount;
            }
            if ($sum !== -Money::cents($refund->total) || $sum !== array_sum($paid) || $sum !== array_sum($sources)) {
                $this->inconsistent();
            }
            $cards?->deduct($refund, $sources['card'] ?? 0);
        }

        $net = [];
        foreach ($original as $id => $item) {
            $net[$id] = Money::cents($item->line_total) - Money::cents($item->discount_share);
            $units = (int) round($item->quantity * 1000);
            if ($units < 1 || $net[$id] < 0 || $item->discount_share < 0 || ($returned[$id] ?? 0) > $units
                || ($credited[$id] ?? 0) > $net[$id] || (($returned[$id] ?? 0) === $units && ($credited[$id] ?? 0) !== $net[$id])) {
                $this->inconsistent();
            }
        }
        if (array_sum($net) !== $total || array_sum($credited) !== Money::cents($sale->refunded_amount)) {
            $this->inconsistent();
        }

        $lines = [];
        foreach ($input['lines'] as $index => $line) {
            $id = $line['orderItemId'];
            if (! $original->has($id) || isset($lines[$id])) {
                $this->reject("lines.$index.orderItemId", 'Choose each sale line only once.');
            }
            $units = (int) round($original[$id]->quantity * 1000);
            $selected = (int) round($line['quantity'] * 1000);
            // An old fractional line proves it was sold by measure. A whole
            // quantity alone cannot tell us its unit. Never guess kg or litres.
            $unit = $original[$id]->unit;
            if ($unit !== null || $units % 1000 === 0) {
                StockQuantity::check("lines.$index.quantity", $unit ?? 'piece', $selected);
            }
            $cumulative = ($returned[$id] ?? 0) + $selected;
            if ($selected <= 0 || $cumulative > $units) {
                $this->reject("lines.$index.quantity", 'Refund quantity exceeds the remaining quantity.');
            }
            $before = $credited[$id] ?? 0;
            $target = Money::prorate($net[$id], $cumulative, $units);
            $amount = max(0, min($net[$id] - $before, $target - $before));
            $lines[$id] = [
                'orderItemId' => $id, 'quantity' => $selected / 1000,
                'disposition' => $line['disposition'], 'amountCents' => $amount,
                'creditedCents' => $before, 'remainingCents' => $net[$id] - $before - $amount,
                'remainingQuantity' => ($units - $cumulative) / 1000,
            ];
            $returned[$id] = $cumulative;
        }
        ReturnStock::check($sale, $lines, $lock);
        $amount = array_sum(array_column($lines, 'amountCents'));
        $customerId = $sale->customer_id ?? ($input['customerId'] ?? null);
        if ($customerId && $replacement?->customer_id && $customerId !== $replacement->customer_id) {
            $this->reject('customerId', 'The replacement belongs to a different customer.');
        }
        if ($sale->customer_id && isset($input['customerId']) && $sale->customer_id !== $input['customerId']) {
            $this->reject('customerId', 'The original customer cannot be changed.');
        }
        $customer = $customerId ? $store->customers()->whereKey($customerId)->when($lock, fn ($q) => $q->lockForUpdate())->first() : null;
        if ($customerId && ! $customer) {
            $this->reject('customerId', 'Choose a customer in this branch.');
        }
        [$sources, $payments, $alternate] = $this->allocate($store, $sale, $funds, $amount, $input, $customer);
        $full = $original->every(fn ($item) => ($returned[$item->id] ?? 0) === (int) round($item->quantity * 1000));
        $quote = [
            'amountCents' => $amount, 'lines' => array_values($lines), 'payments' => $payments,
            'sources' => $sources, 'fullyReturned' => $full, 'customerId' => $customerId,
            'alternate' => $alternate,
            'exchangeOrderId' => $replacement?->id, 'replacementReceiptNumber' => $replacement?->receipt_number,
            'exchangeDifferenceCents' => $replacement ? Money::cents($replacement->total) - $amount : null,
        ];
        if ($cards) {
            $parts = $cards->destinations($sources['card'] ?? 0);
            $payout = array_column($payments, 'amountCents', 'method')['card'] ?? 0;
            if ($payout && $payout !== ($sources['card'] ?? 0)) {
                $this->inconsistent();
            }
            // Store credit consumes the same sources but has no terminal destinations.
            $quote['cardSources'] = array_map(fn ($part) => [
                'paymentId' => $part['paymentId'], 'amountCents' => $part['amountCents'],
            ], $parts);
            $quote['cardDestinations'] = $payout ? $parts : [];
        }
        if ($customer) {
            $quote['customerLabel'] = PosPayload::customerLabel($customer);
        }
        $quote['quoteId'] = hash('sha256', json_encode([
            $store->id, $sale->id, $input['cashSessionId'], $input['refundMethod'], $history->modelKeys(), $quote,
        ], JSON_THROW_ON_ERROR));

        return $quote;
    }

    private function allocate(Store $store, Order $sale, array $funds, int $amount, array $input, ?Customer $customer): array
    {
        if (! $amount) {
            return [[], [], false];
        }
        $remaining = array_sum($funds);
        if ($amount > $remaining) {
            $this->inconsistent();
        }
        $method = $input['refundMethod'];
        $sources = [];
        if ($method !== 'original' && ($funds[$method] ?? 0) >= $amount) {
            $sources[$method] = $amount;
        } else {
            $base = $allocated = 0;
            ksort($funds);
            foreach ($funds as $source => $available) {
                $base += $available;
                $target = Money::prorate($amount, $base, $remaining);
                if ($target > $allocated) {
                    $sources[$source] = $target - $allocated;
                }
                $allocated = $target;
            }
        }
        $payments = $sources;
        if (isset($sources['debt']) && ! $customer) {
            $this->inconsistent();
        }
        $unpaid = $customer && isset($sources['debt']) ? $this->accounts->outstandingFor(
            $customer, $sale->id, $sale->payments->where('method', 'debt')->sum(fn ($payment) => Money::cents($payment->amount))
        ) : 0;
        $collected = max(0, ($sources['debt'] ?? 0) - $unpaid);
        $alternate = false;
        if ($collected > 0) {
            if (! in_array($method, ['cash', 'store_credit'], true)) {
                $this->reject('refundMethod', 'This balance has been collected. Choose cash or store credit for the paid part.');
            }
            $payments['debt'] -= $collected;
            $payments[$method] = ($payments[$method] ?? 0) + $collected;
            $alternate = true;
        } elseif ($method !== 'original' && ($sources[$method] ?? 0) !== $amount) {
            if ($method !== 'store_credit' || isset($sources['debt'])) {
                $this->reject('refundMethod', 'Amount exceeds the remaining original tender.');
            }
            $payments = ['store_credit' => $amount];
            $alternate = true;
        }
        if ($alternate && empty(trim($input['reason'] ?? ''))) {
            $this->reject('reason', 'Explain the change in refund method.');
        }
        if ($alternate && isset($payments['cash']) && ! data_get($store->settings ?? StoreDefaults::settings($store), 'payments.cashEnabled')) {
            $this->reject('refundMethod', 'Cash is disabled.');
        }
        if (isset($payments['store_credit']) && (! $customer?->active || ! data_get($store->settings ?? StoreDefaults::settings($store), 'payments.storeCreditEnabled'))) {
            $this->reject('customerId', 'Store credit requires an active customer and an enabled payment method.');
        }
        $tenders = [];
        foreach (array_filter($payments) as $name => $cents) {
            $tenders[] = ['method' => $name, 'amountCents' => $cents];
        }

        return [$sources, $tenders, $alternate];
    }

    private function inconsistent(): never
    {
        $this->reject('originalOrderId', 'The receipt and return history do not reconcile. Ask a manager to review them.');
    }

    private function reject(string $field, string $message): never
    {
        throw ValidationException::withMessages([$field => [$message]]);
    }
}
