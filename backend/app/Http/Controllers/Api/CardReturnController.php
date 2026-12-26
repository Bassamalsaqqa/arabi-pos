<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\CardReturnClaim;
use App\Models\Store;
use App\Support\ApprovalService;
use App\Support\BranchAction;
use App\Support\CardReturns;
use App\Support\Money;
use App\Support\OrderReversalService;
use App\Support\RegisterContext;
use App\Support\TicketInput;
use App\Support\TicketRecovery;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

final class CardReturnController extends Controller
{
    public function index(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.void'), 403);

        return response()->json(['data' => CardReturnClaim::pending($store)->oldest()->get()->map->payload()->values()])
            ->header('Cache-Control', 'private, no-store');
    }

    public function reserve(
        Request $request,
        Store $store,
        string $orderId,
        OrderController $orders,
        OrderReversalService $reversal,
        ApprovalService $approvals,
        ?string $claimId = null,
    ): JsonResponse {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $key = TicketInput::key($request);
        $data = $request->validate([
            'kind' => ['required', 'in:refund,void'], 'body' => ['required', 'array', 'max:40'],
            'body.expectedRegisterId' => ['present', 'nullable', 'ulid'],
            'body.terminalConfirmed' => ['missing'], 'body.terminalReference' => ['missing'], 'body.terminalReturns' => ['missing'],
        ]);
        $kind = $data['kind'];
        $path = $kind === 'refund' ? 'orders/refunds' : "orders/$orderId/void";
        // Validate the same fields and approval operation as posting, never the reservation envelope.
        $command = Request::create('/api/v1/'.$path, 'POST', $request->input('body'));
        $command->setUserResolver($request->getUserResolver());
        $command->headers->set('X-Approval-Token', $request->header('X-Approval-Token'));
        $body = $kind === 'refund' ? $orders->refundInput($command, true) : $orders->voidInput($command);
        if ($kind === 'refund' && $body['originalOrderId'] !== $orderId) {
            CardReturnClaim::conflict();
        }

        return DB::transaction(function () use ($store, $command, $key, $kind, $orderId, $body, $reversal, $approvals, $claimId) {
            $store = Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $user = $command->user();
            $register = RegisterContext::forTicket($user, $store, $body);
            // A reservation replay can reopen the terminal step. Validate current approval without consuming it.
            $member = $store->users()->whereKey($user->id)->where('users.tenant_id', $store->tenant_id)
                ->where('users.active', true)->lockForUpdate()->first();
            abort_unless($member && (! $user->tokenCan('pos.'.$kind)
                || in_array($member->pivot->role, ['owner', 'manager'], true)), 403);
            $grant = $approvals->authorize($command, $store, 'pos.'.$kind, consume: false);
            // The check route is read-only. A missing key or replacement claim must never create a reservation.
            $prior = CardReturnClaim::byKey($store, $key);
            if ($claimId !== null && $prior?->id !== $claimId) {
                CardReturnClaim::conflict();
            }
            $prior?->verify($kind, $orderId, $key, $body, $user);
            if (TicketRecovery::resolution($store, $kind, $user->id, $key)
                || $store->orders()->where('idempotency_key', $key)->exists()) {
                CardReturnClaim::conflict();
            }
            try {
                if ($kind === 'refund') {
                    [$sale, $session, $quote] = $reversal->refundContext($store, $body);
                    $payments = $quote['payments'];
                    $destinations = $quote['cardDestinations'] ?? null;
                    $customerId = $quote['customerId'];
                    $exchangeId = $quote['exchangeOrderId'];
                } else {
                    $sale = $store->orders()->whereKey($orderId)->with(['items', 'payments'])->lockForUpdate()->firstOrFail();
                    [$session, , , $destinations] = $reversal->voidContext($store, $sale, lock: true);
                    $payments = CardReturnClaim::voidPayments($sale);
                    $customerId = $sale->customer_id;
                    $exchangeId = null;
                    if (array_sum(array_column($payments, 'amountCents')) !== Money::cents($sale->total)) {
                        CardReturnClaim::conflict();
                    }
                }
            } catch (ValidationException $error) {
                // Keep older claims for supervised review if their saved restock is no longer possible.
                if ($prior && isset($error->errors()['restock'])) {
                    CardReturnClaim::conflict();
                }
                throw $error;
            }
            $amounts = CardReturnClaim::amounts($payments);
            if ($sale->id !== $orderId || $amounts['cardCents'] <= 0 || min(array_column($payments, 'amountCents')) < 0) {
                CardReturnClaim::conflict();
            }
            if ($prior) {
                $snapshot = $prior->snapshot;
                if ($prior->cash_session_id !== $session->id || $prior->register_id !== $register?->id
                    || $prior->customer_id !== $customerId || $prior->exchange_order_id !== $exchangeId
                    || $snapshot['number'] !== $sale->receipt_number
                    || $snapshot['currency'] !== ($sale->seller_snapshot['currency'] ?? $store->currency)
                    || $snapshot['cardCents'] !== $amounts['cardCents'] || $snapshot['cashCents'] !== $amounts['cashCents']
                    || CardReturns::orderedFields($snapshot['payments']) !== CardReturns::orderedFields($payments)
                    || CardReturns::orderedFields($snapshot['cardDestinations'] ?? null) !== CardReturns::orderedFields($destinations)) {
                    CardReturnClaim::conflict();
                }

                return response()->json(['data' => [
                    ...$prior->payload(), 'replayed' => true,
                    ...($claimId !== null ? ['operatorId' => $user->id, 'storeId' => $store->id] : []),
                ]])->header('Cache-Control', 'private, no-store');
            }
            CardReturnClaim::ensureClear($store, $sale->id, $exchangeId, $customerId);
            $claim = CardReturnClaim::create([
                'store_id' => $store->id, 'order_id' => $sale->id, 'exchange_order_id' => $exchangeId,
                'customer_id' => $customerId, 'cash_session_id' => $session->id, 'register_id' => $register?->id,
                'user_id' => $user->id, 'command_key' => $key, 'kind' => $kind, 'body' => $body, 'active' => true,
                'snapshot' => [
                    'operator' => $user->name, 'register' => $register?->name, 'number' => $sale->receipt_number,
                    'currency' => $sale->seller_snapshot['currency'] ?? $store->currency,
                    'reason' => $body['reason'] ?? null, 'reasonCode' => $body['reasonCode'] ?? null,
                    'payments' => $payments, ...$amounts,
                    ...($destinations ? ['cardDestinations' => $destinations] : []),
                ],
            ]);
            BusinessAuditLog::create([
                'store_id' => $store->id, 'user_id' => $user->id, 'action' => 'card_return.reserved',
                'target_type' => 'card_return_claim', 'target_id' => $claim->id,
                'metadata' => ['orderId' => $sale->id, 'kind' => $kind, 'registerId' => $register?->id,
                    'approvalGrantId' => $grant?->id, ...$amounts],
            ]);

            return response()->json(['data' => ['replayed' => false, ...$claim->payload()]], 201)->header('Cache-Control', 'private, no-store');
        }, 3);
    }

