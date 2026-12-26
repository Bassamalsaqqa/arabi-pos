<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\CardReturnClaim;
use App\Models\CashDrawerEvent;
use App\Models\CollectionReturnClaim;
use App\Models\CustomerDebtMovement;
use App\Models\Store;
use App\Support\BranchAction;
use App\Support\InterruptedPayment;
use App\Support\Money;
use App\Support\Posting;
use App\Support\SubscriptionAccess;
use App\Support\TicketRecovery;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

final class TicketRecoveryController extends Controller
{
    private const RECOVERABLE = ['movement', ...self::TENDERS];

    private const TENDERS = ['refund', 'void', 'collection', 'reversal'];

    public function inspect(Request $request, Store $store): JsonResponse
    {
        $input = $this->validateIdentity($request, true);
        $match = $this->match($store, $input);
        if ($input['kind'] === 'collection' && $match['status'] === 'unposted' && ! isset($match['resolutionId']) && $request->has('cashPayment')) {
            abort_unless($input['cashierId'] === $request->user()->id && $input['registerId'] === $request->user()->currentAccessToken()->register_id, 403);
            $cash = $request->validate(['cashPayment' => ['required', 'array:amount,method,cashSessionId,expectedRegisterId,note']])['cashPayment'];
            $input['session'] = $request->user()->currentAccessToken()->id;
            $input['cashHash'] = Posting::hash($request, 'settlement/customers/'.$input['subjectId'].'/payments', $cash);
            $prior = InterruptedPayment::original($store, $input['key']);
            if ($prior && ($prior->user_id !== $input['cashierId'] || ! hash_equals((string) $prior->request_hash, $input['cashHash']))) {
                $match['cashConflict'] = true;
            }
        }
        if ($match['status'] !== 'active' && ! isset($match['resolutionId']) && ! isset($match['cashConflict'])) {
            // A subscription can renew while the supervisor is still checking the till.
            $match['review'] = Crypt::encryptString(json_encode([
                'until' => now()->addMinutes(10)->timestamp,
                'ticket' => Posting::hash($request, 'review/'.$store->id.'/'.$match['status'], $input),
            ], JSON_THROW_ON_ERROR));
        }

        unset($match['postedVoidId'], $match['cashParts']);

        return response()->json(['data' => $match])->header('Cache-Control', 'private, no-store');
    }

