<?php

namespace App\Http\Controllers\Api\Admin;

use App\Http\Controllers\Controller;
use App\Models\PlatformInvoice;
use App\Models\PlatformInvoiceEvent;
use App\Support\BillingCalendar;
use App\Support\InvoiceLedger;
use App\Support\Money;
use App\Support\PlatformAction;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

final class PlatformInvoiceController extends Controller
{
    private const AMOUNT = ['required', 'numeric', Money::AMOUNT, 'gt:0'];

    private const REASON = ['required', 'string', 'max:500'];

    private const PAYMENT = [
        'amount' => self::AMOUNT, 'paymentReference' => ['required', 'string', 'max:120'],
        'paymentMethod' => ['required', 'in:bank,cash,card,other'],
    ];

    public function index(Request $request): JsonResponse
    {
        $today = BillingCalendar::today()->toDateString();
        $query = PlatformInvoice::with('tenant:id,is_practice')
            ->withExists(['events as recorded_payment' => fn ($q) => $q->where('kind', 'payment')])
            ->orderByDesc('issued_at')->orderByDesc('id');
        $conflicts = InvoiceLedger::conflicts();
        $status = $request->query('status');
        if (in_array($status, InvoiceLedger::RECEIVABLES, true)) {
            $query->whereIn('status', InvoiceLedger::RECEIVABLES);
            if ($status === 'overdue') {
                $query->where('due_on', '<', $today);
            } else {
                $query->where(fn ($q) => $q->whereNull('due_on')->orWhere('due_on', '>=', $today));
            }
        } elseif ($status && $status !== 'all') {
            $query->where('status', $status);
        }
        if ($tenant = $request->query('tenantId')) {
            $query->where('tenant_id', $tenant);
            $conflicts->where('tenant_id', $tenant);
        }
        $flagged = $conflicts->pluck('id')->flip();

        return response()->json(['data' => $query->get()->map(fn ($row) => $this->summary($row, $today) + ['conflict' => $flagged->has($row->id)])->values()]);
    }

    public function show(string $invoiceId): JsonResponse
    {
        return $this->detail($invoiceId);
    }

    public function store(Request $request, InvoiceLedger $ledger): JsonResponse
    {
        abort_unless($request->user()->tokenCan('admin.billing.manage'), 403);
        $action = PlatformAction::record($request, 'invoice.created', 'invoice', function () use ($request, $ledger) {
            $data = $request->validate([
                'tenantId' => ['required', 'ulid'], 'subscriptionId' => ['required', 'ulid'],
                'billingInterval' => ['required', Rule::in(['monthly', 'yearly'])],
                'termsVersion' => ['required', 'integer', 'min:1'], 'rate' => self::AMOUNT,
                'amount' => self::AMOUNT, 'currency' => ['required', 'in:ILS'],
                'periodStart' => ['required', 'date_format:Y-m-d'], 'periodEnd' => ['required', 'date_format:Y-m-d', 'after:periodStart'],
                'dueDate' => ['required', 'date_format:Y-m-d'], 'status' => ['sometimes', 'in:issued'],
                'note' => ['nullable', 'string', 'max:2000'], 'overrideReason' => ['nullable', 'string', 'max:500'],
                'replacesInvoiceId' => ['nullable', 'ulid'], 'replacesRevision' => ['required_with:replacesInvoiceId', 'integer', 'min:1'],
                'correctionReason' => ['required_with:replacesInvoiceId', 'string', 'max:500'],
            ]);
            [$invoice, $original] = $ledger->issue($request->user()->id, $data);
            $change = ['target' => $invoice->id, 'tenant' => $invoice->tenant_id, 'after' => $this->summary($invoice),
                'reason' => $data['overrideReason'] ?? null];
            if ($original) {
                $before = $this->summary($original);
                $change['after']['originalNumber'] = $original->invoice_number;
                $change['reason'] = $data['correctionReason'];
                $change['related'] = [
                    'action' => 'invoice.voided', 'target' => $original->id, 'tenant' => $original->tenant_id,
                    'reason' => $data['correctionReason'], 'before' => $before,
                    'after' => [...$before, 'status' => 'void', 'replacementNumber' => $invoice->invoice_number],
                ];
            }

            return $change;
        }, requireKey: true);

        return $this->detail($action->target_id, 201);
    }

