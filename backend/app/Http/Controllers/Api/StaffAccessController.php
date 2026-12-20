<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ApprovalGrant;
use App\Models\BusinessAuditLog;
use App\Models\Store;
use App\Models\User;
use App\Support\ApprovalOperation;
use App\Support\ApprovalService;
use App\Support\Money;
use App\Support\RoleAbilities;
use App\Support\SubscriptionAccess;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class StaffAccessController extends Controller
{
    public function users(Store $store): JsonResponse
    {
        return response()->json(['data' => $store->users()
            ->where('users.tenant_id', $store->tenant_id)->where('users.active', true)->whereNotNull('store_user.pin')
            ->orderBy('users.name')->get()->map(fn (User $user) => [
                'id' => $user->id, 'name' => $user->name,
                'username' => $user->username, 'role' => $user->pivot->role,
            ])->values()]);
    }

    public function switchUser(Request $request, Store $store, AuthController $auth): JsonResponse
    {
        $data = $request->validate([
            'userId' => ['required', 'string', 'ulid'],
            'pin' => ['required', 'string', 'regex:/^[0-9]{4,6}$/'],
        ]);

        return DB::transaction(function () use ($store, $request, $auth, $data) {
            $oldToken = $request->user()->currentAccessToken();
            $oldToken = $oldToken->newQuery()->whereKey($oldToken->id)->lockForUpdate()->firstOrFail();
            $target = $store->users()->lockForUpdate()->whereKey($data['userId'])->where('users.tenant_id', $store->tenant_id)->where('users.active', true)->first();
            if (! $target || ! $target->pivot->pin || ! Hash::check($data['pin'], $target->pivot->pin)) {
                throw ValidationException::withMessages(['pin' => ['The staff PIN is invalid.']]);
            }

            $oldUser = $request->user();
            $registerId = $oldToken->register_id;
            $newToken = $target->createToken(
                'pos-register',
                $auth->tokenAbilities($target->stores->firstWhere('id', $store->id)),
            );
            $newToken->accessToken->forceFill(['register_id' => $registerId])->save();
            $token = $newToken->plainTextToken;
            $oldToken->delete();

            BusinessAuditLog::create([
                'store_id' => $store->id, 'user_id' => $target->id,
                'action' => 'staff.switched', 'target_type' => 'user', 'target_id' => $target->id,
                'metadata' => ['previousUserId' => $oldUser->id, 'registerId' => $registerId],
                'ip_address' => $request->ip(), 'user_agent' => $request->userAgent(),
            ]);

            $stores = $target->stores()->where('stores.tenant_id', $target->tenant_id)->get();
            $selected = $stores->firstWhere('id', $store->id);
            $register = $registerId ? $store->registers()->whereKey($registerId)->where('active', true)->first() : null;

            return response()->json(['data' => $auth->session(
                $target, $target->tenant, $stores, $selected, $token, $register,
            )]);
        }, 3);
    }

    public function approve(Request $request, Store $store): JsonResponse
    {
        $data = $request->validate([
            'approverUserId' => ['required', 'string', 'ulid'],
            'pin' => ['required', 'string', 'regex:/^[0-9]{4,6}$/'],
            'action' => ['required', Rule::in(array_keys(ApprovalService::ACTION_ABILITIES))],
            'operation' => ['required', 'array:path,body,total,discount,idempotencyKey'],
            'operation.idempotencyKey' => ['required_if:action,pos.settlement', 'string', 'max:100'],
            'reason' => ['required_if:action,pos.settlement', 'string', 'max:500'],
            'verified' => ['exclude_unless:action,pos.settlement', 'required', 'accepted'],
            'operation.path' => ['required', 'string', 'max:120'],
            'operation.body' => ['required', 'array', 'max:40'],
            'operation.total' => ['required_if:action,pos.discount', 'numeric', Money::AMOUNT],
            'operation.discount' => ['required_if:action,pos.discount', 'numeric', Money::AMOUNT],
        ]);

        return DB::transaction(function () use ($store, $request, $data) {
            if ($data['action'] === 'pos.settlement' && SubscriptionAccess::for($store->tenant)['mode'] !== 'restricted') {
                throw ValidationException::withMessages(['action' => ['Check the original sale first.']]);
            }
            $hash = ApprovalOperation::forGrant($store, $data['action'], $data['operation']);
            $approver = $store->users()->whereKey($data['approverUserId'])->where('users.tenant_id', $store->tenant_id)->where('users.active', true)->lockForUpdate()->first();
            $requiredAbility = ApprovalService::ACTION_ABILITIES[$data['action']];
            if (! $approver || ! in_array($requiredAbility, RoleAbilities::for($approver->pivot->role), true)
                || ! $approver->pivot->pin || ! Hash::check($data['pin'], $approver->pivot->pin)) {
                throw ValidationException::withMessages(['pin' => ['Manager approval credentials are invalid.']]);
            }

            $plainToken = Str::random(64);
            $grant = ApprovalGrant::create([
                'store_id' => $store->id,
                'register_id' => $request->user()->currentAccessToken()?->register_id,
                'requested_by_user_id' => $request->user()->id,
                'approved_by_user_id' => $approver->id,
                'action' => $data['action'],
                'operation_hash' => $hash,
                'token_hash' => hash('sha256', $plainToken),
                'expires_at' => now()->addMinutes(2),
            ]);
            BusinessAuditLog::create([
                'store_id' => $store->id, 'user_id' => $approver->id,
                'action' => 'approval.granted', 'target_type' => 'approval_grant', 'target_id' => $grant->id,
                'metadata' => [
                    'requestedByUserId' => $request->user()->id,
                    'reason' => $data['reason'] ?? null,
                    'approvedAction' => $grant->action, 'path' => $data['operation']['path'], 'registerId' => $grant->register_id,
                ],
                'ip_address' => $request->ip(), 'user_agent' => $request->userAgent(),
            ]);

            return response()->json(['data' => [
                'token' => $plainToken, 'action' => $grant->action,
                'approvedByUserId' => $approver->id, 'expiresAt' => $grant->expires_at->toISOString(),
            ]], 201);
        }, 3);
    }
}
