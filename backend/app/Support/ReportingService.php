<?php

namespace App\Support;

use App\Models\Store;
use Carbon\CarbonImmutable;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

final class ReportingService
{
    // At 2^46 currency units consecutive cents can collapse into the same JSON number.
    private const CENT_PRECISION_LIMIT = (1 << 46) * 100;

    // Match ReturnStock::lines even for older clients that requested a restock
    // on untracked goods. Only pre-snapshot rows need original sale evidence.
    // Missing dispositions retain the separate uncertain_returns check below.
    public const RECOVERS_COST = "o.refund_of_order_id IS NULL OR i.return_disposition IS NULL OR
        (i.return_disposition = 'restock' AND (i.stock_tracked = 1 OR
            (i.stock_tracked IS NULL AND EXISTS (SELECT 1 FROM stock_movements sm
                WHERE sm.store_id = o.store_id AND sm.product_id = i.product_id
                AND sm.reference_id = o.refund_of_order_id AND sm.reference_type = 'order' AND sm.reason = 'sale'))))";

    private const ITEM_TOTALS = 'COUNT(*) AS line_count,
        COUNT(CASE WHEN (i.cost_basis_units IS NULL AND i.cost_basis_cents IS NULL)
            OR (i.cost_basis_units > 0 AND i.cost_basis_cents IS NOT NULL) THEN i.unit_cost_snapshot END) AS known_lines,
        COUNT(i.cost_basis_units) AS fractional_lines,
        SUM(o.entry_sign * (ROUND(i.line_total * 100) - ROUND(i.discount_share * 100))) AS sales_cents,
        SUM(CASE WHEN i.cost_basis_units IS NULL AND ('.self::RECOVERS_COST.")
            THEN o.entry_sign * ROUND(i.unit_cost_snapshot * 100) * ROUND(i.quantity * 1000) ELSE 0 END) AS cost_milli,
        SUM(CASE WHEN o.refund_of_order_id IS NOT NULL AND i.return_disposition IS NULL AND (i.product_id IS NULL OR
            (SELECT COALESCE(SUM(ROUND(s.delta * 1000)),0) FROM stock_movements s WHERE s.store_id=o.store_id AND s.product_id=i.product_id
               AND s.reference_id=o.id AND s.reference_type='order' AND s.reason='return') <>
            (SELECT SUM(-ROUND(old.quantity * 1000)) FROM order_items old WHERE old.order_id=o.id
               AND old.product_id=i.product_id AND (old.return_disposition IS NULL OR old.return_disposition='restock')))
            THEN 1 ELSE 0 END) AS uncertain_returns";

    public function daily(Store $store, CarbonImmutable $date, bool $allProducts = false): array
    {
        return DB::transaction(function () use ($store, $date, $allProducts) {
            $ledger = new PeriodLedger($store, StoreTime::rangeBoundsUtc($store, $date, $date));
            $period = $this->period($ledger, $costs);
            $summary = $period['summary'];
            $net = $period['payments']->pluck('amount', 'method');

            return [
                'current' => $date->toDateString() === StoreTime::today($store) ? $this->current($store) : null,
                'date' => $date->toDateString(), 'asOf' => now()->toISOString(), 'summary' => $summary,
                'totalSales' => $summary['netSales'], 'totalOrders' => $summary['orderCount'],
                'totalCash' => $net['cash'], 'totalCard' => $net['card'], 'totalDebt' => $net['debt'], 'totalCredit' => $net['store_credit'],
                'totalDiscount' => $summary['discountAmount'], 'totalExpenses' => $summary['expenseAmount'],
                'estimatedProfit' => $summary['estimatedProfit'],
                'inventoryLosses' => $summary['inventoryLosses'],
                'estimatedProfitAfterLosses' => $summary['estimatedProfitAfterLosses'],
                'topProducts' => $this->items($ledger, $costs, false, $allProducts ? null : 5)->map(fn (array $row) => [
                    'productId' => $row['id'], 'name' => $row['name'], 'unit' => $row['unit'], 'nameAr' => $row['nameAr'],
                    'quantity' => $row['quantity'], 'total' => $row['sales'],
                ]),
                'discountBreakdown' => $this->discounts($ledger, $summary['discountAmount']),
            ];
        });
    }

    public function exceptions(Store $store, CarbonImmutable $date, bool $dashboard = false): array
    {
        return DB::transaction(function () use ($store, $date, $dashboard) {
            $ledger = new PeriodLedger($store, StoreTime::rangeBoundsUtc($store, $date, $date));

            return ReportExceptions::for($ledger, $date->toDateString() === StoreTime::today($store), false, $dashboard);
        });
    }

    public function report(Store $store, CarbonImmutable $from, CarbonImmutable $to, bool $export = false): array
    {
        return DB::transaction(function () use ($store, $from, $to, $export) {
            $ledger = PeriodLedger::forReport($store, $from, $to);
            $period = $this->period($ledger, $costs);
            $previousFrom = $from->subDays(StoreTime::days($from, $to));
            $previousTo = $from->subDay();
            $prior = $this->period(PeriodLedger::forReport($store, $previousFrom, $previousTo))['summary'];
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
                'products' => $this->items($ledger, $costs), 'categories' => $this->items($ledger, $costs, true),
                'hours' => $this->hours($ledger), 'cashiers' => $this->cashiers($ledger),
                'discounts' => $this->discounts($ledger, $period['summary']['discountAmount']),
                'exceptions' => ReportExceptions::for($ledger, $live, $export),
                'current' => $live ? $this->current($store) : null,
            ];
        });
    }

