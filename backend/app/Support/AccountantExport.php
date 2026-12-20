<?php

namespace App\Support;

use App\Models\Store;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;

/**
 * One stable import key per posting. Re-import by key, including zeroed voids.
 * Receipt tenders are already applied amounts, so change is never paid out twice.
 */
final class AccountantExport
{
    public static function for(Store $store, CarbonImmutable $from, CarbonImmutable $to): JsonResponse
    {
        return DB::transaction(function () use ($store, $from, $to) {
            $period = new PeriodLedger($store, StoreTime::rangeBoundsUtc($store, $from, $to));
            $open = $store->cashSessions()->where('status', 'open')->where('opened_at', '<=', $period->bounds[1])->first();
            abort_if($open && DrawerSummary::blind($store, $open), 403);
            $timezone = StoreTime::timezone($store);
            $csv = new CsvDocument;
            $csv->row(['entryKey', 'storeId', 'businessDate', 'postedAt', 'type', 'documentId', 'originalDocumentId',
                'reference', 'accountId', 'sessionId', 'method', 'currency', 'amount']);
            $groups = [];
            foreach (self::entries($period) as [$key, $date, $type, $id, $original, $ref, $account, $session, $method, $amount]) {
                $at = CarbonImmutable::parse($date, 'UTC')->setTimezone($timezone);
                $day = $at->toDateString();
                $groups[$day][$type][$method] = ($groups[$day][$type][$method] ?? 0) + $amount;
                $csv->row([$key, $store->id, $day, $at->toIso8601String(), $type, $id, $original, $ref, $account,
                    $session, $method, $store->currency, Money::decimal($amount)]);
            }

            return $csv->response('postings-'.$from->toDateString().'-'.$to->toDateString().'.csv',
                ['controlTotalsCents' => $groups, 'timezone' => $timezone]);
        });
    }

    private static function entries(PeriodLedger $period): iterable
    {
        $store = $period->store;
        $payments = DB::table('orders as o')->where('o.store_id', $store->id)
            ->whereBetween('o.created_at', $period->bounds)
            ->whereIn('o.status', ['completed', 'partially_refunded', 'refunded', 'voided'])
            ->join('payments as p', 'p.order_id', '=', 'o.id')
            ->select('p.id as payment', 'p.amount', 'p.method', 'o.created_at', 'o.id', 'o.receipt_number', 'o.cash_session_id',
                'o.customer_id', 'o.status', 'o.refund_of_order_id')->orderBy('o.created_at')->orderBy('p.id');
        foreach ($payments->cursor() as $row) {
            $void = $row->status === 'voided';
            yield ['payment-'.$row->payment, $row->created_at, $void ? 'void' : ($row->refund_of_order_id ? 'return' : 'sale'),
                $row->id, $row->refund_of_order_id, $row->receipt_number, $row->customer_id, $row->cash_session_id,
                $row->method, $void ? 0 : Money::cents($row->amount)];
        }
        foreach ($period->collections()->orderBy('id')->cursor() as $row) {
            yield ['collection-'.$row->id, $row->created_at, $row->source, $row->id, $row->reversal_of_id, $row->reference_number,
                $row->customer_id, $row->cash_session_id, $row->method, ($row->reversal_of_id ? -1 : 1) * Money::cents($row->amount)];
        }
        foreach ([false, true] as $reversal) {
            $type = $reversal ? 'expense_reversal' : 'expense';
            foreach ($period->expenses($reversal)->orderBy('id')->cursor() as $row) {
                yield [$type.'-'.$row->id, $reversal ? $row->deleted_at : $row->created_at, $type, $row->id,
                    $reversal ? $row->id : null, $row->reference, null, $row->cash_session_id, $row->payment_method,
                    ($reversal ? 1 : -1) * Money::cents($row->amount)];
            }
        }
        foreach ($period->supplierPayments()->select('p.*', 'b.supplier_id', 'b.invoice_number')->orderBy('p.id')->cursor() as $row) {
            yield ['supplier-'.$row->id, $row->paid_at, 'supplier_payment', $row->id, $row->supplier_bill_id,
                $row->invoice_number, $row->supplier_id, $row->cash_session_id, $row->method, -Money::cents($row->amount)];
        }
        $manual = DB::table('cash_drawer_events')->where('store_id', $store->id)
            ->where('source_type', 'manual')->whereBetween('created_at', $period->bounds)->orderBy('id');
        foreach ($manual->cursor() as $row) {
            yield ['drawer-'.$row->id, $row->created_at, $row->type, $row->id, null, null, null, $row->cash_session_id,
                'cash', Money::cents($row->amount)];
        }
    }
}
