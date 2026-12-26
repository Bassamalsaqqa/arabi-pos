<?php

namespace App\Support;

use App\Models\CashSession;
use App\Models\Store;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

final class DrawerSummary
{
    public static function blind(Store $store, CashSession $session): bool
    {
        return $session->status === 'open' && (bool) data_get($store->settings, 'cashControl.blindClose', false);
    }

    /** Blind drawers must not expose a predictable checksum of the cash on hand. */
    private static function review(Store $store, CashSession $session, array $totals): string
    {
        $state = [$store->id, $session->id, $store->settings['cashControl'] ?? [], $totals];

        return hash_hmac('sha256', json_encode($state, JSON_THROW_ON_ERROR), config('app.key'));
    }

    /** Called with the branch and open session locked, both when granting approval and posting. */
    public static function reviewed(Store $store, CashSession $session, mixed $review): array
    {
        $snapshot = self::for($store, $session, closing: true);
        if (! is_string($review) || ! hash_equals(self::review($store, $session, $snapshot), $review)) {
            throw ValidationException::withMessages(['review' => ['Drawer activity changed. Check the count again.']]);
        }

        return $snapshot;
    }

    /** Keep both the expected balance and the event count server-side during a blind count. */
    public static function approvalAmounts(array $snapshot): array
    {
        return [Money::cents($snapshot['expectedCash']), $snapshot['movementCount']];
    }

    public static function for(Store $store, CashSession $session, bool $closing = false): array
    {
        if ($session->closing_snapshot !== null) {
            return $session->closing_snapshot;
        }

        $sales = SalesTotals::for(SalesTotals::posted($store)->where('o.cash_session_id', $session->id));
        $events = DB::table('cash_drawer_events')
            ->where('store_id', $store->id)->where('cash_session_id', $session->id)
            ->selectRaw("CASE WHEN source_type = 'expense_reversal' THEN 'expense'
                WHEN type = 'supplier_payment_reversal' THEN 'supplier_payment' ELSE type END AS kind,
                SUM(amount) AS net, COUNT(*) AS movements")->groupBy('kind')->get();
        $cents = $events->mapWithKeys(fn ($row) => [$row->kind => Money::cents($row->net)]);
        $amount = fn (string $type, int $sign = 1) => Money::decimal($sign * $cents->get($type, 0));
        $expected = Money::cents($session->expected_cash ?? Money::decimal($cents->sum()));
        $totals = [
            ...$sales,
            'openingFloat' => $amount('opening_float'),
            'collections' => Money::decimal($cents->get('collection', 0) + $cents->get('collection_reversal', 0) + $cents->get('collection_correction', 0)),
            'expenses' => $amount('expense', -1), 'supplierPayments' => $amount('supplier_payment', -1),
            'safeDrops' => $amount('safe_drop', -1), 'payIns' => $amount('pay_in'), 'payOuts' => $amount('pay_out', -1),
            'corrections' => $amount('correction'), 'expectedCash' => Money::decimal($expected),
            'movementCount' => (int) $events->sum('movements'), 'blindClose' => false,
        ];
        if ($closing || $session->status !== 'open') {
            return $totals;
        }
        $review = self::review($store, $session, $totals);
        if (self::blind($store, $session)) {
            $totals = array_fill_keys(array_keys($totals), null);
            $totals['blindClose'] = true;
        }

        return [...$totals, 'review' => $review];
    }
}
