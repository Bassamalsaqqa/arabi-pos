<?php

namespace App\Http\Controllers\Api\Admin;

use App\Http\Controllers\Controller;
use App\Models\PlatformAuditLog;
use App\Models\PlatformInvoice;
use App\Models\PlatformPlan;
use App\Models\PlatformSubscription;
use App\Models\Tenant;
use App\Support\Money;
use App\Support\PlatformBillingService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class PlatformBillingController extends Controller
{
    public function plans(PlatformBillingService $billing): JsonResponse
    {
        $billing->ensurePlans();

        return response()->json(['data' => PlatformPlan::query()->orderBy('sort_order')->get()->map($this->planPayload(...))->values()]);
    }

    public function plan(string $planId, PlatformBillingService $billing): JsonResponse
    {
        $billing->ensurePlans();

        return response()->json(['data' => $this->planPayload(PlatformPlan::query()->findOrFail($planId))]);
    }

    public function updatePlan(Request $request, string $planId, PlatformBillingService $billing): JsonResponse
    {
        $billing->ensurePlans();
        $plan = PlatformPlan::query()->findOrFail($planId);
        $data = $request->validate([
            'name' => ['sometimes', 'string', 'max:80'], 'nameAr' => ['sometimes', 'string', 'max:80'],
            'description' => ['sometimes', 'string', 'max:240'], 'descriptionAr' => ['sometimes', 'string', 'max:240'],
            'monthlyPrice' => ['sometimes', 'numeric', Money::AMOUNT, 'min:0'], 'yearlyPrice' => ['sometimes', 'numeric', Money::AMOUNT, 'min:0'],
            'currency' => ['sometimes', 'string', 'size:3'], 'maxBranches' => ['sometimes', 'integer', 'min:1'],
            'maxUsers' => ['sometimes', 'integer', 'min:1'], 'maxProducts' => ['sometimes', 'nullable', 'integer', 'min:1'],
            'features' => ['sometimes', 'array'], 'features.*' => ['string', 'max:120'],
            'featuresAr' => ['sometimes', 'array'], 'featuresAr.*' => ['string', 'max:120'],
            'capabilities' => ['sometimes', 'array:onlineMenu'], 'capabilities.onlineMenu' => ['required_with:capabilities', 'boolean'],
            'active' => ['sometimes', 'boolean'], 'sortOrder' => ['sometimes', 'integer', 'min:0'],
        ]);
        $before = $this->planPayload($plan);
        $plan->update($this->snake($data));
        $billing->audit($request, 'plan.changed', 'plan', $plan->id, 'Plan settings updated', $before, $this->planPayload($plan));

        return response()->json(['data' => $this->planPayload($plan)]);
    }

    public function subscriptions(Request $request, PlatformBillingService $billing): JsonResponse
    {
        $billing->ensurePlans();
        Tenant::query()->each(fn (Tenant $tenant) => $billing->initialSubscription($tenant));
        $query = PlatformSubscription::query()->latest();
        if (($status = $request->query('status')) && $status !== 'all') {
            $query->where('status', $status);
        }
        if (($planId = $request->query('planId')) && $planId !== 'all') {
            $query->where('plan_id', $planId);
        }
        if ($tenantId = $request->query('tenantId')) {
            $query->where('tenant_id', $tenantId);
        }

        return response()->json(['data' => $query->get()->map($this->subscriptionPayload(...))->values()]);
    }

    public function tenantSubscription(string $tenantId, PlatformBillingService $billing): JsonResponse
    {
        $tenant = Tenant::query()->findOrFail($tenantId);

        return response()->json(['data' => $this->subscriptionPayload($billing->initialSubscription($tenant))]);
    }

    public function updateSubscription(Request $request, string $subscriptionId): JsonResponse
    {
        $subscription = PlatformSubscription::query()->findOrFail($subscriptionId);
        $data = $request->validate([
            'status' => ['sometimes', Rule::in(['trialing', 'active', 'past_due', 'suspended', 'cancelled', 'expired'])],
            'currentPeriodEndsAt' => ['sometimes', 'date'], 'renewsAt' => ['sometimes', 'nullable', 'date'],
            'graceEndsAt' => ['sometimes', 'nullable', 'date'], 'billingStatus' => ['sometimes', Rule::in(['ok', 'due', 'overdue', 'paused'])],
            'manualNote' => ['sometimes', 'nullable', 'string', 'max:2000'],
        ]);
        $subscription->update($this->snake($data));

        return response()->json(['data' => $this->subscriptionPayload($subscription)]);
    }

    public function changePlan(Request $request, string $tenantId, PlatformBillingService $billing): JsonResponse
    {
        $data = $request->validate(['planId' => ['required', 'string', 'exists:platform_plans,id']]);
        $subscription = DB::transaction(function () use ($request, $tenantId, $data, $billing): PlatformSubscription {
            $tenant = Tenant::query()->whereKey($tenantId)->lockForUpdate()->firstOrFail();
            $plan = PlatformPlan::query()->findOrFail($data['planId']);
            $before = $tenant->plan;
            $tenant->update(['plan' => $plan->code]);
            $subscription = $billing->syncTenant($tenant);
            $billing->audit($request, 'plan.changed', 'tenant', $tenant->id, "Plan changed: {$before} -> {$plan->code}");

            return $subscription;
        });

        return response()->json(['data' => $this->subscriptionPayload($subscription)]);
    }

    public function extend(Request $request, string $subscriptionId, PlatformBillingService $billing): JsonResponse
    {
        $data = $request->validate(['currentPeriodEndsAt' => ['required', 'date']]);
        $subscription = PlatformSubscription::query()->findOrFail($subscriptionId);
        $subscription->update(['current_period_ends_at' => $data['currentPeriodEndsAt'], 'renews_at' => $data['currentPeriodEndsAt'], 'status' => in_array($subscription->status, ['expired', 'past_due'], true) ? 'active' : $subscription->status]);
        $billing->audit($request, 'subscription.extended', 'subscription', $subscription->id, 'Subscription period extended');

        return response()->json(['data' => $this->subscriptionPayload($subscription)]);
    }

    public function pause(Request $request, string $subscriptionId, PlatformBillingService $billing): JsonResponse
    {
        return $this->setSubscriptionState($request, $subscriptionId, $billing, 'suspended', 'paused', 'subscription.paused');
    }

    public function resume(Request $request, string $subscriptionId, PlatformBillingService $billing): JsonResponse
    {
        $subscription = PlatformSubscription::query()->findOrFail($subscriptionId);
        $status = $subscription->trial_ends_at?->isFuture() ? 'trialing' : 'active';

        return $this->setSubscriptionState($request, $subscriptionId, $billing, $status, 'ok', 'subscription.resumed');
    }

    public function cancel(Request $request, string $subscriptionId, PlatformBillingService $billing): JsonResponse
    {
        $subscription = PlatformSubscription::query()->findOrFail($subscriptionId);
        $subscription->update(['status' => 'cancelled', 'billing_status' => 'paused', 'cancelled_at' => now(), 'renews_at' => null]);
        $billing->audit($request, 'subscription.cancelled', 'subscription', $subscription->id, 'Subscription cancelled');

        return response()->json(['data' => $this->subscriptionPayload($subscription)]);
    }

    public function invoices(Request $request): JsonResponse
    {
        $query = PlatformInvoice::query()->latest('issued_at');
        if (($status = $request->query('status')) && $status !== 'all') {
            $query->where('status', $status);
        }
        if ($tenantId = $request->query('tenantId')) {
            $query->where('tenant_id', $tenantId);
        }

        return response()->json(['data' => $query->get()->map($this->invoicePayload(...))->values()]);
    }

    public function createInvoice(Request $request, PlatformBillingService $billing): JsonResponse
    {
        $data = $request->validate([
            'tenantId' => ['required', 'string'], 'subscriptionId' => ['nullable', 'string'],
            'amount' => ['required', 'numeric', Money::AMOUNT, 'gt:0'], 'currency' => ['nullable', 'string', 'size:3'],
            'periodStart' => ['required', 'date'], 'periodEnd' => ['required', 'date', 'after:periodStart'],
            'dueDate' => ['required', 'date'], 'status' => ['nullable', Rule::in(['draft', 'issued'])],
            'note' => ['nullable', 'string', 'max:2000'],
        ]);
        $invoice = DB::transaction(function () use ($request, $data, $billing): PlatformInvoice {
            $tenant = Tenant::query()->whereKey($data['tenantId'])->lockForUpdate()->firstOrFail();
            $subscription = isset($data['subscriptionId'])
                ? PlatformSubscription::query()->where('tenant_id', $tenant->id)->whereKey($data['subscriptionId'])->firstOrFail()
                : $billing->initialSubscription($tenant);
            $year = (int) now()->format('Y');
            DB::table('platform_invoice_sequences')->insertOrIgnore(['year' => $year, 'next_number' => 1]);
            $sequence = DB::table('platform_invoice_sequences')->where('year', $year)->lockForUpdate()->first();
            $number = 'INV-'.$year.'-'.str_pad((string) $sequence->next_number, 4, '0', STR_PAD_LEFT);
            DB::table('platform_invoice_sequences')->where('year', $year)->increment('next_number');
            $invoice = PlatformInvoice::create([
                'tenant_id' => $tenant->id, 'subscription_id' => $subscription->id, 'invoice_number' => $number,
                'amount' => round((float) $data['amount'], 2), 'currency' => strtoupper($data['currency'] ?? 'ILS'),
                'period_start' => $data['periodStart'], 'period_end' => $data['periodEnd'], 'issued_at' => now(),
                'due_date' => $data['dueDate'], 'status' => $data['status'] ?? 'issued', 'note' => $data['note'] ?? null,
            ]);
            $billing->audit($request, 'invoice.created', 'invoice', $invoice->id, "Invoice {$number} created");

            return $invoice;
        });

        return response()->json(['data' => $this->invoicePayload($invoice)], 201);
    }

    public function payInvoice(Request $request, string $invoiceId, PlatformBillingService $billing): JsonResponse
    {
        $data = $request->validate(['paidAt' => ['nullable', 'date'], 'paymentMethod' => ['nullable', 'string', 'max:80'], 'note' => ['nullable', 'string', 'max:2000']]);
        $invoice = PlatformInvoice::query()->findOrFail($invoiceId);
        if ($invoice->status === 'void') {
            throw ValidationException::withMessages(['invoiceId' => ['A void invoice cannot be paid.']]);
        }
        $invoice->update(['status' => 'paid', 'paid_at' => $data['paidAt'] ?? now(), 'payment_method' => $data['paymentMethod'] ?? $invoice->payment_method, 'note' => $data['note'] ?? $invoice->note]);
        $billing->audit($request, 'invoice.paid', 'invoice', $invoice->id, "Invoice {$invoice->invoice_number} marked paid");

        return response()->json(['data' => $this->invoicePayload($invoice)]);
    }

    public function voidInvoice(Request $request, string $invoiceId, PlatformBillingService $billing): JsonResponse
    {
        $invoice = PlatformInvoice::query()->findOrFail($invoiceId);
        if ($invoice->status === 'paid') {
            throw ValidationException::withMessages(['invoiceId' => ['A paid invoice cannot be voided.']]);
        }
        $invoice->update(['status' => 'void']);
        $billing->audit($request, 'invoice.voided', 'invoice', $invoice->id, "Invoice {$invoice->invoice_number} voided");

        return response()->json(['data' => $this->invoicePayload($invoice)]);
    }

    public function audits(Request $request): JsonResponse
    {
        $query = PlatformAuditLog::query()->latest('created_at');
        if (($action = $request->query('action')) && $action !== 'all') {
            $query->where('action', $action);
        }
        if (($type = $request->query('targetType')) && $type !== 'all') {
            $query->where('target_type', $type);
        }
        if ($targetId = $request->query('targetId')) {
            $query->where('target_id', $targetId);
        }
        $limit = min(max((int) $request->query('limit', 100), 1), 500);

        return response()->json(['data' => $query->limit($limit)->get()->map(fn ($log) => [
            'id' => $log->id, 'actorAdminId' => $log->platform_admin_id, 'action' => $log->action,
            'targetType' => $log->target_type, 'targetId' => $log->target_id,
            'message' => $log->after_json['message'] ?? $log->action, 'createdAt' => $log->created_at->toISOString(),
        ])->values()]);
    }

    private function setSubscriptionState(Request $request, string $id, PlatformBillingService $billing, string $status, string $billingStatus, string $action): JsonResponse
    {
        $subscription = PlatformSubscription::query()->findOrFail($id);
        $subscription->update(['status' => $status, 'billing_status' => $billingStatus]);
        $billing->audit($request, $action, 'subscription', $id, str_replace('.', ' ', ucfirst($action)));

        return response()->json(['data' => $this->subscriptionPayload($subscription)]);
    }

    private function planPayload(PlatformPlan $plan): array
    {
        return ['id' => $plan->id, 'code' => $plan->code, 'name' => $plan->name, 'nameAr' => $plan->name_ar, 'description' => $plan->description ?? '', 'descriptionAr' => $plan->description_ar ?? '', 'monthlyPrice' => $plan->monthly_price, 'yearlyPrice' => $plan->yearly_price, 'currency' => $plan->currency, 'maxBranches' => $plan->max_branches, 'maxUsers' => $plan->max_users, 'maxProducts' => $plan->max_products, 'features' => $plan->features, 'featuresAr' => $plan->features_ar ?? [], 'capabilities' => $plan->capabilities ?? ['onlineMenu' => false], 'active' => $plan->active, 'sortOrder' => $plan->sort_order];
    }

    private function subscriptionPayload(PlatformSubscription $subscription): array
    {
        return ['id' => $subscription->id, 'tenantId' => $subscription->tenant_id, 'planId' => $subscription->plan_id, 'status' => $subscription->status, 'startsAt' => $subscription->starts_at->toISOString(), 'trialEndsAt' => $subscription->trial_ends_at?->toISOString(), 'currentPeriodStartsAt' => $subscription->current_period_starts_at->toISOString(), 'currentPeriodEndsAt' => $subscription->current_period_ends_at->toISOString(), 'renewsAt' => $subscription->renews_at?->toISOString(), 'cancelledAt' => $subscription->cancelled_at?->toISOString(), 'graceEndsAt' => $subscription->grace_ends_at?->toISOString(), 'billingStatus' => $subscription->billing_status, 'manualNote' => $subscription->manual_note];
    }

    private function invoicePayload(PlatformInvoice $invoice): array
    {
        return ['id' => $invoice->id, 'tenantId' => $invoice->tenant_id, 'subscriptionId' => $invoice->subscription_id, 'invoiceNumber' => $invoice->invoice_number, 'amount' => $invoice->amount, 'currency' => $invoice->currency, 'periodStart' => $invoice->period_start->toISOString(), 'periodEnd' => $invoice->period_end->toISOString(), 'issuedAt' => $invoice->issued_at->toISOString(), 'dueDate' => $invoice->due_date->toISOString(), 'status' => $invoice->status, 'paidAt' => $invoice->paid_at?->toISOString(), 'paymentMethod' => $invoice->payment_method, 'note' => $invoice->note];
    }

    private function snake(array $data): array
    {
        return collect($data)->mapWithKeys(fn ($value, $key) => [Str::snake($key) => $value])->all();
    }
}
