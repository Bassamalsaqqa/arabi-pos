<?php

namespace App\Support;

use App\Models\Store;
use Carbon\CarbonImmutable;
use DateTimeZone;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

final class ReportingService
{
    // Sales and costs are summed as cents and thousandths of cents, respectively.
    // Damaged or discarded returns give the buyer money but restore no asset.
    private const ITEM_TOTALS = "COUNT(*) AS line_count, COUNT(i.unit_cost_snapshot) AS known_lines,
        SUM(ROUND(i.line_total * 100) - ROUND(i.discount_share * 100)) AS sales_cents,
        SUM(CASE WHEN o.refund_of_order_id IS NULL OR i.return_disposition = 'restock'
            THEN ROUND(i.unit_cost_snapshot * 100) * ROUND(i.quantity * 1000) ELSE 0 END) AS cost_milli";

    public function daily(Store $store, CarbonImmutable $date, bool $allProducts = false): array
    {
        return DB::transaction(function () use ($store, $date, $allProducts) {
            $ledger = new PeriodLedger($store, StoreTime::rangeBoundsUtc($store, $date, $date));
            $period = $this->period($ledger);
            $summary = $period['summary'];
            $net = $period['payments']->pluck('amount', 'method');

            return [
                'date' => $date->toDateString(), 'asOf' => now()->toISOString(), 'summary' => $summary,
                'totalSales' => $summary['netSales'], 'totalOrders' => $summary['orderCount'],
                'totalCash' => $net['cash'], 'totalCard' => $net['card'], 'totalDebt' => $net['debt'], 'totalCredit' => $net['store_credit'],
                'totalDiscount' => $summary['discountAmount'], 'totalExpenses' => $summary['expenseAmount'],
                'estimatedProfit' => $summary['estimatedProfit'],
                'topProducts' => $this->items($ledger, false, $allProducts ? null : 5)->map(fn (array $row) => [
                    'productId' => $row['id'], 'name' => $row['name'], 'nameAr' => $row['nameAr'],
                    'quantity' => $row['quantity'], 'total' => $row['sales'],
                ]),
                'discountBreakdown' => $this->discounts($ledger),
            ];
        });
    }

    public function report(Store $store, CarbonImmutable $from, CarbonImmutable $to, bool $export = false): array
    {
        return DB::transaction(function () use ($store, $from, $to, $export) {
            $ledger = new PeriodLedger($store, StoreTime::rangeBoundsUtc($store, $from, $to));
            $period = $this->period($ledger);
            $previousFrom = $from->subDays(StoreTime::days($from, $to));
            $previousTo = $from->subDay();
            $prior = $this->period(new PeriodLedger($store, StoreTime::rangeBoundsUtc($store, $previousFrom, $previousTo)))['summary'];
            $today = StoreTime::today($store);
            $live = $to->toDateString() === $today;
            $changes = [];
            foreach ($period['summary'] as $key => $value) {
                $previous = $prior[$key];
                $changes[$key] = $value === null || $previous === null || $previous == 0
                    ? null : round(($value - $previous) / abs($previous) * 100, 2);
            }

            return [
                'range' => $this->range($from, $to), 'asOf' => now()->toISOString(),
                ...$period,
                'comparison' => ['range' => $this->range($previousFrom, $previousTo), 'summary' => $prior, 'changes' => $changes],
                'products' => $this->items($ledger), 'categories' => $this->items($ledger, true),
                'hours' => $this->hours($ledger), 'cashiers' => $this->cashiers($ledger),
                'discounts' => $this->discounts($ledger),
                'exceptions' => ReportExceptions::for($ledger, $live, $export),
                'current' => $live ? [
                    'outstandingBills' => round((float) $store->supplierBills()->sum('remaining_amount'), 2),
                    'customerDebt' => round((float) $store->customers()->sum('total_debt'), 2),
                    'lowStock' => $store->products()->where('active', true)->where('track_stock', true)
                        ->whereColumn('stock_qty', '<=', 'low_stock_threshold')->count(),
                ] : null,
            ];
        });
    }

    public function period(PeriodLedger $ledger): array
    {
        $sales = SalesTotals::for($ledger->orders());
        $activity = $ledger->amounts();
        $items = $this->lines($ledger)->selectRaw(self::ITEM_TOTALS.', COUNT(DISTINCT o.id) AS documents')->first();
        $margin = (int) $items->documents === $sales['orders'] + $sales['refunds']
            && (int) $items->sales_cents === Money::cents($sales['totalSales']) ? $this->margin($items) : null;
        $summary = [
            'netSales' => $sales['totalSales'], 'grossSales' => $sales['grossSales'],
            'orderCount' => $sales['orders'], 'averageOrderValue' => $sales['averageSale'],
            'discountAmount' => $sales['discounts'], 'refundAmount' => $sales['returns'], 'refundCount' => $sales['refunds'],
            'cashReceived' => $sales['cashReceived'], 'cashReturned' => $sales['cashReturned'],
            'creditRedeemed' => $sales['creditRedeemed'], 'creditIssued' => $sales['creditIssued'],
            'debtAdded' => $sales['debtAdded'], 'debtReturned' => $sales['debtReturned'],
            ...$activity,
            'costKnownLines' => (int) $items->known_lines, 'costLines' => (int) $items->line_count,
            'grossMargin' => $margin,
            'estimatedProfit' => $margin === null ? null : Money::decimal(Money::cents($margin) - Money::cents($activity['expenseAmount'])),
        ];
        $payments = collect(['cash' => 'cashSales', 'card' => 'cardSales', 'debt' => 'debtSales', 'store_credit' => 'storeCreditSales'])
            ->map(fn ($key, $method) => ['method' => $method, 'amount' => $sales[$key]])->values();

        return ['summary' => $summary, 'payments' => $payments];
    }

