<?php

namespace App\Support;

use App\Models\Tenant;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

/** Platform receipts follow the effective business day, even if the invoice was later replaced. */
final class PlatformCollections
{
    public const SIGNED_CENTS = "CASE WHEN entry.kind = 'payment' THEN ROUND(entry.amount * 100) ELSE -ROUND(entry.amount * 100) END";

    public static function entries(string $from, string $to): Builder
    {
        return DB::table('platform_invoice_events as entry')->join('platform_invoices as bill', 'bill.id', 'entry.invoice_id')
            ->whereNotIn('bill.tenant_id', Tenant::withTrashed()->where('is_practice', true)->select('id'))
            ->where('entry.currency', 'ILS')
            ->where('entry.effective_date', '>=', $from)
            ->where('entry.effective_date', '<', BillingCalendar::day($to)->addDay()->toDateString())
            ->whereIn('entry.kind', ['payment', 'payment_reversed', 'refund']);
    }

    public static function totals(Builder $entries): array
    {
        $sum = (clone $entries)->selectRaw('COUNT(*) as entries, SUM('.self::SIGNED_CENTS.') as cents')->first();

        return ['collected' => Money::decimal((int) $sum->cents), 'count' => (int) $sum->entries];
    }
}
