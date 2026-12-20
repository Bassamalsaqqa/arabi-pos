<?php

namespace App\Http\Controllers\Api\Admin;

use App\Http\Controllers\Controller;
use App\Models\ApprovalGrant;
use App\Models\Tenant;
use App\Support\PasswordPolicy;
use App\Support\PlatformAction;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class OwnerAccessController extends Controller
{
    public function __invoke(Request $request, string $tenantId, string $userId, PasswordPolicy $policy): JsonResponse
    {
        $event = PlatformAction::record($request, 'owner.access_reset', 'user', function () use ($request, $tenantId, $userId, $policy) {
            $policy->lockForUpdate();
            $tenant = Tenant::whereKey($tenantId)->lockForUpdate()->firstOrFail();
            $owner = $tenant->users()->whereKey($userId)->where('active', true)
                ->whereHas('stores', fn ($stores) => $stores->where('stores.tenant_id', $tenantId)->where('store_user.role', 'owner'))
                ->lockForUpdate()->firstOrFail();
            $data = $request->validate([
                'password' => ['required', 'string', $policy->rule(), 'max:255'],
                'companyCode' => ['required', 'string', Rule::in([$tenant->company_code])],
                'reason' => ['required', 'string', 'max:500'],
            ]);
            $owner->update(['password' => $data['password']]);
            $owner->tokens()->delete();
            ApprovalGrant::where(fn ($query) => $query->where('requested_by_user_id', $userId)->orWhere('approved_by_user_id', $userId))
                ->whereNull('used_at')->where('expires_at', '>', now())->update(['expires_at' => now()]);

            return ['target' => $userId, 'tenant' => $tenantId, 'reason' => $data['reason']];
        }, requireKey: true);

        return response()->json(['data' => ['id' => $event->target_id]]);
    }
}
