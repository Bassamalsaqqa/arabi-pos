<?php

namespace App\Support;

use App\Models\Store;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\Response;

/**
 * One stable import key per posting. Re-import by key, including linked reversals.
 * Receipt tenders are already applied amounts, so change is never paid out twice.
 */
final class AccountantExport
{
    public static function for(Store $store, CarbonImmutable $from, CarbonImmutable $to, bool $controls = false): Response
    {
        return DB::transaction(function () use ($store, $from, $to, $controls) {
            $period = new PeriodLedger($store, StoreTime::rangeBoundsUtc($store, $from, $to));
            $open = $store->cashSessions()->where('status', 'open')->where('opened_at', '<=', $period->bounds[1])->first();
            abort_if($open && DrawerSummary::blind($store, $open), 403);
            $timezone = StoreTime::timezone($store);
            $csv = new CsvDocument;
            if (! $controls) {
                $csv->row(['entryKey', 'storeId', 'businessDate', 'postedAt', 'type', 'documentId', 'originalDocumentId',
                    'reference', 'accountId', 'sessionId', 'method', 'currency', 'amount']);
            }
            $groups = [];
            foreach (self::entries($period) as [$key, $date, $type, $id, $original, $ref, $account, $session, $method, $amount, $currency]) {
                $at = CarbonImmutable::parse($date, 'UTC')->setTimezone($timezone);
                $day = $at->toDateString();
                $currency ??= 'UNKNOWN';
                $groups[$currency][$day][$type][$method] = ($groups[$currency][$day][$type][$method] ?? 0) + $amount;
                if (! $controls) {
                    $csv->row([$key, $store->id, $day, $at->toIso8601String(), $type, $id, $original, $ref, $account,
                        $session, $method, $currency, Money::decimal($amount)]);
                }
            }

            if ($controls) {
                $csv->row(['businessDate', 'currency', 'type', 'method', 'total']);
                foreach ($groups as $currency => $days) {
                    ksort($days);
                    foreach ($days as $day => $types) {
                        foreach ($types as $type => $methods) {
                            foreach ($methods as $method => $cents) {
                                $csv->row([$day, $currency, $type, $method, Money::decimal($cents)]);
                            }
                        }
                    }
                }
            }

            return $csv->reportResponse($store, ($controls ? 'controls-' : 'postings-').$from->toDateString().'-'.$to->toDateString().'.csv',
                ['controlTotalsCents' => $groups, 'timezone' => $timezone]);
        });
    }

    private static function entries(PeriodLedger $period): iterable
    {
        // PDO MySQL normally buffers a complete result before Laravel can iterate it.
        // This transaction owns the connection. Restore its mode even on write failure.
        $pdo = DB::connection()->getPdo();
        $mysql = $pdo->getAttribute(\PDO::ATTR_DRIVER_NAME) === 'mysql';
        if ($mysql) {
            $buffered = $pdo->getAttribute(\PDO::MYSQL_ATTR_USE_BUFFERED_QUERY);
            $pdo->setAttribute(\PDO::MYSQL_ATTR_USE_BUFFERED_QUERY, false);
        }
        try {
            yield from self::rows($period);
        } finally {
            if ($mysql) {
                $pdo->setAttribute(\PDO::MYSQL_ATTR_USE_BUFFERED_QUERY, $buffered);
            }
        }
    }

    private static function rows(PeriodLedger $period): iterable
    {
        $store = $period->store;
        foreach ([false, true] as $reversal) {
            $at = $reversal ? 'o.voided_at' : 'o.created_at';
            $payments = DB::table('orders as o')->where('o.store_id', $store->id)
                ->whereBetween($at, $period->bounds)
                ->whereIn('o.status', $reversal ? ['voided'] : ['completed', 'partially_refunded', 'refunded', 'voided'])
                ->join('payments as p', 'p.order_id', '=', 'o.id')
                ->select('p.id as payment', 'p.amount', 'p.method', $at.' as posted_at', 'o.id', 'o.receipt_number', 'o.cash_session_id',
                    'o.customer_id', 'o.seller_snapshot->currency as currency', 'o.refund_of_order_id');
            foreach ($payments->orderBy($at)->orderBy('o.id')->orderBy('p.id')->cursor() as $row) {
                yield [($reversal ? 'void-' : 'payment-').$row->payment, $row->posted_at,
                    $reversal ? 'void' : ($row->refund_of_order_id ? 'return' : 'sale'),
                    $row->id, $reversal ? $row->id : $row->refund_of_order_id, $row->receipt_number, $row->customer_id,
                    $row->cash_session_id, $row->method, ($reversal ? -1 : 1) * Money::cents($row->amount), $row->currency];
            }
        }
        foreach ($period->collections()->orderBy('id')->cursor() as $row) {
            yield ['collection-'.$row->id, $row->created_at, $row->source ?? 'collection', $row->id, $row->reversal_of_id, $row->reference_number,
                $row->customer_id, $row->cash_session_id, $row->method ?? 'unknown', ($row->reversal_of_id ? -1 : 1) * Money::cents($row->amount), $row->currency];
        }
        foreach ([false, true] as $reversal) {
            $type = $reversal ? 'expense_reversal' : 'expense';
            foreach ($period->expenses($reversal)->orderBy('id')->cursor() as $row) {
                yield [$type.'-'.$row->id, $reversal ? $row->deleted_at : $row->created_at, $type, $row->id,
                    $reversal ? $row->id : null, $row->reference, null, $row->cash_session_id, $row->payment_method,
                    ($reversal ? 1 : -1) * Money::cents($row->amount), $row->currency];
            }
        }
        foreach ($period->supplierPayments()->select('p.*', 'b.supplier_id', 'b.invoice_number')->orderBy('p.id')->cursor() as $row) {
            // Payables are signed already. Invert once for the movement of funds.
            $type = $row->reversal_of_id === null ? 'supplier_payment' : 'supplier_payment_reversal';
            yield ['supplier-'.$row->id, $row->paid_at, $type, $row->id, $row->reversal_of_id ?? $row->supplier_bill_id,
                $row->invoice_number, $row->supplier_id, $row->cash_session_id, $row->method, -Money::cents($row->amount), $row->currency];
        }
        $manual = DB::table('cash_drawer_events')->where('store_id', $store->id)
            ->where('source_type', 'manual')->whereBetween('created_at', $period->bounds);
        foreach ($manual->orderBy('id')->cursor() as $row) {
            yield ['drawer-'.$row->id, $row->created_at, $row->type, $row->id, null, null, null, $row->cash_session_id,
                'cash', Money::cents($row->amount), $row->currency];
        }
    }
}
