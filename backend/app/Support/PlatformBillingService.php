<?php

namespace App\Support;

use App\Models\PlatformAuditLog;
use App\Models\PlatformPlan;
use App\Models\PlatformSetting;
use App\Models\PlatformSubscription;
use App\Models\Tenant;
use Carbon\CarbonImmutable;
use Illuminate\Validation\ValidationException;

class PlatformBillingService
{
    public function ensurePlans(): void
    {
        foreach ($this->defaults() as $plan) {
            PlatformPlan::query()->firstOrCreate(['id' => $plan['id']], $plan);
        }
    }

    public function initialSubscription(
        Tenant $tenant,
        string $interval = 'monthly',
        float|string|null $confirmedRate = null,
        ?int $planRevision = null
    ): PlatformSubscription {
        $existing = PlatformSubscription::where('tenant_id', $tenant->id)->first();
        if ($existing) {
            return $existing;
        }
        $plan = PlatformPlan::where('code', $tenant->plan)->lockForUpdate()->first();
        if (! $plan?->active) {
            throw ValidationException::withMessages(['plan' => ['Choose an available plan.']]);
        }
        $this->checkPlan($plan, $planRevision);
        $now = now()->startOfSecond();
        $trial = $tenant->status === 'trial';
        $day = $now->copy()->setTimezone(StoreTime::DEFAULT_TIMEZONE);
        $end = ($trial ? $day->addDays(self::trialDurationDays()) : ($interval === 'yearly' ? $day->addYearNoOverflow() : $day->addMonthNoOverflow()))->utc();
        $rate = $interval === 'yearly' ? $plan->yearly_price : $plan->monthly_price;
        if ($plan->currency !== 'ILS' || $rate === null) {
            throw ValidationException::withMessages(['plan' => ['Confirm ILS pricing first.']]);
        }

        if ($confirmedRate !== null && Money::cents($rate) !== Money::cents($confirmedRate)) {
            $this->invalid('rate', 'The plan price changed. Confirm the current rate.');
        }

        $tenant->forceFill(['billing_managed' => true])->save();
        $tenant->unsetRelation('subscription');

        return PlatformSubscription::create([
            'tenant_id' => $tenant->id, 'plan_id' => $plan->id, 'revision' => 1, 'billing_interval' => $interval,
            'anchor_date' => BillingCalendar::date($now), 'currency' => $plan->currency, 'rate' => $rate,
            'status' => $trial ? 'trialing' : 'active',
            'starts_at' => $now, 'trial_ends_at' => $trial ? $end : null,
            'current_period_starts_at' => $now, 'current_period_ends_at' => $end,
            'renews_at' => $end, 'billing_status' => 'ok',
        ]);
    }

