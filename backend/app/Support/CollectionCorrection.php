<?php

namespace App\Support;

use App\Models\CashDrawerEvent;
use App\Models\CustomerDebtMovement;
use App\Models\Store;
use Carbon\CarbonImmutable;

/** Additional checks on a latest, returnable collection. Repeat under the posting lock. */
final class CollectionCorrection
{
    public static function eligible(Store $store, CustomerDebtMovement $original, CarbonImmutable $at): bool
    {
        // A card collection has already asserted terminal success. Never override that evidence here.
        if (! in_array($original->method, ['cash', 'transfer'], true) || $original->terminal_reference !== null
            || $original->type !== 'payment' || $original->order_id || $original->reversal_of_id
            || ! $original->reference_number || ! $original->created_by_user_id || $original->currency !== $store->currency
            || ! $original->created_at || $original->created_at->gt($at)
            || CustomerDebtMovement::where('store_id', $store->id)->where('reversal_of_id', $original->id)->exists()) {
            return false;
        }

        $period = $store->cashSessions()->toBase()->selectRaw("
            MAX(CASE WHEN status = 'open' THEN id END) AS active_id,
            MAX(CASE WHEN status = 'open' THEN opened_at END) AS opened_at,
            COUNT(CASE WHEN status = 'open' THEN 1 END) AS open_count,
            COUNT(CASE WHEN (status = 'closed' AND closed_at IS NULL) OR (status = 'open' AND closed_at IS NOT NULL) THEN 1 END) AS unclear,
            MAX(closed_at) AS closed_through")->first();
        if ($period->unclear || $period->open_count > 1) {
            return false;
        }
        $events = CashDrawerEvent::where('store_id', $store->id)->where('source_id', $original->id)
            ->where('source_type', 'customer_debt_movement')->limit(2)->get();
        $created = $original->created_at->toDateTimeString();
        if ($original->method === 'cash') {
            $event = $events->first();

            return $original->cash_session_id && $period->active_id === $original->cash_session_id
                && $period->opened_at && $created >= $period->opened_at
                && $events->count() === 1 && $event->cash_session_id === $original->cash_session_id
                && $event->created_by_user_id === $original->created_by_user_id && $event->type === 'collection'
                && ($event->currency === null || $event->currency === $original->currency)
                && Money::cents($event->amount) === Money::cents($original->amount);
        }

        $zone = StoreTime::timezone($store);
        $today = $at->setTimezone($zone)->toDateString();

        // Collections have no close sequence. A tie with a close is ambiguous, so fail closed.
        return $original->cash_session_id === null && $events->isEmpty()
            && ($original->receipt_snapshot['branchTimezone'] ?? null) === $zone && $original->effective_date === $today
            && $original->created_at->toImmutable()->setTimezone($zone)->toDateString() === $today
            && ($period->closed_through === null || $created > $period->closed_through);
    }
}
