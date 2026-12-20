<?php

namespace App\Support;

use App\Models\Store;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

/** Both the original sale and any signed returns belong to their posting periods. */
final class SalesTotals
{
    public static function posted(Store $store): Builder
    {
        $posted = DB::table('orders')->where('store_id', $store->id)
            ->whereIn('status', ['completed', 'partially_refunded', 'refunded'])->selectRaw('orders.*, 1 AS entry_sign');

        return DB::query()->fromSub($posted, 'o');
    }

    public static function for(Builder $query): array
    {
        $row = (clone $query)->selectRaw('COUNT(*) AS documents,
            COUNT(o.refund_of_order_id) AS returns_count,
            SUM(CASE WHEN o.entry_sign = -1 THEN 1 ELSE 0 END) AS prior_void_count,
            SUM(CASE WHEN o.entry_sign = -1 THEN -o.total ELSE 0 END) AS prior_void_total,
            SUM(CASE WHEN o.refund_of_order_id IS NULL AND o.entry_sign = 1 THEN o.total ELSE 0 END) AS sales,
            SUM(CASE WHEN o.refund_of_order_id IS NOT NULL THEN -o.total ELSE 0 END) AS returned,
            SUM(CASE WHEN o.refund_of_order_id IS NULL THEN o.discount ELSE 0 END) AS discounts')->first();
        $payments = (clone $query)->join('payments as p', 'p.order_id', '=', 'o.id')->groupBy('p.method')
            ->selectRaw('p.method, SUM(p.amount * o.entry_sign) AS net,
                SUM(CASE WHEN o.refund_of_order_id IS NULL AND o.entry_sign = 1 THEN p.amount ELSE 0 END) AS applied,
                SUM(CASE WHEN o.refund_of_order_id IS NOT NULL THEN -p.amount WHEN o.entry_sign = -1 THEN p.amount ELSE 0 END) AS returned')
            ->get()->keyBy('method');
        $sales = Money::cents($row->sales ?? 0);
        $returned = Money::cents($row->returned ?? 0);
        $voids = Money::cents($row->prior_void_total ?? 0);
        $net = $sales - $returned - $voids;
        $count = (int) $row->documents - (int) $row->returns_count - (int) $row->prior_void_count;
        $amount = static fn (string $method, string $field = 'net') => Money::decimal(Money::cents($payments->get($method)?->$field ?? 0));

        return [
            'orders' => $count, 'refunds' => (int) $row->returns_count,
            'priorVoidCount' => (int) $row->prior_void_count, 'priorVoidAmount' => Money::decimal($voids),
            'grossSales' => Money::decimal($sales), 'returns' => Money::decimal($returned),
            'totalSales' => Money::decimal($net), 'discounts' => round((float) $row->discounts, 2),
            'averageSale' => $count ? Money::decimal((int) round($sales / $count)) : 0,
            'cashSales' => $amount('cash'), 'cardSales' => $amount('card'),
            'debtSales' => $amount('debt'), 'storeCreditSales' => $amount('store_credit'),
            'cashReceived' => $amount('cash', 'applied'), 'cashReturned' => $amount('cash', 'returned'),
            'creditRedeemed' => $amount('store_credit', 'applied'), 'creditIssued' => $amount('store_credit', 'returned'),
            'debtAdded' => $amount('debt', 'applied'), 'debtReturned' => $amount('debt', 'returned'),
        ];
    }
}
