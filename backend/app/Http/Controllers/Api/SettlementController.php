<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\Store;
use App\Support\ApprovalService;
use App\Support\CheckoutService;
use App\Support\Money;
use App\Support\OrderReversalService;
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
        $data = $request->validate([
            'returnedCashCents' => ['sometimes', 'integer', 'min:1', 'max:'.Money::MAX_CENTS],
            'operation' => ['required', 'array:path,body,idempotencyKey'],
            'operation.path' => ['required', 'string', 'max:120'],
            'operation.body' => ['required', 'array', 'max:40'],
            'operation.idempotencyKey' => ['required', 'string', 'max:100'],
            'reason' => ['required', 'string', 'max:500'], 'verified' => ['required', 'accepted'],
            'approverUserId' => ['required', 'ulid'],
            'pin' => ['required_without:password', 'prohibits:password', 'string', 'regex:/^[0-9]{4,6}$/'],
            'password' => ['required_without:pin', 'string', 'max:255'],
        ]);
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

        $operation = $data['operation'];
        $path = $operation['path'];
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
        }

        // No password, PIN or reusable grant reaches the original controller, its hash or the audit log.
        $command = Request::create('/api/v1/'.$path, 'POST', $operation['body']);
        $command->setUserResolver($request->getUserResolver());
        $command->headers->set('Idempotency-Key', $operation['idempotencyKey']);
        $command->attributes->set('settlement', $supervisor->id);
        $command->attributes->set('returnedCashCents', $cashCents);
        $response = $this->post($store, $path, $command);

        if (! $prior) {
            BusinessAuditLog::create([
                'store_id' => $store->id, 'user_id' => $actor->id, 'action' => 'settlement.recorded',
                'target_type' => str_starts_with($path, 'orders') ? 'order' : 'customer_debt_movement',
                'target_id' => $response->getData()->data->id, 'idempotency_key' => $key, 'request_hash' => $hash,
                'metadata' => ['approvedByUserId' => $supervisor->id, 'registerId' => $actor->currentAccessToken()->register_id,
                    'operation' => $path, 'reason' => $data['reason'], 'returnedCashCents' => $cashCents],
            ]);
        }

        return $response;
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
