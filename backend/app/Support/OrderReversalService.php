<?php

namespace App\Support;

use App\Models\BusinessAuditLog;
use App\Models\CardReturnClaim;
use App\Models\CashSession;
use App\Models\CollectionReturnClaim;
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
        private readonly RefundQuote $quotes,
        private readonly CustomerAccountService $accounts,
        private readonly CashDrawerLedger $cashLedger,
        private readonly StoreCreditLedger $storeCredit,
    ) {}

    public function refundContext(Store $store, array $input): array
    {
        $original = $store->orders()->whereKey($input['originalOrderId'])->with(['items.modifiers', 'payments'])->lockForUpdate()->firstOrFail();
        if ($original->refund_of_order_id || ! in_array($original->status, ['completed', 'partially_refunded'], true)) {
            throw ValidationException::withMessages(['originalOrderId' => ['This order cannot be refunded.']]);
        }
        $session = CashSession::query()->where('store_id', $store->id)->whereKey($input['cashSessionId'])->where('status', 'open')->lockForUpdate()->first();
        if (! $session) {
            throw ValidationException::withMessages(['cashSessionId' => ['An open cash session is required.']]);
        }

        $quote = $this->quotes->calculate($store, $original, $input, true);
        if (! hash_equals($quote['quoteId'], $input['quoteId'])) {
            throw ValidationException::withMessages(['quoteId' => ['The return changed. Review the new total before confirming.']]);
        }

        return [$original, $session, $quote];
    }

    public function refund(Store $store, User $user, array $input, string $key, array $requestMeta): array
    {
        if (isset($input['terminalReturns'])) {
            $input['terminalReturns'] = CardReturns::proof($input);
        }
        $hash = hash('sha256', json_encode($input, JSON_THROW_ON_ERROR));

        return DB::transaction(function () use ($store, $user, $input, $key, $hash, $requestMeta): array {
            $store = Store::query()->whereKey($store->id)->lockForUpdate()->firstOrFail();
            if ($existing = $store->orders()->where('idempotency_key', $key)->first()) {
                if ($existing->cashier_id !== $user->id || $existing->register_id !== $user->currentAccessToken()?->register_id || ! hash_equals($existing->request_hash, $hash)) {
                    throw ValidationException::withMessages(['idempotencyKey' => ['This idempotency key was already used for a different request.']]);
                }

                if ($requestMeta['settlement'] ?? false) {
                    $this->verifyRecordedPayout($existing, $requestMeta, $input);
                }

                return [$existing->load(['items.modifiers', 'payments']), false];
            }
            $recovery = $requestMeta['cardRecovery'] ?? null;
            $operatorId = $recovery?->user_id ?? $user->id;
            TicketRecovery::ensureOpen($store, 'refund', $operatorId, $key);
            if (! $recovery) {
                RegisterContext::forTicket($user, $store, $input);
            }
            [$original, $session, $quote] = $this->refundContext($store, $input);
            $card = in_array('card', array_column($quote['payments'], 'method'), true);
            if ($requestMeta['settlement'] ?? false) {
                $cash = array_column($quote['payments'], 'amountCents', 'method')['cash'] ?? 0;
                $this->verifyPayout($requestMeta, $input, $card, $cash);
            }
            if ($card && ($input['terminalConfirmed'] ?? false) !== true) {
                throw ValidationException::withMessages(['terminalConfirmed' => ['Confirm the return on the payment terminal first.']]);
            }
            CardReturns::verify($quote['cardDestinations'] ?? null, $input);
            $claim = CardReturnClaim::forPosting($store, $original, $user, 'refund', $key, $input, $quote['payments'], $recovery, $quote['cardDestinations'] ?? null);
            $registerId = $claim ? $claim->register_id : $user->currentAccessToken()?->register_id;
            $refundCents = $quote['amountCents'];
            $customer = $quote['customerId'] ? $store->customers()->whereKey($quote['customerId'])->firstOrFail() : null;
            $receipt = $this->nextReceipt($store, 'RF');
            $refund = $store->orders()->create([
                'seller_snapshot' => [
                    ...($original->seller_snapshot ?? CheckoutService::seller($store)),
                    'customerLabel' => $quote['customerLabel'] ?? null,
                    'originalReceiptNumber' => $original->receipt_number,
                    'replacementReceiptNumber' => $quote['replacementReceiptNumber'],
                ],
                'register_id' => $registerId,
                'refund_sources' => $quote['sources'],
                'receipt_number' => $receipt, 'idempotency_key' => $key, 'request_hash' => $hash,
                'cash_session_id' => $session->id, 'cashier_id' => $user->id, 'cashier_name' => $user->name, 'customer_id' => $customer?->id,
                'subtotal' => Money::decimal(-$refundCents), 'discount' => 0, 'total' => Money::decimal(-$refundCents),
                'status' => 'completed', 'refund_of_order_id' => $original->id,
                'refund_reason' => $input['reason'] ?? null, 'note' => $input['note'] ?? null,
                'return_reason_code' => $input['reasonCode'], 'return_mode' => $input['mode'],
                'exchange_order_id' => $quote['exchangeOrderId'],
            ]);
            foreach ($quote['lines'] as $position => $line) {
                $source = $original->items->firstWhere('id', $line['orderItemId']);
                $quantity = $line['quantity'];
                $disposition = $line['disposition'];
                $lineCents = $line['amountCents'];
                $item = $refund->items()->create([
                    'product_id' => $source->product_id,
                    'sku_snapshot' => $source->sku_snapshot, 'barcode_snapshot' => $source->barcode_snapshot,
                    'category_id_snapshot' => $source->category_id_snapshot,
                    'category_name_snapshot' => $source->category_name_snapshot,
                    'name_ar' => $source->name_ar, 'unit' => $source->unit,
                    'stock_tracked' => $source->stock_tracked, 'position' => $position,
                    'name' => $source->name, 'unit_price' => $source->unit_price,
                    'unit_cost_snapshot' => $source->unit_cost_snapshot, ...CostBasis::snapshot($source)->columns(),
                    'quantity' => -$quantity,
                    'line_total' => Money::decimal(-$lineCents), 'discount_share' => 0,
                    'refund_of_order_item_id' => $source->id,
                    'return_disposition' => $disposition,
                ]);
                foreach ($source->modifiers as $modifier) {
                    $item->modifiers()->create([
                        'group_id' => $modifier->group_id, 'option_id' => $modifier->option_id,
                        'name' => $modifier->name, 'name_ar' => $modifier->name_ar, 'price_delta' => $modifier->price_delta,
                    ]);
                }
            }
            $this->restoreStock($original, $quote['lines'], $user, 'order', $refund->id, 'Refund '.$receipt);
            $cardSources = $quote['cardSources'] ?? [];
            foreach ($quote['payments'] as $part) {
                $method = $part['method'];
                $cents = $part['amountCents'];
                if ($method === 'card' && $cardSources) {
                    foreach ($cardSources as $index => $source) {
                        $payment = $refund->payments()->create([
                            'method' => 'card', 'amount' => Money::decimal(-$source['amountCents']),
                            'terminal_reference' => $input['terminalReturns'][$index]['terminalReference'] ?? null,
                        ]);
                        $cardSources[$index]['refundPaymentId'] = $payment->id;
                    }

                    continue;
                }
                $payment = $refund->payments()->create([
                    'method' => $method, 'amount' => Money::decimal(-$cents),
                    'terminal_reference' => $method === 'card' ? ($input['terminalReference'] ?? null) : null,
                    'customer_id' => in_array($method, ['debt', 'store_credit'], true) ? $customer?->id : null,
                ]);
                if ($method === 'cash') {
                    $this->cashLedger->record($session, 'refund', $payment->amount, 'payment', $payment->id, $user,
                        registerId: $registerId);
                } elseif ($method === 'debt' && $customer) {
                    $this->reduceDebt($store, $customer, $refund, $user, $cents, 'Refund '.$receipt);
                } elseif ($method === 'store_credit' && $customer) {
                    $this->storeCredit->issue($store, $customer, $refund, $user, $cents, 'Refund '.$receipt);
                }
            }

            if ($cardSources) {
                $refund->update(['refund_sources' => [...$quote['sources'], 'cardSources' => $cardSources]]);
            }
            $original->update([
                'status' => $quote['fullyReturned'] ? 'refunded' : 'partially_refunded',
                'refunded_amount' => Money::decimal(Money::cents($original->refunded_amount) + $refundCents),
            ]);
            $this->audit($store, $user, $input['mode'] === 'exchange' ? 'order.exchanged' : 'order.refunded', $refund->id, [
                'originalOrderId' => $original->id,
                'registerId' => $registerId, 'cashSessionId' => $session->id,
                'subjectId' => $original->id, 'number' => $receipt, 'documentId' => $refund->id, 'result' => 'posted',
                'exchangeOrderId' => $quote['exchangeOrderId'],
                'amount' => Money::decimal($refundCents),
                'sources' => $quote['sources'], 'payments' => $quote['payments'],
                ...($cardSources ? ['cardSources' => $cardSources, 'terminalReturns' => $input['terminalReturns'] ?? []] : []),
                'alternate' => $quote['alternate'], 'reason' => $input['reason'] ?? null,
                'reasonCode' => $input['reasonCode'],
            ], $requestMeta, TicketRecovery::key('refund', $operatorId, $key));

            $claim?->finish($user, $refund->id);

            return [$refund->load(['items.modifiers', 'payments']), true];
        }, 3);
    }

    /** The terminal preview and locked posting must agree, including linked exchanges and paid debt. */
    public function voidContext(Store $store, Order $order, bool $lock = false): array
    {
        if ($order->status !== 'completed' || $order->refund_of_order_id || $store->orders()->where('exchange_order_id', $order->id)->exists()) {
            throw ValidationException::withMessages(['orderId' => ['This order cannot be voided.']]);
        }
        $session = CashSession::query()->where('store_id', $store->id)->whereKey($order->cash_session_id)->when($lock, fn ($q) => $q->lockForUpdate())->first();
        if (! $session || $session->status !== 'open') {
            throw ValidationException::withMessages(['orderId' => ['Orders from a closed cash session cannot be voided. Use a refund.']]);
        }

        $customer = null;
        $debtCents = $order->payments->where('method', 'debt')->sum(fn ($payment) => Money::cents($payment->amount));
        if ($debtCents > 0) {
            $customer = Customer::query()->where('store_id', $store->id)->whereKey($order->customer_id)->when($lock, fn ($q) => $q->lockForUpdate())->firstOrFail();
            CollectionReturnClaim::ensureClear($store, $customer->id);
            if ($this->accounts->outstandingFor($customer, $order->id, $debtCents) < $debtCents) {
                throw ValidationException::withMessages(['orderId' => ['Part of the debt was collected. Use a refund.']]);
            }
        }

        $cards = CardReturns::forSale($order);
        if ($cards && ($order->refunded_amount || $store->orders()->where('refund_of_order_id', $order->id)->exists())) {
            throw ValidationException::withMessages(['orderId' => ['This order has already been returned.']]);
        }

        ReturnStock::check($order, null, $lock);

        return [$session, $debtCents, $customer, $cards?->destinations()];
    }

    public function void(Store $store, User $user, Order $order, array $input, array $requestMeta): Order
    {
        return DB::transaction(function () use ($store, $user, $order, $input, $requestMeta): Order {
            $reason = $input['reason'];
            $key = $requestMeta['key'] ?? null;
            $recovery = $requestMeta['cardRecovery'] ?? null;
            $operatorId = $recovery?->user_id ?? $user->id;
            $ticket = $key !== null ? TicketRecovery::key('void', $operatorId, $key) : null;
            $order = $store->orders()->whereKey($order->id)->with(['items', 'payments'])->lockForUpdate()->firstOrFail();
            if ($order->status === 'voided') {
                $prior = BusinessAuditLog::where('store_id', $store->id)->where('action', 'order.voided')->where('target_id', $order->id)->first();
                $registerId = $user->currentAccessToken()?->register_id;
                if ($ticket && $prior && ! $recovery && ($input['expectedRegisterId'] ?? null) === $registerId
                    && TicketRecovery::competingCashVoid($order, $prior, $ticket, $operatorId, $registerId)
                    && ! TicketRecovery::resolution($store, 'void', $operatorId, $key) && ! CardReturnClaim::byKey($store, $key)) {
                    throw ValidationException::withMessages([
                        'idempotencyKey' => ['This receipt was voided under another key.'],
                        'competingVoid' => ['Check the actual cash in this drawer and never pay again.'],
                    ]);
                }
                if (($ticket && ($ticket !== $prior?->reconciled_ticket
                    || $prior->metadata['registerId'] !== $registerId)) || $order->voided_by_user_id !== $user->id || $order->void_reason !== $reason
                    || ($prior?->metadata['terminalReference'] ?? null) !== ($input['terminalReference'] ?? null)
                    || CardReturns::proof($prior?->metadata ?? []) !== CardReturns::proof($input)
                    || ($prior?->metadata['terminalConfirmed'] ?? false) !== ($input['terminalConfirmed'] ?? false)) {
                    throw ValidationException::withMessages(['orderId' => ['This order was already voided with different details.']]);
                }

                if ($requestMeta['settlement'] ?? false) {
                    $this->verifyRecordedPayout($order, $requestMeta, $input);
                }

                return $order;
            }
            if ($key !== null && TicketRecovery::resolution($store, 'void', $operatorId, $key)) {
                throw ValidationException::withMessages(['reconciled' => ['The terminal action is already settled.']]);
            }
            if (! $recovery) {
                RegisterContext::forTicket($user, $store, $input);
            }
            [$session, $debtCents, $customer, $destinations] = $this->voidContext($store, $order, lock: true);
            $card = $order->payments->contains('method', 'card');
            if ($requestMeta['settlement'] ?? false) {
                $this->verifyRecordedPayout($order, $requestMeta, $input);
            }
            if ($card && ($input['terminalConfirmed'] ?? false) !== true) {
                throw ValidationException::withMessages(['terminalConfirmed' => ['Confirm reversal on the card terminal first.']]);
            }
            CardReturns::verify($destinations, $input);
            $claim = CardReturnClaim::forPosting($store, $order, $user, 'void', $key, $input, CardReturnClaim::voidPayments($order), $recovery, $destinations);
            $registerId = $claim ? $claim->register_id : $user->currentAccessToken()?->register_id;
            $this->restoreStock($order, null, $user, 'order_void', $order->id, 'Void '.$order->receipt_number);
            if ($customer) {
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
                    reasonNote: $reason, registerId: $registerId,
                );
            }
            $this->audit($store, $user, 'order.voided', $order->id, [
                'registerId' => $registerId, 'cashSessionId' => $session->id,
                'subjectId' => $order->id, 'documentId' => $order->id, 'result' => 'posted', 'number' => $order->receipt_number, 'amount' => $order->total,
                'reason' => $reason, 'terminalConfirmed' => $card ? true : null,
                'terminalReference' => $card ? ($input['terminalReference'] ?? null) : null,
                ...($destinations ? ['cardDestinations' => $destinations, 'terminalReturns' => $input['terminalReturns']] : []),
            ], $requestMeta, $ticket);

            $claim?->finish($user, $order->id);

            return $order->refresh()->load(['items.modifiers', 'payments']);
        }, 3);
    }

    private function verifyRecordedPayout(Order $order, array $meta, array $input): void
    {
        $cash = $order->payments->where('method', 'cash')->sum(fn ($part) => abs(Money::cents($part->amount)));
        $this->verifyPayout($meta, $input, $order->payments->contains('method', 'card'), $cash);
    }

    private function verifyPayout(array $meta, array $input, bool $card, int $cash): void
    {
        if ((! $card && (! $cash || ($input['terminalConfirmed'] ?? false) || isset($input['terminalReference'])))
            || $cash !== ($meta['returnedCashCents'] ?? 0)) {
            throw ValidationException::withMessages(['returnedCashCents' => ['Verify the exact cash and card amounts returned to the customer.']]);
        }
    }

    private function restoreStock(Order $sale, ?array $lines, User $user, string $type, string $id, string $note): void
    {
        foreach (ReturnStock::lines($sale, $lines) as [$source, $units]) {
            $product = Product::withTrashed()->where('store_id', $sale->store_id)->whereKey($source->product_id)->firstOrFail();
            $this->stock->adjust($product, $units / 1000, 'return', $note, $user, $type, $id, $source);
        }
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

    private function audit(Store $store, User $user, string $action, string $targetId, array $metadata, array $requestMeta, ?string $ticket): void
    {
        BusinessAuditLog::create([
            'store_id' => $store->id, 'user_id' => $user->id, 'action' => $action,
            'target_type' => 'order', 'target_id' => $targetId, 'metadata' => $metadata, 'reconciled_ticket' => $ticket,
            'ip_address' => $requestMeta['ip'] ?? null, 'user_agent' => $requestMeta['userAgent'] ?? null,
        ]);
    }
}