    public function change(Request $request, string $invoiceId, string $operation, InvoiceLedger $ledger): JsonResponse
    {
        abort_unless($request->user()->tokenCan('admin.billing.manage'), 403);
        $rules = match ($operation) {
            'pay' => [...self::PAYMENT, 'paidAt' => ['required', 'date_format:Y-m-d'], 'reversalId' => ['required_with:bankEvidenceVerified', 'ulid'],
                'bankEvidenceVerified' => ['sometimes', 'accepted'], 'currency' => ['sometimes', 'in:ILS']],
            'refund' => [...self::PAYMENT, 'reason' => self::REASON, 'confirmed' => ['required', 'accepted'],
                'refundedAt' => ['required', 'date_format:Y-m-d']],
            'void', 'reverse-payment' => ['reason' => self::REASON],
        };
        $verb = match ($operation) {
            'pay' => 'paid', 'refund' => 'refunded', 'void' => 'voided', 'reverse-payment' => 'payment_reversed',
        };
        $action = PlatformAction::record($request, 'invoice.'.$verb, 'invoice', function () use ($request, $invoiceId, $ledger, $operation, $rules) {
            $actor = $request->user()->id;
            $data = $request->validate($rules + ['revision' => ['required', 'integer', 'min:1']]);
            $invoice = $ledger->lock($invoiceId, (int) $data['revision']);
            $before = $this->summary($invoice);
            $payment = match ($operation) {
                'pay' => $ledger->pay($actor, $invoice, $data),
                'void' => $ledger->void($actor, $invoice, $data['reason']),
                'refund', 'reverse-payment' => $ledger->reverse($actor, $invoice, $data, $operation === 'refund'),
            };

            $after = $this->summary($invoice);
            if ($operation === 'pay' && isset($data['bankEvidenceVerified'])) {
                // Link the audited verification to the immutable posting. Keep bank references out of the activity feed.
                $after += ['eventId' => $payment->id, 'reasonCode' => 'verified_legacy_bank_transfer'];
            }

            return ['target' => $invoice->id, 'tenant' => $invoice->tenant_id, 'before' => $before,
                'after' => $after, 'reason' => $data['reason'] ?? null];
        }, requireKey: true);

        return $this->detail($action->target_id);
    }

    private function summary(PlatformInvoice $invoice, ?string $today = null): array
    {
        $today ??= BillingCalendar::today()->toDateString();
        $status = $invoice->status;
        if (in_array($status, InvoiceLedger::RECEIVABLES, true)) {
            $status = $invoice->due_on && $invoice->due_on < $today ? 'overdue' : 'issued';
        }

        return [
            'id' => $invoice->id, 'tenantId' => $invoice->tenant_id, 'subscriptionId' => $invoice->subscription_id,
            'invoiceNumber' => $invoice->invoice_number, 'revision' => $invoice->revision, 'isPractice' => $invoice->tenant->is_practice,
            'amount' => (float) $invoice->amount, 'currency' => $invoice->currency, 'status' => $status,
            'periodStart' => $invoice->service_from, 'periodEnd' => $invoice->service_until, 'dueDate' => $invoice->due_on,
            'asOf' => $today, 'issueDate' => BillingCalendar::date($invoice->issued_at),
            'issuedAt' => $invoice->issued_at->toISOString(), 'paidAt' => BillingCalendar::date($invoice->paid_at),
            'collectionReview' => $status === 'paid' && ! ($invoice->recorded_payment ?? $invoice->events->contains('kind', 'payment')),
            'paymentMethod' => $invoice->payment_method, 'planId' => $invoice->plan_id, 'planName' => $invoice->plan_name,
            'planNameAr' => $invoice->plan_name_ar, 'termsVersion' => $invoice->terms_version,
            'billingInterval' => $invoice->billing_interval, 'rate' => $invoice->rate === null ? null : (float) $invoice->rate,
            'replacesInvoiceId' => $invoice->replaces_invoice_id,
        ];
    }

    private function detail(string $id, int $status = 200): JsonResponse
    {
        return response()->json(['data' => DB::transaction(fn () => $this->detailSnapshot($id))], $status)
            ->header('Cache-Control', 'private, no-store');
    }

    private function detailSnapshot(string $id): array
    {
        $invoice = PlatformInvoice::with(['events', 'tenant:id,is_practice'])->findOrFail($id);
        $events = $invoice->events->map(fn (PlatformInvoiceEvent $event) => [
            'id' => $event->id, 'kind' => $event->kind, 'amount' => (float) $event->amount, 'currency' => $event->currency,
            'date' => $event->effective_date->toDateString(), 'recordedAt' => $event->recorded_at->toISOString(),
            'method' => $event->payment_method, 'reference' => $event->reference, 'reason' => $event->reason,
            'relatedPaymentId' => $event->related_payment_id, 'actorAdminId' => $event->platform_admin_id,
        ]);

        return $this->summary($invoice) + [
            'note' => $invoice->note, 'paymentReference' => $invoice->payment_reference, 'overrideReason' => $invoice->override_reason,
            'priorPayment' => InvoiceLedger::priorPayment($invoice), 'events' => $events, 'conflict' => InvoiceLedger::conflicts()->whereKey($id)->exists(),
            'replacedById' => PlatformInvoice::where('replaces_invoice_id', $id)->value('id'),
        ];
    }
}