    /** Review a stopped device. Never instruct another operator to repeat the payout. */
    public function resolve(Request $request, Store $store, string $claimId, OrderReversalService $reversal): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.void'), 403);
        $data = $request->validate([
            'reason' => ['required', 'string', 'max:500'], 'decision' => ['required', 'in:returned,cancelled'],
            'stopped' => ['required', 'accepted'], 'verified' => ['required', 'accepted'],
            'cardCents' => ['required', 'integer', 'min:0'], 'cashCents' => ['required', 'integer', 'min:0'],
            'terminalConfirmed' => ['required_if:decision,returned', 'prohibited_if:decision,cancelled', 'accepted_if:decision,returned'],
            'terminalReference' => ['prohibited_if:decision,cancelled', 'nullable', 'string', 'max:80'],
            ...CardReturns::rules(resolving: true),
        ]);
        $audit = BranchAction::record($request, $store, 'card_return.resolved', 'card_return_claim', function () use ($request, $store, $claimId, $data, $reversal) {
            $actor = $request->user();
            $member = $store->users()->whereKey($actor->id)->where('users.tenant_id', $store->tenant_id)
                ->where('users.active', true)->wherePivotIn('role', ['owner', 'manager'])->lockForUpdate()->first();
            abort_unless($member, 403);
            $token = $actor->currentAccessToken();
            $current = $actor->tokens()->whereKey($token?->id)->lockForUpdate()->first(['id', 'register_id']);
            abort_unless($current && $current->register_id === $token->register_id, 401);
            $claim = CardReturnClaim::where('store_id', $store->id)->whereKey($claimId)->lockForUpdate()->firstOrFail();
            if (! $claim->active) {
                CardReturnClaim::conflict();
            }
            $returned = $data['decision'] === 'returned';
            foreach (['cardCents', 'cashCents'] as $field) {
                if ((int) $data[$field] !== ($returned ? $claim->snapshot[$field] : 0)) {
                    throw ValidationException::withMessages([$field => ['Verify the exact amount already returned.']]);
                }
            }
            if ($returned) {
                $body = $claim->body + ['terminalConfirmed' => true] + array_intersect_key($data, array_flip(['terminalReference', 'terminalReturns']));
                $meta = ['cardRecovery' => $claim, 'key' => $claim->command_key,
                    'settlement' => true, 'returnedCashCents' => (int) $data['cashCents']];
                if ($claim->kind === 'refund') {
                    $reversal->refund($store, $actor, $body, $claim->command_key, $meta);
                } else {
                    $order = $store->orders()->whereKey($claim->order_id)->firstOrFail();
                    $reversal->void($store, $actor, $order, $body, $meta);
                }
                $claim->refresh();
                if (! $claim->document_id) {
                    CardReturnClaim::conflict();
                }
            } else {
                $claim->finish($actor, null);
                BusinessAuditLog::create([
                    'store_id' => $store->id, 'user_id' => $actor->id, 'action' => 'card_return.cancelled',
                    'target_type' => 'card_return_claim', 'target_id' => $claim->id,
                    'reconciled_ticket' => TicketRecovery::key($claim->kind, $claim->user_id, $claim->command_key),
                    'metadata' => ['result' => 'unposted', 'registerId' => $claim->register_id,
                        'subjectId' => $claim->order_id, 'cashSessionId' => $claim->cash_session_id],
                ]);
            }

            return [$claim->id, ['orderId' => $claim->order_id, 'operatorId' => $claim->user_id,
                'decision' => $data['decision'], 'reason' => $data['reason'], 'documentId' => $claim->document_id,
                'cardCents' => $data['cardCents'], 'cashCents' => $data['cashCents'], 'reviewRegisterId' => $current->register_id]];
        });

        return response()->json(['data' => ['resolutionId' => $audit->id]]);
    }
}
