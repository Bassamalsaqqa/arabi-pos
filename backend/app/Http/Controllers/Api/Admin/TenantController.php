<?php

namespace App\Http\Controllers\Api\Admin;

use App\Http\Controllers\Controller;
use App\Models\PlatformAuditLog;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use App\Support\CatalogPresetService;
use App\Support\PasswordPolicy;
use App\Support\PlatformBillingService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class TenantController extends Controller
{
    public function index(): JsonResponse
    {
        $tenants = Tenant::query()->withCount(['stores', 'users'])->latest()->get();

        return response()->json(['data' => $tenants->map(fn (Tenant $tenant) => $this->tenantData($tenant))->values()]);
    }

    public function show(string $tenantId): JsonResponse
    {
        $tenant = Tenant::query()->with(['stores', 'users.stores'])->withCount(['stores', 'users'])->findOrFail($tenantId);

        return response()->json(['data' => [
            'tenant' => $this->tenantData($tenant),
            'stores' => $tenant->stores->map(fn (Store $store) => $this->storeData($store))->values(),
            'users' => $tenant->users->map(fn (User $user) => $this->userData($user))->values(),
        ]]);
    }

    public function store(Request $request, CatalogPresetService $presets, PlatformBillingService $billing, PasswordPolicy $passwords): JsonResponse
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:160'],
            'nameAr' => ['nullable', 'string', 'max:160'],
            'companyCode' => ['required', 'alpha_dash:ascii', 'max:80', 'unique:tenants,company_code'],
            'ownerName' => ['required', 'string', 'max:120'],
            'ownerUsername' => ['required', 'string', 'max:80'],
            'ownerEmail' => ['required', 'email', 'max:190', 'unique:tenants,owner_email'],
            'ownerPassword' => ['required', 'string', $passwords->rule(), 'max:255'],
            'plan' => ['sometimes', Rule::in(['trial', 'basic', 'pro'])],
            'status' => ['sometimes', Rule::in(['trial', 'active', 'suspended'])],
            'city' => ['nullable', 'string', 'max:80'],
            'branchName' => ['required', 'string', 'max:160'],
            'branchNameAr' => ['nullable', 'string', 'max:160'],
            'businessType' => ['nullable', 'string', 'max:80'],
            'address' => ['nullable', 'string', 'max:255'],
            'phone' => ['nullable', 'string', 'max:40'],
            'preset' => ['sometimes', Rule::in(['blank', 'cafe', 'market', 'bakery'])],
        ]);

        [$tenant, $store, $owner] = DB::transaction(function () use ($request, $validated, $presets, $billing): array {
            $tenant = Tenant::create([
                'company_code' => mb_strtolower($validated['companyCode']),
                'name' => $validated['name'], 'name_ar' => $validated['nameAr'] ?? null,
                'owner_name' => $validated['ownerName'], 'owner_email' => mb_strtolower($validated['ownerEmail']),
                'city' => $validated['city'] ?? null, 'plan' => $validated['plan'] ?? 'trial',
                'status' => $validated['status'] ?? 'trial',
            ]);
            $store = Store::create([
                'tenant_id' => $tenant->id, 'name' => $validated['branchName'],
                'name_ar' => $validated['branchNameAr'] ?? null, 'currency' => 'ILS',
                'business_type' => $validated['businessType'] ?? null,
                'address' => $validated['address'] ?? $validated['city'] ?? null,
                'phone' => $validated['phone'] ?? null,
            ]);
            $owner = User::create([
                'tenant_id' => $tenant->id, 'name' => $validated['ownerName'],
                'username' => mb_strtolower($validated['ownerUsername']),
                'email' => mb_strtolower($validated['ownerEmail']),
                'password' => $validated['ownerPassword'], 'active' => true,
            ]);
            $owner->stores()->attach($store->id, ['role' => 'owner']);
            $presets->seed($store, $validated['preset'] ?? 'blank');
            $billing->initialSubscription($tenant);
            $this->audit($request, 'tenant.created', 'tenant', $tenant->id, null, $this->tenantData($tenant));

            return [$tenant, $store, $owner];
        });

        return response()->json(['data' => [
            'tenant' => $this->tenantData($tenant->loadCount(['stores', 'users'])),
            'store' => $this->storeData($store),
            'owner' => $this->userData($store->users()->whereKey($owner->id)->firstOrFail()),
        ]], 201);
    }

    public function update(Request $request, string $tenantId, PlatformBillingService $billing): JsonResponse
    {
        $tenant = Tenant::query()->withCount(['stores', 'users'])->findOrFail($tenantId);
        $validated = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:160'],
            'nameAr' => ['sometimes', 'nullable', 'string', 'max:160'],
            'ownerName' => ['sometimes', 'required', 'string', 'max:120'],
            'ownerEmail' => ['sometimes', 'required', 'email', 'max:190', Rule::unique('tenants', 'owner_email')->ignore($tenant)],
            'city' => ['sometimes', 'nullable', 'string', 'max:80'],
            'plan' => ['sometimes', Rule::in(['trial', 'basic', 'pro'])],
            'status' => ['sometimes', Rule::in(['trial', 'active', 'suspended'])],
        ]);
        $before = $this->tenantData($tenant);
        $tenant->update(collect($validated)->mapWithKeys(fn ($value, string $key) => [match ($key) {
            'nameAr' => 'name_ar', 'ownerName' => 'owner_name', 'ownerEmail' => 'owner_email', default => $key,
        } => $value])->all());
        $billing->syncTenant($tenant);

        if (($validated['status'] ?? null) === 'suspended') {
            $tenant->users()->each(fn (User $user) => $user->tokens()->delete());
            Auth::forgetGuards();
        }
        $this->audit($request, 'tenant.updated', 'tenant', $tenant->id, $before, $this->tenantData($tenant));

        return response()->json(['data' => $this->tenantData($tenant)]);
    }

    public function createStore(Request $request, string $tenantId, CatalogPresetService $presets): JsonResponse
    {
        $tenant = Tenant::query()->findOrFail($tenantId);
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:160'], 'nameAr' => ['nullable', 'string', 'max:160'],
            'businessType' => ['nullable', 'string', 'max:80'], 'address' => ['nullable', 'string', 'max:255'],
            'phone' => ['nullable', 'string', 'max:40'],
            'preset' => ['sometimes', Rule::in(['blank', 'cafe', 'market', 'bakery'])],
        ]);

        $store = DB::transaction(function () use ($request, $tenant, $validated, $presets): Store {
            $store = Store::create([
                'tenant_id' => $tenant->id, 'name' => $validated['name'], 'name_ar' => $validated['nameAr'] ?? null,
                'currency' => 'ILS', 'business_type' => $validated['businessType'] ?? null,
                'address' => $validated['address'] ?? null, 'phone' => $validated['phone'] ?? null,
            ]);
            $tenant->users()->whereHas('stores', fn ($query) => $query->whereIn('store_user.role', ['owner', 'manager']))
                ->each(function (User $user) use ($store): void {
                    $role = $user->stores()->wherePivot('role', 'owner')->exists() ? 'owner' : 'manager';
                    $user->stores()->syncWithoutDetaching([$store->id => ['role' => $role]]);
                });
            $presets->seed($store, $validated['preset'] ?? 'blank');
            $this->audit($request, 'branch.created', 'store', $store->id, null, $this->storeData($store));

            return $store;
        });

        return response()->json(['data' => $this->storeData($store)], 201);
    }

    private function audit(Request $request, string $action, string $type, string $id, ?array $before, array $after): void
    {
        PlatformAuditLog::create([
            'platform_admin_id' => $request->user()->id, 'action' => $action,
            'target_type' => $type, 'target_id' => $id, 'before_json' => $before, 'after_json' => $after,
            'ip_address' => $request->ip(), 'user_agent' => $request->userAgent(),
        ]);
    }

    private function tenantData(Tenant $tenant): array
    {
        return [
            'id' => $tenant->id, 'companyCode' => $tenant->company_code, 'name' => $tenant->name,
            'nameAr' => $tenant->name_ar, 'ownerName' => $tenant->owner_name,
            'ownerEmail' => $tenant->owner_email, 'city' => $tenant->city,
            'plan' => $tenant->plan, 'status' => $tenant->status,
            'createdAt' => $tenant->created_at?->toIso8601String(), 'monthlyRevenue' => 0,
            'storesCount' => $tenant->stores_count ?? $tenant->stores()->count(),
            'usersCount' => $tenant->users_count ?? $tenant->users()->count(),
        ];
    }

    private function storeData(Store $store): array
    {
        return ['id' => $store->id, 'tenantId' => $store->tenant_id, 'name' => $store->name, 'nameAr' => $store->name_ar, 'currency' => $store->currency, 'phone' => $store->phone, 'address' => $store->address, 'businessType' => $store->business_type];
    }

    private function userData(User $user): array
    {
        $membership = $user->pivot ?? $user->stores->first()?->pivot;

        return ['id' => $user->id, 'tenantId' => $user->tenant_id, 'storeId' => $membership?->store_id, 'storeIds' => $user->stores->pluck('id')->values(), 'name' => $user->name, 'username' => $user->username, 'role' => $membership?->role, 'active' => $user->active, 'createdAt' => $user->created_at?->toIso8601String()];
    }
}
