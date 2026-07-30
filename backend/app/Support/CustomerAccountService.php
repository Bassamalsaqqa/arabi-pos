<?php

namespace App\Support;

use App\Models\Customer;
use Carbon\CarbonInterface;
use Illuminate\Support\Collection;

class CustomerAccountService
{
    /**
     * Allocate payments against the oldest charges and return outstanding aging.
     *
     * @return array{current: float, days1To30: float, days31To60: float, days61Plus: float, overdue: float}
     */
    public function aging(Customer $customer, ?CarbonInterface $asOf = null): array
    {
        $asOf ??= now();
        $movements = $customer->debtMovements()->orderBy('created_at')->orderBy('id')->get();
        $charges = [];

        foreach ($movements as $movement) {
            $amount = Money::cents($movement->amount);
            if ($movement->type === 'charge') {
                $charges[] = ['remaining' => $amount, 'dueAt' => $movement->due_at];

                continue;
            }

            foreach ($charges as &$charge) {
                if ($amount <= 0) {
                    break;
                }
                $applied = min($amount, $charge['remaining']);
                $charge['remaining'] -= $applied;
                $amount -= $applied;
            }
            unset($charge);
        }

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
            $days = $dueAt->startOfDay()->diffInDays($asOf->copy()->startOfDay());
            $key = $days <= 30 ? 'days1To30' : ($days <= 60 ? 'days31To60' : 'days61Plus');
            $buckets[$key] += $charge['remaining'];
            $buckets['overdue'] += $charge['remaining'];
        }

        return collect($buckets)->map(fn (int $cents) => Money::decimal($cents))->all();
    }

    public function enrich(Collection $customers): Collection
    {
        return $customers->map(function (Customer $customer): Customer {
            $customer->setAttribute('aging', $this->aging($customer));

            return $customer;
        });
    }
}
