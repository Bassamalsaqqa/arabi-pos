<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\CashSession;
use App\Models\Store;
use App\Models\Supplier;
use App\Models\SupplierBill;
use App\Models\SupplierBillPayment;
use App\Support\CashDrawerLedger;
use App\Support\Money;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class SupplierBillController extends Controller
{
    public function suppliers(Store $store): JsonResponse
    {
        return response()->json(['data' => $store->suppliers()->orderBy('name')->get()->map($this->supplierPayload(...))->values()]);
    }

    public function supplier(Store $store, string $supplierId): JsonResponse
    {
        $supplier = $store->suppliers()->whereKey($supplierId)->firstOrFail();

        return response()->json(['data' => $this->supplierPayload($supplier)]);
    }

    public function createSupplier(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('bills.pay'), 403);
        $data = $request->validate(['name' => ['required', 'string', 'max:160'], 'phone' => ['nullable', 'string', 'max:40'], 'note' => ['nullable', 'string', 'max:2000']]);
        $supplier = $store->suppliers()->create($data);

        return response()->json(['data' => $this->supplierPayload($supplier)], 201);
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
        $query = $store->supplierBills()->with('payments')->latest();
        if ($supplierId = $request->query('supplierId')) {
            $query->where('supplier_id', $supplierId);
        }

        return response()->json(['data' => $query->get()->map($this->billPayload(...))->values()]);
    }

    public function createBill(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('bills.pay'), 403);
        $data = $request->validate([
            'supplierId' => ['required', 'string'], 'invoiceNumber' => ['nullable', 'string', 'max:120'],
            'totalAmount' => ['required', 'numeric', Money::AMOUNT, 'gt:0'], 'dueDate' => ['nullable', 'date_format:Y-m-d'],
            'note' => ['nullable', 'string', 'max:2000'],
        ]);
        $supplier = $store->suppliers()->whereKey($data['supplierId'])->firstOrFail();
        if (! empty($data['invoiceNumber']) && $store->supplierBills()->where('supplier_id', $supplier->id)->where('invoice_number', $data['invoiceNumber'])->exists()) {
            throw ValidationException::withMessages(['invoiceNumber' => ['This invoice number already exists for the supplier.']]);
        }
        $amount = round((float) $data['totalAmount'], 2);
        $bill = $store->supplierBills()->create([
            'supplier_id' => $supplier->id, 'supplier_name' => $supplier->name,
            'invoice_number' => $data['invoiceNumber'] ?? null, 'total_amount' => $amount,
            'paid_amount' => 0, 'remaining_amount' => $amount, 'due_date' => $data['dueDate'] ?? null,
            'status' => 'unpaid', 'note' => $data['note'] ?? null,
        ]);

        return response()->json(['data' => $this->billPayload($bill->load('payments'))], 201);
    }

    public function pay(Request $request, Store $store, string $billId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('bills.pay'), 403);
        $key = trim((string) $request->header('Idempotency-Key'));
        if ($key === '' || strlen($key) > 100) {
            throw ValidationException::withMessages(['idempotencyKey' => ['A valid Idempotency-Key header is required.']]);
        }
        $data = $request->validate([
            'amount' => ['required', 'numeric', Money::AMOUNT, 'gt:0'], 'method' => ['required', Rule::in(['cash', 'card', 'transfer'])],
            'cashSessionId' => ['nullable', 'string'], 'note' => ['nullable', 'string', 'max:2000'],
        ]);
        $hash = hash('sha256', json_encode($data, JSON_THROW_ON_ERROR));

        [$bill, $created] = DB::transaction(function () use ($request, $store, $billId, $key, $data, $hash): array {
            $bill = $store->supplierBills()->whereKey($billId)->lockForUpdate()->firstOrFail();
            $existing = $bill->payments()->where('idempotency_key', $key)->first();
            if ($existing) {
                if (! hash_equals($existing->request_hash, $hash)) {
                    throw ValidationException::withMessages(['idempotencyKey' => ['This idempotency key was already used for a different payment.']]);
                }

                return [$bill->load('payments'), false];
            }
            $amount = round((float) $data['amount'], 2);
            if ($amount > (float) $bill->remaining_amount) {
                throw ValidationException::withMessages(['amount' => ['Payment exceeds the remaining bill amount.']]);
            }
            $sessionId = null;
            if ($data['method'] === 'cash') {
                $session = CashSession::query()->where('store_id', $store->id)->whereKey($data['cashSessionId'] ?? '')
                    ->where('status', 'open')->lockForUpdate()->first();
                if (! $session) {
                    throw ValidationException::withMessages(['cashSessionId' => ['Cash bill payments require the current open cash session.']]);
                }
                $sessionId = $session->id;
            }
            $payment = SupplierBillPayment::create([
                'supplier_bill_id' => $bill->id, 'cash_session_id' => $sessionId,
                'created_by_user_id' => $request->user()->id, 'idempotency_key' => $key,
                'request_hash' => $hash, 'amount' => $amount, 'method' => $data['method'],
                'note' => $data['note'] ?? null, 'paid_at' => now(),
            ]);
            if ($sessionId) {
                app(CashDrawerLedger::class)->record(
                    $session, 'supplier_payment', -$amount,
                    'supplier_bill_payment', $payment->id, $request->user(),
                    reasonCode: 'supplier_bill', reasonNote: $bill->bill_number,
                    registerId: $request->user()->currentAccessToken()?->register_id,
                );
            }
            $paid = round((float) $bill->paid_amount + $amount, 2);
            $remaining = round((float) $bill->total_amount - $paid, 2);
            $bill->update(['paid_amount' => $paid, 'remaining_amount' => $remaining, 'status' => $remaining === 0.0 ? 'paid' : 'partial']);
            $this->audit($request, $store, 'supplier_bill.paid', $bill->id, ['amount' => $amount, 'method' => $data['method']]);

            return [$bill->refresh()->load('payments'), true];
        }, 3);

        return response()->json(['data' => $this->billPayload($bill)], $created ? 201 : 200);
    }

    private function supplierPayload(Supplier $supplier): array
    {
        return ['id' => $supplier->id, 'storeId' => $supplier->store_id, 'name' => $supplier->name, 'phone' => $supplier->phone, 'note' => $supplier->note];
    }

    private function billPayload(SupplierBill $bill): array
    {
        $bill->loadMissing('payments');

        return [
            'id' => $bill->id, 'storeId' => $bill->store_id, 'supplierId' => $bill->supplier_id,
            'purchaseOrderId' => $bill->purchase_order_id, 'purchaseReceiptId' => $bill->purchase_receipt_id,
            'supplierName' => $bill->supplier_name, 'invoiceNumber' => $bill->invoice_number,
            'totalAmount' => $bill->total_amount, 'paidAmount' => $bill->paid_amount,
            'remainingAmount' => $bill->remaining_amount, 'dueDate' => $bill->due_date?->format('Y-m-d'),
            'createdAt' => $bill->created_at->toISOString(), 'status' => $bill->status, 'note' => $bill->note,
            'payments' => $bill->payments->map(fn ($payment) => [
                'id' => $payment->id, 'billId' => $payment->supplier_bill_id, 'amount' => $payment->amount,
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
