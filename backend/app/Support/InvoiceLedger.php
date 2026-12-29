<?php

namespace App\Support;

use App\Models\PlatformInvoice;
use App\Models\PlatformInvoiceEvent;
use App\Models\PlatformPlan;
use App\Models\PlatformSubscription;
use App\Models\Tenant;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/** Manual SaaS charges. Call only inside the transaction owned by PlatformAction. */
final class InvoiceLedger
{
    public const RECEIVABLES = ['issued', 'overdue'];

    public const BILLED = ['issued', 'overdue', 'paid'];

    public static function conflicts(): Builder
    {
        return PlatformInvoice::whereIn('status', self::BILLED)
            ->whereColumn('service_from', '<', 'service_until')->whereExists(fn ($q) => $q
            ->selectRaw('1')->from('platform_invoices as other')
            ->whereColumn('other.tenant_id', 'platform_invoices.tenant_id')
            ->whereColumn('other.id', '!=', 'platform_invoices.id')
            ->whereIn('other.status', self::BILLED)
            ->where(fn ($dates) => $dates->whereNull('other.service_from')->orWhereNull('other.service_until')
                ->orWhereColumn('other.service_from', '>=', 'other.service_until')
                ->orWhere(fn ($range) => $range->whereColumn('other.service_from', '<', 'platform_invoices.service_until')
                    ->whereColumn('other.service_until', '>', 'platform_invoices.service_from'))));
    }

    /** @return array{PlatformInvoice, ?PlatformInvoice} New invoice and the locked original before any change. */
    public function issue(string $actor, array $data): array
    {
        // Locate the plan without locking the subscription ahead of retirement. Recheck the hint under lock.
        $hint = PlatformSubscription::whereKey($data['subscriptionId'])->where('tenant_id', $data['tenantId'])
            ->first(['plan_id', 'revision']);
        $plan = $hint ? PlatformPlan::whereKey($hint->plan_id)->lockForUpdate()->first() : null;
        $shop = Tenant::whereKey($data['tenantId'])->lockForUpdate()->firstOrFail();
        $terms = PlatformSubscription::whereKey($data['subscriptionId'])->where('tenant_id', $shop->id)->lockForUpdate()->first();
        if (! $terms || $terms->billing_status === 'paused' || ! in_array($terms->status, ['active', 'past_due'], true) || $shop->status !== 'active'
            || $terms->cancelled_at || $terms->currency !== 'ILS' || $terms->rate === null || Money::cents($terms->rate) <= 0) {
            $this->reject('subscriptionId', 'Confirm a paid subscription for this company first.');
        }
        if ($terms->revision !== (int) $data['termsVersion'] || ! $hint
            || $terms->revision !== $hint->revision || $terms->plan_id !== $hint->plan_id) {
            $this->reject('termsVersion', 'The subscription terms changed. Review the current rate.');
        }
        if (! $plan?->active || $plan->code !== $shop->plan || $plan->currency !== $terms->currency) {
            $this->reject('planId', 'Confirm the active plan before billing.');
        }
        $start = BillingCalendar::day($data['periodStart']);
        $end = BillingCalendar::day($data['periodEnd']);
        $due = BillingCalendar::day($data['dueDate']);
        if ($due->lt(BillingCalendar::today())) {
            $this->reject('dueDate', 'The due date cannot precede issue.');
        }
        $quote = PaidService::quote($terms, $data['periodStart'], $data['periodEnd']);
        if (! $quote) {
            $this->reject('servicePeriod', 'Choose dates with confirmed paid service.');
        }
        if ($quote['billingInterval'] !== $data['billingInterval'] || Money::cents($quote['rate']) !== Money::cents($data['rate'])) {
            $this->reject('termsVersion', 'Review the agreed rate for these service dates.');
        }
        $standardEnd = BillingCalendar::next($start, $quote['billingInterval'], $quote['anchorDate']);
        if (($end->ne($standardEnd) || Money::cents($data['amount']) !== Money::cents($quote['rate'])) && empty($data['overrideReason'])) {
            $this->reject('overrideReason', 'Explain the different price or service period.');
        }

        $original = $data['replacesInvoiceId'] ?? null;
        $replaced = null;
        if ($original) {
            $prior = PlatformInvoice::whereKey($original)->where('tenant_id', $shop->id)->lockForUpdate()->firstOrFail();
            $this->checkRevision($prior, (int) $data['replacesRevision']);
            $replaced = clone $prior;
            $this->void($actor, $prior, $data['correctionReason']);
        }
        // The tenant lock serializes even two new service periods with no earlier rows to lock.
        if (PlatformInvoice::where('tenant_id', $shop->id)->whereIn('status', self::BILLED)
            ->where(fn ($q) => $q->whereNull('service_from')->orWhereNull('service_until')
                ->orWhereColumn('service_from', '>=', 'service_until')
                ->orWhere(fn ($range) => $range->where('service_from', '<', $data['periodEnd'])
                    ->where('service_until', '>', $data['periodStart'])))
            ->lockForUpdate()->first()) {
            $this->reject('periodStart', 'A non-void invoice already covers part of this period.');
        }

        $invoice = PlatformInvoice::create([
            'tenant_id' => $shop->id, 'subscription_id' => $terms->id, 'terms_version' => $terms->revision,
            'invoice_number' => $this->nextNumber(), 'plan_id' => $plan->id,
            'plan_name' => $plan->name, 'plan_name_ar' => $plan->name_ar, 'billing_interval' => $quote['billingInterval'],
            'rate' => $quote['rate'], 'amount' => $data['amount'], 'currency' => $terms->currency,
            'service_from' => $data['periodStart'], 'service_until' => $data['periodEnd'], 'due_on' => $data['dueDate'],
            'period_start' => $start->utc(), 'period_end' => $end->utc(), 'due_date' => $due->utc(),
            'issued_at' => now(), 'status' => 'issued', 'revision' => 1,
            'note' => $data['note'] ?? null, 'replaces_invoice_id' => $original, 'override_reason' => $data['overrideReason'] ?? null,
        ]);
        $this->event($actor, $invoice, 'issued', BillingCalendar::today()->toDateString(), [
            'reason' => $data['correctionReason'] ?? $data['overrideReason'] ?? null,
        ]);

        $invoice->setRelation('tenant', $shop);
        $replaced?->setRelation('tenant', $shop);

        return [$invoice, $replaced];
    }

