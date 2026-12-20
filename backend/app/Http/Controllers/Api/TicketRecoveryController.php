<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Store;
use App\Support\BranchAction;
use App\Support\Money;
use App\Support\Posting;
use App\Support\SubscriptionAccess;
use App\Support\TicketRecovery;
use Illuminate\Contracts\Encryption\DecryptException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

final class TicketRecoveryController extends Controller
{
    public function inspect(Request $request, Store $store): JsonResponse
    {
        $input = $this->validateIdentity($request);
        $match = $this->match($store, $input);
        if ($match['status'] !== 'active' && ! isset($match['resolutionId'])) {
            // A subscription can renew while the supervisor is still checking the till.
            $match['review'] = Crypt::encryptString(json_encode([
                'until' => now()->addMinutes(10)->timestamp,
                'ticket' => Posting::hash($request, 'review/'.$store->id.'/'.$match['status'], $input),
            ], JSON_THROW_ON_ERROR));
        }

        return response()->json(['data' => $match])->header('Cache-Control', 'private, no-store');
    }

    public function confirm(Request $request, Store $store): JsonResponse
    {
        $input = $this->validateIdentity($request);
        $review = $request->validate([
            'review' => ['sometimes', 'string', 'max:1024'],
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
            $inspected = isset($review['review']) && $this->reviewed($request, $store, $input, $review);
            $match = $this->match($store, $input, $inspected);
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

    private function reviewed(Request $request, Store $store, array $input, array $review): bool
    {
        try {
            $proof = json_decode(Crypt::decryptString($review['review']), true);
        } catch (DecryptException) {
            return false;
        }
        $identity = Posting::hash($request, 'review/'.$store->id.'/'.$review['status'], $input);

        return ($proof['until'] ?? 0) > now()->timestamp && hash_equals($identity, $proof['ticket'] ?? '');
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
    private function match(Store $store, array $input, bool $inspected = false): array
    {
        $employee = $store->users()->where('users.tenant_id', $store->tenant_id)->whereKey($input['cashierId'])->firstOrFail();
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
}
