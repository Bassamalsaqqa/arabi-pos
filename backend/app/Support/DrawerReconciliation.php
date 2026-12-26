<?php

namespace App\Support;

use App\Models\CashSession;
use App\Models\Store;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

/** Prove a shift total from the documents before quoting it to an owner. */
final class DrawerReconciliation
{
    public static function matches(Store $store, CashSession $shift, array $snapshot): bool
    {
        $events = $shift->drawerEvents()->where('store_id', $store->id)->selectRaw("
            COUNT(CASE WHEN source_type = 'cash_session' AND source_id = ? AND type = 'opening_float'
                AND currency = ? AND ROUND(amount * 100) = ? THEN 1 END) AS openings,
            COUNT(CASE WHEN source_type = 'manual' AND currency = ? AND (
                (type IN ('safe_drop', 'pay_out') AND amount < 0) OR (type = 'pay_in' AND amount > 0)
                OR (type = 'correction' AND amount <> 0)) THEN 1 END) AS manual,
            SUM(CASE WHEN type IN ('sale', 'refund', 'void') THEN ROUND(amount * 100) ELSE 0 END) AS paid,
            SUM(ROUND(amount * 100)) AS balance", [
            $shift->id, $store->currency, Money::cents($shift->opening_float), $store->currency,
        ])->toBase()->first();
        if ((int) $events->openings !== 1 || (int) $events->balance !== Money::cents($snapshot['expectedCash'])
            || (int) $events->paid !== Money::cents($snapshot['cashSales'])) {
            return false;
        }

        // Each shift/source/id is unique. Check each document and the row count
        // so neither missing offsetting entries nor an extra event can pass.
        $matches = DB::query()->fromSub(self::documents($store, $shift), 'd')
            ->leftJoin('cash_drawer_events as e', fn ($join) => $join
                ->where('e.store_id', $store->id)->where('e.cash_session_id', $shift->id)
                ->on('e.source_type', '=', 'd.source_type')->on('e.source_id', '=', 'd.id'))
            ->selectRaw("COUNT(*) AS documents, COUNT(CASE WHEN e.type = d.kind AND d.currency = ?
                AND ((d.kind IN ('sale', 'collection', 'correction') AND d.amount >= 0)
                    OR (d.kind IN ('refund', 'void', 'expense', 'collection_reversal', 'collection_correction') AND d.amount <= 0)
                    OR (d.kind = 'supplier_payment' AND d.amount < 0)
                    OR (d.kind = 'supplier_payment_reversal' AND d.amount > 0))
                AND (e.currency IS NULL OR e.currency = d.currency)
                AND ROUND(e.amount * 100) = ROUND(d.amount * 100) THEN 1 END) AS matched", [$store->currency])->first();

        return (int) $matches->documents === (int) $matches->matched
            && (int) $matches->documents + (int) $events->manual + 1 === $snapshot['movementCount'];
    }

    private static function documents(Store $store, CashSession $shift): Builder
    {
        $cash = DB::table('orders as o')->join('payments as p', 'p.order_id', '=', 'o.id')
            ->where('o.store_id', $store->id)->where('o.cash_session_id', $shift->id)->where('p.method', 'cash')
            ->select(['p.id', 'o.seller_snapshot->currency as currency']);
        $payments = (clone $cash)->whereIn('o.status', ['completed', 'partially_refunded', 'refunded', 'voided'])
            ->selectRaw("'payment' AS source_type, CASE WHEN o.refund_of_order_id IS NULL THEN 'sale' ELSE 'refund' END AS kind, p.amount");
        $voids = $cash->where('o.status', 'voided')->selectRaw("'payment_void', 'void', -p.amount");
        $expenses = DB::table('expenses')->where('store_id', $store->id)->where('cash_session_id', $shift->id)->where('payment_method', 'cash');
        $reversals = (clone $expenses)->whereNotNull('deleted_at')->selectRaw("id, currency, 'expense_reversal', 'correction', amount");
        $suppliers = DB::table('supplier_bill_payments as p')->join('supplier_bills as b', 'b.id', '=', 'p.supplier_bill_id')
            ->where('b.store_id', $store->id)->where('p.cash_session_id', $shift->id)->where('p.method', 'cash')
            // Keep a broken link in the document count, but never match its cash movement.
            ->leftJoin('supplier_bill_payments as original', fn ($join) => $join
                ->on('original.id', '=', 'p.reversal_of_id')->whereNull('original.reversal_of_id')
                ->on('original.supplier_bill_id', '=', 'p.supplier_bill_id')->on('original.cash_session_id', '=', 'p.cash_session_id')
                ->on('original.method', '=', 'p.method')->on('original.currency', '=', 'p.currency')
                ->whereRaw('original.amount = -p.amount'))
            ->selectRaw("p.id, p.currency,
                CASE WHEN p.reversal_of_id IS NULL THEN 'supplier_bill_payment' ELSE 'supplier_bill_reversal' END,
                CASE WHEN p.reversal_of_id IS NULL THEN 'supplier_payment' ELSE 'supplier_payment_reversal' END,
                CASE WHEN p.reversal_of_id IS NULL OR original.id IS NOT NULL THEN -p.amount END");
        $collections = DB::table('customer_debt_movements as m')->where('m.store_id', $store->id)
            ->where('m.cash_session_id', $shift->id)->where('m.method', 'cash')
            ->leftJoin('customer_debt_movements as original', fn ($join) => $join
                ->on('original.id', '=', 'm.reversal_of_id')->where('original.source', 'collection')
                ->on('original.store_id', '=', 'm.store_id')->on('original.customer_id', '=', 'm.customer_id')
                ->on('original.cash_session_id', '=', 'm.cash_session_id')->on('original.method', '=', 'm.method')
                ->on('original.currency', '=', 'm.currency')->on('original.amount', '=', 'm.amount'))
            ->selectRaw("m.id, m.currency, 'customer_debt_movement', m.source,
                CASE WHEN m.source = 'collection_correction' AND original.id IS NULL THEN NULL
                    WHEN m.source IN ('collection_reversal', 'collection_correction') THEN -m.amount ELSE m.amount END");

        return $payments->unionAll($voids)
            ->unionAll($expenses->selectRaw("id, currency, 'expense', 'expense', -amount"))
            ->unionAll($reversals)->unionAll($suppliers)->unionAll($collections);
    }
}