    private function range(CarbonImmutable $from, CarbonImmutable $to): array
    {
        return ['from' => $from->toDateString(), 'to' => $to->toDateString(), 'days' => StoreTime::days($from, $to)];
    }

    private function lines(PeriodLedger $ledger): Builder
    {
        return $ledger->orders()->join('order_items as i', 'i.order_id', '=', 'o.id');
    }

    private function margin(object $row): ?float
    {
        return (int) $row->line_count === (int) $row->known_lines
            ? Money::decimal((int) $row->sales_cents - (int) round($row->cost_milli / 1000)) : null;
    }

    private function items(PeriodLedger $ledger, bool $categories = false, ?int $limit = null): Collection
    {
        $key = $categories ? 'i.category_id_snapshot' : 'i.product_id';
        $name = $categories ? 'i.category_name_snapshot' : 'i.name';
        $arabic = $categories ? 'NULL' : 'MAX(i.name_ar)';
        $query = $this->lines($ledger)
            ->selectRaw("$key AS entity_id, MAX($name) AS display_name, $arabic AS arabic_name,
                SUM(ROUND(i.quantity * 1000)) AS units, ".self::ITEM_TOTALS)
            ->groupBy($key)->groupByRaw("CASE WHEN $key IS NULL THEN $name END")
            ->orderByDesc('sales_cents')->orderBy('display_name')->orderBy('entity_id');
        if ($limit !== null) {
            $query->limit($limit);
        }

        return $query->get()->map(fn ($row) => [
            'id' => $row->entity_id, 'name' => $row->display_name, 'nameAr' => $row->arabic_name,
            'quantity' => (int) $row->units / 1000, 'sales' => Money::decimal((int) $row->sales_cents), 'margin' => $this->margin($row),
        ]);
    }

    private function hours(PeriodLedger $ledger): Collection
    {
        $zone = new DateTimeZone(StoreTime::timezone($ledger->store));
        [$start, $end] = $ledger->bounds;
        $transitions = $zone->getTransitions($start->timestamp, $end->timestamp) ?: [];
        $fractional = collect($transitions)->contains(fn ($row) => $row['offset'] % 3600 || ($row['ts'] !== $start->timestamp && $row['ts'] % 3600));
        $width = $fractional ? 16 : 13;
        // The hosting database need not have timezone tables installed. Fold UTC
        // buckets only after conversion so both occurrences of a local hour count.
        $buckets = $ledger->orders()->selectRaw("SUBSTR(o.created_at, 1, $width) AS bucket,
            SUM(o.total) AS sales, COUNT(*) - COUNT(o.refund_of_order_id) AS orders")
            ->groupBy('bucket')->get();
        $hours = [];
        foreach ($buckets as $bucket) {
            $key = CarbonImmutable::parse($bucket->bucket.($fractional ? ':00' : ':00:00'), 'UTC')->setTimezone($zone)->format('H:00');
            $hours[$key] ??= ['hour' => $key, 'sales' => 0, 'orders' => 0];
            $hours[$key]['sales'] += Money::cents($bucket->sales);
            $hours[$key]['orders'] += (int) $bucket->orders;
        }

        return collect($hours)->sortKeys()->map(fn ($hour) => [...$hour, 'sales' => Money::decimal($hour['sales'])])->values();
    }

    private function cashiers(PeriodLedger $ledger): Collection
    {
        return $ledger->orders()->selectRaw('o.cashier_id, MAX(o.cashier_name) AS name, SUM(o.total) AS sales,
            COUNT(*) - COUNT(o.refund_of_order_id) AS sales_count, COUNT(o.refund_of_order_id) AS refunds,
            SUM(CASE WHEN o.refund_of_order_id IS NULL THEN o.discount ELSE 0 END) AS discount_amount')
            ->groupBy('o.cashier_id')->orderByDesc('sales')->orderBy('o.cashier_id')->get()->map(fn ($row) => [
                'cashierId' => $row->cashier_id, 'name' => $row->name, 'sales' => round((float) $row->sales, 2),
                'orders' => (int) $row->sales_count, 'refunds' => (int) $row->refunds,
                'discountAmount' => round((float) $row->discount_amount, 2),
            ]);
    }

    private function discounts(PeriodLedger $ledger): Collection
    {
        $sales = $this->lines($ledger)->whereNull('o.refund_of_order_id')->where('o.discount', '>', 0);
        $ticket = (clone $sales)->where('i.order_discount_share', '>', 0)->groupBy('o.discount_reason_code')
            ->selectRaw('o.discount_reason_code AS reason, SUM(i.order_discount_share) AS amount, COUNT(DISTINCT o.id) AS occurrences');
        $line = $sales->where('i.line_discount', '>', 0)->groupBy('i.discount_reason_code')
            ->selectRaw('i.discount_reason_code AS reason, SUM(i.line_discount) AS amount, COUNT(*) AS occurrences');

        return $ticket->unionAll($line)->get()->groupBy('reason')->sortKeys()
            ->map(fn ($rows, $key) => ['reasonCode' => $key ?: 'other', 'amount' => round((float) $rows->sum('amount'), 2),
                'count' => (int) $rows->sum('occurrences')])->values();
    }
}