    /** The caller holds the tenant then subscription locks for the full action and audit. */
    public function transition(Tenant $tenant, ?PlatformSubscription $sub, string $operation, array $data): PlatformSubscription
    {
        if (($sub?->revision ?? 0) !== (int) $data['revision']) {
            $this->invalid('revision', 'This subscription changed. Review the current terms.');
        }
        if ((! $sub || $sub->cancelled_at || $sub->status === 'cancelled') && $operation !== 'renew') {
            $this->invalid('status', 'Confirm a renewal before making any more changes.');
        }
        if ($tenant->status === 'suspended') {
            $this->invalid('status', 'Resolve the company account lock first.');
        }
        $paused = $sub && $sub->status !== 'cancelled' && ! $sub->cancelled_at
            && ($sub->status === 'suspended' || $sub->billing_status === 'paused');
        if ($paused && ! in_array($operation, ['resume', 'cancel'], true)) {
            $this->invalid('status', 'Resume the subscription first.');
        }
        // An automatic period has no enforceable deadline. Never convert it by
        // choosing a price, marking a balance due or changing grace.
        if ($sub?->legacy_manual_access && ($operation === 'change-plan'
            || ($operation === 'edit' && (isset($data['graceEndsAt']) || in_array($data['billingStatus'] ?? null, ['due', 'overdue'], true))))) {
            $this->invalid('servicePeriod', 'Renew first to confirm the service dates. Sales and menu access have not changed.');
        }
        if (in_array($operation, ['change-plan', 'renew'], true)) {
            return $this->acceptTerms($tenant, $sub, $operation === 'renew', $data);
        }
        if (! $sub) {
            $this->invalid('status', 'Subscription required.');
        }
        $values = match ($operation) {
            'pause' => [
                'paused_from' => ['status' => $sub->status, 'billing_status' => $sub->billing_status],
                'status' => 'suspended', 'billing_status' => 'paused',
            ],
            'cancel' => [
                'status' => 'cancelled', 'billing_status' => 'paused', 'cancelled_at' => now(),
                'paused_from' => ['billing_status' => $sub->collectionStatus()],
                'renews_at' => null, 'grace_ends_at' => null,
            ],
            'resume' => $this->resume($tenant, $sub),
            'extend' => $this->extension($sub, $data['currentPeriodEndsAt']),
            'edit' => $this->collectionState($sub, $data),
        };
        if (in_array($operation, ['extend', 'cancel'], true)) {
            $sub->legacy_manual_access = false;
        }
        $sub->update($values + ['revision' => $sub->revision + 1]);

        return $sub->refresh();
    }

    private function acceptTerms(Tenant $tenant, ?PlatformSubscription $sub, bool $renew, array $data): PlatformSubscription
    {
        $plan = PlatformPlan::whereKey($data['planId'])->lockForUpdate()->first();
        if (! $plan?->active || $plan->currency !== 'ILS') {
            $this->invalid('planId', 'Choose an available ILS plan.');
        }
        $this->checkPlan($plan, $data['planRevision'] ?? null);
        $interval = $data['billingInterval'];
        $rate = $interval === 'yearly' ? $plan->yearly_price : $plan->monthly_price;
        if ($rate === null || Money::cents($data['rate']) !== Money::cents($rate)) {
            $this->invalid('rate', 'The plan price changed. Confirm the current rate.');
        }
        $changes = [
            'plan_id' => $plan->id, 'billing_interval' => $interval, 'rate' => $rate,
            'currency' => $plan->currency, 'revision' => ($sub?->revision ?? 0) + 1,
        ];
        if ($renew) {
            $now = CarbonImmutable::now()->startOfSecond();
            // Evaluate the existing assignment before applying the newly confirmed plan.
            $early = $sub && in_array($sub->status, ['active', 'past_due'], true)
                && ! $sub->cancelled_at && $sub->current_period_ends_at->gt($now)
                && ! SubscriptionAccess::hasAutomaticPeriod($tenant, $sub, $now);
            if ($early && ($sub->plan_id !== $plan->id || $sub->billing_interval !== $interval
                || $sub->rate === null || Money::cents($sub->rate) !== Money::cents($rate) || $sub->currency !== $plan->currency)) {
                $this->invalid('planId', 'Renew with the same terms or confirm an immediate plan change separately.');
            }
            $start = ($early ? $sub->current_period_ends_at->toImmutable() : $now)->setTimezone(StoreTime::DEFAULT_TIMEZONE);
            $anchor = ($early ? $sub->anchor_date : null) ?? $start->toDateString();
            $until = BillingCalendar::next($start, $interval, $anchor)->setTimeFrom($start)->utc();
            if (($data['expectedPeriodStart'] ?? null) !== $start->toDateString()
                || ($data['expectedPeriodEnd'] ?? null) !== BillingCalendar::date($until)
                || ! isset($data['expectedEarly']) || (bool) $data['expectedEarly'] !== $early) {
                $this->invalid('expectedPeriodStart', 'Renewal dates changed. Review the current service period.');
            }
            $changes += [
                'status' => 'active', 'billing_status' => $sub?->collectionStatus() ?? 'ok', 'anchor_date' => $anchor,
                'current_period_starts_at' => $start->utc(), 'current_period_ends_at' => $until, 'renews_at' => $until,
                'trial_ends_at' => null, 'cancelled_at' => null, 'grace_ends_at' => $sub?->grace_ends_at?->gt($until) ? $sub->grace_ends_at : null, 'paused_from' => null,
            ];
            $tenant->status = 'active';
        }
        // A switch changes price and entitlements now. Only a renewal establishes an anchor.
        $tenant->plan = $plan->code;
        $tenant->billing_managed = true;
        $tenant->save();
        if ($sub) {
            if ($renew) {
                $sub->legacy_manual_access = false;
            }
            $sub->update($changes);

            return $sub->refresh();
        }

        return PlatformSubscription::create($changes + ['tenant_id' => $tenant->id, 'starts_at' => now()]);
    }

