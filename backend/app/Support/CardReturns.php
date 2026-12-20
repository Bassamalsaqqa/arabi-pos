<?php

namespace App\Support;

use App\Models\Order;
use Illuminate\Validation\ValidationException;

/** A new instance for each preview or locked write. Never identify a card by its optional reference. */
final class CardReturns
{
    private function __construct(private array $cards) {}

    public static function forSale(Order $sale): ?self
    {
        $payments = $sale->payments->where('method', 'card')->sortBy('id', SORT_STRING);
        if ($payments->count() < 2) {
            return null;
        }
        if ($payments->count() > 10 || $sale->payments->sum(fn ($payment) => Money::cents($payment->amount)) !== Money::cents($sale->total)) {
            self::inconsistent();
        }
        $cards = [];
        foreach ($payments as $payment) {
            $cents = Money::cents($payment->amount);
            if ($cents <= 0) {
                self::inconsistent();
            }
            $cards[$payment->id] = ['paymentId' => $payment->id, 'amountCents' => $cents, 'terminalReference' => $payment->terminal_reference];
        }

        return new self($cards);
    }

    public function deduct(Order $refund, int $amount): void
    {
        // An aggregate card refund or an unsourced mixed payout cannot tell us which cards remain.
        $snapshot = $refund->refund_sources;
        $parts = $snapshot['cardSources'] ?? [];
        $payouts = $refund->payments->where('method', 'card')->keyBy('id');
        $paidToCards = $payouts->isNotEmpty();
        if ((! $snapshot && Money::cents($refund->total) !== 0) || ! is_array($parts) || ! array_is_list($parts)
            || (! $paidToCards && $amount && $refund->payments->contains(fn ($payment) => $payment->method !== 'store_credit'))) {
            self::inconsistent();
        }
        $seen = [];
        foreach ($parts as $part) {
            $id = $part['paymentId'] ?? null;
            $cents = $part['amountCents'] ?? null;
            if (! is_string($id) || ! isset($this->cards[$id]) || isset($seen[$id]) || ! is_int($cents)
                || $cents <= 0 || $cents > $this->cards[$id]['amountCents']) {
                self::inconsistent();
            }
            $seen[$id] = true;
            $paymentId = $part['refundPaymentId'] ?? null;
            if ($paidToCards) {
                if (! is_string($paymentId) || ! $payouts->has($paymentId) || -Money::cents($payouts->pull($paymentId)->amount) !== $cents) {
                    self::inconsistent();
                }
            } elseif ($paymentId !== null) {
                self::inconsistent();
            }
            $this->cards[$id]['amountCents'] -= $cents;
            $amount -= $cents;
        }
        if ($amount !== 0 || $payouts->isNotEmpty()) {
            self::inconsistent();
        }
    }

    /** Consume in ascending payment ID order, skipping exhausted cards. A void takes all cards. */
    public function destinations(?int $amount = null): array
    {
        $amount ??= array_sum(array_column($this->cards, 'amountCents'));
        $parts = [];
        foreach ($this->cards as $card) {
            $cents = min($amount, $card['amountCents']);
            if ($cents > 0) {
                $parts[] = ['paymentId' => $card['paymentId'], 'amountCents' => $cents, 'terminalReference' => $card['terminalReference']];
                $amount -= $cents;
            }
        }
        if ($amount !== 0) {
            self::inconsistent();
        }

        return $parts;
    }

    public static function rules(bool $resolving = false): array
    {
        return [
            'terminalReturns' => [...($resolving ? ['prohibited_if:decision,cancelled'] : []), 'sometimes', 'array', 'list', 'max:10'],
            'terminalReturns.*' => ['required', 'array:paymentId,amountCents,terminalConfirmed,terminalReference'],
            'terminalReturns.*.paymentId' => ['required', 'ulid', 'distinct:strict'],
            'terminalReturns.*.amountCents' => ['required', 'integer', 'min:1', 'max:'.Money::MAX_CENTS],
            'terminalReturns.*.terminalConfirmed' => ['required', 'boolean'],
            'terminalReturns.*.terminalReference' => ['nullable', 'string', 'max:80'],
        ];
    }

    public static function verify(?array $destinations, array $input): void
    {
        $proof = $input['terminalReturns'] ?? [];
        if (count($proof) !== count($destinations ?? [])) {
            self::rejectProof();
        }
        if ($destinations !== null && (isset($input['terminalReference']) || (! $destinations && ($input['terminalConfirmed'] ?? false)))) {
            self::rejectProof();
        }
        foreach ($destinations ?? [] as $index => $part) {
            $row = $proof[$index];
            if ($row['paymentId'] !== $part['paymentId'] || $row['amountCents'] !== $part['amountCents'] || $row['terminalConfirmed'] !== true) {
                self::rejectProof();
            }
        }
    }

    /** MySQL JSON may reorder object keys. Keep list order and scalar types significant on retry. */
    public static function proof(array $data): array
    {
        return self::orderedFields($data['terminalReturns'] ?? []);
    }

    public static function orderedFields(?array $rows): ?array
    {
        if ($rows === null) {
            return null;
        }

        return array_map(static function (array $row) {
            ksort($row);

            return $row;
        }, $rows);
    }

    private static function rejectProof(): never
    {
        throw ValidationException::withMessages(['terminalReturns' => ['Confirm each original card and the exact return amount.']]);
    }

    private static function inconsistent(): never
    {
        throw ValidationException::withMessages(['originalOrderId' => ['The original card payments and returns do not reconcile. Ask a manager to review them.']]);
    }
}
