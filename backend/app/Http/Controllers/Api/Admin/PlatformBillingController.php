<?php

namespace App\Http\Controllers\Api\Admin;

use App\Http\Controllers\Controller;
use App\Models\PlatformPlan;
use App\Models\PlatformSubscription;
use App\Models\Tenant;
use App\Support\BillingCalendar;
use App\Support\Money;
use App\Support\PaidService;
use App\Support\PlatformAction;
use App\Support\PlatformBillingService;
use App\Support\SubscriptionAccess;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

class PlatformBillingController extends Controller
{
    public function __construct(private readonly PlatformBillingService $billing) {}

    public function subscriptions(Request $request): JsonResponse
    {
        $query = PlatformSubscription::with(['tenant', 'plan:id,code,active'])->whereHas('tenant')->latest();
        foreach (['status' => 'status', 'planId' => 'plan_id', 'tenantId' => 'tenant_id'] as $param => $field) {
            $value = $request->query($param);
            if ($value && $value !== 'all') {
                $query->where($field, $value);
            }
        }

        return response()->json(['data' => $query->get()->map($this->payload(...))->values()]);
    }

    public function tenantSubscription(string $tenantId): JsonResponse
    {
        $sub = PlatformSubscription::with('tenant')->whereHas('tenant')->where('tenant_id', $tenantId)->firstOrFail();

        return response()->json(['data' => $this->payload($sub) + PaidService::for($sub)]);
    }

    public function terms(Request $request, string $tenantId, string $operation): JsonResponse
    {
        return $this->apply($request, $tenantId, null, $operation);
    }

    public function change(Request $request, string $subscriptionId, string $operation = 'edit'): JsonResponse
    {
        $sub = PlatformSubscription::findOrFail($subscriptionId, ['tenant_id']);

        return $this->apply($request, $sub->tenant_id, $subscriptionId, $operation);
    }

    private function apply(Request $request, string $tenantId, ?string $expectedId, string $operation): JsonResponse
    {
        abort_unless($request->user()->tokenCan('admin.billing.manage'), 403);
        $event = match ($operation) {
            'change-plan' => 'plan.changed', 'renew' => 'subscription.renewed', 'pause' => 'subscription.paused',
            'cancel' => 'subscription.cancelled', 'resume' => 'subscription.resumed', 'extend' => 'subscription.extended',
            'edit' => 'subscription.updated',
        };
        $action = PlatformAction::record($request, $event, 'subscription', function () use ($request, $operation, $tenantId, $expectedId) {
            $rules = match ($operation) {
                'change-plan', 'renew' => [
                    'expectedPeriodStart' => $operation === 'renew' ? ['required', 'date_format:Y-m-d'] : ['missing'],
                    'expectedPeriodEnd' => $operation === 'renew' ? ['required', 'date_format:Y-m-d'] : ['missing'],
                    'expectedEarly' => $operation === 'renew' ? ['required', 'boolean'] : ['missing'],
                    'planRevision' => ['sometimes', 'integer', 'min:1'],
                    'planId' => ['required', 'string', 'max:40'], 'rate' => ['required', 'numeric', Money::AMOUNT, 'min:0'],
                    'billingInterval' => ['required', 'in:monthly,yearly'],
                ],
                'extend' => ['currentPeriodEndsAt' => ['required', 'date_format:Y-m-d']],
                'edit' => [
                    'status' => ['prohibited'], 'currentPeriodEndsAt' => ['prohibited'], 'renewsAt' => ['prohibited'],
                    'graceEndsAt' => ['sometimes', 'nullable', 'date_format:Y-m-d'],
                    'billingStatus' => ['sometimes', 'in:ok,due,overdue'], 'manualNote' => ['nullable', 'string', 'max:2000'],
                ],
                default => [],
            };
            $data = $request->validate($rules + [
                'revision' => ['required', 'integer', 'min:0'], 'reason' => ['required', 'string', 'max:500'],
            ]);
            if (in_array($operation, ['change-plan', 'renew'], true)) {
                // Match retirement's lock order. The service still validates terms after the subscription checks.
                PlatformPlan::whereKey($data['planId'])->lockForUpdate()->first(['id']);
            }
            $tenant = Tenant::whereKey($tenantId)->lockForUpdate()->firstOrFail();
            $sub = PlatformSubscription::where('tenant_id', $tenantId)->lockForUpdate()->first();
            if ($expectedId && $sub?->id !== $expectedId) {
                throw ValidationException::withMessages(['revision' => ['Subscription changed.']]);
            }
            $before = $sub ? $this->payload($sub->setRelation('tenant', $tenant)) : null;
            $saved = $this->billing->transition($tenant, $sub, $operation, $data);

            return ['target' => $saved->id, 'tenant' => $tenantId, 'reason' => $data['reason'],
                'before' => $before, 'after' => $this->payload($saved->setRelation('tenant', $tenant))];
        }, requireKey: true);

        $sub = PlatformSubscription::with('tenant')->findOrFail($action->target_id);

        return response()->json(['data' => $this->payload($sub) + PaidService::for($sub)]);
    }

    private function payload(PlatformSubscription $sub): array
    {
        $shop = $sub->tenant;
        $shop->setRelation('subscription', $sub);
        $now = CarbonImmutable::now();
        $access = SubscriptionAccess::for($shop, $now);
        $start = BillingCalendar::date($sub->current_period_starts_at);
        $end = BillingCalendar::date($sub->status === 'trialing' ? $sub->trial_ends_at : $sub->current_period_ends_at);

        return [
            'id' => $sub->id, 'tenantId' => $sub->tenant_id, 'planId' => $sub->plan_id, 'revision' => $sub->revision,
            'status' => $sub->status, 'startsAt' => $sub->starts_at->toISOString(),
            'trialEndsAt' => $sub->trial_ends_at?->toISOString(), 'currentPeriodStartsAt' => $sub->current_period_starts_at->toISOString(),
            'currentPeriodEndsAt' => $sub->current_period_ends_at->toISOString(), 'renewsAt' => $sub->renews_at?->toISOString(),
            'cancelledAt' => $sub->cancelled_at?->toISOString(), 'graceEndsAt' => $sub->grace_ends_at?->toISOString(),
            'billingStatus' => $sub->billing_status, 'collectionStatus' => $sub->collectionStatus(), 'manualNote' => $sub->manual_note,
            'rate' => $sub->rate === null ? null : (float) $sub->rate, 'currency' => $sub->currency,
            'billingInterval' => $sub->billing_interval, 'periodStart' => $start, 'periodEnd' => $end,
            'graceDate' => BillingCalendar::date($sub->grace_ends_at), 'anchorDate' => $sub->anchor_date,
            'renewalPeriodEnd' => SubscriptionAccess::hasAutomaticPeriod($shop, $sub, $now) ? null : $end,
            'access' => $access,
        ];
    }
}