    private function resume(Tenant $tenant, PlatformSubscription $sub): array
    {
        if ($sub->status !== 'suspended' && $sub->billing_status !== 'paused') {
            $this->invalid('status', 'Only a paused subscription may resume.');
        }

        $status = $sub->unpausedStatus();
        if ($status === null) {
            $trial = $tenant->status === 'trial';
            if ($trial !== (bool) $sub->trial_ends_at || $sub->paused_from !== null) {
                $this->invalid('pauseReview', 'Review the subscription history before resuming. The subscription is still paused.');
            }
            $status = $trial ? 'trialing' : 'active';
            if ($trial && $this->hasLegacyTrialExtension($sub)) {
                // The locked subscription is saved once, together with its revision and resume audit.
                $sub->original_trial_end = $sub->trial_ends_at;
                $sub->trial_ends_at = $sub->current_period_ends_at;
            }
        }
        $tenant->update(['status' => $status === 'trialing' ? 'trial' : 'active']);

        return [
            'status' => $status, 'billing_status' => $sub->collectionStatus(), 'paused_from' => null,
        ];
    }

    private function hasLegacyTrialExtension(PlatformSubscription $sub): bool
    {
        $end = $sub->current_period_ends_at;
        if ($sub->revision !== 1 || $sub->original_trial_end !== null || $sub->billing_interval !== null
            || $sub->rate !== null || $sub->currency !== null || $sub->anchor_date !== null
            || ! $end || ! $end->gt($sub->trial_ends_at) || ! $sub->renews_at?->eq($end)) {
            return false;
        }

        $extension = PlatformAuditLog::where('tenant_id', $sub->tenant_id)
            ->where('target_type', 'subscription')->where('target_id', $sub->id)
            ->where('action', 'subscription.extended')->latest()->orderByDesc('id')->first(['after_json']);
        if (! $extension) {
            return false;
        }

        // Older events can lack a snapshot. Never apply a different instant over documented dates.
        $after = $extension->after_json ?? [];
        if (! is_array($after)) {
            return false;
        }
        if (isset($after['status']) && ! in_array($after['status'], ['trialing', 'suspended'], true)) {
            $this->invalid('pauseReview', 'Review the subscription history before resuming. The subscription is still paused.');
        }
        foreach (['currentPeriodEndsAt', 'renewsAt'] as $field) {
            if (! array_key_exists($field, $after)) {
                continue;
            }
            $date = $after[$field];
            if (! is_string($date) || ! preg_match('/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.0+)?(?:Z|[+-]\d{2}:\d{2})?$/D', $date)
                || strtotime($date) !== $end->getTimestamp()) {
                return false;
            }
        }

        return true;
    }