    public function lock(string $id, int $revision): PlatformInvoice
    {
        $tenantId = PlatformInvoice::findOrFail($id, ['tenant_id'])->tenant_id;
        $shop = Tenant::whereKey($tenantId)->lockForUpdate()->firstOrFail();
        $invoice = PlatformInvoice::where('tenant_id', $tenantId)->whereKey($id)->lockForUpdate()->firstOrFail();
        $this->checkRevision($invoice, $revision);

        return $invoice->setRelation('tenant', $shop);
    }

    private function checkRevision(PlatformInvoice $invoice, int $revision): void
    {
        if ($invoice->revision !== $revision) {
            $this->reject('revision', 'This invoice changed. Review it before continuing.');
        }
    }

    /** A replacement may carry the actual receipt day across a month boundary.
     * Only an exact full receipt linked to a reversal is eligible. */
    public static function priorPayment(PlatformInvoice $invoice): ?array
    {
        if (! $invoice->replaces_invoice_id || ! in_array($invoice->status, self::RECEIVABLES, true)) {
            return null;
        }
        $source = $invoice;
        // Skip corrections which never received a payment. Stop at the most recent posting.
        $seen = [];
        while ($source->revision === ($source->status === 'void' ? 2 : 1)) {
            $id = $source->replaces_invoice_id;
            if (! $id || isset($seen[$id])) {
                return null;
            }
            $seen[$id] = true;
            $source = PlatformInvoice::where('tenant_id', $invoice->tenant_id)->where('status', 'void')->find($id);
            if (! $source) {
                return null;
            }
        }
        $revision = $source->revision - ($source->status === 'void' ? 1 : 0);
        $reversed = $source->events()->where('revision', $revision)->where('kind', 'payment_reversed')->first();
        if (! $reversed?->related_payment_id) {
            return null;
        }
        $payment = $source->events()->where('kind', 'payment')->find($reversed->related_payment_id);
        if (! $payment || ! in_array($payment->payment_method, ['bank', 'cash', 'card', 'other'], true)
            || $payment->currency !== $invoice->currency || Money::cents($payment->amount) !== Money::cents($invoice->amount)) {
            return null;
        }

        $day = $payment->effective_date->toDateString();
        $prior = ['reversalId' => $reversed->id, 'date' => $day, 'method' => $payment->payment_method, 'reference' => $payment->reference];
        if (filled($payment->reference)) {
            return $prior;
        }

        // Only the verified payment imported at revision 1 can lack its bank reference.
        // A disputed date is a payment_review, never a receipt. Require the original
        // payment, its exact offset and the void on the same direct predecessor.
        if ($invoice->revision !== 1 || $invoice->terms_version === null || $source->id !== $invoice->replaces_invoice_id
            || $source->status !== 'void' || $source->revision !== 3 || $source->terms_version !== null
            || $source->currency !== $invoice->currency || Money::cents($source->amount) !== Money::cents($invoice->amount)
            || $payment->revision !== 1 || $payment->platform_admin_id !== null || $payment->related_payment_id !== null
            || $payment->payment_method !== 'bank' || $payment->reference !== null || $payment->currency !== 'ILS'
            || $day < BillingCalendar::date($source->issued_at) || $day > BillingCalendar::date($payment->recorded_at)
            || $day > BillingCalendar::today()->toDateString() || $reversed->effective_date->toDateString() !== $day
            || $reversed->currency !== $payment->currency || Money::cents($reversed->amount) !== Money::cents($payment->amount)) {
            return null;
        }

        return $prior + ['requiresBankEvidence' => true, 'originalNumber' => $source->invoice_number];
    }

