<?php

namespace App\Http\Controllers\Api\Admin;

use App\Http\Controllers\Controller;
use App\Models\PlatformInvoice;
use App\Models\PlatformInvoiceEvent;
use App\Models\PlatformPlan;
use App\Models\Tenant;
use App\Support\InvoiceLedger;
use App\Support\Money;
use App\Support\StoreTime;
use App\Support\SubscriptionAccess;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;

final class PlatformOverviewController extends Controller
{
    public function __invoke(): JsonResponse
    {
        return response()->json(['data' => DB::transaction(fn () => $this->totals())])
            ->header('Cache-Control', 'private, no-store');
    }

    private function totals(): array
    {
        $now = CarbonImmutable::now();
        $today = $now->setTimezone(StoreTime::DEFAULT_TIMEZONE)->startOfDay();
        $month = $today->startOfMonth();
        $date = $today->toDateString();
        $tenants = Tenant::with('subscription')->get(['id', 'company_code', 'name', 'name_ar', 'plan', 'status', 'billing_managed']);
        $plans = PlatformPlan::get(['id', 'code', 'active', 'currency'])->keyBy('id');
        $invoices = PlatformInvoice::where('currency', 'ILS');
        $overdue = (clone $invoices)->whereIn('status', InvoiceLedger::RECEIVABLES)->where('due_on', '<', $date)
            ->selectRaw('tenant_id, SUM(ROUND(amount * 100)) as cents, MIN(due_on) as oldest, COUNT(*) as bills')
            ->groupBy('tenant_id')->get()->keyBy('tenant_id');
        $issued = (clone $invoices)->whereNotIn('status', ['draft', 'void'])
            ->where('issued_at', '>=', $month->utc())->where('issued_at', '<', $today->addDay()->utc())
            ->selectRaw('SUM(ROUND(amount * 100)) as cents, COUNT(*) as bills')->first();
        $collected = PlatformInvoiceEvent::where('currency', 'ILS')->where('effective_date', '>=', $month->toDateString())
            ->where('effective_date', '<', $today->addDay()->toDateString())
            ->whereIn('kind', ['payment', 'payment_reversed', 'refund'])
            ->selectRaw("SUM(CASE WHEN kind = 'payment' THEN ROUND(amount*100) ELSE -ROUND(amount*100) END) as cents")
            ->value('cents');
        $conflicts = InvoiceLedger::conflicts()->pluck('tenant_id');
        $unknown = PlatformInvoice::where('status', '!=', 'void')->where(fn ($q) => $q->where('currency', '!=', 'ILS')->orWhereNull('due_on')
            ->orWhereNull('service_from')->orWhereNull('service_until')->orWhereColumn('service_from', '>=', 'service_until')
            ->orWhere(fn ($query) => $query->where('status', 'paid')->whereDoesntHave('events', fn ($events) => $events->where('kind', 'payment'))))
            ->pluck('tenant_id');
        $exceptions = $conflicts->merge($unknown)->flip();
        $monthly = $yearly = $uncertain = $active = 0;
        $attention = [];
        foreach ($tenants as $tenant) {
            $sub = $tenant->subscription;
            $plan = $plans->get($sub?->plan_id);
            $sub?->setRelation('plan', $plan);
            $access = SubscriptionAccess::for($tenant, $now);
            $incomplete = ! $sub || ! $plan || $plan->code !== $tenant->plan || $sub->currency !== 'ILS'
                || $sub->rate === null || ! in_array($sub->billing_interval, ['monthly', 'yearly'], true);
            if ($incomplete) {
                $uncertain++;
            } elseif ($sub->status === 'active' && in_array($access['mode'], ['full', 'warning'], true)) {
                $active++;
                if ($sub->billing_interval === 'yearly') {
                    $yearly += Money::cents($sub->rate);
                } else {
                    $monthly += Money::cents($sub->rate);
                }
            }
            $debt = $overdue->get($tenant->id);
            $reasons = array_values(array_unique(array_filter([
                $exceptions->has($tenant->id) ? 'invoice_review' : null, $debt ? 'overdue' : null,
                $access['reason'], $incomplete ? 'legacy_terms' : (! $plan->active ? 'retired_plan' : null),
            ])));
            if ($reasons) {
                $attention[] = [
                    'tenantId' => $tenant->id, 'name' => $tenant->name, 'nameAr' => $tenant->name_ar,
                    'companyCode' => $tenant->company_code, 'reasons' => $reasons, 'access' => $access['mode'],
                    'deadline' => $access['mode'] === 'grace' ? $access['graceEndsAt'] : $access['endsAt'],
                    'oldestDue' => $debt?->oldest, 'overdue' => Money::decimal((int) $debt?->cents),
                ];
            }
        }
        usort($attention, fn ($a, $b) => [
            $a['oldestDue'] ?? '9999', $a['deadline'] ?? '9999', $a['name'],
        ] <=> [$b['oldestDue'] ?? '9999', $b['deadline'] ?? '9999', $b['name']]);

        return [
            'currency' => 'ILS', 'asOf' => $date, 'periodStart' => $month->toDateString(), 'timezone' => StoreTime::DEFAULT_TIMEZONE,
            'companies' => $tenants->count(), 'activeSubscriptions' => $active,
            'monthlyEstimate' => Money::decimal($monthly + intdiv($yearly + 6, 12)),
            'issued' => Money::decimal((int) $issued?->cents), 'issuedCount' => (int) $issued?->bills,
            'overdue' => Money::decimal((int) $overdue->sum('cents')), 'overdueCount' => (int) $overdue->sum('bills'),
            'collected' => Money::decimal((int) $collected), 'incomplete' => $uncertain > 0 || $exceptions->isNotEmpty(),
            'unconfirmedSubscriptions' => $uncertain, 'invoiceConflicts' => $conflicts->count(),
            'unknownInvoices' => $unknown->count(), 'attention' => $attention,
        ];
    }
}
