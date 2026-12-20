<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\Customer;
use App\Models\CustomerDebtMovement;
use App\Models\CustomerPaymentSequence;
use App\Models\Store;
use App\Support\CustomerAccountService;
use App\Support\Money;
use App\Support\PosPayload;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class CustomerController extends Controller
{
    public function index(Request $request, Store $store, CustomerAccountService $accounts): JsonResponse
    {
        $query = $store->customers();
        if (! $request->boolean('includeArchived')) {
            $query->where('active', true);
        }
        if ($request->filled('id')) {
            $query->whereKey($request->string('id')->toString());
        }
        if (($search = trim((string) $request->query('search'))) !== '') {
            $query->where(fn (Builder $builder) => $builder
                ->where('name', 'like', "%{$search}%")
                ->orWhere('phone', 'like', "%{$search}%")
                ->orWhere('email', 'like', "%{$search}%"));
        }
        $query->orderBy('name')->orderBy('id');
        if ($request->boolean('picker')) {
            abort_unless($request->user()->tokenCan('pos.sell'), 403);
            $customers = $query->where('active', true)->limit(20)->get([
                'id', 'store_id', 'name', 'phone', 'active', 'credit_limit', 'payment_terms_days', 'total_debt', 'store_credit_balance',
            ]);
        } else {
            $customers = $accounts->enrich($query->limit(500)->get());
        }

        return response()->json(['data' => $customers->map(PosPayload::customer(...))->values()]);
    }

    public function store(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $data = $this->validateCustomer($request);
        $customer = $store->customers()->create([...$data, 'total_debt' => 0, 'active' => true]);

        return response()->json(['data' => PosPayload::customer($customer)], 201);
    }

    public function show(Store $store, string $customerId, CustomerAccountService $accounts): JsonResponse
    {
        $customer = $store->customers()->whereKey($customerId)->firstOrFail();
        $customer->setAttribute('aging', $accounts->aging($customer));
        $orders = $customer->orders()->with(['items.modifiers', 'payments'])->latest()->limit(100)->get();

        return response()->json(['data' => [
            'customer' => PosPayload::customer($customer),
            'movements' => $customer->debtMovements()->with('customer:id,name')->latest()->limit(500)->get()->map(PosPayload::debt(...))->values(),
            'storeCreditMovements' => $customer->storeCreditMovements()->latest()->limit(500)->get()->map(PosPayload::storeCredit(...))->values(),
            'orders' => $orders->map(PosPayload::order(...))->values(),
        ]]);
    }

    public function update(Request $request, Store $store, string $customerId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $customer = $store->customers()->whereKey($customerId)->firstOrFail();
        $before = $customer->only(['name', 'phone', 'email', 'address', 'note', 'credit_limit', 'payment_terms_days']);
        $customer->update($this->validateCustomer($request));
        $this->audit($request, $store, $customer, 'customer.updated', ['before' => $before]);

        return response()->json(['data' => PosPayload::customer($customer->fresh())]);
    }

    public function archive(Request $request, Store $store, string $customerId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $customer = $store->customers()->whereKey($customerId)->firstOrFail();
        if (Money::cents($customer->total_debt) > 0 || Money::cents($customer->store_credit_balance) > 0) {
            throw ValidationException::withMessages(['customer' => ['A customer with outstanding debt or store credit cannot be archived.']]);
        }
        $customer->update(['active' => false]);
        $this->audit($request, $store, $customer, 'customer.archived');

        return response()->json(['data' => PosPayload::customer($customer->fresh())]);
    }

    public function restore(Request $request, Store $store, string $customerId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $customer = $store->customers()->whereKey($customerId)->firstOrFail();
        $customer->update(['active' => true]);
        $this->audit($request, $store, $customer, 'customer.restored');

        return response()->json(['data' => PosPayload::customer($customer->fresh())]);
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
        $data = $request->validate(['amount' => ['required', 'numeric', Money::AMOUNT, 'gt:0'], 'note' => ['nullable', 'string', 'max:2000']]);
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
            CustomerPaymentSequence::query()->firstOrCreate(['store_id' => $store->id], ['next_number' => 1]);
            $sequence = CustomerPaymentSequence::query()->whereKey($store->id)->lockForUpdate()->firstOrFail();
            $reference = 'CP-'.str_pad((string) $sequence->next_number, 6, '0', STR_PAD_LEFT);
            $sequence->increment('next_number');

            $movement = CustomerDebtMovement::create([
                'store_id' => $store->id, 'customer_id' => $customer->id,
                'created_by_user_id' => $request->user()->id, 'idempotency_key' => $key, 'request_hash' => $hash,
                'reference_number' => $reference, 'type' => 'payment',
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

    private function validateCustomer(Request $request): array
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:160'],
            'phone' => ['nullable', 'string', 'max:40'],
            'email' => ['nullable', 'email', 'max:190'],
            'address' => ['nullable', 'string', 'max:500'],
            'note' => ['nullable', 'string', 'max:2000'],
            'creditLimit' => ['nullable', 'numeric', Money::AMOUNT, 'min:0'],
            'paymentTermsDays' => ['required', 'integer', 'min:0', 'max:365'],
        ], [], [
            'creditLimit' => 'credit limit',
            'paymentTermsDays' => 'payment terms',
        ]);

        return [
            'name' => $data['name'],
            'phone' => $data['phone'] ?? null,
            'email' => $data['email'] ?? null,
            'address' => $data['address'] ?? null,
            'note' => $data['note'] ?? null,
            'credit_limit' => $data['creditLimit'] ?? null,
            'payment_terms_days' => (int) $data['paymentTermsDays'],
        ];
    }

    private function audit(Request $request, Store $store, Customer $customer, string $action, array $metadata = []): void
    {
        BusinessAuditLog::create([
            'store_id' => $store->id, 'user_id' => $request->user()->id,
            'action' => $action, 'target_type' => 'customer', 'target_id' => $customer->id,
            'metadata' => $metadata, 'ip_address' => $request->ip(), 'user_agent' => $request->userAgent(),
        ]);
    }
}