    private function checkReceipt(PlatformInvoice $invoice, array $input): void
    {
        $prior = self::priorPayment($invoice);
        if (! $prior || $prior['reversalId'] !== ($input['reversalId'] ?? null)
            || $prior['date'] !== $input['paidAt'] || $prior['method'] !== $input['paymentMethod']
            || ($prior['reference'] !== null && $prior['reference'] !== $input['paymentReference'])) {
            $this->reject('reversalId', 'The earlier receipt does not match this correction.');
        }
        if (($prior['requiresBankEvidence'] ?? false) !== ($input['bankEvidenceVerified'] ?? false)) {
            $this->reject('bankEvidenceVerified', 'Confirm the original transfer against the bank statement.');
        }
        if (! isset($prior['requiresBankEvidence'])) {
            return;
        }
        // Invisible formatting characters could turn the same bank reference into a different database key.
        if (preg_match('/\p{C}/u', $input['paymentReference']) || ! preg_match('/\S/u', $input['paymentReference'])) {
            $this->reject('paymentReference', 'Enter the visible transfer reference from the bank statement.');
        }
        // Even an offset posting or a refund must not supply new evidence for an import.
        if (PlatformInvoiceEvent::join('platform_invoices as bill', 'bill.id', 'platform_invoice_events.invoice_id')
            ->where('bill.tenant_id', $invoice->tenant_id)->whereIn('kind', ['payment', 'refund'])
            ->where('platform_invoice_events.payment_method', 'bank')
            ->whereRaw('LOWER(TRIM(reference)) = ?', [mb_strtolower($input['paymentReference'])])
            ->lockForUpdate()->first(['platform_invoice_events.id'])) {
            $this->reject('paymentReference', 'This bank reference already appears in the company history.');
        }
    }

    public function pay(string $actor, PlatformInvoice $invoice, array $input): PlatformInvoiceEvent
    {
        if (! in_array($invoice->status, self::RECEIVABLES, true)) {
            $this->reject('invoiceId', 'Only an unpaid issued invoice can receive payment.');
        }
        if ($invoice->currency !== 'ILS' || Money::cents($invoice->amount) !== Money::cents($input['amount'])) {
            $this->reject('amount', 'Record a single full payment in ILS.');
        }
        if (! $invoice->service_from || ! $invoice->service_until || ! $invoice->due_on || $invoice->service_from >= $invoice->service_until
            || self::conflicts()->whereKey($invoice->id)->lockForUpdate()->first()) {
            $this->reject('periodStart', 'Resolve the conflicting service period first.');
        }
        // The tenant lock also serializes two different invoices paid from the same bank transfer.
        if ($input['paymentMethod'] === 'bank' && PlatformInvoice::where('tenant_id', $invoice->tenant_id)
            ->whereIn('status', ['paid', 'refunded'])->where('payment_method', 'bank')
            ->whereRaw('LOWER(payment_reference) = ?', [mb_strtolower($input['paymentReference'])])
            ->lockForUpdate()->first()) {
            $this->reject('paymentReference', 'This transfer was already recorded for this company.');
        }
        $link = $input['reversalId'] ?? null;
        if ($link || isset($input['bankEvidenceVerified'])) {
            $this->checkReceipt($invoice, $input);
        }
        $paid = BillingCalendar::day($input['paidAt']);
        if ((! $link && $input['paidAt'] < BillingCalendar::date($invoice->issued_at)) || $paid->gt(BillingCalendar::today())) {
            $this->reject('paidAt', 'Payment must fall between issue day and today.');
        }
        $invoice->update(['status' => 'paid', 'paid_at' => $paid->utc(), 'payment_method' => $input['paymentMethod'],
            'payment_reference' => $input['paymentReference'], 'revision' => $invoice->revision + 1]);

        return $this->event($actor, $invoice, 'payment', $input['paidAt'], [
            'payment_method' => $input['paymentMethod'], 'reference' => $input['paymentReference'], 'related_payment_id' => $link,
        ]);
    }