    public function confirm(Request $request, Store $store): JsonResponse
    {
        $input = $this->validateIdentity($request);
        $movement = $input['kind'] === 'movement';
        $review = $request->validate([
            'review' => ['sometimes', 'string', 'max:1024'],
            'status' => ['required', Rule::in(['posted', 'unposted', 'held', 'voided_elsewhere'])],
            'reason' => ['required', 'string', 'max:500'],
            'verified' => ['required', 'accepted'],
            // Older clients attest to no payout. That cannot release a competing cash void.
            'cashVerified' => ['exclude_unless:status,voided_elsewhere', 'required', 'accepted'],
            'observed' => ['present', 'array', $movement ? 'size:1' : 'max:10'],
            'observed.*' => ['array:method,amount'],
            'observed.*.method' => ['required', $movement ? 'in:cash' : Rule::in(in_array($input['kind'], ['collection', 'reversal'], true) ? ['cash', 'card', 'transfer'] : ['cash', 'card', 'store_credit', 'debt'])],
            'observed.*.amount' => ['required', 'numeric', $movement ? Money::SIGNED : Money::AMOUNT],
        ]);
        if ($movement && (! array_is_list($review['observed']) || Money::cents($input['movementAmount']) !== Money::cents($review['observed'][0]['amount'] ?? 0))) {
            throw ValidationException::withMessages(['observed' => ['Verify the signed drawer amount.']]);
        }
        $audit = BranchAction::record($request, $store, 'ticket.reconciled', 'user', function () use ($store, $request, $input, $review) {
            $manager = $store->users()->whereKey($request->user()->id)->where('users.active', true)
                ->where('users.tenant_id', $store->tenant_id)->wherePivotIn('role', ['owner', 'manager'])->lockForUpdate()->first();
            abort_unless($manager, 403);
            $inspected = isset($review['review']) && TicketRecovery::reviewed($request, $store, $input, $review['status'], $review['review']);
            if (in_array($input['kind'], self::RECOVERABLE, true) && (! $inspected || ! $review['observed'])) {
                throw ValidationException::withMessages(['review' => ['Inspect the original payment and verify the funds first.']]);
            }
            $match = $this->match($store, $input, $inspected);
            if (isset($match['cardReturnId'])) {
                CardReturnClaim::conflict();
            }
            if (isset($match['returnClaimId'])) {
                CollectionReturnClaim::conflict();
            }
            if ($match['status'] !== $review['status'] || isset($match['resolutionId'])) {
                throw ValidationException::withMessages(['status' => ['Check the employee and original receipt again.']]);
            }

            $competing = $match['status'] === 'voided_elsewhere';
            if ($competing) {
                $parts = collect($review['observed']);
                if (! array_is_list($review['observed']) || ! $parts->every(fn ($part) => $part['method'] === 'cash')
                    || $parts->map(fn ($part) => Money::cents($part['amount']))->sort()->values()->all() !== $match['cashParts']) {
                    throw ValidationException::withMessages(['observed' => ['Match the cash returned to the original receipt.']]);
                }
            }

            return [$input['cashierId'], [
                'kind' => $input['kind'], 'subjectId' => $input['subjectId'] ?? null,
                'registerId' => $input['registerId'], 'cashSessionId' => $input['cashSessionId'],
                'documentId' => $match['documentId'], 'result' => $match['status'],
                ...($competing ? ['postedVoidId' => $match['postedVoidId'], 'cashVerified' => true,
                    'number' => $match['number'], 'amount' => $match['total']] : []),
                'movementType' => $input['movementType'] ?? null,
                'reason' => $review['reason'], 'observed' => $review['observed'],
            ]];
        }, TicketRecovery::key($input['kind'], $input['cashierId'], $input['key']));

        return response()->json(['data' => ['resolutionId' => $audit->id]]);
    }

    private function validateIdentity(Request $request, bool $inspect = false): array
    {
        $own = $inspect && in_array($request->input('kind'), self::RECOVERABLE, true)
            && $request->user()->tokenCan('pos.sell') && $request->input('cashierId') === $request->user()->id
            && $request->input('registerId') === $request->user()->currentAccessToken()->register_id;
        abort_unless($own || $request->user()->tokenCan('pos.void'), 403);

        return $request->validate([
            'key' => ['required', 'string', 'max:100'],
            'kind' => ['required', Rule::in(['hold', 'sale', ...self::RECOVERABLE])],
            'cashierId' => ['required', 'ulid'],
            'registerId' => ['present', 'nullable', 'ulid'],
            'cashSessionId' => ['present', 'required_if:kind,sale,refund,void,movement', 'nullable', 'ulid'],
            'movementType' => ['exclude_unless:kind,movement', 'required', 'in:safe_drop,pay_in,pay_out,correction'],
            'movementAmount' => ['exclude_unless:kind,movement', 'required', 'numeric', Money::SIGNED, 'not_in:0'],
            'subjectId' => ['exclude_unless:kind,'.implode(',', self::TENDERS), 'required', 'ulid'],
        ]);
    }

