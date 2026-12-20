<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\HeldOrder;
use App\Models\HeldOrderClaim;
use App\Models\Store;
use App\Support\PosPayload;
use App\Support\RegisterContext;
use App\Support\TicketInput;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class HeldOrderClaimController extends Controller
{
    public function claim(Request $request, Store $store, string $heldOrderId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $input = $request->validate(['expectedRegisterId' => ['sometimes', 'nullable', 'string', 'ulid']]);
        $key = TicketInput::key($request);

        return DB::transaction(function () use ($request, $store, $heldOrderId, $input, $key) {
            $store = Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $user = $request->user();
            $register = RegisterContext::forTicket($user, $store, $input);
            $ticket = $store->heldOrders()->whereKey($heldOrderId)->where('status', 'active')->lockForUpdate()->firstOrFail();
            $claim = $ticket->activeClaim()->lockForUpdate()->first();
            if ($claim) {
                $claim->verify($user, $register?->id, $key);
            } else {
                if (! $store->cashSessions()->where('status', 'open')->exists()) {
                    throw ValidationException::withMessages(['cashSessionId' => ['Open the drawer before resuming a ticket.']]);
                }
                $hash = hash('sha256', $key);
                if (HeldOrderClaim::where('store_id', $store->id)->where('key_hash', $hash)->exists()) {
                    throw ValidationException::withMessages(['heldOrderId' => ['This claim has already ended.']]);
                }
                $claim = HeldOrderClaim::create([
                    'store_id' => $store->id, 'held_order_id' => $ticket->id, 'user_id' => $user->id,
                    'register_id' => $register?->id, 'operator_name' => $user->name, 'register_name' => $register?->name,
                    'key_hash' => $hash,
                ]);
                $this->audit($request, $ticket, $claim, 'held_order.claimed');
            }

            return response()->json(['data' => PosPayload::heldOrder($ticket->setRelation('activeClaim', $claim))]);
        }, 3);
    }

    public function release(Request $request, Store $store, string $heldOrderId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $input = $request->validate([
            'claimId' => ['required', 'ulid'], 'claimKey' => ['nullable', 'string', 'max:100'],
            'confirmedUnpaid' => ['required', 'accepted'], 'reason' => ['required_without:claimKey', 'nullable', 'string', 'max:500'],
            'expectedRegisterId' => ['sometimes', 'nullable', 'string', 'ulid'],
        ]);

        return DB::transaction(function () use ($request, $store, $heldOrderId, $input) {
            $store = Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $user = $request->user();
            $register = RegisterContext::forTicket($user, $store, $input);
            $ticket = $store->heldOrders()->whereKey($heldOrderId)->lockForUpdate()->firstOrFail();
            $claim = HeldOrderClaim::where('store_id', $store->id)->where('held_order_id', $ticket->id)
                ->whereKey($input['claimId'])->lockForUpdate()->firstOrFail();
            if (isset($input['claimKey'])) {
                $claim->verify($user, $register?->id, $input['claimKey']);
            } else {
                abort_unless($user->tokenCan('pos.void'), 403);
            }
            if ($ticket->status !== 'active' || $claim->consumed_at) {
                throw ValidationException::withMessages(['heldOrderId' => ['This ticket has been completed or cancelled.']]);
            }
            if ($claim->active) {
                $claim->update(['active' => null, 'released_at' => now(), 'released_by_user_id' => $user->id, 'reason' => $input['reason'] ?? null]);
                $this->audit($request, $ticket, $claim, 'held_order.released');
            }

            return response()->json(['data' => PosPayload::heldOrder($ticket)]);
        }, 3);
    }

    private function audit(Request $request, HeldOrder $ticket, HeldOrderClaim $claim, string $action): void
    {
        BusinessAuditLog::create([
            'store_id' => $ticket->store_id, 'user_id' => $request->user()->id, 'action' => $action,
            'target_type' => 'held_order', 'target_id' => $ticket->id,
            'metadata' => ['ticketLabel' => $ticket->ticket_label, 'claimId' => $claim->id, 'registerId' => $claim->register_id,
                'operator' => $claim->operator_name, 'reason' => $claim->reason],
        ]);
    }
}
