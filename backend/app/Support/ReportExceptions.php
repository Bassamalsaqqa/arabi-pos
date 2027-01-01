<?php

namespace App\Support;

use Carbon\CarbonImmutable;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

final class ReportExceptions
{
    private const PREVIEW = 100;

    public static function for(PeriodLedger $ledger, bool $live, bool $export, bool $dashboard = false): array
    {
        $store = $ledger->store;
        $threshold = (float) data_get($store->settings, 'discounts.cashierMaxPercent', 10);
        $variances = $store->cashSessions()->where('status', 'closed')
            ->whereBetween('closed_at', $ledger->bounds)->where('difference', '<>', 0)
            ->selectRaw("id, closed_by_name AS label, 'cash_variance' AS kind, difference AS amount, closed_at AS stamp,
                CASE WHEN ABS(difference) >= 5 THEN 1 ELSE 0 END AS urgent, 0 AS live, NULL AS name_ar, NULL AS unit")->toBase();
        $orders = $ledger->orders()->where(function (Builder $query) use ($threshold) {
            $query->whereNotNull('o.refund_of_order_id')
                ->orWhere(fn (Builder $sale) => $sale->where('o.subtotal', '>', 0)->whereRaw('o.discount * 100 > o.subtotal * ?', [$threshold]));
        })->selectRaw("o.id, o.receipt_number AS label,
            CASE WHEN o.refund_of_order_id IS NULL THEN 'high_discount' ELSE 'refund' END AS kind,
            CASE WHEN o.refund_of_order_id IS NULL THEN o.discount * 100.0 / NULLIF(o.subtotal, 0) ELSE ABS(o.total) END AS amount,
            o.created_at AS stamp, 0 AS urgent, 0 AS live, NULL, NULL");
        // Exclude routine postings before counting and limiting the dashboard preview.
        if ($dashboard) {
            $orders->whereNull('o.refund_of_order_id');
        }
        $sources = $variances->unionAll($orders);
        if ($live) {
            $sources->unionAll($store->products()->where('track_stock', true)->where('stock_qty', '<', 0)
                ->selectRaw("id, name, 'negative_stock', stock_qty, updated_at, 1, 1, name_ar, unit")->toBase())
                ->unionAll($store->customers()->where('total_debt', '>', 0)
                    ->selectRaw("id, name, 'customer_debt', total_debt, updated_at, 0, 1, NULL, NULL")->toBase())
                ->unionAll($store->supplierBills()->where('remaining_amount', '>', 0)->where('due_date', '<', StoreTime::today($store))
                    ->selectRaw("id, supplier_name, 'overdue_bill', remaining_amount, due_date, 1, 1, NULL, NULL")->toBase())
                ->unionAll($store->integrationIncidents()->whereNull('resolved_at')
                    ->selectRaw("id, integration, 'integration_failure', 0, occurred_at, 1, 1, NULL, NULL")->toBase());
        }
        $query = DB::query()->fromSub($sources, 'events');
        $rows = $query->clone()->orderByDesc('urgent')->orderByDesc('stamp')->orderBy('id')
            ->when(! $export, fn ($query) => $query->limit(self::PREVIEW + 1))->get();
        if (! $export && $rows->count() > self::PREVIEW) {
            $count = $query->selectRaw('COUNT(*) AS documents, SUM(urgent) AS high')->first();
            $high = (int) $count->high;
            $total = (int) $count->documents;
            $rows = $rows->take(self::PREVIEW);
        } else {
            $high = (int) $rows->sum('urgent');
            $total = $rows->count();
        }

        return [
            'items' => $rows->map(fn ($row) => [
                'id' => $row->kind.'-'.$row->id, 'type' => $row->kind, 'severity' => $row->urgent ? 'high' : 'medium',
                'label' => $row->label, 'entityId' => $row->id, 'scope' => $row->live ? 'current' : 'period',
                ...($row->kind === 'negative_stock' ? ['nameAr' => $row->name_ar, 'unit' => $row->unit] : []),
                'value' => round((float) $row->amount, $row->kind === 'negative_stock' ? 3 : 2),
                'occurredAt' => $row->stamp ? CarbonImmutable::parse($row->stamp,
                    $row->kind === 'overdue_bill' ? StoreTime::timezone($store) : 'UTC')->toISOString() : null,
            ]),
            'counts' => ['high' => $high, 'medium' => $total - $high, 'total' => $total],
        ];
    }
}
