<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\CashDrawerEvent;
use App\Models\CashSession;
use App\Models\Store;
use App\Support\ApprovalService;
use App\Support\CashDrawerLedger;
use App\Support\Money;
use App\Support\PosPayload;
use App\Support\RegisterContext;
use App\Support\StoreDefaults;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class CashSessionController extends Controller
{
    public function __construct(
        private readonly CashDrawerLedger $ledger,
        private readonly ApprovalService $approvals,
    ) {}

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
        $data = $request->validate(['openingFloat' => ['required', 'numeric', Money::AMOUNT, 'min:0'], 'notes' => ['nullable', 'string', 'max:2000']]);
        $session = DB::transaction(function () use ($store, $request, $data): CashSession {
            Store::query()->whereKey($store->id)->lockForUpdate()->firstOrFail();
            $register = RegisterContext::forUser($request->user(), $store, true);
            if ($store->cashSessions()->where('status', 'open')->exists()) {
                throw ValidationException::withMessages(['session' => ['This store already has an open cash session.']]);
            }
            $session = $store->cashSessions()->create([
                'opened_by_user_id' => $request->user()->id, 'opened_at' => now(),
                'opening_float' => round((float) $data['openingFloat'], 2), 'status' => 'open',
                'open_key' => $store->id, 'notes' => $data['notes'] ?? null,
            ]);
            $this->ledger->record(
                $session, 'opening_float', (float) $session->opening_float,
                'cash_session', $session->id, $request->user(),
                registerId: $register?->id,
            );

            return $session;
        });

        return response()->json(['data' => PosPayload::cashSession($session)], 201);
    }

    public function stats(Request $request, Store $store, string $sessionId): JsonResponse
    {
        $session = $store->cashSessions()->whereKey($sessionId)->firstOrFail();
        $this->ledger->synchronize($session);

        return response()->json(['data' => $this->statsPayload($request, $store, $session)]);
    }

    public function events(Request $request, Store $store, string $sessionId): JsonResponse
    {
        $session = $store->cashSessions()->whereKey($sessionId)->firstOrFail();
        $this->ledger->synchronize($session);

        return response()->json(['data' => $session->drawerEvents()->oldest()->get()->map($this->eventPayload(...))->values()]);
    }

    public function addEvent(Request $request, Store $store, string $sessionId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $key = trim((string) $request->header('Idempotency-Key'));
        if ($key === '' || strlen($key) > 100) {
            throw ValidationException::withMessages(['idempotencyKey' => ['A valid Idempotency-Key header is required.']]);
        }
        $data = $request->validate([
            'type' => ['required', Rule::in(['pay_in', 'pay_out', 'safe_drop', 'correction'])],
            'amount' => ['required', 'numeric', Money::AMOUNT, 'gt:0'],
            'direction' => ['nullable', Rule::in(['in', 'out'])],
            'reasonCode' => ['required', 'string', 'max:80'],
            'reasonNote' => ['nullable', 'string', 'max:500'],
        ]);
        if ($data['type'] === 'correction' && empty($data['direction'])) {
            throw ValidationException::withMessages(['direction' => ['Corrections require an in or out direction.']]);
        }
        $hash = hash('sha256', json_encode($data, JSON_THROW_ON_ERROR));
        if ($existing = CashDrawerEvent::query()->where('store_id', $store->id)->where('idempotency_key', $key)->first()) {
            if (! $existing->request_hash || ! hash_equals($existing->request_hash, $hash)) {
                throw ValidationException::withMessages(['idempotencyKey' => ['This idempotency key was already used for a different cash movement.']]);
            }

            return response()->json(['data' => $this->eventPayload($existing)]);
        }
        $approval = $this->approvals->authorize($request, $store, 'cash.adjust');

        $event = DB::transaction(function () use ($request, $store, $sessionId, $key, $hash, $data, $approval): CashDrawerEvent {
            Store::query()->whereKey($store->id)->lockForUpdate()->firstOrFail();
            $register = RegisterContext::forUser($request->user(), $store, true);
            if ($existing = CashDrawerEvent::query()->where('store_id', $store->id)->where('idempotency_key', $key)->first()) {
                if (! $existing->request_hash || ! hash_equals($existing->request_hash, $hash)) {
                    throw ValidationException::withMessages(['idempotencyKey' => ['This idempotency key was already used for a different cash movement.']]);
                }

                return $existing;
            }
            $session = $store->cashSessions()->whereKey($sessionId)->where('status', 'open')->lockForUpdate()->firstOrFail();
            $out = in_array($data['type'], ['pay_out', 'safe_drop'], true)
                || ($data['type'] === 'correction' && $data['direction'] === 'out');
            $event = $this->ledger->record(
                $session, $data['type'], ($out ? -1 : 1) * (float) $data['amount'],
                'manual', (string) str()->ulid(), $request->user(),
                $data['reasonCode'], $data['reasonNote'] ?? null, $key,
                $approval?->approved_by_user_id, $register?->id,
                $hash,
            );
            $this->audit($request, $store, 'cash_drawer.event_created', $event->id, [
                'type' => $event->type, 'amount' => $event->amount, 'reasonCode' => $event->reason_code,
            ]);

            return $event;
        }, 3);

        return response()->json(['data' => $this->eventPayload($event)], 201);
    }

    public function close(Request $request, Store $store, string $sessionId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $data = $request->validate([
            'closingAmount' => ['nullable', 'numeric', Money::AMOUNT, 'min:0', 'required_without:denominations'],
            'denominations' => ['nullable', 'array', 'min:1', 'required_without:closingAmount'],
            'denominations.*.value' => ['required_with:denominations', 'numeric', 'gt:0'],
            'denominations.*.count' => ['required_with:denominations', 'integer', 'min:0'],
            'varianceReason' => ['nullable', 'string', 'max:500'],
            'notes' => ['nullable', 'string', 'max:2000'],
        ]);
        $counted = isset($data['denominations'])
            ? round(collect($data['denominations'])->sum(fn (array $row): float => (float) $row['value'] * (int) $row['count']), 2)
            : round((float) $data['closingAmount'], 2);

        $session = DB::transaction(function () use ($store, $sessionId, $request, $data, $counted): CashSession {
            $store = Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            RegisterContext::forUser($request->user(), $store, true);
            $session = $store->cashSessions()->whereKey($sessionId)->lockForUpdate()->firstOrFail();
            if ($session->status !== 'open') {
                throw ValidationException::withMessages(['session' => ['Cash session is already closed.']]);
            }
            $settings = $this->cashSettings($store);
            if (isset($data['denominations']) && ! $settings['denominationCountEnabled']) {
                throw ValidationException::withMessages(['denominations' => ['Denomination counting is disabled for this store.']]);
            }
            if ($settings['blockCloseWithHeldOrders'] && $store->heldOrders()->where('status', 'active')->exists()) {
                throw ValidationException::withMessages(['session' => ['Resolve active held tickets before closing this cash session.']]);
            }
            $this->ledger->synchronize($session);
            $expected = $this->ledger->expected($session);
            $difference = round($counted - $expected, 2);
            $approval = null;
            if (abs($difference) > (float) $settings['varianceApprovalThreshold']) {
                if (empty(trim((string) ($data['varianceReason'] ?? '')))) {
                    throw ValidationException::withMessages(['varianceReason' => ['A variance reason is required when cash variance exceeds the configured threshold.']]);
                }
                $approval = $this->approvals->authorize($request, $store, 'cash.adjust');
            }
            $notes = $data['notes'] ?? null;
            $session->update([
                'closed_by_user_id' => $request->user()->id, 'closed_at' => now(),
                'closing_amount' => $counted, 'expected_cash' => $expected, 'difference' => $difference,
                'denomination_counts' => $data['denominations'] ?? null,
                'closing_method' => isset($data['denominations']) ? 'denominations' : 'amount',
                'variance_reason' => $data['varianceReason'] ?? null,
                'close_approved_by_user_id' => $approval?->approved_by_user_id,
                'status' => 'closed', 'open_key' => null,
                'notes' => $notes ? trim(($session->notes ? $session->notes."\n" : '').$notes) : $session->notes,
            ]);
            $this->audit($request, $store, 'cash_session.closed', $session->id, [
                'expectedCash' => $expected, 'closingAmount' => $counted, 'difference' => $difference,
                'closingMethod' => $session->closing_method,
            ]);

            return $session->refresh();
        }, 3);

        return response()->json(['data' => PosPayload::cashSession($session)]);
    }

    public function report(Request $request, Store $store, string $sessionId): JsonResponse
    {
        $session = $store->cashSessions()->whereKey($sessionId)->firstOrFail();
        $this->ledger->synchronize($session);

        return response()->json(['data' => [
            'session' => PosPayload::cashSession($session),
            'stats' => $this->statsPayload($request, $store, $session, false),
            'events' => $session->drawerEvents()->oldest()->get()->map($this->eventPayload(...))->values(),
        ]]);
    }

    private function statsPayload(Request $request, Store $store, CashSession $session, bool $respectBlindClose = true): array
    {
        $orders = $session->orders()->whereIn('status', ['completed', 'refunded', 'partially_refunded'])->get();
        $payments = DB::table('payments')->whereIn('order_id', $orders->pluck('id'))->get();
        $sum = fn (string $method): float => round((float) $payments->where('method', $method)->sum('amount'), 2);
        $events = $session->drawerEvents()->get();
        $cashOut = abs(round((float) $events
            ->whereIn('type', ['expense', 'supplier_payment', 'pay_out', 'safe_drop'])
            ->sum('amount'), 2));
        $expected = $this->ledger->expected($session);
        $blind = $respectBlindClose && $session->status === 'open' && $this->cashSettings($store)['blindClose'];

        return [
            'orders' => $orders->count(), 'totalSales' => round((float) $orders->sum('total'), 2),
            'cashSales' => $sum('cash'), 'cardSales' => $sum('card'), 'debtSales' => $sum('debt'),
            'expenses' => $cashOut, 'expectedCash' => $blind ? null : $expected,
            'movementCount' => $events->count(), 'blindClose' => $blind,
        ];
    }

    private function cashSettings(Store $store): array
    {
        $defaults = StoreDefaults::settings($store)['cashControl'];

        return array_replace($defaults, $store->settings['cashControl'] ?? []);
    }

    private function eventPayload(CashDrawerEvent $event): array
    {
        return [
            'id' => $event->id, 'cashSessionId' => $event->cash_session_id,
            'registerId' => $event->register_id, 'createdByUserId' => $event->created_by_user_id,
            'approvedByUserId' => $event->approved_by_user_id, 'type' => $event->type,
            'amount' => $event->amount, 'reasonCode' => $event->reason_code,
            'reasonNote' => $event->reason_note, 'sourceType' => $event->source_type,
            'sourceId' => $event->source_id, 'createdAt' => $event->created_at->toISOString(),
        ];
    }

    private function audit(Request $request, Store $store, string $action, string $targetId, array $metadata): void
    {
        BusinessAuditLog::create([
            'store_id' => $store->id, 'user_id' => $request->user()->id,
            'action' => $action, 'target_type' => 'cash_session', 'target_id' => $targetId,
            'metadata' => $metadata, 'ip_address' => $request->ip(), 'user_agent' => $request->userAgent(),
        ]);
    }
}