    private function extension(PlatformSubscription $sub, string $date): array
    {
        $end = BillingCalendar::day($date)->utc();
        $trial = $sub->status === 'trialing';
        $previous = $trial ? $sub->trial_ends_at : $sub->current_period_ends_at;
        if (! $previous || ! $end->isFuture() || $end->lte($previous)) {
            $this->invalid('currentPeriodEndsAt', 'An extension must move the end to a later future date.');
        }

        return [
            'current_period_ends_at' => $end, 'renews_at' => $end,
            'grace_ends_at' => $sub->grace_ends_at?->gt($end) ? $sub->grace_ends_at : null,
            'trial_ends_at' => $trial ? $end : $sub->trial_ends_at,
            'status' => $sub->status === 'expired' ? 'active' : $sub->status,
        ];
    }

    private function collectionState(PlatformSubscription $sub, array $data): array
    {
        $fields = [];
        if (isset($data['billingStatus'])) {
            $fields['billing_status'] = $data['billingStatus'];
            if ($sub->status === 'past_due' && $data['billingStatus'] === 'ok') {
                $fields['status'] = 'active';
            }
        }
        if (array_key_exists('manualNote', $data)) {
            $fields['manual_note'] = $data['manualNote'];
        }
        if (array_key_exists('graceEndsAt', $data)) {
            $end = $data['graceEndsAt'] ? BillingCalendar::day($data['graceEndsAt'])->utc() : null;
            $renewal = $sub->status === 'trialing' ? $sub->trial_ends_at : $sub->current_period_ends_at;
            if ($end && $sub->status === 'expired') {
                $this->invalid('graceEndsAt', 'Extend or renew an expired subscription before granting grace.');
            }
            if ($end && (! $end->isFuture() || ! $renewal || $end->lte($renewal))) {
                $this->invalid('graceEndsAt', 'Grace must end after the subscription deadline.');
            }
            $fields['grace_ends_at'] = $end;
        }
        if (! $fields) {
            $this->invalid('billingStatus', 'Choose a billing status or grace deadline.');
        }

        return $fields;
    }

    private function checkPlan(PlatformPlan $plan, ?int $revision): void
    {
        if ($revision !== null && $revision !== $plan->revision) {
            $this->invalid('planRevision', 'This plan changed. Review its current terms.');
        }
    }

    private function invalid(string $field, string $message): never
    {
        throw ValidationException::withMessages([$field => [$message]]);
    }

    private function defaults(): array
    {
        return [
            ['id' => 'plan_trial', 'code' => 'trial', 'name' => 'Trial', 'name_ar' => 'تجريبي', 'monthly_price' => 0, 'yearly_price' => 0, 'currency' => 'ILS', 'max_branches' => 1, 'max_users' => 3, 'max_products' => 50, 'features' => ['POS', 'Reports', 'Basic inventory'], 'capabilities' => ['onlineMenu' => true], 'active' => true, 'sort_order' => 1],
            ['id' => 'plan_basic', 'code' => 'basic', 'name' => 'Basic', 'name_ar' => 'أساسية', 'monthly_price' => 49, 'yearly_price' => 490, 'currency' => 'ILS', 'max_branches' => 1, 'max_users' => 5, 'max_products' => 500, 'features' => ['POS', 'Reports', 'Inventory', 'Suppliers'], 'capabilities' => ['onlineMenu' => false], 'active' => true, 'sort_order' => 2],
            ['id' => 'plan_pro', 'code' => 'pro', 'name' => 'Pro', 'name_ar' => 'احترافية', 'monthly_price' => 99, 'yearly_price' => 990, 'currency' => 'ILS', 'max_branches' => 3, 'max_users' => 20, 'max_products' => 5000, 'features' => ['Multi-branch POS', 'Advanced reports', 'Inventory', 'Suppliers', 'Customer debt', 'Online menu'], 'capabilities' => ['onlineMenu' => true], 'active' => true, 'sort_order' => 3],
        ];
    }

    public static function trialDurationDays(): int
    {
        $value = PlatformSetting::query()->where('key', 'billing.trial')->value('value');

        return min(90, max(1, (int) ($value['durationDays'] ?? 14)));
    }
}
