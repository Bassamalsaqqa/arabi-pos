<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\CardReturnClaim;
use App\Models\CollectionReturnClaim;
use App\Models\CustomerDebtMovement;
use App\Models\Store;
use App\Support\BranchAction;
use App\Support\CustomerAccountService;
use App\Support\Money;
use App\Support\RegisterContext;
use App\Support\TicketInput;
use App\Support\TicketRecovery;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

final class CollectionReturnController extends Controller
{
    public function index(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('expenses.write'), 403);
        $pending = CollectionReturnClaim::where('store_id', $store->id)->where('active', true)->oldest()->get();

        return response()->json(['data' => $pending->map->payload()->values()])->header('Cache-Control', 'private, no-store');
    }

    public function reserve(Request $request, Store $store, string $customerId, string $movementId, CustomerAccountService $accounts): JsonResponse
    {
        abort_unless($request->user()->tokenCan('expenses.write'), 403);
        $data = $request->validate([
            'reason' => ['required', 'string', 'max:500'],
            'expectedRegisterId' => ['present', 'nullable', 'ulid'],
        ]);
        $key = TicketInput::key($request);

        return DB::transaction(function () use ($request, $store, $customerId, $movementId, $accounts, $data, $key) {
            $store = Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $user = $request->user();
            $register = RegisterContext::forTicket($user, $store, $data);
            TicketRecovery::ensureOpen($store, 'reversal', $user->id, $key);
            $prior = CollectionReturnClaim::where('store_id', $store->id)->where('command_key', $key)->lockForUpdate()->first();
            if ($prior) {
                $prior->verify($user->id, $register?->id, $customerId, $movementId, $key, $data['reason']);

                return response()->json(['data' => $prior->payload()]);
            }
            CardReturnClaim::ensureCustomerClear($store, $customerId);
            CollectionReturnClaim::ensureClear($store, $customerId);
            $customer = $store->customers()->whereKey($customerId)->where('active', true)->lockForUpdate()->firstOrFail();
            $original = $accounts->returnable($store, $customer, $movementId);
            if (Money::cents($customer->total_debt) + Money::cents($original->amount) > Money::MAX_CENTS
                || CustomerDebtMovement::where('store_id', $store->id)->where('idempotency_key', $key)->exists()) {
                CollectionReturnClaim::conflict();
            }
            $claim = CollectionReturnClaim::create([
                'store_id' => $store->id, 'customer_id' => $customerId, 'movement_id' => $movementId,
                'user_id' => $user->id, 'register_id' => $register?->id, 'cash_session_id' => $original->cash_session_id,
                'command_key' => $key, 'reason' => $data['reason'], 'active' => true,
                'snapshot' => [
                    'operator' => $user->name, 'register' => $register?->name, 'customer' => $customer->name,
                    'number' => $original->reference_number, 'method' => $original->method, 'amount' => $original->amount,
                    'currency' => $original->currency, 'balanceBefore' => (float) $customer->total_debt,
                ],
            ]);
            BusinessAuditLog::create([
                'store_id' => $store->id, 'user_id' => $user->id, 'action' => 'collection_return.reserved',
                'target_type' => 'collection_return_claim', 'target_id' => $claim->id,
                'metadata' => ['movementId' => $movementId, 'registerId' => $register?->id, 'amount' => $original->amount],
            ]);

            return response()->json(['data' => $claim->payload()], 201);
        }, 3);
    }

    /** Reconcile a stopped device. This path never instructs a second operator to pay out. */
    public function resolve(Request $request, Store $store, string $claimId, CustomerPaymentController $payments): JsonResponse
    {
        abort_unless($request->user()->tokenCan('expenses.write'), 403);
        $data = $request->validate([
            'reason' => ['required', 'string', 'max:500'],
            'stopped' => ['required', 'accepted'], 'verified' => ['required', 'accepted'],
            'decision' => ['required', 'in:returned,cancelled'],
            'terminalConfirmed' => ['sometimes', 'accepted'], 'terminalReference' => ['nullable', 'string', 'max:100'],
        ]);
        $audit = BranchAction::record($request, $store, 'collection_return.resolved', 'collection_return_claim', function () use ($request, $store, $claimId, $data, $payments) {
            // The role or the login may have been revoked while this device waited for the branch lock.
            $actor = $request->user();
            $member = $store->users()->whereKey($actor->id)->where('users.tenant_id', $store->tenant_id)->where('users.active', true)
                ->wherePivotIn('role', ['owner', 'manager'])->lockForUpdate()->first();
            abort_unless($member, 403);
            $token = $actor->currentAccessToken();
            $current = $actor->tokens()->whereKey($token?->id)->lockForUpdate()->first(['id', 'register_id']);
            abort_unless($current && $current->register_id === $token->register_id, 401);
            $claim = CollectionReturnClaim::where('store_id', $store->id)->whereKey($claimId)->lockForUpdate()->firstOrFail();
            if (! $claim->active) {
                CollectionReturnClaim::conflict();
            }
            if ($data['decision'] === 'returned') {
                if ($claim->snapshot['method'] === 'card' && ! $request->boolean('terminalConfirmed')) {
                    throw ValidationException::withMessages(['terminalConfirmed' => ['Match the card terminal record first.']]);
                }
                $payments->recordVerifiedReturn($request, $store, $claim, $data['terminalReference'] ?? null);
            } else {
                $claim->update(['active' => null, 'resolved_by_user_id' => $actor->id]);
                // Fence a delayed original POST and let the former terminal clear only its matching draft.
                BusinessAuditLog::create([
                    'store_id' => $store->id, 'user_id' => $actor->id, 'action' => 'collection_return.cancelled',
                    'target_type' => 'collection_return_claim', 'target_id' => $claim->id,
                    'reconciled_ticket' => TicketRecovery::key('reversal', $claim->user_id, $claim->command_key),
                    'metadata' => ['result' => 'unposted', 'registerId' => $claim->register_id,
                        'subjectId' => $claim->customer_id, 'cashSessionId' => $claim->cash_session_id],
                ]);
            }

            return [$claim->id, ['movementId' => $claim->movement_id, 'operatorId' => $claim->user_id, 'decision' => $data['decision'],
                'reason' => $data['reason'], 'reversalId' => $claim->reversal_id, 'reviewRegisterId' => $current->register_id]];
        });

        return response()->json(['data' => ['resolutionId' => $audit->id]]);
    }
}