    // This endpoint never posts a payment on another employee's behalf.
    private function match(Store $store, array $input, bool $inspected = false): array
    {
        $employee = $store->users()->where('users.tenant_id', $store->tenant_id)->whereKey($input['cashierId'])->firstOrFail();
        if ($input['kind'] === 'movement') {
            return $this->movement($store, $employee->name, $input);
        }
        if (in_array($input['kind'], self::TENDERS, true)) {
            return $this->tender($store, $employee->name, $input);
        }
        $resolution = TicketRecovery::resolution($store, $input['kind'], $employee->id, $input['key']);
        if ($resolution) {
            abort_unless($resolution->metadata['registerId'] === $input['registerId']
                && $resolution->metadata['cashSessionId'] === $input['cashSessionId'], 403);
        } elseif ($employee->active && ! $inspected && SubscriptionAccess::for($store->tenant)['mode'] !== 'restricted') {
            return ['status' => 'active'];
        }
        $register = $input['registerId'] ? $store->registers()->whereKey($input['registerId'])->firstOrFail() : null;
        $hold = $input['kind'] === 'hold';
        if (! $hold) {
            $store->cashSessions()->whereKey($input['cashSessionId'])->firstOrFail();
        }
        $document = $resolution && $resolution->metadata['result'] === 'unposted' ? null : ($hold ? $store->heldOrders() : $store->orders())->where('idempotency_key', $input['key'])->first();
        if ($document) {
            abort_unless($document->register_id === $input['registerId']
                && ($hold ? $document->held_by_user_id === $employee->id
                    : $document->cashier_id === $employee->id && ! $document->refund_of_order_id
                        && $document->cash_session_id === $input['cashSessionId']), 403);
        }

        return [
            'status' => $document ? ($hold ? 'held' : 'posted') : 'unposted',
            'cashier' => $employee->name, 'register' => $register?->name, 'resolutionId' => $resolution?->id,
            'number' => $hold ? $document?->ticket_label : $document?->receipt_number,
            'total' => $document?->total, 'documentId' => $document?->id,
        ];
    }

    /** A blind count may check this exact manual action without disclosing the rest of the journal. */
    private function movement(Store $store, string $cashier, array $input): array
    {
        $session = $store->cashSessions()->whereKey($input['cashSessionId'])->firstOrFail(['id']);
        $register = $input['registerId'] ? $store->registers()->whereKey($input['registerId'])->firstOrFail() : null;
        $record = TicketRecovery::resolution($store, 'movement', $input['cashierId'], $input['key']);
        $event = CashDrawerEvent::where('store_id', $store->id)->where('idempotency_key', $input['key'])->first();
        if ($record) {
            $meta = $record->metadata;
            abort_unless($meta['registerId'] === $input['registerId'] && $meta['cashSessionId'] === $session->id
                && $meta['movementType'] === $input['movementType']
                && Money::cents($meta['observed'][0]['amount']) === Money::cents($input['movementAmount']), 403);
        }
        if ($event) {
            abort_unless($event->source_type === 'manual' && $event->cash_session_id === $session->id
                && $event->register_id === $input['registerId'] && $event->created_by_user_id === $input['cashierId']
                && $event->type === $input['movementType'] && Money::cents($event->amount) === Money::cents($input['movementAmount']), 403);
        }

        return [
            'status' => $event ? 'posted' : 'unposted', 'cashier' => $cashier, 'register' => $register?->name,
            'resolutionId' => $record?->id ?? $event?->id, 'documentId' => $event?->id, 'total' => $event?->amount,
        ];
    }

