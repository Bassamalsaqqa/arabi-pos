<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\Store;
use App\Support\ApprovalService;
use App\Support\CheckoutService;
use App\Support\InterruptedPayment;
use App\Support\Money;
use App\Support\OrderReversalService;
use App\Support\OwnerSettlement;
use App\Support\Posting;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\ValidationException;

/** Verify and post one already collected tender under the same branch lock as drawer close. */
final class SettlementController extends Controller
{
    public function __invoke(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $actor = $request->user();
        $remote = $request->has('review');
        $data = $request->validate(InterruptedPayment::OPERATION + ($remote ? [
            'review' => ['required', 'array:reference,reviewId'],
            'review.reference' => OwnerSettlement::REFERENCE, 'review.reviewId' => ['required', 'ulid'],
            'reason' => ['missing'], 'verified' => ['missing'], 'returnedCashCents' => ['missing'],
            'approverUserId' => ['missing'], 'pin' => ['missing'], 'password' => ['missing'],
        ] : [
            'returnedCashCents' => ['sometimes', 'integer', 'min:1', 'max:'.Money::MAX_CENTS],
            'reason' => ['required', 'string', 'max:500'], 'verified' => ['required', 'accepted'],
            'approverUserId' => ['required', 'ulid'],
            'pin' => ['required_without:password', 'prohibits:password', 'string', 'regex:/^[0-9]{4,6}$/'],
            'password' => ['required_without:pin', 'string', 'max:255'],
        ]));
        if (! $remote) {
            $supervisorId = $this->verify($request, $store, $data);
            $reason = $data['reason'];
        }

        $operation = $data['operation'];
        $path = $operation['path'];
        $incoming = $path === 'orders' || str_ends_with(strtolower($path), '/payments');
        $cashCents = (int) ($data['returnedCashCents'] ?? 0);
        if ($cashCents && $path !== 'orders/refunds' && ! str_ends_with($path, '/void')) {
            throw ValidationException::withMessages(['returnedCashCents' => ['Only a receipt reversal can include returned cash.']]);
        }
        $key = hash('sha256', 'settlement/'.$path.'/'.$operation['idempotencyKey']);
        $hash = Posting::hash($request, 'settlement/'.$path, $cashCents
            ? ['body' => $operation['body'], 'returnedCashCents' => $cashCents] : $operation['body']);
        $prior = BusinessAuditLog::where('store_id', $store->id)->where('idempotency_key', $key)->lockForUpdate()->first();
        if ($prior) {
            Posting::assertRetry($prior->request_hash, $hash);
        } elseif (! $remote && $incoming) {
            // A new PIN can replace expired approval, never the frozen sale or collection.
            $original = InterruptedPayment::original($store, $operation['idempotencyKey']);
            if ($original) {
                Posting::assertRetry($original->request_hash, $hash);
            }
        }
        if ($remote) {
            if ($prior) {
                // A spent reference can recover its own receipt, even after the temporary record expires.
                if ($prior->action !== 'settlement.recorded' || $prior->user_id !== $actor->id
                    || ! hash_equals($prior->metadata['reviewHash'] ?? '', OwnerSettlement::receipt($data['review']))) {
                    OwnerSettlement::reject();
                }
                $supervisorId = $prior->metadata['approvedByUserId'];
            } else {
                [$supervisorId, $reason] = OwnerSettlement::decision($request, $store, $data);
            }
        }

        // No password, PIN or reusable grant reaches the original controller, its hash or the audit log.
        $command = Request::create('/api/v1/'.$path, 'POST', $operation['body']);
        $command->setUserResolver($request->getUserResolver());
        $command->headers->set('Idempotency-Key', $operation['idempotencyKey']);
        $command->attributes->set('settlement', $supervisorId);
        $command->attributes->set('returnedCashCents', $cashCents);
        $response = $this->post($store, $path, $command);

        // The ordinary retry won after renewal. Its controller verified the exact receipt.
        // Leave the approval to expire so a lost reply can be retried without claiming the sale or collection.
        if (($remote || $incoming) && ! $prior && $response->getStatusCode() === 200) {
            return $response;
        }

        // The unique audit and original document commit together. A retry may only read the same document.
        if ($remote && ($response->getStatusCode() !== ($prior ? 200 : 201)
            || ($prior && $response->getData()->data->id !== $prior->target_id))) {
            OwnerSettlement::reject();
        }
        if (! $prior) {
            BusinessAuditLog::create([
                'store_id' => $store->id, 'user_id' => $actor->id, 'action' => 'settlement.recorded',
                'target_type' => str_starts_with($path, 'orders') ? 'order' : 'customer_debt_movement',
                'target_id' => $response->getData()->data->id, 'idempotency_key' => $key, 'request_hash' => $hash,
                'metadata' => ['approvedByUserId' => $supervisorId, 'registerId' => $actor->currentAccessToken()->register_id,
                    'operation' => $path, 'reason' => $reason, 'returnedCashCents' => $cashCents,
                    ...($remote ? ['reviewHash' => OwnerSettlement::receipt($data['review'])] : [])],
            ]);
            if ($remote) {
                OwnerSettlement::consume($store, $data['review']);
            }
        }

        return $response;
    }

    private function verify(Request $request, Store $store, array $data): string
    {
        $actor = $request->user();
        $supervisor = $store->users()->where('users.tenant_id', $store->tenant_id)->where('users.active', true)
            ->whereKey($data['approverUserId'])->wherePivotIn('role', ['owner', 'manager'])->lockForUpdate()->first();
        // First owner logins may not have configured a register PIN yet.
        $ownPassword = $supervisor && $actor->id === $supervisor->id && $supervisor->pivot->role === 'owner'
            && ! $supervisor->pivot->pin && isset($data['password']);
        if (! $supervisor || ! ($ownPassword ? Hash::check($data['password'], $supervisor->password)
            : (isset($data['pin']) && $supervisor->pivot->pin && Hash::check($data['pin'], $supervisor->pivot->pin)))) {
            throw ValidationException::withMessages(['pin' => ['Check supervisor credentials.']]);
        }

        return $supervisor->id;
    }

    private function post(Store $store, string $path, Request $command): JsonResponse
    {
        if ($path === 'orders') {
            $payments = $command->input('payments');
            if (is_array($payments) && collect($payments)->contains(fn ($part) => is_array($part)
                && in_array($part['method'] ?? null, ['cash', 'card'], true))) {
                return app(OrderController::class)->store($command, $store, app(CheckoutService::class), app(ApprovalService::class));
            }
        } elseif ($path === 'orders/refunds') {
            return app(OrderController::class)->refund($command, $store, app(OrderReversalService::class), app(ApprovalService::class));
        } elseif (preg_match('#^orders/([a-z0-9]{26})/void$#iD', $path, $ids)) {
            return app(OrderController::class)->void($command, $store, $ids[1], app(OrderReversalService::class), app(ApprovalService::class));
        } elseif (preg_match('#^customers/([a-z0-9]{26})/payments(?:/([a-z0-9]{26})/reverse)?$#iD', $path, $ids)) {
            $payments = app(CustomerPaymentController::class);

            return isset($ids[2]) ? $payments->reverse($command, $store, $ids[1], $ids[2])
                : $payments->payment($command, $store, $ids[1]);
        }

        throw ValidationException::withMessages(['operation' => ['Choose an existing cash or card payment.']]);
    }
}