    public function reverse(string $actor, PlatformInvoice $invoice, array $input, bool $refund): void
    {
        if ($invoice->status !== 'paid' || $invoice->currency !== 'ILS') {
            $this->reject('invoiceId', 'Only a recorded full payment can be corrected.');
        }
        $payment = PlatformInvoiceEvent::where('invoice_id', $invoice->id)->where('kind', 'payment')
            ->orderByDesc('revision')->lockForUpdate()->first();
        if (! $payment && ! $refund && $invoice->revision === 1 && $invoice->terms_version === null) {
            // A disputed legacy date was never counted. Retain its evidence without posting a negative collection.
            $invoice->update(['status' => 'issued', 'paid_at' => null, 'payment_method' => null,
                'payment_reference' => null, 'revision' => 2]);
            $this->event($actor, $invoice, 'legacy_payment_removed', BillingCalendar::today()->toDateString(), ['reason' => $input['reason']]);

            return;
        }
        if (! $payment || $payment->revision !== $invoice->revision) {
            $this->reject('invoiceId', 'Review the original collection first.');
        }
        $effective = $payment->effective_date->toDateString();
        $details = ['reason' => $input['reason'], 'related_payment_id' => $payment->id];
        if ($refund) {
            if ($input['refundedAt'] < $effective || $input['refundedAt'] > BillingCalendar::today()->toDateString()) {
                $this->reject('refundedAt', 'Use the actual refund day between payment and today.');
            }
            if (Money::cents($input['amount']) !== Money::cents($payment->amount)) {
                $this->reject('amount', 'Record the full refund amount.');
            }
            if ($input['paymentMethod'] === 'bank' && PlatformInvoiceEvent::join('platform_invoices as bill', 'bill.id', 'platform_invoice_events.invoice_id')
                ->where('bill.tenant_id', $invoice->tenant_id)->where('kind', 'refund')
                ->where('platform_invoice_events.payment_method', 'bank')
                ->whereRaw('LOWER(reference) = ?', [mb_strtolower($input['paymentReference'])])
                ->lockForUpdate()->first(['platform_invoice_events.id'])) {
                $this->reject('paymentReference', 'This refund was already recorded for this company.');
            }
            $effective = $input['refundedAt'];
            $details += ['reference' => $input['paymentReference'], 'payment_method' => $input['paymentMethod']];
            $invoice->update(['status' => 'refunded', 'revision' => $invoice->revision + 1]);
        } else {
            // A recording mistake offsets the erroneous posting on its own business day.
            $invoice->update(['status' => 'issued', 'paid_at' => null, 'payment_method' => null,
                'payment_reference' => null, 'revision' => $invoice->revision + 1]);
        }
        $this->event($actor, $invoice, $refund ? 'refund' : 'payment_reversed', $effective, $details);
    }

    public function void(string $actor, PlatformInvoice $invoice, string $reason): void
    {
        if (! in_array($invoice->status, ['draft', ...self::RECEIVABLES], true)) {
            $this->reject('invoiceId', 'Only an unpaid invoice can be voided.');
        }
        $invoice->update(['status' => 'void', 'revision' => $invoice->revision + 1]);
        $this->event($actor, $invoice, 'void', BillingCalendar::today()->toDateString(), ['reason' => $reason]);
    }

    private function nextNumber(): string
    {
        $year = BillingCalendar::today()->year;
        DB::table('platform_invoice_sequences')->insertOrIgnore(['year' => $year, 'next_number' => 1]);
        $sequence = DB::table('platform_invoice_sequences')->where('year', $year)->lockForUpdate()->first();
        $next = (int) $sequence->next_number;
        do {
            $number = 'INV-'.$year.'-'.str_pad((string) $next++, 4, '0', STR_PAD_LEFT);
        } while (PlatformInvoice::where('invoice_number', $number)->lockForUpdate()->first());
        DB::table('platform_invoice_sequences')->where('year', $year)->update(['next_number' => $next]);

        return $number;
    }

    private function event(string $actor, PlatformInvoice $invoice, string $kind, string $effectiveDate, array $details): PlatformInvoiceEvent
    {
        return $invoice->events()->create([
            'revision' => $invoice->revision, 'kind' => $kind, 'platform_admin_id' => $actor,
            'amount' => $invoice->amount, 'currency' => $invoice->currency, 'effective_date' => $effectiveDate,
            'recorded_at' => now(), ...$details,
        ]);
    }

    private function reject(string $key, string $message): never
    {
        throw ValidationException::withMessages([$key => [$message]]);
    }
}
