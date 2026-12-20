<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\Register;
use App\Models\Store;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class RegisterController extends Controller
{
    public function index(Store $store): JsonResponse
    {
        return response()->json(['data' => $store->registers()->orderBy('name')->get()->map($this->data(...))->values()]);
    }

    public function store(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('users.manage'), 403);
        $request->merge([
            'name' => trim((string) $request->input('name')),
            'code' => mb_strtoupper(trim((string) $request->input('code'))),
        ]);
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'code' => ['required', 'string', 'max:40', Rule::unique('registers')->where('store_id', $store->id)],
        ]);
        $register = $store->registers()->create([
            'name' => trim($data['name']), 'code' => mb_strtoupper(trim($data['code'])), 'active' => true,
        ]);
        $this->audit($request, $store, 'register.created', $register);

        return response()->json(['data' => $this->data($register)], 201);
    }

    public function update(Request $request, Store $store, string $registerId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('users.manage'), 403);
        $register = $store->registers()->whereKey($registerId)->firstOrFail();
        if ($request->has('name')) {
            $request->merge(['name' => trim((string) $request->input('name'))]);
        }
        if ($request->has('code')) {
            $request->merge(['code' => mb_strtoupper(trim((string) $request->input('code')))]);
        }
        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:120'],
            'code' => ['sometimes', 'required', 'string', 'max:40',
                Rule::unique('registers')->where('store_id', $store->id)->ignore($register)],
            'active' => ['sometimes', 'boolean'],
        ]);
        $register->update([
            ...$data,
            ...(isset($data['code']) ? ['code' => mb_strtoupper(trim($data['code']))] : []),
            ...(isset($data['name']) ? ['name' => trim($data['name'])] : []),
        ]);
        $this->audit($request, $store, 'register.updated', $register);

        return response()->json(['data' => $this->data($register)]);
    }

    public function select(Request $request, Store $store): JsonResponse
    {
        $data = $request->validate(['registerId' => ['required', 'string', 'ulid']]);
        $register = DB::transaction(function () use ($store, $request, $data) {
            $store = Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $token = $request->user()->tokens()->whereKey($request->user()->currentAccessToken()->id)->lockForUpdate()->first();
            abort_unless($token, 401);
            $register = $store->registers()->whereKey($data['registerId'])->where('active', true)->lockForUpdate()->firstOrFail();
            $token->forceFill(['register_id' => $register->id])->save();
            $request->user()->withAccessToken($token);
            $register->update(['last_seen_at' => now()]);
            $this->audit($request, $store, 'register.selected', $register);

            return $register;
        }, 3);

        return response()->json(['data' => $this->data($register)]);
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
