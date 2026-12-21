<?php

namespace App\Support;

use App\Models\Store;
use App\Models\SupplierBill;
use App\Models\SupplierBillPayment;
use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Validation\ValidationException;

/** Evaluate a whole list together. A write must repeat this review under the store and bill locks. */
final class SupplierPaymentReversals
{
    public readonly CarbonImmutable $postedAt;

    public readonly int $closes;

    private array $eligible = [];

    private array $closed = [];

    public function __construct(Store $store, Collection $bills)
    {
        $bills->loadMissing([
            'credits.credit',
            'payments.drawerEntries' => fn ($query) => $query->where('store_id', $store->id)
                ->select(['id', 'source_id', 'source_type', 'type', 'amount', 'currency', 'cash_session_id', 'created_by_user_id']),
        ]);
        $period = $store->cashSessions()->toBase()->selectRaw("
            MAX(CASE WHEN status = 'open' AND closed_at IS NULL THEN id END) AS active_id,
            MAX(CASE WHEN status = 'open' AND closed_at IS NULL THEN opened_at END) AS active_opened_at,
            COUNT(CASE WHEN status = 'open' THEN 1 END) AS open_count,
            COUNT(CASE WHEN (status = 'closed' AND closed_at IS NULL) OR (status = 'open' AND closed_at IS NOT NULL) THEN 1 END) AS unclear,
            MAX(closed_at) AS closed_through, COUNT(closed_at) AS closes")->first();
        $this->closes = (int) $period->closes;
        $this->postedAt = CarbonImmutable::now('UTC');
        $start = $this->postedAt->setTimezone(StoreTime::timezone($store))->startOfDay()->utc();

        if ($period->unclear || $period->open_count > 1) {
            return;
        }
        $openedAt = $period->active_opened_at ? CarbonImmutable::parse($period->active_opened_at, 'UTC') : null;
        foreach ($bills as $bill) {
            if ($bill->needs_review || ! $this->consistent($store, $bill)) {
                continue;
            }
            $reversed = $bill->payments->pluck('reversal_of_id')->filter()->flip();
            foreach ($bill->payments as $payment) {
                if ($payment->reversal_of_id || $reversed->has($payment->id)) {
                    continue;
                }
                $open = $payment->method === 'cash'
                    ? $payment->cash_session_id === $period->active_id && $openedAt !== null
                        && $payment->paid_at->gte($openedAt) && $payment->paid_at->lte($this->postedAt)
                    : $this->inCurrentPeriod($payment, $start, $period->closed_through);
                if ($open) {
                    $this->eligible[$payment->id] = true;
                } else {
                    $this->closed[$payment->id] = true;
                }
            }
        }
    }

    public function canReverse(SupplierBillPayment $payment): bool
    {
        return isset($this->eligible[$payment->id]);
    }

    public function assertEligible(SupplierBillPayment $payment): void
    {
        if (isset($this->closed[$payment->id])) {
            throw ValidationException::withMessages(['paymentPeriod' => ['This supplier payment belongs to a closed period.']]);
        }
        if (! $this->canReverse($payment)) {
            throw ValidationException::withMessages(['supplierPayment' => ['Review the original payment and bill before correcting it.']]);
        }
    }

    private function inCurrentPeriod(SupplierBillPayment $payment, CarbonImmutable $start, ?string $lastClose): bool
    {
        if (! $payment->paid_at->betweenIncluded($start, $this->postedAt)) {
            return false;
        }
        if ($payment->closed_sessions_at_posting !== null) {
            return $payment->closed_sessions_at_posting === $this->closes;
        }

        // Without a close count, a shared timestamp cannot establish which command happened first.
        return $payment->created_at?->betweenIncluded($start, $this->postedAt)
            && ($lastClose === null || ($payment->paid_at->toDateTimeString() > $lastClose && $payment->created_at->toDateTimeString() > $lastClose));
    }

    private function consistent(Store $store, SupplierBill $bill): bool
    {
        $paid = Money::cents($bill->paid_amount);
        $credited = Money::cents($bill->credited_amount);
        $due = Money::cents($bill->remaining_amount);
        if (min($paid, $credited, $due) < 0 || $paid + $credited + $due !== Money::cents($bill->total_amount)
            || $bill->status !== ($due === 0 ? 'paid' : ($paid + $credited > 0 ? 'partial' : 'unpaid'))
            || $bill->credits->sum(fn ($row) => Money::cents($row->amount)) !== $credited
            || $bill->payments->sum(fn ($row) => Money::cents($row->amount)) !== $paid) {
            return false;
        }
        foreach ($bill->credits as $row) {
            if ($row->amount <= 0 || $row->credit->currency !== $store->currency || $row->credit->store_id !== $store->id
                || $row->credit->supplier_id !== $bill->supplier_id) {
                return false;
            }
        }
        $payments = $bill->payments->keyBy('id');
        foreach ($payments as $row) {
            if ($row->currency !== $store->currency || ! $this->matchesDrawer($row)) {
                return false;
            }
            if ($row->reversal_of_id === null) {
                if ($row->amount <= 0) {
                    return false;
                }

                continue;
            }
            $original = $payments->get($row->reversal_of_id);
            if (! $original || $original->reversal_of_id || $row->method !== $original->method
                || $row->cash_session_id !== $original->cash_session_id || Money::cents($row->amount) !== -Money::cents($original->amount)) {
                return false;
            }
        }

        return true;
    }

    private function matchesDrawer(SupplierBillPayment $row): bool
    {
        if ($row->method !== 'cash') {
            return in_array($row->method, ['card', 'transfer'], true) && $row->cash_session_id === null && $row->drawerEntries->isEmpty();
        }
        $event = $row->drawerEntries->first();

        return $row->cash_session_id !== null && $row->drawerEntries->count() === 1
            && $event->cash_session_id === $row->cash_session_id && $event->created_by_user_id === $row->created_by_user_id
            && $event->source_type === ($row->reversal_of_id ? 'supplier_bill_reversal' : 'supplier_bill_payment')
            && $event->type === ($row->reversal_of_id ? 'supplier_payment_reversal' : 'supplier_payment')
            && ($event->currency === null || $event->currency === $row->currency)
            && Money::cents($event->amount) === -Money::cents($row->amount);
    }
}
