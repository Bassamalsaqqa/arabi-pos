<?php

namespace App\Support;

use App\Models\Tenant;
use Carbon\CarbonImmutable;

final class SubscriptionAccess
{
    public const WARNING_DAYS = 7;

    /** No reads here create a subscription, extend a trial or infer a billing rate. */
    public static function for(Tenant $shop, ?CarbonImmutable $now = null): array
    {
        $now ??= CarbonImmutable::now();
        $sub = $shop->subscription;
        $trial = $sub?->status === 'trialing';
        $end = $trial ? $sub?->trial_ends_at : $sub?->current_period_ends_at;
        $grace = $sub?->grace_ends_at;
        [$mode, $reason] = match (true) {
            $shop->status === 'suspended' => ['restricted', 'account_locked'],
            ! $sub && $shop->billing_managed => ['restricted', 'missing_subscription'],
            ! $sub => ['review', 'legacy_terms'],
            $sub->status === 'cancelled' || $sub->cancelled_at !== null => ['restricted', 'cancelled'],
            $sub->status === 'suspended' || $sub->billing_status === 'paused' => ['restricted', 'paused'],
            ! $end => ['restricted', 'missing_subscription'],
            $sub->status === 'expired' => ['restricted', 'expired'],
            $now->gte($end) && $grace && $now->lt($grace) => ['grace', 'grace'],
            $now->gte($end) => ['restricted', $trial ? 'trial_expired' : 'expired'],
            $sub->status === 'past_due' || in_array($sub->billing_status, ['due', 'overdue'], true) => ['warning', 'due'],
            $now->addDays(self::WARNING_DAYS)->gte($end) => ['warning', $trial ? 'trial_ending' : 'renewal'],
            ! $sub->billing_interval || $sub->rate === null => ['review', 'legacy_terms'],
            default => ['full', null],
        };

        return [
            'mode' => $mode, 'reason' => $reason,
            'endsAt' => $end?->toISOString(), 'graceEndsAt' => $grace?->toISOString(),
            'serverTime' => $now->toISOString(),
        ];
    }
}
