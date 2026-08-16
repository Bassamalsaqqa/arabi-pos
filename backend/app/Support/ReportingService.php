<?php

namespace App\Support;

use App\Models\Store;
use Carbon\CarbonImmutable;
use Illuminate\Support\Collection;

class ReportingService
{
    public function report(Store $store, CarbonImmutable $from, CarbonImmutable $to): array
    {
        $current = $this->period($store, $from, $to);
        $days = $from->diffInDays($to) + 1;
        $previousTo = $from->subDay();
        $previousFrom = $previousTo->subDays($days - 1);
        $previous = $this->period($store, $previousFrom, $previousTo, false);

        return [
            'range' => $this->range($from, $to),
            ...$current,
            'comparison' => [
                'range' => $this->range($previousFrom, $previousTo),
                'summary' => $previous['summary'],
                'changes' => collect($current['summary'])->mapWithKeys(fn ($value, $key) => [
                    $key => $this->change((float) $value, (float) ($previous['summary'][$key] ?? 0)),
                ]),
            ],
            'exceptions' => $this->exceptions($store, $from, $to),
        ];
    }

    private function period(Store $store, CarbonImmutable $from, CarbonImmutable $to, bool $breakdowns = true): array
    {
        [$fromUtc, $toUtc] = StoreTime::rangeBoundsUtc($store, $from, $to);
        $orders = $store->orders()->with(['items', 'payments'])
            ->whereBetween('created_at', [$fromUtc, $toUtc])
            ->get();
        $financial = $orders->whereIn('status', ['completed', 'refunded', 'partially_refunded']);
        $sales = $financial->whereNull('refund_of_order_id');
        $refunds = $financial->whereNotNull('refund_of_order_id');
        $voids = $orders->where('status', 'voided');
        $items = $financial->flatMap(fn ($order) => $order->items->map(function ($item) use ($order) {
            $item->report_order = $order;

            return $item;
        }));
        $payments = $financial->flatMap(fn ($order) => $order->payments);
        $expenses = (float) $store->expenses()
            ->whereBetween('created_at', [$fromUtc, $toUtc])
            ->sum('amount');
        $grossMargin = (float) $items->sum(fn ($item) => $this->itemMargin($item));
        $summary = [
            'netSales' => round((float) $financial->sum('total'), 2),
            'grossSales' => round((float) $sales->sum('total'), 2),
            'orderCount' => $sales->count(),
            'averageOrderValue' => $sales->count() ? round((float) $sales->sum('total') / $sales->count(), 2) : 0,
            'discountAmount' => round((float) $sales->sum('discount'), 2),
            'refundAmount' => round(abs((float) $refunds->sum('total')), 2),
            'refundCount' => $refunds->count(),
            'voidAmount' => round((float) $voids->sum('total'), 2),
            'voidCount' => $voids->count(),
            'expenseAmount' => round($expenses, 2),
            'grossMargin' => round($grossMargin, 2),
            'estimatedProfit' => round($grossMargin - $expenses, 2),
        ];
        if (! $breakdowns) {
            return ['summary' => $summary];
        }

        return [
            'summary' => $summary,
            'payments' => collect(['cash', 'card', 'debt'])->map(fn (string $method) => [
                'method' => $method,
                'amount' => round((float) $payments->where('method', $method)->sum('amount'), 2),
            ])->values(),
            'products' => $this->itemBreakdown($items, fn ($item) => $item->product_id ?: 'deleted-'.$item->name, fn ($item) => [
                'id' => $item->product_id, 'name' => $item->name,
            ]),
            'categories' => $this->itemBreakdown($items, fn ($item) => $item->category_id_snapshot ?: 'uncategorized', fn ($item) => [
                'id' => $item->category_id_snapshot, 'name' => $item->category_name_snapshot ?: 'Uncategorized',
            ]),
            'hours' => $financial->groupBy(fn ($order) => $order->created_at->format('H:00'))
                ->map(fn ($rows, $hour) => [
                    'hour' => $hour, 'sales' => round((float) $rows->sum('total'), 2),
                    'orders' => $rows->whereNull('refund_of_order_id')->count(),
                ])->sortKeys()->values(),
            'cashiers' => $financial->groupBy('cashier_id')->map(fn ($rows, $cashierId) => [
                'cashierId' => $cashierId,
                'name' => $rows->first()->cashier_name ?: 'Former user',
                'sales' => round((float) $rows->sum('total'), 2),
                'orders' => $rows->whereNull('refund_of_order_id')->count(),
                'refunds' => $rows->whereNotNull('refund_of_order_id')->count(),
                'discountAmount' => round((float) $rows->whereNull('refund_of_order_id')->sum('discount'), 2),
            ])->sortByDesc('sales')->values(),
            'discounts' => $this->discounts($sales),
        ];
    }

    private function itemBreakdown(Collection $items, callable $key, callable $identity): Collection
    {
        return $items->groupBy($key)->map(function ($rows) use ($identity) {
            $base = $identity($rows->first());

            return [
                ...$base,
                'quantity' => round((float) $rows->sum('quantity'), 3),
                'sales' => round((float) $rows->sum(fn ($item) => (float) $item->line_total - (float) $item->discount_share), 2),
                'margin' => round((float) $rows->sum(fn ($item) => $this->itemMargin($item)), 2),
            ];
        })->sortByDesc('sales')->values();
    }

