<?php

namespace App\Support;

use App\Models\Customer;
use App\Models\CustomerDebtMovement;
use App\Models\Store;
use Carbon\CarbonImmutable;
use Carbon\CarbonInterface;
use Illuminate\Support\Collection;
use Illuminate\Validation\ValidationException;

class CustomerAccountService
{
    public function totals(Store $store): object
    {
        return $store->customers()->selectRaw('COUNT(*) AS customers, SUM(total_debt) AS debt, SUM(store_credit_balance) AS credit,
            COUNT(CASE WHEN total_debt > 0 THEN 1 END) AS debtors')->toBase()->first();
    }

    /**
     * Age allocated principal by branch calendar date. The due instant still decides whether it is overdue.
     *
     * @param  array<string, array{remaining: int, dueAt: CarbonInterface|null}>  $charges
     * @return array{current: float, days1To30: float, days31To60: float, days61Plus: float, overdue: float}
     */
    public function aging(array $charges, Store $store, CarbonInterface $asOf): array
    {
        $zone = StoreTime::timezone($store);
        $localNow = CarbonImmutable::instance($asOf)->setTimezone($zone);
        $buckets = ['current' => 0, 'days1To30' => 0, 'days31To60' => 0, 'days61Plus' => 0, 'overdue' => 0];
        foreach ($charges as $charge) {
            if ($charge['remaining'] <= 0) {
                continue;
            }
            $dueAt = $charge['dueAt'];
            if (! $dueAt || $dueAt->greaterThanOrEqualTo($asOf)) {
                $buckets['current'] += $charge['remaining'];

                continue;
            }
            // StoreTime::days includes both dates. We need the number of midnights crossed.
            $days = StoreTime::days(CarbonImmutable::instance($dueAt)->setTimezone($zone), $localNow) - 1;
            $key = $days <= 30 ? 'days1To30' : ($days <= 60 ? 'days31To60' : 'days61Plus');
            $buckets[$key] += $charge['remaining'];
            $buckets['overdue'] += $charge['remaining'];
        }

        return collect($buckets)->map(fn (int $cents) => Money::decimal($cents))->all();
    }

    public function outstandingFor(Customer $customer, string $orderId, int $originalDebt): int
    {
        $charges = $this->charges($customer, true);
        if (($charges[$orderId]['original'] ?? null) !== $originalDebt
            || array_sum(array_column($charges, 'remaining')) !== Money::cents($customer->total_debt)) {
            $this->inconsistent();
        }

        return $charges[$orderId]['remaining'];
    }

    /** Capture exactly which FIFO invoices this collection settled under the store lock. */
    public function collectionSources(Customer $customer, int $amount): array
    {
        $invoices = [];
        foreach ($this->charges($customer) as $charge) {
            $applied = min($amount, $charge['remaining']);
            if ($applied && $charge['orderId']) {
                $invoices[$charge['orderId']] = ['paidCents' => $applied];
            }
            $amount -= $applied;
            if ($amount === 0) {
                break;
            }
        }
        if ($invoices) {
            $returned = $customer->orders()->where('store_id', $customer->store_id)
                ->whereIn('id', array_keys($invoices))->pluck('refunded_amount', 'id');
            foreach (array_keys($invoices) as $id) {
                if (! $returned->has($id)) {
                    $this->inconsistent();
                }
                $invoices[$id]['returnedCents'] = Money::cents($returned[$id]);
            }
        }

        return $invoices;
    }

    /** The affected invoices and latest balance are checked again under the branch lock. */
    public function returnable(Store $store, Customer $customer, string $movementId): CustomerDebtMovement
    {
        $last = $customer->debtMovements()->where('store_id', $store->id)->latest()->orderByDesc('id')->lockForUpdate()->first();
        if ($last?->id !== $movementId || ! $this->canReverse($store, $customer, $last)) {
            throw ValidationException::withMessages(['movement' => ['The collection is closed or another entry depends on it.']]);
        }

        return $last;
    }

    public function canReverse(Store $store, Customer $customer, CustomerDebtMovement $latest): bool
    {
        $invoices = $latest->receipt_snapshot['invoices'] ?? null;
        if ($latest->source !== 'collection' || ! in_array($latest->method, ['cash', 'card', 'transfer'], true)
            || Money::cents($latest->amount) <= 0 || $invoices === null || ! $customer->active
            || Money::cents($latest->balance_after) !== Money::cents($customer->total_debt)) {
            return false;
        }
        if ($latest->method === 'cash' && ! $store->cashSessions()->whereKey($latest->cash_session_id)->where('status', 'open')->exists()) {
            return false;
        }
        if (! $invoices) {
            return true;
        }
        $orders = $customer->orders()->where('store_id', $store->id)
            ->whereIn('id', array_keys($invoices))->get(['id', 'status', 'refunded_amount']);

        return $orders->count() === count($invoices)
            && $orders->every(fn ($order) => $order->status !== 'voided'
                && Money::cents($order->refunded_amount) === $invoices[$order->id]['returnedCents']);
    }

    private function inconsistent(): never
    {
        throw ValidationException::withMessages(['customerId' => ['The debt history needs review before any payout.']]);
    }

    private function charges(Customer $customer, bool $strict = false): array
    {
        $rows = $customer->relationLoaded('debtMovements')
            ? $customer->debtMovements
            : $customer->debtMovements()->with('order:id,refund_of_order_id')->orderBy('created_at')->orderBy('id')->get();
        $charges = [];
        $reversed = $rows->pluck('reversal_of_id')->filter()->flip();
        foreach ($rows as $row) {
            if ($row->reversal_of_id || $reversed->has($row->id)) {
                continue;
            }
            $this->allocate($charges, $row, $strict);
        }

        return $charges;
    }

    private function allocate(array &$charges, CustomerDebtMovement $row, bool $strict): void
    {
        $amount = Money::cents($row->amount);
        if ($row->type === 'charge') {
            $key = $row->order_id ?? $row->id;
            if ($strict && isset($charges[$key])) {
                $this->inconsistent();
            }
            $charges[$key] = ['remaining' => $amount, 'original' => $amount, 'orderId' => $row->order_id, 'dueAt' => $row->due_at];

            return;
        }
        // Old returns sometimes reduced unrelated debt. Age their residual
        // FIFO, but never infer a cash payout from that ambiguous history.
        if ($row->order_id) {
            $source = $row->order?->refund_of_order_id ?? $row->order_id;
            if (isset($charges[$source])) {
                $applied = min($charges[$source]['remaining'], $amount);
                $charges[$source]['remaining'] -= $applied;
                $amount -= $applied;
            }
            if (! $amount) {
                return;
            }
            if ($strict) {
                $this->inconsistent();
            }
        }
        foreach ($charges as &$charge) {
            $applied = min($amount, $charge['remaining']);
            $charge['remaining'] -= $applied;
            $amount -= $applied;
            if (! $amount) {
                break;
            }
        }
        unset($charge);
        if ($strict && $amount !== 0) {
            $this->inconsistent();
        }
    }

    public function overdue(Store $store, ?CarbonInterface $asOf = null): float
    {
        $asOf ??= now();
        $total = 0;
        $store->customers()->where('total_debt', '>', 0)->select(['id', 'total_debt'])
            ->chunkById(250, function ($rows) use (&$total, $store, $asOf): void {
                foreach ($this->enrich($rows, $store, $asOf) as $row) {
                    $total += Money::cents($row->aging['overdue']);
                }
            });

        return Money::decimal($total);
    }

    public function enrich(Collection $customers, Store $store, CarbonInterface $asOf): Collection
    {
        $empty = $this->aging([], $store, $asOf);
        foreach ($customers as $customer) {
            $customer->setAttribute('aging', $empty);
        }
        $indebted = $customers->filter(fn (Customer $customer) => $customer->total_debt > 0)->keyBy('id');
        if ($indebted->isEmpty()) {
            return $customers;
        }

        // Keep receipt JSON out of the FIFO scan. Exclude both halves of a return or
        // correction before chunking, even when they fall in different batches.
        $rows = CustomerDebtMovement::query()->where('store_id', $store->id)
            ->whereIn('customer_id', $indebted->keys())->whereNull('reversal_of_id')
            ->whereNotExists(fn ($q) => $q->selectRaw('1')->from('customer_debt_movements as offsets')
                ->whereColumn('offsets.reversal_of_id', 'customer_debt_movements.id')
                ->whereColumn('offsets.store_id', 'customer_debt_movements.store_id')
                ->whereColumn('offsets.customer_id', 'customer_debt_movements.customer_id'))
            ->select(['id', 'customer_id', 'order_id', 'type', 'amount', 'due_at'])
            ->with(['order' => fn ($q) => $q->where('store_id', $store->id)->select(['id', 'refund_of_order_id'])])
            ->orderBy('customer_id')->orderBy('created_at')->orderBy('id')->lazy(500);

        $current = null;
        $charges = [];
        foreach ($rows as $row) {
            if ($row->customer_id !== $current) {
                if ($current !== null) {
                    $indebted[$current]->setAttribute('aging', $this->aging($charges, $store, $asOf));
                }
                $charges = [];
                $current = $row->customer_id;
            }
            $this->allocate($charges, $row, false);
        }
        if ($current !== null) {
            $indebted[$current]->setAttribute('aging', $this->aging($charges, $store, $asOf));
        }

        return $customers;
    }
}