    private function current(Store $store): array
    {
        $stock = $store->products()->where('active', true)
            ->selectRaw('COUNT(*) AS products, SUM(CASE WHEN track_stock = 1 AND stock_qty <= low_stock_threshold THEN 1 ELSE 0 END) AS low_stock')
            ->toBase()->first();

        return [
            'outstandingBills' => round((float) $store->supplierBills()->sum('remaining_amount'), 2),
            'customerDebt' => round((float) $store->customers()->sum('total_debt'), 2),
            'lowStock' => (int) $stock->low_stock, 'activeProducts' => (int) $stock->products,
        ];
    }

    public function period(PeriodLedger $ledger, ?DiscountedCosts &$costs = null): array
    {
        $sales = SalesTotals::for($ledger->orders());
        $activity = $ledger->amounts();
        $items = $this->lines($ledger)->selectRaw(self::ITEM_TOTALS.', COUNT(DISTINCT o.id) AS documents')->first();
        $costs = $items->fractional_lines ? new DiscountedCosts($this->lines($ledger)) : null;
        $margin = (int) $items->documents === $sales['orders'] + $sales['refunds']
            + $sales['priorVoidCount'] && (int) $items->sales_cents === Money::cents($sales['totalSales']) ? $this->margin($items, $costs) : null;
        $profit = $margin === null ? null : Money::cents($margin) - Money::cents($activity['expenseAmount']);
        $inventory = $ledger->inventoryLosses();
        $losses = $inventory['cents'];
        if ($losses !== null && abs($losses) >= self::CENT_PRECISION_LIMIT) {
            $losses = null;
        }
        $afterLosses = $profit === null || $losses === null ? null : $profit - $losses;
        $summary = [
            'netSales' => $sales['totalSales'], 'grossSales' => $sales['grossSales'],
            'orderCount' => $sales['orders'], 'averageOrderValue' => $sales['averageSale'],
            'discountAmount' => $sales['discounts'], 'refundAmount' => $sales['returns'], 'refundCount' => $sales['refunds'],
            'priorVoidAmount' => $sales['priorVoidAmount'],
            'cashReceived' => $sales['cashReceived'], 'cashReturned' => $sales['cashReturned'],
            'creditRedeemed' => $sales['creditRedeemed'], 'creditIssued' => $sales['creditIssued'],
            'debtAdded' => $sales['debtAdded'], 'debtReturned' => $sales['debtReturned'],
            ...$activity,
            'costKnownLines' => (int) $items->known_lines, 'costLines' => (int) $items->line_count,
            'grossMargin' => $margin,
            'estimatedProfit' => $profit === null ? null : Money::decimal($profit),
            'inventoryLosses' => $losses === null ? null : Money::decimal($losses),
            'estimatedProfitAfterLosses' => $afterLosses === null || abs($afterLosses) >= self::CENT_PRECISION_LIMIT
                ? null : Money::decimal($afterLosses),
        ];
        $payments = collect(['cash' => 'cashSales', 'card' => 'cardSales', 'debt' => 'debtSales', 'store_credit' => 'storeCreditSales'])
            ->map(fn ($key, $method) => ['method' => $method, 'amount' => $sales[$key]])->values();

        return ['summary' => $summary, 'payments' => $payments, 'hasInventoryAdjustments' => $inventory['active']];
    }

