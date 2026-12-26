<?php

namespace App\Support;

use App\Models\PlatformSubscription;
use App\Models\Tenant;
use Carbon\CarbonImmutable;

final class SubscriptionAccess
{
    public const WARNING_DAYS = 7;

    // Retiring the matching plan stops manual access but cannot turn an
    // automatic upgrade window into a confirmed period for early renewal.
    public static function hasAutomaticPeriod(Tenant $shop, PlatformSubscription $sub, CarbonImmutable $now): bool
    {
        $end = $sub->current_period_ends_at;

        return $sub->legacy_manual_access && $shop->billing_managed
            && $shop->status === 'active' && in_array($shop->plan, ['basic', 'pro'], true)
            && $sub->status === 'active' && $sub->billing_status === 'ok'
            && ! $sub->cancelled_at && ! $sub->grace_ends_at && $end
            && (! $sub->trial_ends_at || ($sub->trial_ends_at->lt($now) && $sub->trial_ends_at->lt($end)))
            && $sub->billing_interval === null && $sub->rate === null
            && $sub->currency === null && $sub->anchor_date === null
            && $sub->plan?->code === $shop->plan;
    }

    public static function hasManualAccess(Tenant $shop, PlatformSubscription $sub, CarbonImmutable $now): bool
    {
        return self::hasAutomaticPeriod($shop, $sub, $now) && $sub->plan->active;
    }

    /** No reads here create a subscription, extend a trial or infer a billing rate. */
    public static function for(Tenant $shop, ?CarbonImmutable $now = null): array
    {
        $now ??= CarbonImmutable::now();
        $sub = $shop->subscription;
        $trial = $sub?->status === 'trialing';
        $end = $trial ? $sub?->trial_ends_at : $sub?->current_period_ends_at;
        $grace = $sub?->grace_ends_at;
        // The recorded period remains in the admin payload. It is not a client-side cutoff.
        $manual = $sub && self::hasManualAccess($shop, $sub, $now);
        [$mode, $reason] = match (true) {
            $shop->status === 'suspended' => ['restricted', 'account_locked'],
            ! $sub && $shop->billing_managed => ['restricted', 'missing_subscription'],
            ! $sub => ['review', 'legacy_terms'],
            $sub->status === 'cancelled' || $sub->cancelled_at !== null => ['restricted', 'cancelled'],
            $sub->status === 'suspended' || $sub->billing_status === 'paused' => ['restricted', 'paused'],
            ! $end => ['restricted', 'missing_subscription'],
            $sub->status === 'expired' => ['restricted', 'expired'],
            $manual => ['review', 'legacy_terms'],
            $now->gte($end) && $grace && $now->lt($grace) => ['grace', 'grace'],
            $now->gte($end) => ['restricted', $trial ? 'trial_expired' : 'expired'],
            $sub->status === 'past_due' || in_array($sub->billing_status, ['due', 'overdue'], true) => ['warning', 'due'],
            $now->addDays(self::WARNING_DAYS)->gte($end) => ['warning', $trial ? 'trial_ending' : 'renewal'],
            ! $sub->billing_interval || $sub->rate === null => ['review', 'legacy_terms'],
            default => ['full', null],
        };

        return [
            'mode' => $mode, 'reason' => $reason,
            'endsAt' => $manual ? null : $end?->toISOString(), 'graceEndsAt' => $grace?->toISOString(),
            'serverTime' => $now->toISOString(),
        ];
    }
}
