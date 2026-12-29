<?php

namespace App\Support;

use App\Models\PlatformPlan;
use App\Models\Tenant;

class PlanEntitlements
{
    public static function onlineMenu(Tenant $tenant): bool
    {
        if ($tenant->is_practice || ! in_array($tenant->status, ['active', 'trial'], true) || SubscriptionAccess::for($tenant)['mode'] === 'restricted') {
            return false;
        }
        $plan = PlatformPlan::query()->where('code', $tenant->plan)->where('active', true)->first();

        return (bool) data_get($plan?->capabilities, 'onlineMenu', false);
    }
}
