<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\CardReturnClaim;
use App\Models\CashDrawerEvent;
use App\Models\CashSession;
use App\Models\CollectionReturnClaim;
use App\Models\Store;
use App\Support\ApprovalService;
use App\Support\CashDrawerLedger;
use App\Support\DrawerSummary;
use App\Support\InterruptedPayment;
use App\Support\Money;
use App\Support\OwnerSettlement;
use App\Support\PosPayload;
use App\Support\Posting;
use App\Support\RegisterContext;
use App\Support\StoreDefaults;
use App\Support\TicketInput;
use App\Support\TicketRecovery;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Pagination\Cursor;
use Illuminate\Support\Collection;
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

        return response()->json(['data' => $session ? $this->sessionPayload($store, $session) : null]);
    }

    public function index(Store $store): JsonResponse
    {
        return response()->json(['data' => $store->cashSessions()->latest('opened_at')->get()->map(fn ($session) => $this->sessionPayload($store, $session))->values()]);
    }

    public function store(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $data = $request->validate(['openingFloat' => ['required', 'numeric', Money::AMOUNT, 'min:0'], 'notes' => ['nullable', 'string', 'max:2000']]);
        $key = TicketInput::key($request);
        $hash = Posting::hash($request, 'opening', $data);
        [$session, $created, $store] = DB::transaction(function () use ($store, $request, $data, $key, $hash): array {
            $store = Store::query()->whereKey($store->id)->lockForUpdate()->firstOrFail();
            if ($existing = $store->cashSessions()->where('opening_key', $key)->first()) {
                Posting::assertRetry($existing->opening_hash, $hash);

                return [$existing, false, $store];
            }
            $register = RegisterContext::forUser($request->user(), $store, true);
            if ($store->cashSessions()->where('status', 'open')->exists()) {
                throw ValidationException::withMessages(['session' => ['This store already has an open cash session.']]);
            }
            $session = $store->cashSessions()->create([
                'opened_by_name' => $request->user()->name, 'opened_by_user_id' => $request->user()->id, 'opened_at' => now(),
                'opening_float' => round((float) $data['openingFloat'], 2), 'status' => 'open',
                'opening_key' => $key, 'opening_hash' => $hash, 'open_key' => $store->id, 'notes' => $data['notes'] ?? null,
            ]);
            $this->ledger->record(
                $session, 'opening_float', (float) $session->opening_float,
                'cash_session', $session->id, $request->user(),
                registerId: $register?->id, currency: $store->currency,
            );

            return [$session, true, $store];
        }, 3);

        return response()->json(['data' => $this->sessionPayload($store, $session)], $created ? 201 : 200);
    }

    public function stats(Request $request, Store $store, string $sessionId): JsonResponse
    {
        return DB::transaction(function () use ($store, $sessionId): JsonResponse {
            $session = $store->cashSessions()->whereKey($sessionId)->firstOrFail();

            $stats = DrawerSummary::for($store, $session);
            if ($session->status === 'open' && $store->pivot->role === 'owner' && $store->pivot->pin === null
                && OwnerSettlement::pending($store, $session->id) && InterruptedPayment::needsOwner($store)) {
                $stats['ownerReviewPending'] = true;
            }

            return response()->json(['data' => $stats])->header('Cache-Control', 'private, no-store');
        });
    }

    public function events(Request $request, Store $store, string $sessionId): JsonResponse
    {
        return DB::transaction(function () use ($request, $store, $sessionId): JsonResponse {
            $session = $store->cashSessions()->whereKey($sessionId)->firstOrFail();
            abort_if(DrawerSummary::blind($store, $session), 403);

            $query = $session->drawerEvents()->where('store_id', $store->id);
            $manual = $request->boolean('manual');
            if ($manual) {
                $query->where('source_type', 'manual');
            }

            if ($request->hasAny(['page', 'cursor'])) {
                $data = $request->validate([
                    'page' => ['required', 'in:1'],
                    'manual' => ['sometimes', 'boolean'],
                    'cursor' => ['sometimes', 'required', 'ulid'],
                ]);
                abort_unless($request->user()->tokenCan('pos.sell') && ($manual || $request->user()->tokenCan('reports.read')), 403);
                abort_unless($session->status === 'open', 404);

                // Resolve the timestamp from the same branch, shift and filter as the requested page.
                $cursor = null;
                if (isset($data['cursor'])) {
                    $anchor = (clone $query)->whereKey($data['cursor'])->firstOrFail(['created_at', 'id']);
                    $cursor = new Cursor($anchor->getRawOriginal());
                }
                $page = $query->latest()->orderByDesc('id')->cursorPaginate(25, cursor: $cursor);

                return response()->json(['data' => [
                    'rows' => $this->eventRows($store, $page->getCollection()),
                    'nextCursor' => $page->nextCursor()?->parameter('id'),
                ]])->header('Cache-Control', 'private, no-store');
            }

            if ($manual) {
                $query->latest()->orderByDesc('id');
            } else {
                $query->oldest()->orderBy('id');
            }

            return response()->json(['data' => $this->eventRows($store, $query->get())])->header('Cache-Control', 'private, no-store');
        });
    }

    public function addEvent(Request $request, Store $store, string $sessionId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $key = TicketInput::key($request);
        $data = $request->validate([
            'expectedRegisterId' => ['sometimes', 'nullable', 'ulid'],
            'type' => ['required', Rule::in(['pay_in', 'pay_out', 'safe_drop', 'correction'])],
            'amount' => ['required', 'numeric', Money::AMOUNT, 'gt:0'],
            'direction' => ['nullable', Rule::in(['in', 'out'])],
            'reasonCode' => ['required', 'string', 'max:80'],
            'reasonNote' => ['nullable', 'string', 'max:500'],
        ]);
        if ($data['type'] === 'correction' && empty($data['direction'])) {
            throw ValidationException::withMessages(['direction' => ['Corrections require an in or out direction.']]);
        }
        $hash = Posting::hash($request, $sessionId, $data);
        [$event, $created] = DB::transaction(function () use ($request, $store, $sessionId, $key, $hash, $data): array {
            $store = Store::query()->whereKey($store->id)->lockForUpdate()->firstOrFail();
            if ($existing = CashDrawerEvent::query()->where('store_id', $store->id)->where('idempotency_key', $key)->first()) {
                $matches = $existing->cash_session_id === $sessionId && $existing->created_by_user_id === $request->user()->id
                    && $existing->register_id === $request->user()->currentAccessToken()?->register_id;
                Posting::assertRetry($existing->request_hash, $hash, $matches ? $data : null);

                return [$existing, false];
            }
            TicketRecovery::ensureOpen($store, 'movement', $request->user()->id, $key);
            $register = RegisterContext::forTicket($request->user(), $store, $data);
            $session = $store->cashSessions()->whereKey($sessionId)->where('status', 'open')->lockForUpdate()->firstOrFail();
            $approval = $this->approvals->authorize($request, $store, 'cash.adjust');
            $out = in_array($data['type'], ['pay_out', 'safe_drop'], true)
                || ($data['type'] === 'correction' && $data['direction'] === 'out');
            $event = $this->ledger->record(
                $session, $data['type'], ($out ? -1 : 1) * (float) $data['amount'],
                'manual', (string) str()->ulid(), $request->user(),
                $data['reasonCode'], $data['reasonNote'] ?? null, $key,
                $approval?->approved_by_user_id, $register?->id,
                $hash, $store->currency,
            );
            $this->audit($request, $store, 'cash_drawer.event_created', $event->id, [
                'type' => $event->type, 'amount' => $event->amount, 'reasonCode' => $event->reason_code,
            ]);

            return [$event, true];
        }, 3);

        return response()->json(['data' => $this->eventPayload($event)], $created ? 201 : 200);
    }

    public function close(Request $request, Store $store, string $sessionId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $data = $request->validate([
            'review' => ['required', 'string', 'size:64'],
            'closingAmount' => ['nullable', 'numeric', Money::AMOUNT, 'min:0', 'required_without:denominations', 'prohibits:denominations'],
            'denominations' => ['nullable', 'array', 'min:1', 'max:32', 'required_without:closingAmount'],
            'denominations.*.value' => ['required', 'numeric', Money::AMOUNT, 'distinct', 'gt:0', 'max:100000'],
            'denominations.*.count' => ['required', 'integer', 'min:0', 'max:1000000'],
            'varianceReason' => ['nullable', 'string', 'max:500'],
            'notes' => ['nullable', 'string', 'max:2000'],
        ]);
        $counted = isset($data['denominations'])
            ? collect($data['denominations'])->sum(fn (array $row): int => Money::cents($row['value']) * (int) $row['count'])
            : Money::cents($data['closingAmount']);
        if ($counted > Money::MAX_CENTS) {
            throw ValidationException::withMessages(['closingAmount' => ['Count exceeds the drawer limit.']]);
        }
        $hash = Posting::hash($request, $sessionId, $data);
        $session = DB::transaction(function () use ($store, $sessionId, $request, $data, $counted, $hash): CashSession {
            $store = Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $session = $store->cashSessions()->whereKey($sessionId)->lockForUpdate()->firstOrFail();
            if ($session->status !== 'open') {
                Posting::assertRetry($session->closing_hash, $hash);

                return $session;
            }
            RegisterContext::forUser($request->user(), $store, true);
            if (CardReturnClaim::pending($store)->where('cash_session_id', $session->id)->exists()) {
                CardReturnClaim::conflict();
            }
            if (CollectionReturnClaim::where('store_id', $store->id)->where('active', true)->where('cash_session_id', $sessionId)->exists()) {
                CollectionReturnClaim::conflict();
            }
            // Review creation and settlement share this branch lock. Confirmation alone has not posted the payment.
            if (OwnerSettlement::pending($store, $session->id)) {
                throw ValidationException::withMessages(['paymentReview' => [
                    'Payment under review. Verify the receipt with the cashier, then refresh the balance and recount.',
                ]]);
            }
            $settings = $this->cashSettings($store);
            if (isset($data['denominations']) && ! $settings['denominationCountEnabled']) {
                throw ValidationException::withMessages(['denominations' => ['Denomination counting is disabled for this store.']]);
            }
            if ($settings['blockCloseWithHeldOrders'] && $store->heldOrders()->where('status', 'active')->exists()) {
                throw ValidationException::withMessages(['session' => ['Resolve active held tickets before closing this cash session.']]);
            }
            $snapshot = DrawerSummary::reviewed($store, $session, $data['review']);
            $expected = Money::cents($snapshot['expectedCash']);
            $difference = $counted - $expected;
            if (max(abs($difference), abs($expected)) > Money::MAX_CENTS) {
                throw ValidationException::withMessages(['session' => ['Drawer exceeds the closing limit.']]);
            }
            $approval = null;
            $requiresApproval = abs($difference) > Money::cents($settings['varianceApprovalThreshold']);
            if ($requiresApproval && empty(trim((string) ($data['varianceReason'] ?? '')))) {
                throw ValidationException::withMessages(['varianceReason' => ['A variance reason is required when cash variance exceeds the configured threshold.']]);
            }
            if ($requiresApproval || $request->hasHeader('X-Approval-Token')) {
                $approval = $this->approvals->authorize($request, $store, 'cash.adjust', amounts: DrawerSummary::approvalAmounts($snapshot));
            }
            $expected = Money::decimal($expected);
            $counted = Money::decimal($counted);
            $difference = Money::decimal($difference);
            $notes = $data['notes'] ?? null;
            $session->update([
                'closing_hash' => $hash, 'closing_snapshot' => $snapshot,
                'closed_by_name' => $request->user()->name,
                'approved_by_name' => $approval ? $store->users()->whereKey($approval->approved_by_user_id)->value('users.name') : null,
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

        return response()->json(['data' => $this->sessionPayload($store, $session)]);
    }

    public function report(Request $request, Store $store, string $sessionId): JsonResponse
    {
        return DB::transaction(function () use ($store, $sessionId): JsonResponse {
            $session = $store->cashSessions()->whereKey($sessionId)->firstOrFail();
            abort_if(DrawerSummary::blind($store, $session), 403);

            return response()->json(['data' => [
                'session' => $this->sessionPayload($store, $session),
                'stats' => DrawerSummary::for($store, $session),
                'events' => $this->eventRows($store, $session->drawerEvents()->where('store_id', $store->id)->oldest()->orderBy('id')->get()),
            ]]);
        });
    }

    private function sessionPayload(Store $store, CashSession $session): array
    {
        $payload = PosPayload::cashSession($session);
        if (DrawerSummary::blind($store, $session)) {
            $payload['openingFloat'] = $payload['notes'] = null;
        }

        return $payload;
    }

    private function cashSettings(Store $store): array
    {
        $defaults = StoreDefaults::settings($store)['cashControl'];

        return array_replace($defaults, $store->settings['cashControl'] ?? []);
    }

    private function eventRows(Store $store, Collection $events): array
    {
        $ids = $events->where('source_type', 'manual')->flatMap(fn ($event) => [$event->created_by_user_id, $event->approved_by_user_id])->filter()->unique();
        $people = $ids->isEmpty() ? collect() : $store->users()->whereIn('users.id', $ids)->pluck('users.name', 'users.id');

        return $events->map(fn ($event) => $this->eventPayload($event) + ($event->source_type === 'manual' ? [
            'createdByName' => $people->get($event->created_by_user_id),
            'approvedByName' => $people->get($event->approved_by_user_id),
        ] : []))->values()->all();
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
