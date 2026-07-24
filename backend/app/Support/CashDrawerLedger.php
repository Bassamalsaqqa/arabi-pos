<?php

namespace App\Support;

use App\Models\CashDrawerEvent;
use App\Models\CashSession;
use App\Models\User;
use Illuminate\Support\Facades\DB;

class CashDrawerLedger
{
    public function synchronize(CashSession $session): void
    {
        $this->record($session, 'opening_float', (float) $session->opening_float, 'cash_session', $session->id);

        $payments = DB::table('payments')
            ->join('orders', 'orders.id', '=', 'payments.order_id')
            ->where('orders.cash_session_id', $session->id)
            ->whereIn('orders.status', ['completed', 'refunded', 'partially_refunded'])
            ->where('payments.method', 'cash')
            ->select('payments.id', 'payments.amount', 'orders.refund_of_order_id')
            ->get();
        foreach ($payments as $payment) {
            $this->record(
                $session, $payment->refund_of_order_id ? 'refund' : 'sale',
                (float) $payment->amount, 'payment', $payment->id,
            );
        }

        $expenses = DB::table('expenses')->where('cash_session_id', $session->id)
            ->where('payment_method', 'cash')->get(['id', 'amount', 'category']);
        foreach ($expenses as $expense) {
            $this->record($session, 'expense', -(float) $expense->amount, 'expense', $expense->id, reasonCode: 'business_expense', reasonNote: $expense->category);
        }

        $supplierPayments = DB::table('supplier_bill_payments')
            ->where('cash_session_id', $session->id)->where('method', 'cash')
            ->get(['id', 'amount']);
        foreach ($supplierPayments as $payment) {
            $this->record($session, 'supplier_payment', -(float) $payment->amount, 'supplier_bill_payment', $payment->id, reasonCode: 'supplier_bill');
        }
    }

    public function record(
        CashSession $session,
        string $type,
        float $amount,
        string $sourceType,
        string $sourceId,
        ?User $user = null,
        ?string $reasonCode = null,
        ?string $reasonNote = null,
        ?string $idempotencyKey = null,
        ?string $approvedByUserId = null,
        ?string $registerId = null,
        ?string $requestHash = null,
    ): CashDrawerEvent {
        return CashDrawerEvent::query()->firstOrCreate(
            [
                'cash_session_id' => $session->id,
                'source_type' => $sourceType,
                'source_id' => $sourceId,
            ],
            [
                'store_id' => $session->store_id,
                'register_id' => $registerId,
                'created_by_user_id' => $user?->id,
                'approved_by_user_id' => $approvedByUserId,
                'type' => $type,
                'amount' => round($amount, 2),
                'reason_code' => $reasonCode,
                'reason_note' => $reasonNote,
                'idempotency_key' => $idempotencyKey,
                'request_hash' => $requestHash,
            ],
        );
    }

    public function expected(CashSession $session): float
    {
        return round((float) CashDrawerEvent::query()
            ->where('cash_session_id', $session->id)
            ->sum('amount'), 2);
    }
}