    private function range(CarbonImmutable $from, CarbonImmutable $to): array
    {
        return ['from' => $from->toDateString(), 'to' => $to->toDateString(), 'days' => StoreTime::days($from, $to)];
    }

    private function lines(PeriodLedger $ledger): Builder
    {
        return $ledger->orders()->join('order_items as i', 'i.order_id', '=', 'o.id');
    }

    private function margin(object $row, ?DiscountedCosts $costs, ?bool $category = null): ?float
    {
        if ((int) $row->line_count !== (int) $row->known_lines || $row->uncertain_returns) {
            return null;
        }
        $cost = $row->fractional_lines ? $costs?->withRegularCost($row, $category) : (int) round($row->cost_milli / 1000);

        return $cost === null ? null : Money::decimal((int) $row->sales_cents - $cost);
    }

    private function items(PeriodLedger $ledger, ?DiscountedCosts $costs, bool $categories = false, ?int $limit = null): Collection
    {
        $key = $categories ? 'i.category_id_snapshot' : 'i.product_id';
        $name = $categories ? 'i.category_name_snapshot' : 'i.name';
        $query = $this->lines($ledger);
        // Select one scoped receipt ULID so both names (including nulls) come from the same line.
        $translation = '';
        if ($categories) {
            // Only the base name was recorded. Use a current translation only when
            // every snapshot matches it exactly, even on case-insensitive MySQL.
            $query->leftJoin('categories as c', fn ($join) => $join->on('c.id', '=', 'i.category_id_snapshot')
                ->on('c.store_id', '=', 'o.store_id')->whereNull('c.deleted_at')
                ->whereRaw('HEX(c.name) = HEX(i.category_name_snapshot)'));
            $translation = ', CASE WHEN COUNT(c.id) = COUNT(*) THEN MAX(c.name_ar) END AS arabic_name';
        }
        // MIN and MAX alone would silently skip missing legacy units.
        $query->selectRaw("$key AS entity_id, MAX(i.id) AS snapshot_id$translation,
                CASE WHEN COUNT(i.unit) = COUNT(*) AND MIN(HEX(i.unit)) = MAX(HEX(i.unit)) THEN MAX(i.unit) END AS unit,
                SUM(o.entry_sign * ROUND(i.quantity * 1000)) AS units, ".self::ITEM_TOTALS)
            ->groupBy($key)->groupByRaw("CASE WHEN $key IS NULL THEN $name END");
        $query = DB::query()->fromSub($query, 'totals')
            ->join('order_items as snapshot', 'snapshot.id', '=', 'totals.snapshot_id')
            ->select('totals.*', $categories ? 'snapshot.category_name_snapshot as display_name' : 'snapshot.name as display_name');
        if (! $categories) {
            $query->addSelect('snapshot.name_ar as arabic_name');
        }
        $query->orderByDesc('sales_cents')->orderBy('display_name')->orderBy('entity_id');
        if ($limit !== null) {
            $query->limit($limit);
        }

        return $query->get()->map(function ($row) use ($costs, $categories) {
            $unit = in_array($row->unit, ['piece', 'box', 'kg', 'liter'], true) ? $row->unit : null;

            return [
                'id' => $row->entity_id, 'name' => $row->display_name, 'nameAr' => $row->arabic_name,
                'unit' => $unit, 'quantity' => $unit === null ? null : (int) $row->units / 1000,
                'sales' => Money::decimal((int) $row->sales_cents), 'margin' => $this->margin($row, $costs, $categories),
            ];
        });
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
            SUM(o.total) AS sales, SUM(CASE WHEN o.entry_sign=1 AND o.refund_of_order_id IS NULL THEN 1 ELSE 0 END) AS orders")
            ->groupBy('bucket')->get();
        $utc = new DateTimeZone('UTC');
        $suffix = $fractional ? ':00' : ':00:00';
        $hours = [];
        foreach ($buckets as $bucket) {
            $key = (new DateTimeImmutable($bucket->bucket.$suffix, $utc))->setTimezone($zone)->format('H:00');
            $hours[$key] ??= ['hour' => $key, 'sales' => 0, 'orders' => 0];
            $hours[$key]['sales'] += Money::cents($bucket->sales);
            $hours[$key]['orders'] += (int) $bucket->orders;
        }

        return collect($hours)->sortKeys()->map(fn ($hour) => [...$hour, 'sales' => Money::decimal($hour['sales'])])->values();
    }

    private function cashiers(PeriodLedger $ledger): Collection
    {
        $totals = $ledger->orders()->selectRaw('o.cashier_id, MAX(o.id) AS snapshot_id, SUM(o.total) AS sales,
            SUM(CASE WHEN o.entry_sign=1 AND o.refund_of_order_id IS NULL THEN 1 ELSE 0 END) AS sales_count, COUNT(o.refund_of_order_id) AS refunds,
            SUM(CASE WHEN o.refund_of_order_id IS NULL THEN o.discount ELSE 0 END) AS discount_amount')
            ->groupBy('o.cashier_id');

        return DB::query()->fromSub($totals, 'totals')
            ->join('orders as snapshot', 'snapshot.id', '=', 'totals.snapshot_id')
            ->select('totals.*', 'snapshot.cashier_name as name')
            ->orderByDesc('sales')->orderBy('totals.cashier_id')->get()->map(fn ($row) => [
                'cashierId' => $row->cashier_id, 'name' => $row->name, 'sales' => round((float) $row->sales, 2),
                'orders' => (int) $row->sales_count, 'refunds' => (int) $row->refunds,
                'discountAmount' => round((float) $row->discount_amount, 2),
            ]);
    }

    private function discounts(PeriodLedger $ledger, float $amount): Collection
    {
        if ($amount == 0) {
            return collect();
        }
        $sales = $this->lines($ledger)->whereNull('o.refund_of_order_id')->where('o.discount', '>', 0);
        $ticket = (clone $sales)->where('i.order_discount_share', '>', 0)->groupBy('o.discount_reason_code')
            ->selectRaw('o.discount_reason_code AS reason, SUM(i.order_discount_share) AS amount, COUNT(DISTINCT o.id) AS occurrences');
        $line = $sales->where('i.line_discount', '>', 0)->groupBy('i.discount_reason_code')
            ->selectRaw('i.discount_reason_code AS reason, SUM(i.line_discount) AS amount, COUNT(*) AS occurrences');

        $rows = $ticket->unionAll($line)->get()->groupBy('reason')->sortKeys()
            ->map(fn ($rows, $key) => ['reasonCode' => $key ?: 'other', 'amount' => round((float) $rows->sum('amount'), 2),
                'count' => (int) $rows->sum('occurrences')])->values();
        $residual = Money::cents($amount) - Money::cents($rows->sum('amount'));
        if ($residual !== 0) {
            $rows->push(['reasonCode' => 'unclassified', 'amount' => Money::decimal($residual), 'count' => null]);
        }

        return $rows;
    }
}
