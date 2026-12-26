<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\CashDrawerEvent;
use App\Models\Store;
use App\Models\Supplier;
use App\Models\SupplierBill;
use App\Models\SupplierBillPayment;
use App\Models\SupplierCredit;
use App\Support\BranchAction;
use App\Support\CashDrawerLedger;
use App\Support\Money;
use App\Support\Posting;
use App\Support\PurchaseBills;
use App\Support\SupplierCredits;
use App\Support\SupplierPaymentReversals;
use App\Support\TicketInput;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class SupplierBillController extends Controller
{
    public function __construct(private readonly CashDrawerLedger $ledger) {}

    public function suppliers(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('bills.pay'), 403);

        return response()->json(['data' => $store->suppliers()->orderBy('name')->get()->map($this->supplierPayload(...))->values()]);
    }

    public function supplier(Request $request, Store $store, string $supplierId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('bills.pay'), 403);
        $supplier = $store->suppliers()->whereKey($supplierId)->firstOrFail();

        return response()->json(['data' => $this->supplierPayload($supplier)]);
    }

    public function createSupplier(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('bills.pay'), 403);
        $data = $request->validate(['name' => ['required', 'string', 'max:160'], 'phone' => ['nullable', 'string', 'max:40'], 'note' => ['nullable', 'string', 'max:2000']]);
        $log = BranchAction::record($request, $store, 'supplier.created', 'supplier', function () use ($store, $data) {
            return [$store->suppliers()->create($data)->id, []];
        });
        $supplier = $store->suppliers()->whereKey($log->target_id)->firstOrFail();

        return response()->json(['data' => $this->supplierPayload($supplier)], $log->wasRecentlyCreated ? 201 : 200);
    }

    public function updateSupplier(Request $request, Store $store, string $supplierId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('bills.pay'), 403);
        $supplier = $store->suppliers()->whereKey($supplierId)->firstOrFail();
        $data = $request->validate(['name' => ['sometimes', 'string', 'max:160'], 'phone' => ['nullable', 'string', 'max:40'], 'note' => ['nullable', 'string', 'max:2000']]);
        $supplier->update($data);

        return response()->json(['data' => $this->supplierPayload($supplier)]);
    }

    public function bills(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('bills.pay'), 403);
        $query = $store->supplierBills()->with(['payments', 'credits.credit.sourceBill'])->withExists('unverifiedReturns as needs_review')->latest()->orderByDesc('id');
        if ($supplierId = $request->query('supplierId')) {
            $query->where('supplier_id', $supplierId);
        }

        [$bills, $review] = DB::transaction(function () use ($query, $store): array {
            $bills = $query->get();

            return [$bills, new SupplierPaymentReversals($store, $bills)];
        });

        return response()->json(['data' => $bills->map(fn ($bill) => $this->billPayload($store, $bill, $review))->values()]);
    }

    public function paymentBalance(Request $request, Store $store, string $billId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('bills.pay'), 403);
        $paymentId = $request->query('paymentId');
        $canReverse = false;
        if (is_string($paymentId) && Str::isUlid($paymentId)) {
            [$bill, $canReverse] = DB::transaction(function () use ($store, $billId, $paymentId): array {
                // Payments, credits and drawer closes take this same store lock exclusively.
                $branch = Store::whereKey($store->id)->where('tenant_id', $store->tenant_id)->sharedLock()->firstOrFail();
                $bill = $branch->supplierBills()->whereKey($billId)->withExists('unverifiedReturns as needs_review')->firstOrFail();
                $review = new SupplierPaymentReversals($branch, $bill->newCollection([$bill]));
                $payment = $bill->payments->firstWhere('id', '===', $paymentId);

                return [$bill, $payment && $review->canReverse($payment)];
            }, 3);
        } else {
            $bill = $store->supplierBills()->whereKey($billId)
                ->select(['id', 'supplier_id', 'remaining_amount', 'credited_amount', 'status'])
                ->withExists('unverifiedReturns as needs_review')->firstOrFail();
        }

        $data = [
            'id' => $bill->id, 'supplierId' => $bill->supplier_id, 'remainingAmount' => $bill->remaining_amount,
            'creditedAmount' => $bill->credited_amount, 'status' => $bill->status, 'needsReview' => (bool) $bill->needs_review,
        ];
        if ($request->query->has('paymentId')) {
            $data['canReverse'] = $canReverse;
        }

        return response()->json(['data' => $data])->header('Cache-Control', 'private, no-store');
    }

    public function totals(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('bills.pay'), 403);
        $row = $store->supplierBills()->selectRaw('SUM(remaining_amount) AS outstanding, SUM(paid_amount) AS paid,
            SUM(credited_amount) AS credited, COUNT(CASE WHEN remaining_amount > 0 THEN 1 END) AS unpaid')->selectSub(SupplierCredits::totalQuery($store), 'available_credit')->first();

        return response()->json(['data' => [
            'outstanding' => round((float) $row->outstanding, 2), 'paid' => round((float) $row->paid, 2),
            'credited' => round((float) $row->credited, 2), 'availableCredit' => round((float) $row->available_credit, 2), 'unpaid' => (int) $row->unpaid,
        ]]);
    }

    public function credits(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('bills.pay'), 403);
        $rows = SupplierCredits::available($store)->with('sourceBill')->orderBy('id')->get();

        return response()->json(['data' => $rows->map(fn ($row) => [
            'id' => $row->id, 'supplierId' => $row->supplier_id, 'sourceBillId' => $row->source_bill_id, 'returnId' => $row->supplier_return_id,
            'invoiceNumber' => $row->sourceBill->invoice_number, 'amount' => (float) $row->amount, 'available' => (float) $row->available,
            'createdAt' => $row->created_at->toISOString(),
        ])]);
    }

    public function applyCredit(Request $request, Store $store, string $billId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('bills.pay'), 403);
        $data = $request->validate(['amount' => ['required', 'numeric', Money::AMOUNT, 'gt:0'], 'creditId' => ['required', 'ulid']]);
        $log = BranchAction::record($request, $store, 'supplier_bill.credited', 'supplier_bill', function () use ($request, $store, $billId, $data) {
            $bill = $store->supplierBills()->whereKey($billId)->lockForUpdate()->firstOrFail();
            $credit = SupplierCredit::where('store_id', $store->id)->whereKey($data['creditId'])->lockForUpdate()->firstOrFail();
            SupplierCredits::apply($store, $credit, $bill, Money::cents($data['amount']), $request->user());

            return [$billId, $data];
        });

        return response()->json(['data' => $this->billPayload($store, $store->supplierBills()->whereKey($billId)->firstOrFail())], $log->wasRecentlyCreated ? 201 : 200);
    }

    public function createBill(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('bills.pay'), 403);
        $data = $request->validate([
            'supplierId' => ['required', 'string'], 'invoiceNumber' => ['nullable', 'string', 'max:120'],
            'totalAmount' => ['required', 'numeric', Money::AMOUNT, 'gt:0'], 'dueDate' => ['nullable', 'date_format:Y-m-d'],
            'note' => ['nullable', 'string', 'max:2000'],
        ]);
        $key = TicketInput::key($request);
        $hash = Posting::hash($request, 'supplier_bill', $data);
        [$bill, $created] = DB::transaction(function () use ($store, $request, $data, $key, $hash): array {
            Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            if ($existing = $store->supplierBills()->where('idempotency_key', $key)->first()) {
                Posting::assertRetry($existing->request_hash, $hash);

                return [$existing, false];
            }
            $this->assertUnusedCorrectionKey($store, $key);
            $supplier = $store->suppliers()->whereKey($data['supplierId'])->lockForUpdate()->firstOrFail();
            $reference = $data['invoiceNumber'] ?? null;
            if ($reference !== null && $store->supplierBills()->where('supplier_id', $supplier->id)->where('invoice_number', $reference)->exists()) {
                throw ValidationException::withMessages(['invoiceNumber' => ['This invoice number already exists for the supplier.']]);
            }
            $amount = Money::decimal(Money::cents($data['totalAmount']));
            $bill = $store->supplierBills()->create([
                'supplier_id' => $supplier->id, 'supplier_name' => $supplier->name,
                'invoice_number' => $reference, 'total_amount' => $amount,
                'idempotency_key' => $key, 'request_hash' => $hash,
                'paid_amount' => 0, 'credited_amount' => 0, 'remaining_amount' => $amount, 'due_date' => $data['dueDate'] ?? null,
                'status' => 'unpaid', 'note' => $data['note'] ?? null,
            ]);
            $this->audit($request, $store, 'supplier_bill.created', $bill->id, ['supplierId' => $supplier->id, 'amount' => $amount]);

            return [$bill, true];
        }, 3);

        return response()->json(['data' => $this->billPayload($store, $bill)], $created ? 201 : 200);
    }

    public function pay(Request $request, Store $store, string $billId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('bills.pay'), 403);
        $key = TicketInput::key($request);
        $data = $request->validate([
            'amount' => ['required', 'numeric', Money::AMOUNT, 'gt:0'], 'method' => ['required', Rule::in(['cash', 'card', 'transfer'])],
            'expectedRemainingAmount' => ['sometimes', 'required', 'numeric', Money::AMOUNT],
            'cashSessionId' => ['exclude_unless:method,cash', 'required', 'string'], 'note' => ['nullable', 'string', 'max:2000'],
        ]);
        $hash = Posting::hash($request, $billId, $data);

        [$bill, $created] = DB::transaction(function () use ($request, $store, $billId, $key, $data, $hash): array {
            Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $bill = $store->supplierBills()->whereKey($billId)->lockForUpdate()->firstOrFail();
            $existing = $bill->payments()->where('idempotency_key', $key)->first();
            if ($existing) {
                $sameActor = $existing->created_by_user_id === $request->user()->id;
                $sameRegister = $existing->method !== 'cash' || CashDrawerEvent::where('store_id', $store->id)
                    ->where('source_type', 'supplier_bill_payment')->where('source_id', $existing->id)
                    ->where('register_id', $request->user()->currentAccessToken()?->register_id)->exists();
                $legacy = $sameActor && $sameRegister && ! isset($data['expectedRemainingAmount'])
                    ? $request->only(['amount', 'method', 'cashSessionId', 'note']) : null;
                Posting::assertRetry($existing->request_hash, $hash, $legacy);

                return [$bill->load('payments'), false];
            }
            $this->assertUnusedCorrectionKey($store, $key);
            $due = Money::cents($bill->remaining_amount);
            if (isset($data['expectedRemainingAmount']) && Money::cents($data['expectedRemainingAmount']) !== $due) {
                throw ValidationException::withMessages(['amount' => ['The remaining bill amount changed. Review the balance before paying.']]);
            }
            PurchaseBills::checkHistory($bill);
            $cents = Money::cents($data['amount']);
            $amount = Money::decimal($cents);
            if ($cents > $due) {
                throw ValidationException::withMessages(['amount' => ['Payment exceeds the remaining bill amount.']]);
            }
            $session = $data['method'] === 'cash' ? $this->ledger->active($store, $request->user(), $data['cashSessionId']) : null;
            $payment = SupplierBillPayment::create([
                'currency' => $store->currency,
                'supplier_bill_id' => $bill->id, 'cash_session_id' => $session?->id,
                'closed_sessions_at_posting' => $session ? null : $store->cashSessions()->whereNotNull('closed_at')->count(),
                'created_by_user_id' => $request->user()->id, 'idempotency_key' => $key,
                'request_hash' => $hash, 'amount' => $amount, 'method' => $data['method'],
                'note' => $data['note'] ?? null, 'paid_at' => now(),
            ]);
            if ($session) {
                $this->ledger->record(
                    $session, 'supplier_payment', -$amount,
                    'supplier_bill_payment', $payment->id, $request->user(),
                    reasonCode: 'supplier_bill', reasonNote: $bill->invoice_number,
                    registerId: $request->user()->currentAccessToken()?->register_id, currency: $payment->currency,
                );
            }
            $paid = Money::decimal(Money::cents($bill->paid_amount) + $cents);
            $remaining = Money::decimal($due - $cents);
            $bill->update(['paid_amount' => $paid, 'remaining_amount' => $remaining, 'status' => $remaining === 0.0 ? 'paid' : 'partial']);
            $this->audit($request, $store, 'supplier_bill.paid', $bill->id, ['amount' => $amount, 'method' => $data['method']]);

            return [$bill->refresh()->load('payments'), true];
        }, 3);

        return response()->json(['data' => $this->billPayload($store, $bill)], $created ? 201 : 200);
    }

    public function reversePayment(Request $request, Store $store, string $billId, string $paymentId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('bills.pay'), 403);
        $data = $request->validate([
            'reason' => ['required', 'string', 'max:500'],
            // Accept an omitted balance only for an exact pre-upgrade replay.
            'expectedRemainingAmount' => ['sometimes', 'required', 'numeric', Money::AMOUNT],
            'confirmedUnpaid' => ['required', 'boolean:strict', 'accepted'],
            'amount' => ['missing'], 'method' => ['missing'], 'cashSessionId' => ['missing'],
        ]);
        $key = TicketInput::key($request);
        $action = 'supplier_bill.payment_reversed';
        // BranchAction locks the store and resolves exact actor/device/path retries before checking the current period.
        $log = BranchAction::record($request, $store, $action, 'supplier_bill', function () use ($request, $store, $billId, $paymentId, $data, $key, $action) {
            $bill = $store->supplierBills()->whereKey($billId)->lockForUpdate()->firstOrFail();
            if ($store->supplierBills()->where('idempotency_key', $key)->exists()) {
                throw ValidationException::withMessages(['idempotencyKey' => ['This key was already used for a supplier bill.']]);
            }
            if ($store->supplierBills()->whereHas('payments', fn ($query) => $query->where('idempotency_key', $key))->exists()) {
                throw ValidationException::withMessages(['idempotencyKey' => ['This key was already used for a supplier payment.']]);
            }
            $bill->loadExists('unverifiedReturns as needs_review');
            $review = new SupplierPaymentReversals($store, $bill->newCollection([$bill]));
            $original = $bill->payments->find($paymentId);
            abort_unless($original, 404);
            $review->assertEligible($original);

            if (! isset($data['expectedRemainingAmount']) || Money::cents($data['expectedRemainingAmount']) !== Money::cents($bill->remaining_amount)) {
                throw ValidationException::withMessages(['expectedRemainingAmount' => ['Review the new bill balance before correcting the payment.']]);
            }

            $user = $request->user();
            $session = $original->method === 'cash' ? $this->ledger->active($store, $user, $original->cash_session_id) : null;
            $cents = Money::cents($original->amount);
            $reversal = $bill->payments()->create([
                'reversal_of_id' => $original->id, 'created_by_user_id' => $user->id, 'currency' => $original->currency,
                'method' => $original->method, 'amount' => Money::decimal(-$cents), 'note' => $data['reason'],
                'cash_session_id' => $session?->id, 'closed_sessions_at_posting' => $session ? null : $review->closes,
                'idempotency_key' => $key, 'request_hash' => Posting::hash($request, $action.'/'.$request->path(), $request->all()),
                'paid_at' => $review->postedAt,
            ]);
            if ($session) {
                $this->ledger->record(
                    $session, 'supplier_payment_reversal', Money::decimal($cents), 'supplier_bill_reversal', $reversal->id, $user,
                    reasonCode: 'supplier_payment_reversal', reasonNote: $data['reason'],
                    registerId: $user->currentAccessToken()?->register_id, currency: $original->currency,
                );
            }
            $before = $this->balance($bill);
            $paid = Money::cents($bill->paid_amount) - $cents;
            $bill->update([
                'paid_amount' => Money::decimal($paid), 'remaining_amount' => Money::decimal(Money::cents($bill->remaining_amount) + $cents),
                'status' => $paid + Money::cents($bill->credited_amount) > 0 ? 'partial' : 'unpaid',
            ]);

            return [$bill->id, [
                'reversalOfId' => $original->id, 'paymentId' => $reversal->id, 'originalOperatorId' => $original->created_by_user_id,
                'registerId' => $user->currentAccessToken()?->register_id, 'cashSessionId' => $session?->id,
                'amount' => $reversal->amount, 'currency' => $original->currency, 'method' => $original->method,
                'reason' => $data['reason'], 'confirmedUnpaid' => $data['confirmedUnpaid'], 'actorRole' => $store->pivot?->role,
                'before' => $before, 'after' => $this->balance($bill),
            ]];
        });
        $bill = $store->supplierBills()->whereKey($log->target_id)->firstOrFail();

        return response()->json(['data' => $this->billPayload($store, $bill)], $log->wasRecentlyCreated ? 201 : 200);
    }

    private function assertUnusedCorrectionKey(Store $store, string $key): void
    {
        if (BusinessAuditLog::where('store_id', $store->id)->where('idempotency_key', $key)->where('action', 'supplier_bill.payment_reversed')->exists()) {
            throw ValidationException::withMessages(['idempotencyKey' => ['This key was already used for a payment correction.']]);
        }
    }

    private function balance(SupplierBill $bill): array
    {
        return [
            'paidAmount' => $bill->paid_amount, 'creditedAmount' => $bill->credited_amount,
            'remainingAmount' => $bill->remaining_amount, 'status' => $bill->status,
        ];
    }

    private function supplierPayload(Supplier $supplier): array
    {
        return ['id' => $supplier->id, 'storeId' => $supplier->store_id, 'name' => $supplier->name, 'phone' => $supplier->phone, 'note' => $supplier->note];
    }

    private function billPayload(Store $store, SupplierBill $bill, ?SupplierPaymentReversals $review = null): array
    {
        if (! $review) {
            $bill->loadExists('unverifiedReturns as needs_review');
            $review = new SupplierPaymentReversals($store, $bill->newCollection([$bill]));
            $bill->loadMissing('credits.credit.sourceBill');
        }

        return [
            'id' => $bill->id, 'storeId' => $bill->store_id, 'supplierId' => $bill->supplier_id,
            'needsReview' => (bool) $bill->needs_review,
            'purchaseOrderId' => $bill->purchase_order_id, 'purchaseReceiptId' => $bill->purchase_receipt_id,
            'supplierName' => $bill->supplier_name, 'invoiceNumber' => $bill->invoice_number,
            'totalAmount' => $bill->total_amount, 'paidAmount' => $bill->paid_amount, 'creditedAmount' => $bill->credited_amount,
            'remainingAmount' => $bill->remaining_amount, 'dueDate' => $bill->due_date?->format('Y-m-d'),
            'createdAt' => $bill->created_at->toISOString(), 'status' => $bill->status, 'note' => $bill->note,
            'credits' => $bill->credits->map(fn ($entry) => [
                'id' => $entry->id, 'creditId' => $entry->supplier_credit_id, 'amount' => (float) $entry->amount, 'createdAt' => $entry->created_at->toISOString(),
                'invoiceNumber' => $entry->credit->sourceBill->invoice_number, 'returnId' => $entry->credit->supplier_return_id,
                'purchaseOrderId' => $entry->credit->sourceBill->purchase_order_id,
            ])->values(),
            'payments' => $bill->payments->map(fn ($payment) => [
                'id' => $payment->id, 'billId' => $payment->supplier_bill_id, 'amount' => $payment->amount,
                'createdByUserId' => $payment->created_by_user_id, 'reversalOfId' => $payment->reversal_of_id,
                'canReverse' => $review->canReverse($payment),
                'paidAt' => $payment->paid_at->toISOString(), 'method' => $payment->method,
                'note' => $payment->note, 'cashSessionId' => $payment->cash_session_id,
            ])->values()->all(),
        ];
    }

    private function audit(Request $request, Store $store, string $action, string $targetId, array $metadata): void
    {
        BusinessAuditLog::create([
            'store_id' => $store->id, 'user_id' => $request->user()->id, 'action' => $action,
            'target_type' => 'supplier_bill', 'target_id' => $targetId, 'metadata' => $metadata,
            'ip_address' => $request->ip(), 'user_agent' => $request->userAgent(),
        ]);
    }
}