    // The original posting and a supervisor correction compete for the same unique audit slot.
    // A lookup never invokes the payment controller or returns customer details.
    private function tender(Store $store, string $cashier, array $input): array
    {
        $record = TicketRecovery::resolution($store, $input['kind'], $input['cashierId'], $input['key']);
        $meta = $record?->metadata;
        $claim = null;
        $card = null;
        if (! $record && in_array($input['kind'], ['refund', 'void'], true)) {
            $card = CardReturnClaim::pending($store)->where('command_key', $input['key'])->first();
            if ($card) {
                abort_unless($card->kind === $input['kind'] && $card->user_id === $input['cashierId']
                    && $card->register_id === $input['registerId'] && $card->order_id === $input['subjectId']
                    && $card->cash_session_id === $input['cashSessionId'] && hash_equals($card->command_key, $input['key']), 403);
            }
        }
        if (! $record && $input['kind'] === 'reversal') {
            $claim = CollectionReturnClaim::where('store_id', $store->id)->where('command_key', $input['key'])->where('active', true)->first();
            if ($claim) {
                abort_unless($claim->user_id === $input['cashierId'] && $claim->register_id === $input['registerId']
                    && $claim->customer_id === $input['subjectId'] && $claim->cash_session_id === $input['cashSessionId'], 403);
            }
        }
        if ($record) {
            abort_unless($meta['registerId'] === $input['registerId'] && $meta['cashSessionId'] === $input['cashSessionId']
                && $meta['subjectId'] === $input['subjectId'], 403);
        } else {
            $meta = $this->priorPosting($store, $input);
            $subject = in_array($input['kind'], ['refund', 'void'], true) ? $store->orders() : $store->customers();
            $subject->whereKey($input['subjectId'])->firstOrFail(['id']);
            if ($input['cashSessionId']) {
                $store->cashSessions()->whereKey($input['cashSessionId'])->firstOrFail(['id']);
            }
        }
        $register = $input['registerId'] ? $store->registers()->whereKey($input['registerId'])->firstOrFail() : null;

        return [
            'status' => $meta['result'] ?? 'unposted', 'cashier' => $cashier, 'register' => $register?->name,
            // A competing void identifies the receipt, but only this ticket's own audit can retire it.
            'resolutionId' => $record?->id ?? (($meta['result'] ?? null) === 'posted' ? $meta['documentId'] : null),
            'documentId' => $meta['documentId'] ?? null,
            ...(! $record && isset($meta['postedVoidId']) ? ['postedVoidId' => $meta['postedVoidId'], 'cashParts' => $meta['cashParts']] : []),
            'returnClaimId' => $claim?->id, 'cardReturnId' => $card?->id,
            'number' => $meta['number'] ?? null, 'total' => isset($meta['amount']) ? (float) $meta['amount'] : null,
        ];
    }

    /** A client may still be waiting for a reply from before audit markers were introduced. */
    private function priorPosting(Store $store, array $input): ?array
    {
        if (in_array($input['kind'], ['collection', 'reversal'], true)) {
            $entry = CustomerDebtMovement::where('store_id', $store->id)->where('idempotency_key', $input['key'])->first();
            if (! $entry) {
                return null;
            }
            abort_unless($entry->customer_id === $input['subjectId'] && $entry->created_by_user_id === $input['cashierId']
                && $entry->cash_session_id === $input['cashSessionId']
                && $entry->source === ($input['kind'] === 'collection' ? 'collection' : 'collection_reversal'), 403);

            return ['result' => 'posted', 'documentId' => $entry->id, 'number' => $entry->reference_number, 'amount' => $entry->amount];
        }
        if ($input['kind'] === 'refund') {
            $order = $store->orders()->where('idempotency_key', $input['key'])->first();
            if (! $order) {
                return null;
            }
            abort_unless($order->refund_of_order_id === $input['subjectId'] && $order->cashier_id === $input['cashierId']
                && $order->register_id === $input['registerId'], 403);
        } else {
            $order = $store->orders()->whereKey($input['subjectId'])->where('status', 'voided')->first();
            if (! $order) {
                return null;
            }
            $event = BusinessAuditLog::where('store_id', $store->id)->where('target_id', $order->id)->where('action', 'order.voided')->first();
            abort_unless($order->voided_by_user_id === $input['cashierId'], 403);
            if ($event?->reconciled_ticket) {
                $ticket = TicketRecovery::key('void', $input['cashierId'], $input['key']);
                abort_unless($order->id === $input['subjectId'] && $order->cash_session_id === $input['cashSessionId']
                    && TicketRecovery::competingCashVoid($order, $event, $ticket, $input['cashierId'], $input['registerId']), 403);

                return [
                    'result' => 'voided_elsewhere', 'postedVoidId' => $event->id, 'documentId' => $order->id,
                    'number' => $order->receipt_number, 'amount' => $order->total,
                    'cashParts' => $order->payments->map(fn ($part) => Money::cents($part->amount))->sort()->values()->all(),
                ];
            }
        }
        abort_unless($order->cash_session_id === $input['cashSessionId'], 403);

        return ['result' => 'posted', 'documentId' => $order->id, 'number' => $order->receipt_number, 'amount' => abs($order->total)];
    }
}
