<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\CashSession;
use App\Models\Expense;
use App\Models\Store;
use App\Support\CashDrawerLedger;
use App\Support\Money;
use App\Support\StoreTime;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class ExpenseController extends Controller
{
    public function index(Request $request, Store $store): JsonResponse
    {
        $query = $store->expenses()->latest();
        if ($request->boolean('today')) {
            $query->whereBetween('created_at', StoreTime::todayBoundsUtc($store));
        }

        return response()->json(['data' => $query->get()->map($this->payload(...))->values()]);
    }

    public function store(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('expenses.write'), 403);
        $data = $request->validate([
            'category' => ['required', 'string', 'max:120'],
            'amount' => ['required', 'numeric', Money::AMOUNT, 'gt:0'],
            'paymentMethod' => ['required', Rule::in(['cash', 'card', 'transfer', 'other'])],
            'cashSessionId' => ['nullable', 'string'],
            'note' => ['nullable', 'string', 'max:2000'],
        ]);

        $expense = DB::transaction(function () use ($request, $store, $data): Expense {
            $sessionId = null;
            if ($data['paymentMethod'] === 'cash') {
                $session = CashSession::query()->where('store_id', $store->id)
                    ->whereKey($data['cashSessionId'] ?? '')->where('status', 'open')->lockForUpdate()->first();
                if (! $session) {
                    throw ValidationException::withMessages(['cashSessionId' => ['Cash expenses require the current open cash session.']]);
                }
                $sessionId = $session->id;
            }

            $expense = $store->expenses()->create([
                'cash_session_id' => $sessionId,
                'created_by_user_id' => $request->user()->id,
                'category' => trim($data['category']),
                'amount' => round((float) $data['amount'], 2),
                'payment_method' => $data['paymentMethod'],
                'note' => $data['note'] ?? null,
            ]);
            if ($sessionId) {
                app(CashDrawerLedger::class)->record(
                    $session, 'expense', -(float) $expense->amount,
                    'expense', $expense->id, $request->user(),
                    reasonCode: 'business_expense', reasonNote: $expense->category,
                    registerId: $request->user()->currentAccessToken()?->register_id,
                );
            }
            $this->audit($request, $store, 'expense.created', $expense, ['amount' => $expense->amount]);

            return $expense;
        });

        return response()->json(['data' => $this->payload($expense)], 201);
    }

    public function destroy(Request $request, Store $store, string $expenseId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('expenses.write'), 403);
        DB::transaction(function () use ($request, $store, $expenseId): void {
            $expense = $store->expenses()->whereKey($expenseId)->lockForUpdate()->firstOrFail();
            if ($expense->payment_method === 'cash') {
                $session = CashSession::query()->whereKey($expense->cash_session_id)->lockForUpdate()->first();
                if (! $session || $session->status !== 'open') {
                    throw ValidationException::withMessages(['expenseId' => ['Cash expenses cannot be removed after the cash session closes.']]);
                }
                app(CashDrawerLedger::class)->synchronize($session);
                app(CashDrawerLedger::class)->record(
                    $session, 'correction', (float) $expense->amount,
                    'expense_reversal', $expense->id, $request->user(),
                    reasonCode: 'expense_removed', reasonNote: $expense->category,
                    registerId: $request->user()->currentAccessToken()?->register_id,
                );
            }
            $expense->delete();
            $this->audit($request, $store, 'expense.removed', $expense, ['amount' => $expense->amount]);
        });

        return response()->json(['data' => ['ok' => true]]);
    }

    private function payload(Expense $expense): array
    {
        return [
            'id' => $expense->id, 'storeId' => $expense->store_id,
            'cashSessionId' => $expense->cash_session_id, 'category' => $expense->category,
            'amount' => $expense->amount, 'paymentMethod' => $expense->payment_method,
            'note' => $expense->note, 'createdAt' => $expense->created_at->toISOString(),
            'createdByUserId' => $expense->created_by_user_id,
        ];
    }

    private function audit(Request $request, Store $store, string $action, Expense $expense, array $metadata): void
    {
        BusinessAuditLog::create([
            'store_id' => $store->id, 'user_id' => $request->user()->id, 'action' => $action,
            'target_type' => 'expense', 'target_id' => $expense->id, 'metadata' => $metadata,
            'ip_address' => $request->ip(), 'user_agent' => $request->userAgent(),
        ]);
    }
}
