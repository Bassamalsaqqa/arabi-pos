<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\CashSession;
use App\Models\Store;
use App\Support\PosPayload;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class CashSessionController extends Controller
{
    public function current(Store $store): JsonResponse
    {
        $session = $store->cashSessions()->where('status', 'open')->first();

        return response()->json(['data' => $session ? PosPayload::cashSession($session) : null]);
    }

    public function index(Store $store): JsonResponse
    {
        return response()->json(['data' => $store->cashSessions()->latest('opened_at')->get()->map(PosPayload::cashSession(...))->values()]);
    }

    public function store(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $data = $request->validate(['openingFloat' => ['required', 'numeric', 'min:0'], 'notes' => ['nullable', 'string', 'max:2000']]);
        $session = DB::transaction(function () use ($store, $request, $data): CashSession {
            Store::query()->whereKey($store->id)->lockForUpdate()->firstOrFail();
            if ($store->cashSessions()->where('status', 'open')->exists()) {
                throw ValidationException::withMessages(['session' => ['This store already has an open cash session.']]);
            }

            return $store->cashSessions()->create([
                'opened_by_user_id' => $request->user()->id, 'opened_at' => now(),
                'opening_float' => $data['openingFloat'], 'status' => 'open',
                'open_key' => $store->id, 'notes' => $data['notes'] ?? null,
            ]);
        });

        return response()->json(['data' => PosPayload::cashSession($session)], 201);
    }

    public function stats(Store $store, string $sessionId): JsonResponse
    {
        $session = $store->cashSessions()->whereKey($sessionId)->firstOrFail();
        $orders = $session->orders()->whereIn('status', ['completed', 'refunded', 'partially_refunded'])->get();
        $payments = DB::table('payments')->whereIn('order_id', $orders->pluck('id'))->get();
        $sum = fn (string $method): float => round((float) $payments->where('method', $method)->sum('amount'), 2);
        $cash = $sum('cash');
        $expenses = round((float) $store->expenses()->where('cash_session_id', $session->id)
            ->where('payment_method', 'cash')->sum('amount'), 2);
        $supplierPayments = round((float) DB::table('supplier_bill_payments')
            ->where('cash_session_id', $session->id)->where('method', 'cash')->sum('amount'), 2);

        return response()->json(['data' => [
            'orders' => $orders->count(), 'totalSales' => round((float) $orders->sum('total'), 2),
            'cashSales' => $cash, 'cardSales' => $sum('card'), 'debtSales' => $sum('debt'),
            'expenses' => round($expenses + $supplierPayments, 2),
            'expectedCash' => round($session->opening_float + $cash - $expenses - $supplierPayments, 2),
        ]]);
    }

    public function close(Request $request, Store $store, string $sessionId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $data = $request->validate(['closingAmount' => ['required', 'numeric', 'min:0'], 'notes' => ['nullable', 'string', 'max:2000']]);
        $session = DB::transaction(function () use ($store, $sessionId, $request, $data): CashSession {
            $session = $store->cashSessions()->whereKey($sessionId)->lockForUpdate()->firstOrFail();
            if ($session->status !== 'open') {
                throw ValidationException::withMessages(['session' => ['Cash session is already closed.']]);
            }
            $cash = (float) DB::table('payments')->join('orders', 'orders.id', '=', 'payments.order_id')
                ->where('orders.cash_session_id', $session->id)->whereIn('orders.status', ['completed', 'refunded', 'partially_refunded'])
                ->where('payments.method', 'cash')->sum('payments.amount');
            $expenses = (float) $store->expenses()->where('cash_session_id', $session->id)
                ->where('payment_method', 'cash')->sum('amount');
            $supplierPayments = (float) DB::table('supplier_bill_payments')
                ->where('cash_session_id', $session->id)->where('method', 'cash')->sum('amount');
            $expected = round($session->opening_float + $cash - $expenses - $supplierPayments, 2);
            $notes = $data['notes'] ?? null;
            $session->update([
                'closed_by_user_id' => $request->user()->id, 'closed_at' => now(),
                'closing_amount' => $data['closingAmount'], 'expected_cash' => $expected,
                'difference' => round((float) $data['closingAmount'] - $expected, 2),
                'status' => 'closed', 'open_key' => null,
                'notes' => $notes ? trim(($session->notes ? $session->notes."\n" : '').$notes) : $session->notes,
            ]);
            BusinessAuditLog::create([
                'store_id' => $store->id, 'user_id' => $request->user()->id,
                'action' => 'cash_session.closed', 'target_type' => 'cash_session', 'target_id' => $session->id,
                'metadata' => ['expectedCash' => $expected, 'closingAmount' => (float) $data['closingAmount'], 'difference' => round((float) $data['closingAmount'] - $expected, 2)],
                'ip_address' => $request->ip(), 'user_agent' => $request->userAgent(),
            ]);

            return $session->refresh();
        });

        return response()->json(['data' => PosPayload::cashSession($session)]);
    }
}
