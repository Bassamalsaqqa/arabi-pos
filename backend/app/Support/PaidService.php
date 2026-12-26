<?php

namespace App\Support;

use App\Models\PlatformAuditLog;
use App\Models\PlatformSubscription;

/** Date evidence for the selected subscription, independent of the shop's access deadline. */
final class PaidService
{
    /** @return array{billableFrom: ?string, priorPeriods: list<array>} */
    public static function for(PlatformSubscription $sub): array
    {
        $unknown = ['billableFrom' => null, 'priorPeriods' => []];
        if (! $sub->anchor_date || $sub->legacy_manual_access || $sub->cancelled_at
            || ! in_array($sub->status, ['active', 'past_due'], true)
            || ! in_array($sub->billing_interval, ['monthly', 'yearly'], true)
            || $sub->currency !== 'ILS' || $sub->rate === null || Money::cents($sub->rate) <= 0) {
            return $unknown;
        }

        // Early renewals keep their original anniversary. A new activation resets it.
        // A later immediate switch cannot price service before the day it took effect.
        $from = $sub->anchor_date;
        $verified = true;
        $lastSwitch = null;
        $prior = [];
        $events = PlatformAuditLog::where('tenant_id', $sub->tenant_id)
            ->where('target_type', 'subscription')->where('target_id', $sub->id)
            ->whereIn('action', ['plan.changed', 'subscription.renewed'])
            ->orderBy('created_at')->orderBy('id')->get(['action', 'before_json', 'after_json', 'created_at']);
        foreach ($events as $event) {
            $before = $event->before_json ?? [];
            $after = $event->after_json ?? [];
            $renewal = $event->action === 'subscription.renewed';
            $priced = ($before['currency'] ?? null) === 'ILS' && is_numeric($before['rate'] ?? null)
                && in_array($before['billingInterval'] ?? null, ['monthly', 'yearly'], true);
            if (! $renewal && $priced && isset($before['planId']) && $before['planId'] === ($after['planId'] ?? null)
                && $before['billingInterval'] === ($after['billingInterval'] ?? null)
                && ($after['currency'] ?? null) === 'ILS' && is_numeric($after['rate'] ?? null)
                && Money::cents($before['rate']) === Money::cents($after['rate'])) {
                continue;
            }
            $effective = $renewal ? ($after['periodStart'] ?? null) : BillingCalendar::date($event->created_at);
            if (! $effective) {
                $verified = false;

                continue;
            }
            $start = $before['periodStart'] ?? null;
            $end = $before['periodEnd'] ?? null;
            // Only the exact completed period recorded before a change can be
            // recovered. Never interpolate prices across a gap or a split period.
            if ($verified && $start && $end && $start < $end && $end <= $effective
                && (! $lastSwitch || $start >= $lastSwitch)
                && (! array_key_exists('anchorDate', $before) || ($before['anchorDate'] && $start >= $before['anchorDate']))
                && in_array($before['status'] ?? null, ['active', 'past_due'], true)
                && ($before['planId'] ?? null) === $sub->plan_id && $priced && Money::cents($before['rate']) > 0) {
                $prior[] = ['periodStart' => $start, 'periodEnd' => $end,
                    'rate' => (float) $before['rate'], 'billingInterval' => $before['billingInterval'],
                    'anchorDate' => $before['anchorDate'] ?? null];
            }
            if (! $renewal) {
                // Older releases filled a missing anchor on plan-only edits.
                // Their unpriced before-image proves that no start was agreed.
                $verified = $verified && $priced;
                $lastSwitch = $effective;
                $from = max($from, $effective);
            } elseif (! $verified) {
                $from = max($from, $effective);
                $verified = true;
            }
        }

        return $verified ? ['billableFrom' => $from, 'priorPeriods' => array_values(array_filter($prior,
            fn ($period) => $period['periodEnd'] <= $from))] : $unknown;
    }

    public static function quote(PlatformSubscription $sub, string $start, string $end): ?array
    {
        $service = self::for($sub);
        if ($service['billableFrom'] && $start >= $service['billableFrom']) {
            $until = BillingCalendar::date($sub->current_period_ends_at);
            $today = BillingCalendar::today()->toDateString();
            // Preserve advance invoicing, but never backfill a lapse in service.
            if ($until < $today && $start < $today && $end > $until) {
                return null;
            }

            return ['rate' => $sub->rate, 'billingInterval' => $sub->billing_interval, 'anchorDate' => $sub->anchor_date];
        }
        foreach ($service['priorPeriods'] as $period) {
            if ($period['periodStart'] === $start && $period['periodEnd'] === $end) {
                return $period;
            }
        }

        return null;
    }
}