    private function itemMargin($item): float
    {
        return (float) $item->line_total
            - (float) $item->discount_share
            - ((float) $item->unit_cost_snapshot * (float) $item->quantity);
    }

    private function discounts(Collection $sales): Collection
    {
        $rows = collect();
        foreach ($sales as $order) {
            $lineDiscount = (float) $order->items->sum('line_discount');
            if ($order->discount_reason_code && (float) $order->discount > $lineDiscount) {
                $rows->push([
                    'reasonCode' => $order->discount_reason_code,
                    'amount' => round((float) $order->discount - $lineDiscount, 2), 'count' => 1,
                ]);
            }
            foreach ($order->items->whereNotNull('discount_reason_code') as $item) {
                $rows->push([
                    'reasonCode' => $item->discount_reason_code,
                    'amount' => round((float) $item->line_discount, 2), 'count' => 1,
                ]);
            }
        }

        return $rows->groupBy('reasonCode')->map(fn ($group, $reason) => [
            'reasonCode' => $reason, 'amount' => round((float) $group->sum('amount'), 2),
            'count' => $group->sum('count'),
        ])->values();
    }

    private function exceptions(Store $store, CarbonImmutable $from, CarbonImmutable $to): array
    {
        $items = collect();
        $threshold = (float) ($store->settings['discounts']['cashierMaxPercent'] ?? 10);
        [$fromUtc, $toUtc] = StoreTime::rangeBoundsUtc($store, $from, $to);
        foreach ($store->cashSessions()->where('status', 'closed')
            ->whereBetween('closed_at', [$fromUtc, $toUtc])
            ->where(fn ($query) => $query->where('difference', '<', -0.009)->orWhere('difference', '>', 0.009))
            ->get() as $session) {
            $items->push($this->exception('cash_variance', abs((float) $session->difference) >= 5 ? 'high' : 'medium', $session->id, (float) $session->difference, $session->closed_at));
        }
        foreach ($store->products()->where('track_stock', true)->where('stock_qty', '<', 0)->get() as $product) {
            $items->push($this->exception('negative_stock', 'high', $product->id, (float) $product->stock_qty, $product->updated_at));
        }
        $orders = $store->orders()->whereBetween('created_at', [$fromUtc, $toUtc])->get();
        foreach ($orders->whereNull('refund_of_order_id')->whereIn('status', ['completed', 'refunded', 'partially_refunded']) as $order) {
            $percent = (float) $order->subtotal > 0 ? (float) $order->discount / (float) $order->subtotal * 100 : 0;
            if ($percent > $threshold) {
                $items->push($this->exception('high_discount', 'medium', $order->id, round($percent, 2), $order->created_at));
            }
        }
        foreach ($orders->whereNotNull('refund_of_order_id') as $refund) {
            $items->push($this->exception('refund', 'medium', $refund->id, abs((float) $refund->total), $refund->created_at));
        }
        foreach ($store->customers()->where('total_debt', '>', 0)->get() as $customer) {
            $items->push($this->exception('customer_debt', 'medium', $customer->id, (float) $customer->total_debt, $customer->updated_at));
        }
        foreach ($store->supplierBills()->whereIn('status', ['unpaid', 'partial'])->whereDate('due_date', '<', StoreTime::today($store))->get() as $bill) {
            $items->push($this->exception('overdue_bill', 'high', $bill->id, (float) $bill->remaining_amount, $bill->due_date));
        }
        foreach ($store->integrationIncidents()->whereNull('resolved_at')->get() as $incident) {
            $items->push([
                ...$this->exception('integration_failure', 'high', $incident->id, 0, $incident->occurred_at),
                'integration' => $incident->integration,
                'operation' => $incident->operation,
                'message' => $incident->message,
            ]);
        }

        return [
            'items' => $items->sortByDesc(fn (array $item) => [$item['severity'] === 'high' ? 2 : 1, $item['occurredAt']])->values(),
            'counts' => [
                'high' => $items->where('severity', 'high')->count(),
                'medium' => $items->where('severity', 'medium')->count(),
                'total' => $items->count(),
            ],
        ];
    }

    private function exception(string $type, string $severity, string $entityId, float $value, $date): array
    {
        return [
            'id' => $type.'-'.$entityId, 'type' => $type, 'severity' => $severity,
            'entityId' => $entityId, 'value' => round($value, 2),
            'occurredAt' => $date?->toISOString(),
        ];
    }

    private function change(float $current, float $previous): ?float
    {
        return abs($previous) < 0.00001 ? ($current === 0.0 ? 0 : null) : round(($current - $previous) / abs($previous) * 100, 2);
    }

    private function range(CarbonImmutable $from, CarbonImmutable $to): array
    {
        return ['from' => $from->format('Y-m-d'), 'to' => $to->format('Y-m-d'), 'days' => $from->diffInDays($to) + 1];
    }
}
