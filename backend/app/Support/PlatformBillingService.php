<?php

namespace App\Support;

use App\Models\PlatformAdmin;
use App\Models\PlatformAuditLog;
use App\Models\PlatformPlan;
use App\Models\PlatformSetting;
use App\Models\PlatformSubscription;
use App\Models\Tenant;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

class PlatformBillingService
{
    public function ensurePlans(): void
    {
        foreach ($this->defaults() as $plan) {
            PlatformPlan::query()->firstOrCreate(['id' => $plan['id']], $plan);
        }
    }

    public function initialSubscription(Tenant $tenant, string $interval = 'monthly'): PlatformSubscription
    {
        $existing = PlatformSubscription::where('tenant_id', $tenant->id)->first();
        if ($existing) {
            return $existing;
        }
        $plan = PlatformPlan::where('code', $tenant->plan)->lockForUpdate()->first();
        if (! $plan?->active) {
            throw ValidationException::withMessages(['plan' => ['Choose an available plan.']]);
        }
        $now = now()->startOfSecond();
        $trial = $tenant->status === 'trial';
        $day = $now->copy()->setTimezone(StoreTime::DEFAULT_TIMEZONE);
        $end = ($trial ? $day->addDays($this->trialDurationDays()) : ($interval === 'yearly' ? $day->addYearNoOverflow() : $day->addMonthNoOverflow()))->utc();
        $rate = $interval === 'yearly' ? $plan->yearly_price : $plan->monthly_price;
        if ($plan->currency !== 'ILS' || $rate === null) {
            throw ValidationException::withMessages(['plan' => ['Confirm ILS pricing first.']]);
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

    public function syncTenant(Tenant $tenant): PlatformSubscription
    {
        $subscription = $this->initialSubscription($tenant);
        $status = match ($tenant->status) {
            'trial' => 'trialing', 'suspended' => 'suspended', default => 'active',
        };
        $subscription->update([
            'plan_id' => 'plan_'.$tenant->plan, 'status' => $status,
            'billing_status' => $tenant->status === 'suspended' ? 'paused' : ($subscription->billing_status === 'paused' ? 'ok' : $subscription->billing_status),
        ]);

        return $subscription->refresh();
    }

    public function audit(Request $request, string $action, string $type, string $id, string $message, ?array $before = null, ?array $after = null): void
    {
        /** @var PlatformAdmin $admin */
        $admin = $request->user();
        PlatformAuditLog::create([
            'platform_admin_id' => $admin->id, 'action' => $action, 'target_type' => $type, 'target_id' => $id,
            'before_json' => $before, 'after_json' => [...($after ?? []), 'message' => $message],
            'ip_address' => $request->ip(), 'user_agent' => $request->userAgent(),
        ]);
    }

    private function defaults(): array
    {
        return [
            ['id' => 'plan_trial', 'code' => 'trial', 'name' => 'Trial', 'name_ar' => 'تجريبي', 'monthly_price' => 0, 'yearly_price' => 0, 'currency' => 'ILS', 'max_branches' => 1, 'max_users' => 3, 'max_products' => 50, 'features' => ['POS', 'Reports', 'Basic inventory'], 'capabilities' => ['onlineMenu' => true], 'active' => true, 'sort_order' => 1],
            ['id' => 'plan_basic', 'code' => 'basic', 'name' => 'Basic', 'name_ar' => 'أساسية', 'monthly_price' => 49, 'yearly_price' => 490, 'currency' => 'ILS', 'max_branches' => 1, 'max_users' => 5, 'max_products' => 500, 'features' => ['POS', 'Reports', 'Inventory', 'Suppliers'], 'capabilities' => ['onlineMenu' => false], 'active' => true, 'sort_order' => 2],
            ['id' => 'plan_pro', 'code' => 'pro', 'name' => 'Pro', 'name_ar' => 'احترافية', 'monthly_price' => 99, 'yearly_price' => 990, 'currency' => 'ILS', 'max_branches' => 3, 'max_users' => 20, 'max_products' => 5000, 'features' => ['Multi-branch POS', 'Advanced reports', 'Inventory', 'Suppliers', 'Customer debt', 'Online menu'], 'capabilities' => ['onlineMenu' => true], 'active' => true, 'sort_order' => 3],
        ];
    }

    private function trialDurationDays(): int
    {
        $value = PlatformSetting::query()->where('key', 'billing.trial')->value('value');

        return min(90, max(1, (int) ($value['durationDays'] ?? 14)));
    }
}
