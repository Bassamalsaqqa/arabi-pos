<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Store;
use App\Support\BranchAction;
use App\Support\Money;
use App\Support\SubscriptionAccess;
use App\Support\TicketRecovery;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

final class TicketRecoveryController extends Controller
{
    public function inspect(Request $request, Store $store): JsonResponse
    {
        $input = $this->validateIdentity($request);
        $match = $this->match($store, $input);

        return response()->json(['data' => $match])->header('Cache-Control', 'private, no-store');
    }

    public function confirm(Request $request, Store $store): JsonResponse
    {
        $input = $this->validateIdentity($request);
        $review = $request->validate([
            'status' => ['required', Rule::in(['posted', 'unposted', 'held'])],
            'reason' => ['required', 'string', 'max:500'],
            'verified' => ['required', 'accepted'],
            'observed' => ['present', 'array', 'max:10'],
            'observed.*' => ['array:method,amount'],
            'observed.*.method' => ['required', Rule::in(['cash', 'card', 'store_credit', 'debt'])],
            'observed.*.amount' => ['required', 'numeric', Money::AMOUNT],
        ]);
        $audit = BranchAction::record($request, $store, 'ticket.reconciled', 'user', function () use ($store, $request, $input, $review) {
            $manager = $store->users()->whereKey($request->user()->id)->where('users.active', true)
                ->where('users.tenant_id', $store->tenant_id)->wherePivotIn('role', ['owner', 'manager'])->lockForUpdate()->first();
            abort_unless($manager, 403);
            $match = $this->match($store, $input);
            if ($match['status'] !== $review['status'] || isset($match['resolutionId'])) {
                throw ValidationException::withMessages(['status' => ['Check the employee and original receipt again.']]);
            }

            return [$input['cashierId'], [
                'kind' => $input['kind'],
                'registerId' => $input['registerId'], 'cashSessionId' => $input['cashSessionId'],
                'documentId' => $match['documentId'], 'result' => $match['status'],
                'reason' => $review['reason'], 'observed' => $review['observed'],
            ]];
        }, TicketRecovery::key($input['kind'], $input['cashierId'], $input['key']));

        return response()->json(['data' => ['resolutionId' => $audit->id]]);
    }

    private function validateIdentity(Request $request): array
    {
        abort_unless($request->user()->tokenCan('pos.void'), 403);

        return $request->validate([
            'key' => ['required', 'string', 'max:100'],
            'kind' => ['required', Rule::in(['hold', 'sale'])],
            'cashierId' => ['required', 'ulid'],
            'registerId' => ['present', 'nullable', 'ulid'],
            'cashSessionId' => ['present', 'required_if:kind,sale', 'nullable', 'ulid'],
        ]);
    }

    // This endpoint never posts a payment on another employee's behalf.
    private function match(Store $store, array $input): array
    {
        $employee = $store->users()->where('users.tenant_id', $store->tenant_id)->whereKey($input['cashierId'])->firstOrFail();
        $resolution = TicketRecovery::resolution($store, $input['kind'], $employee->id, $input['key']);
        if ($resolution) {
            abort_unless($resolution->metadata['registerId'] === $input['registerId']
                && $resolution->metadata['cashSessionId'] === $input['cashSessionId'], 403);
        } elseif ($employee->active && SubscriptionAccess::for($store->tenant)['mode'] !== 'restricted') {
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
}
