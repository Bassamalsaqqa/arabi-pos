<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\Register;
use App\Models\Store;
use App\Support\BranchAction;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class RegisterController extends Controller
{
    public function index(Store $store): JsonResponse
    {
        return response()->json(['data' => $store->registers()->orderBy('name')->get()->map($this->data(...))->values()]);
    }

    public function store(Request $request, Store $store): JsonResponse
    {
        return $this->save($request, $store);
    }

    public function update(Request $request, Store $store, string $registerId): JsonResponse
    {
        return $this->save($request, $store, $registerId);
    }

    private function save(Request $request, Store $store, ?string $id = null): JsonResponse
    {
        $action = $id ? 'register.updated' : 'register.created';
        $audit = BranchAction::manage($request, $store, $action, 'register', function () use ($request, $store, $id) {
            $register = $id ? $store->registers()->whereKey($id)->lockForUpdate()->firstOrFail() : null;
            $unique = Rule::unique('registers', 'code')->where('store_id', $store->id);
            if ($register) {
                $unique->ignore($register);
            }
            if (is_string($request->input('code'))) {
                $request->merge(['code' => mb_strtoupper(trim($request->input('code')))]);
            }
            $required = $id ? ['sometimes', 'required'] : ['required'];
            $data = $request->validate([
                'name' => [...$required, 'string', 'max:120'],
                'code' => [...$required, 'string', 'max:40', $unique],
                'active' => ['sometimes', 'boolean'],
            ]);
            $before = $register?->only('name', 'code', 'active');
            if ($register) {
                $register->update($data);
            } else {
                $register = $store->registers()->create($data + ['active' => true]);
            }

            return [$register->id, ['before' => $before, 'after' => $register->only('name', 'code', 'active')]];
        });

        return response()->json(['data' => $this->data($store->registers()->findOrFail($audit->target_id))], $id ? 200 : 201);
    }

    public function select(Request $request, Store $store): JsonResponse
    {
        $data = $request->validate([
            'registerId' => ['required', 'string', 'ulid'],
            'heldOrderId' => ['required_with:heldClaimKey', 'string', 'ulid'],
            'heldClaimKey' => ['required_with:heldOrderId', 'string', 'max:100'],
        ]);
        $register = DB::transaction(function () use ($store, $request, $data) {
            $store = Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $token = $request->user()->tokens()->whereKey($request->user()->currentAccessToken()->id)->lockForUpdate()->first();
            abort_unless($token, 401);
            $register = $store->registers()->whereKey($data['registerId'])->where('active', true)->lockForUpdate()->firstOrFail();
            if (isset($data['heldOrderId'])) {
                $this->assignUnregisteredClaim($request, $store, $register, $data);
            }
            $token->forceFill(['register_id' => $register->id])->save();
            $request->user()->withAccessToken($token);
            $register->update(['last_seen_at' => now()]);
            $this->audit($request, $store, 'register.selected', $register);

            return $register;
        }, 3);

        return response()->json(['data' => $this->data($register)]);
    }

    private function assignUnregisteredClaim(Request $request, Store $store, Register $register, array $input): void
    {
        $ticket = $store->heldOrders()->whereKey($input['heldOrderId'])->where('status', 'active')->lockForUpdate()->firstOrFail();
        $claim = $ticket->activeClaim()->lockForUpdate()->first();
        if (! $claim) {
            throw ValidationException::withMessages(['heldOrderId' => ['The claim has ended.']]);
        }
        if ($claim->register_id !== null) {
            $claim->verify($request->user(), $register->id, $input['heldClaimKey']);

            return;
        }
        $claim->verify($request->user(), null, $input['heldClaimKey']);
        $claim->update(['register_id' => $register->id, 'register_name' => $register->name]);
        BusinessAuditLog::create([
            'store_id' => $store->id, 'user_id' => $request->user()->id, 'action' => 'held_order.assigned',
            'target_type' => 'held_order', 'target_id' => $ticket->id,
            'metadata' => ['claimId' => $claim->id, 'registerId' => $register->id],
        ]);
    }

    private function data(Register $register): array
    {
        return [
            'id' => $register->id, 'storeId' => $register->store_id,
            'name' => $register->name, 'code' => $register->code,
            'active' => $register->active, 'lastSeenAt' => $register->last_seen_at?->toISOString(),
        ];
    }

    private function audit(Request $request, Store $store, string $action, Register $register): void
    {
        BusinessAuditLog::create([
            'store_id' => $store->id, 'user_id' => $request->user()->id,
            'action' => $action, 'target_type' => 'register', 'target_id' => $register->id,
            'metadata' => ['name' => $register->name, 'code' => $register->code],
            'ip_address' => $request->ip(), 'user_agent' => $request->userAgent(),
        ]);
    }
}
