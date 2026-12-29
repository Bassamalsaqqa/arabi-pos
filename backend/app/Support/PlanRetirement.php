<?php

namespace App\Support;

use App\Models\PlatformPlan;
use App\Models\Tenant;
use Carbon\CarbonImmutable;
use Illuminate\Validation\ValidationException;

final class PlanRetirement
{
    /** Called inside PlatformAction after locking the plan, which also gates new assignments. */
    public static function verify(PlatformPlan $plan, string $actor, mixed $consent): void
    {
        $impact = self::review($plan, $actor, lock: true);
        if (! $impact['companies'] && $consent === null) {
            return;
        }

        if (! is_array($consent) || ! is_string($consent['token'] ?? null)
            || ! hash_equals($impact['token'], $consent['token'])
            || ($impact['companies'] && ($consent['confirmed'] ?? null) !== true)) {
            throw ValidationException::withMessages(['retirement' => ['Refresh the affected companies and confirm the current impact.']]);
        }
    }

    public static function review(PlatformPlan $plan, string $actor, bool $lock = false): array
    {
        // Assignment follows the company even when its subscription is missing or mismatched.
        $assigned = Tenant::where('plan', $plan->code)->orderBy('id')
            ->with(['subscription' => function ($query) use ($lock) {
                if ($lock) {
                    $query->lockForUpdate();
                }
            }]);
        if ($lock) {
            $assigned->lockForUpdate();
        }
        $shops = $assigned->get(['id', 'company_code', 'name', 'name_ar', 'status', 'plan', 'billing_managed', 'is_practice']);
        $now = CarbonImmutable::now();
        $companies = $access = [];
        foreach ($shops as $shop) {
            $sub = $shop->subscription;
            $sub?->setRelation('plan', $sub->plan_id === $plan->id ? $plan : null);
            $state = SubscriptionAccess::for($shop, $now);
            $manual = $sub && SubscriptionAccess::hasManualAccess($shop, $sub, $now);
            $restricted = $state['mode'] === 'restricted';
            $sales = match (true) {
                $restricted => 'restricted',
                ! $manual => 'unchanged',
                $now->gte($sub->current_period_ends_at) => 'stop',
                default => 'deadline',
            };
            $companies[] = [
                'id' => $shop->id, 'companyCode' => $shop->company_code, 'name' => $shop->name, 'nameAr' => $shop->name_ar,
                'menuStops' => ! $shop->is_practice && $plan->active && ($plan->capabilities['onlineMenu'] ?? false)
                    && in_array($shop->status, ['active', 'trial'], true) && ! $restricted,
                'sales' => $sales, 'deadline' => $sales === 'deadline' ? $sub->current_period_ends_at->toISOString() : null,
            ];
            // Exclude serverTime so an unchanged review stays valid across requests.
            $access[] = [
                $shop->status, (bool) $shop->billing_managed, $sub?->id, $sub?->plan_id, $sub?->status, $sub?->billing_status,
                $state['mode'], $state['reason'], $state['endsAt'], $state['graceEndsAt'], $manual, $sub?->current_period_ends_at?->toISOString(),
            ];
        }
        $snapshot = ['retirement', $actor, $plan->id, $plan->revision, $plan->active, count($companies), $companies, $access];
        $token = hash_hmac('sha256', json_encode($snapshot, JSON_THROW_ON_ERROR), config('app.key'));

        return compact('token', 'companies');
    }
}
