<?php

namespace App\Support;

use App\Models\PlatformAuditLog;
use App\Models\PlatformSubscription;
use Carbon\CarbonImmutable;

/** Date evidence for the selected subscription, independent of the shop's access deadline. */
final class PaidService
{
    /** @return array{billableFrom: ?string, priorPeriods: list<array>} */
    public static function for(PlatformSubscription $sub): array
    {
        $unknown = ['billableFrom' => null, 'priorPeriods' => []];
        if (! $sub->anchor_date || $sub->legacy_manual_access || $sub->cancelled_at || $sub->billing_status === 'paused'
            || ! in_array($sub->status, ['active', 'past_due'], true)
            || ! in_array($sub->billing_interval, ['monthly', 'yearly'], true)
            || $sub->currency !== 'ILS' || $sub->rate === null || Money::cents($sub->rate) <= 0) {
            return $unknown;
        }

        $verified = true;
        $since = null;
        $renewed = [];
        $prior = [];
        foreach (self::history($sub) as [$day, $action, $before, $after]) {
            $start = $before['periodStart'] ?? null;
            $end = $before['periodEnd'] ?? null;
            $renewal = $action === 'subscription.renewed';
            if ($action === 'subscription.extended' && $end && $end >= $day) {
                continue;
            }
            $effective = $renewal ? ($after['periodStart'] ?? null) : $day;

            // An early renewal can record dates that have yet to pass. Drop
            // the entire snapshot if a later cancellation, switch or lapse cuts it.
            if ($renewal && $verified && (($before['status'] ?? null) === 'cancelled' || isset($before['cancelledAt']))) {
                // Imported rows can retain only a cancellation instant, even with active status.
                $cancelled = self::cancellationDay($before['cancelledAt'] ?? null);
                $prior = array_filter($prior, fn ($period) => $cancelled && $period['periodEnd'] <= $cancelled);
                $verified = false;
            } elseif (! $renewal || ! $effective) {
                $prior = array_filter($prior, fn ($period) => $period['periodEnd'] <= $day);
            }

            // A missing legacy anchor needs independent confirmation from a renewal.
            // Never turn a plan-only edit or a stretched window into paid history.
            $anchor = $before['anchorDate'] ?? null;
            if ($verified && $effective && $start && $end && $start < $end && $end <= $effective
                && (! $since || $start >= $since)
                && ($anchor ? $start >= $anchor : (! array_key_exists('anchorDate', $before) && self::samePeriod($renewed, $before)))
                && in_array($before['status'] ?? null, ['active', 'past_due'], true)
                && ($before['planId'] ?? null) === $sub->plan_id && self::priced($before) && Money::cents($before['rate']) > 0) {
                $prior[] = ['periodStart' => $start, 'periodEnd' => $end,
                    'rate' => (float) $before['rate'], 'billingInterval' => $before['billingInterval'],
                    'anchorDate' => $anchor];
            }

            if ($renewal && $effective) {
                if (! $verified) {
                    $since = max($effective, $day);
                }
                $verified = true;
                $renewed = $after;
            } else {
                $since = max($day, $since);
                $renewed = [];
                // An extension can restore access, but only a renewal can replace
                // a cancelled or unverified agreement, including an old auto-anchor.
                $verified = $verified && ($action === 'subscription.extended'
                    || ($action === 'plan.changed' && self::priced($before)));
            }
        }

        $from = max($sub->anchor_date, $since);
        $completed = min($from, BillingCalendar::today()->toDateString());

        return $verified ? ['billableFrom' => $from, 'priorPeriods' => array_values(array_filter($prior,
            fn ($period) => $period['periodEnd'] <= $completed))] : $unknown;
    }

    private static function cancellationDay(mixed $instant): ?string
    {
        if (! is_string($instant) || ! preg_match('/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/D', $instant)) {
            return null;
        }

        try {
            return BillingCalendar::date(CarbonImmutable::parse($instant, 'UTC'));
        } catch (\Exception) {
            return null;
        }
    }

    private static function priced(array $terms): bool
    {
        return ($terms['currency'] ?? null) === 'ILS' && is_numeric($terms['rate'] ?? null)
            && in_array($terms['billingInterval'] ?? null, ['monthly', 'yearly'], true);
    }

    private static function samePrice(array $a, array $b): bool
    {
        return self::priced($a) && self::priced($b) && isset($a['planId']) && $a['planId'] === ($b['planId'] ?? null)
            && $a['billingInterval'] === $b['billingInterval'] && Money::cents($a['rate']) === Money::cents($b['rate']);
    }

    private static function samePeriod(array $a, array $b): bool
    {
        return isset($a['periodStart'], $a['periodEnd']) && $a['periodStart'] === ($b['periodStart'] ?? null)
            && $a['periodEnd'] === ($b['periodEnd'] ?? null) && self::samePrice($a, $b)
            && (! isset($a['anchorDate'], $b['anchorDate']) || $a['anchorDate'] === $b['anchorDate'])
            && (($a['status'] ?? null) === 'trialing') === (($b['status'] ?? null) === 'trialing')
            && (($a['status'] ?? null) === 'cancelled') === (($b['status'] ?? null) === 'cancelled');
    }

    /**
     * Match tied writes backwards from the observed terms or the next before-image.
     * Independent writers can produce ULIDs in a different order.
     */
    private static function history(PlatformSubscription $sub): array
    {
        $events = PlatformAuditLog::where('tenant_id', $sub->tenant_id)
            ->where('target_type', 'subscription')->where('target_id', $sub->id)
            ->whereIn('action', ['plan.changed', 'subscription.renewed', 'subscription.extended', 'subscription.cancelled'])
            ->orderByDesc('created_at')->get(['action', 'before_json', 'after_json', 'created_at'])
            ->reject(fn ($event) => $event->action === 'plan.changed' && self::samePrice($event->before_json ?? [], $event->after_json ?? []));
        $next = ['periodStart' => BillingCalendar::date($sub->current_period_starts_at),
            'periodEnd' => BillingCalendar::date($sub->current_period_ends_at), 'status' => $sub->status, 'anchorDate' => $sub->anchor_date,
            'planId' => $sub->plan_id, 'rate' => $sub->rate, 'currency' => $sub->currency, 'billingInterval' => $sub->billing_interval];
        $history = [];
        foreach ($events->groupBy(fn ($event) => $event->getRawOriginal('created_at')) as $batch) {
            $day = BillingCalendar::date($batch->first()->created_at);
            $tied = $batch->count() > 1;
            while ($batch->isNotEmpty()) {
                $matches = $tied ? $batch->filter(fn ($event) => self::samePeriod($event->after_json ?? [], $next)) : $batch;
                if ($matches->count() !== 1) {
                    // Identical activations can bracket a cancellation. If every
                    // matching exit is a renewal, keep only its agreed start.
                    if ($matches->isNotEmpty() && $next['periodStart'] >= $day
                        && $matches->every(fn ($event) => $event->action === 'subscription.renewed')) {
                        $history[] = [$day, 'subscription.renewed', [], $next];
                    }
                    $history[] = [$day, null, [], []];
                    $next = [];

                    break;
                }
                $event = $batch->pull($matches->keys()->first());
                $next = $event->before_json ?? [];
                $history[] = [$day, $event->action, $next, $event->after_json ?? []];
            }
        }

        return array_reverse($history);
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
