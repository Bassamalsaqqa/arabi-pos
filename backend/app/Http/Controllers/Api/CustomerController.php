<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\Customer;
use App\Models\CustomerDebtMovement;
use App\Models\Store;
use App\Support\PosPayload;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class CustomerController extends Controller
{
    public function index(Store $store): JsonResponse
    {
        return response()->json(['data' => $store->customers()->orderBy('name')->get()->map(PosPayload::customer(...))->values()]);
    }

    public function store(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $data = $request->validate(['name' => ['required', 'string', 'max:160'], 'phone' => ['nullable', 'string', 'max:40'], 'note' => ['nullable', 'string', 'max:2000']]);
        $customer = $store->customers()->create([...$data, 'total_debt' => 0]);

        return response()->json(['data' => PosPayload::customer($customer)], 201);
    }

    public function history(Store $store, string $customerId): JsonResponse
    {
        $customer = $store->customers()->whereKey($customerId)->firstOrFail();

        return response()->json(['data' => $customer->debtMovements()->with('customer:id,name')->latest()->get()->map(PosPayload::debt(...))->values()]);
    }

    public function payment(Request $request, Store $store, string $customerId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $key = trim((string) $request->header('Idempotency-Key'));
        if ($key === '' || strlen($key) > 100) {
            throw ValidationException::withMessages(['idempotencyKey' => ['A valid Idempotency-Key header is required.']]);
        }
        $data = $request->validate(['amount' => ['required', 'numeric', 'gt:0'], 'note' => ['nullable', 'string', 'max:2000']]);
        $hash = hash('sha256', json_encode(['customerId' => $customerId, ...$data], JSON_THROW_ON_ERROR));
        [$movement, $created] = DB::transaction(function () use ($store, $customerId, $request, $data, $key, $hash): array {
            if ($existing = CustomerDebtMovement::query()->where('store_id', $store->id)->where('idempotency_key', $key)->first()) {
                if (! hash_equals((string) $existing->request_hash, $hash)) {
                    throw ValidationException::withMessages(['idempotencyKey' => ['This idempotency key was already used for a different debt payment.']]);
                }

                return [$existing, false];
            }
            $customer = Customer::query()->where('store_id', $store->id)->whereKey($customerId)->lockForUpdate()->firstOrFail();
            $amount = round((float) $data['amount'], 2);
            if ($amount > $customer->total_debt) {
                throw ValidationException::withMessages(['amount' => ['Payment exceeds the outstanding debt.']]);
            }
            $balance = round($customer->total_debt - $amount, 2);
            $customer->update(['total_debt' => $balance]);

            $movement = CustomerDebtMovement::create([
                'store_id' => $store->id, 'customer_id' => $customer->id,
                'created_by_user_id' => $request->user()->id, 'idempotency_key' => $key, 'request_hash' => $hash,
                'type' => 'payment',
                'amount' => $amount, 'balance_after' => $balance, 'note' => $data['note'] ?? null,
            ]);
            BusinessAuditLog::create([
                'store_id' => $store->id, 'user_id' => $request->user()->id,
                'action' => 'customer_debt.payment', 'target_type' => 'customer', 'target_id' => $customer->id,
                'metadata' => ['amount' => $amount, 'balanceAfter' => $balance],
                'ip_address' => $request->ip(), 'user_agent' => $request->userAgent(),
            ]);

            return [$movement, true];
        });

        return response()->json(['data' => PosPayload::debt($movement)], $created ? 201 : 200);
    }

    public function total(Store $store): JsonResponse
    {
        return response()->json(['data' => round((float) $store->customers()->sum('total_debt'), 2)]);
    }
}
