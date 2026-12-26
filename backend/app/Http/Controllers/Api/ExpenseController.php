<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\Expense;
use App\Models\Store;
use App\Support\CashDrawerLedger;
use App\Support\Money;
use App\Support\Posting;
use App\Support\StoreTime;
use App\Support\TicketInput;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class ExpenseController extends Controller
{
    public function __construct(private readonly CashDrawerLedger $ledger) {}

    public function index(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('expenses.write'), 403);
        $query = $store->expenses()->latest()->orderByDesc('id');
        if ($request->boolean('includeReversed')) {
            $query->withTrashed();
        }
        if ($request->boolean('today')) {
            $query->whereBetween('created_at', StoreTime::todayBoundsUtc($store));
        }

        $canReverse = $this->reversalWindow($store);

        return response()->json(['data' => $query->get()->map(fn (Expense $expense) => $this->payload($expense, $canReverse($expense)))->values()]);
    }

    public function store(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('expenses.write'), 403);
        $data = $request->validate([
            'category' => ['required', 'string', 'max:120'],
            'amount' => ['required', 'numeric', Money::AMOUNT, 'gt:0'],
            'paymentMethod' => ['required', Rule::in(['cash', 'card', 'transfer', 'other'])],
            'cashSessionId' => ['exclude_unless:paymentMethod,cash', 'required', 'string'],
            'reference' => ['nullable', 'required_if:paymentMethod,card,transfer', 'string', 'max:120'],
            'note' => ['nullable', 'string', 'max:2000'],
        ]);

        $key = TicketInput::key($request);
        $hash = Posting::hash($request, 'expense', $data);
        [$expense, $created, $store] = DB::transaction(function () use ($request, $store, $data, $key, $hash): array {
            $store = Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            if ($existing = $store->expenses()->withTrashed()->where('idempotency_key', $key)->first()) {
                Posting::assertRetry($existing->request_hash, $hash);

                return [$existing, false, $store];
            }
            $session = $data['paymentMethod'] === 'cash' ? $this->ledger->active($store, $request->user(), $data['cashSessionId']) : null;
            $expense = $store->expenses()->create([
                'currency' => $store->currency,
                'cash_session_id' => $session?->id,
                // Timestamps have second precision. A later card expense can share the second of a close.
                'closed_sessions_at_posting' => $session ? null : $store->cashSessions()->whereNotNull('closed_at')->count(),
                'idempotency_key' => $key, 'request_hash' => $hash, 'reference' => $data['reference'] ?? null,
                'created_by_user_id' => $request->user()->id,
                'category' => trim($data['category']),
                'amount' => round((float) $data['amount'], 2),
                'payment_method' => $data['paymentMethod'],
                'note' => $data['note'] ?? null,
            ]);
            if ($session) {
                $this->ledger->record(
                    $session, 'expense', -(float) $expense->amount,
                    'expense', $expense->id, $request->user(),
                    reasonCode: 'business_expense', reasonNote: $expense->category,
                    registerId: $request->user()->currentAccessToken()?->register_id,
                );
            }
            $this->audit($request, $store, 'expense.created', $expense, ['amount' => $expense->amount]);

            return [$expense, true, $store];
        }, 3);

        $canReverse = $this->reversalWindow($store);

        return response()->json(['data' => $this->payload($expense, $canReverse($expense))], $created ? 201 : 200);
    }

    public function destroy(Request $request, Store $store, string $expenseId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('expenses.write'), 403);
        $reason = $request->validate(['reason' => ['required', 'string', 'max:500']])['reason'];
        DB::transaction(function () use ($request, $store, $expenseId, $reason): void {
            $store = Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $expense = $store->expenses()->withTrashed()->whereKey($expenseId)->lockForUpdate()->firstOrFail();
            if ($expense->trashed()) {
                if ($expense->reversed_by_user_id !== $request->user()->id || $expense->reversal_reason !== $reason) {
                    throw ValidationException::withMessages(['expenseId' => ['This expense has already been reversed.']]);
                }

                return;
            }
            $canReverse = $this->reversalWindow($store);
            if (! $canReverse($expense)) {
                throw ValidationException::withMessages(['expensePeriod' => ['This expense belongs to a closed period.']]);
            }
            if ($expense->payment_method === 'cash') {
                $session = $this->ledger->active($store, $request->user(), $expense->cash_session_id);
                $this->ledger->record(
                    $session, 'correction', (float) $expense->amount,
                    'expense_reversal', $expense->id, $request->user(),
                    reasonCode: 'expense_reversed', reasonNote: $reason,
                    registerId: $request->user()->currentAccessToken()?->register_id,
                );
            }
            $expense->update(['reversal_reason' => $reason, 'reversed_by_user_id' => $request->user()->id]);
            $expense->delete();
            $this->audit($request, $store, 'expense.reversed', $expense, ['amount' => $expense->amount, 'reason' => $reason]);
        }, 3);

        return response()->json(['data' => ['ok' => true]]);
    }

    /** One branch lookup for the whole list. Recompute under the posting lock on reversal. */
    private function reversalWindow(Store $store): \Closure
    {
        $period = $store->cashSessions()->toBase()
            ->selectRaw("MAX(CASE WHEN status = 'open' THEN id END) AS active_id, MAX(closed_at) AS closed_through, COUNT(closed_at) AS closes")->first();
        [$start, $end] = StoreTime::todayBoundsUtc($store);

        return static fn (Expense $expense): bool => ! $expense->trashed() && ($expense->payment_method === 'cash'
            ? $period->active_id !== null && $expense->cash_session_id === $period->active_id
            : $expense->created_at->betweenIncluded($start, $end)
                && ($expense->closed_sessions_at_posting !== null
                    ? $expense->closed_sessions_at_posting === (int) $period->closes
                    : $period->closed_through === null || $expense->created_at->toDateTimeString() > $period->closed_through));
    }

    private function payload(Expense $expense, bool $canReverse): array
    {
        return [
            'id' => $expense->id, 'storeId' => $expense->store_id,
            'cashSessionId' => $expense->cash_session_id, 'category' => $expense->category, 'canReverse' => $canReverse,
            'amount' => $expense->amount, 'paymentMethod' => $expense->payment_method,
            'note' => $expense->note, 'createdAt' => $expense->created_at->toISOString(),
            'createdByUserId' => $expense->created_by_user_id,
            'reference' => $expense->reference, 'reversalReason' => $expense->reversal_reason,
            'reversedAt' => $expense->deleted_at?->toISOString(), 'reversedByUserId' => $expense->reversed_by_user_id,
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
