<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Register;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use App\Support\RoleAbilities;
use App\Support\SubscriptionAccess;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\ValidationException;

class AuthController extends Controller
{
    public function login(Request $request): JsonResponse
    {
        $credentials = $request->validate([
            'companyCode' => ['required', 'string', 'max:80'],
            'username' => ['required', 'string', 'max:80'],
            'password' => ['required', 'string', 'min:4', 'max:255'],
        ]);

        $tenant = Tenant::query()->where('company_code', mb_strtolower(trim($credentials['companyCode'])))->first();
        $user = $tenant?->users()->where('username', mb_strtolower(trim($credentials['username'])))->first();

        if (! $tenant || ! $user || ! $user->active || ! Hash::check($credentials['password'], $user->password)) {
            throw ValidationException::withMessages(['credentials' => ['The provided credentials are invalid.']]);
        }

        if ($tenant->status === 'suspended') {
            return response()->json([
                'error' => ['code' => 'tenant_suspended', 'message' => 'This tenant is suspended.'],
            ], 403);
        }

        $stores = $user->stores()->where('stores.tenant_id', $tenant->id)->get();
        if ($stores->isEmpty()) {
            return response()->json([
                'error' => ['code' => 'no_store_access', 'message' => 'This user has no store access.'],
            ], 403);
        }

        $selected = $stores->count() === 1 ? $stores->first() : null;
        $abilities = $selected ? $this->tokenAbilities($selected) : [];
        $token = $user->createToken('pos-client', $abilities)->plainTextToken;

        return response()->json(['data' => $this->session($user, $tenant, $stores, $selected, $token)]);
    }

    public function me(Request $request): JsonResponse
    {
        $user = $request->user();
        $user->load(['tenant', 'stores' => fn ($query) => $query->where('stores.tenant_id', $user->tenant_id)]);
        $selected = $this->selectedStore($request, $user);

        return response()->json(['data' => $this->session($user, $user->tenant, $user->stores, $selected)]);
    }

    public function stores(Request $request): JsonResponse
    {
        $user = $request->user();
        $stores = $user->stores()->where('stores.tenant_id', $user->tenant_id)->get();

        return response()->json(['data' => $stores->map(fn (Store $store) => $this->storeData($store))->values()]);
    }

    public function selectStore(Request $request): JsonResponse
    {
        $validated = $request->validate(['storeId' => ['required', 'string', 'ulid']]);
        $user = $request->user();
        $store = $user->stores()->whereKey($validated['storeId'])->where('stores.tenant_id', $user->tenant_id)->first();

        if (! $store) {
            return response()->json([
                'error' => ['code' => 'store_not_allowed', 'message' => 'The selected store is not accessible.'],
            ], 403);
        }

        // A slow request from the previous branch must never inherit the new branch.
        return DB::transaction(function () use ($user, $store) {
            $revoked = $user->tokens()->whereKey($user->currentAccessToken()->getKey())->delete();
            abort_unless($revoked === 1, 401);
            $stores = $user->stores()->where('stores.tenant_id', $user->tenant_id)->get();
            $selected = $stores->firstWhere('id', $store->id);
            abort_unless($selected, 403);
            $issued = $user->createToken('pos-client', $this->tokenAbilities($selected));
            $user->withAccessToken($issued->accessToken);

            return response()->json(['data' => $this->session($user, $user->tenant, $stores, $selected, $issued->plainTextToken)]);
        }, 3);
    }

    public function logout(Request $request): JsonResponse
    {
        $request->user()->currentAccessToken()->delete();
        Auth::forgetGuards();

        return response()->json(null, 204);
    }

    /** @return list<string> */
    public function tokenAbilities(Store $store): array
    {
        return [...RoleAbilities::for($store->pivot->role), 'store:'.$store->id];
    }

    private function selectedStore(Request $request, User $user): ?Store
    {
        $storeAbility = collect($request->user()->currentAccessToken()->abilities)->first(
            fn (string $ability): bool => str_starts_with($ability, 'store:'),
        );

        return $storeAbility ? $user->stores->firstWhere('id', substr($storeAbility, 6)) : null;
    }

    public function session(
        User $user,
        Tenant $tenant,
        $stores,
        ?Store $selected,
        ?string $token = null,
        ?Register $register = null,
    ): array {
        $data = [
            'user' => [
                'id' => $user->id, 'tenantId' => $user->tenant_id, 'name' => $user->name,
                'username' => $user->username, 'active' => $user->active,
                'storeIds' => $stores->pluck('id')->values(),
                'storeId' => $selected?->id ?? $stores->first()?->id,
                'role' => $selected?->pivot->role ?? $stores->first()?->pivot->role,
                'createdAt' => $user->created_at?->toIso8601String(),
            ],
            'tenant' => [
                'id' => $tenant->id, 'companyCode' => $tenant->company_code, 'name' => $tenant->name,
                'nameAr' => $tenant->name_ar, 'ownerName' => $tenant->owner_name,
                'ownerEmail' => $tenant->owner_email, 'city' => $tenant->city,
                'plan' => $tenant->plan, 'status' => $tenant->status, 'isPractice' => $tenant->is_practice,
                'createdAt' => $tenant->created_at?->toIso8601String(),
            ],
            'stores' => $stores->map(fn (Store $store) => $this->storeData($store))->values(),
            'selectedStore' => $selected ? $this->storeData($selected) : null,
            'access' => SubscriptionAccess::for($tenant),
            'abilities' => $selected ? RoleAbilities::for($selected->pivot->role) : [],
            'register' => $this->registerData($user, $selected, $register),
        ];

        if ($token !== null) {
            $data['token'] = $token;
        }

        return $data;
    }

    private function registerData(User $user, ?Store $selected, ?Register $register = null): ?array
    {
        $registerId = $register?->id ?? $user->currentAccessToken()?->register_id;
        if (! $registerId && ! $register) {
            return null;
        }
        $register ??= Register::query()->whereKey($registerId)->where('active', true)->first();
        if (! $register || $register->store_id !== $selected?->id) {
            return null;
        }

        return [
            'id' => $register->id, 'storeId' => $register->store_id,
            'name' => $register->name, 'code' => $register->code,
            'active' => $register->active, 'lastSeenAt' => $register->last_seen_at?->toISOString(),
        ];
    }

    private function storeData(Store $store): array
    {
        return [
            'id' => $store->id, 'tenantId' => $store->tenant_id, 'name' => $store->name,
            'nameAr' => $store->name_ar, 'currency' => $store->currency,
            'phone' => $store->phone, 'address' => $store->address,
            'taxNumber' => $store->tax_number, 'businessType' => $store->business_type,
            'logoUrl' => $store->logo_url, 'settings' => $store->settings,
        ];
    }
}
