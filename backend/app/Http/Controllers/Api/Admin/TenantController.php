<?php

namespace App\Http\Controllers\Api\Admin;

use App\Http\Controllers\Controller;
use App\Models\CashSession;
use App\Models\PlatformAuditLog;
use App\Models\PlatformPlan;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use App\Support\CatalogPresetService;
use App\Support\Money;
use App\Support\PasswordPolicy;
use App\Support\PlatformAction;
use App\Support\PlatformBillingService;
use App\Support\TicketInput;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class TenantController extends Controller
{
    public function index(): JsonResponse
    {
        $tenants = Tenant::with('realTenant:id,practice_source_id')->withCount($this->counts())->latest()->get();

        return response()->json(['data' => $tenants->map($this->tenantData(...))->values()]);
    }

    public function show(string $tenantId): JsonResponse
    {
        $tenant = Tenant::withCount($this->counts())->with([
            'stores', 'users.stores' => fn ($query) => $query->where('stores.tenant_id', $tenantId)->select('stores.id', 'stores.tenant_id'),
        ])->findOrFail($tenantId);

        return response()->json(['data' => [
            'tenant' => $this->tenantData($tenant),
            'stores' => $tenant->stores->map($this->storeData(...))->values(),
            'users' => $tenant->users->map($this->userData(...))->values(),
        ]]);
    }

    private function counts(): array
    {
        return ['stores', 'users', 'users as active_users_count' => fn ($users) => $users->where('active', true), 'products', 'openShifts'];
    }

    public function store(Request $request, CatalogPresetService $presets, PlatformBillingService $billing, PasswordPolicy $passwords): JsonResponse
    {
        $this->normalize($request);
        $fromPractice = $request->has('practiceSourceId');
        $practice = $request->input('isPractice') === true;
        try {
            $action = PlatformAction::record($request, 'tenant.created', 'tenant', function () use ($request, $presets, $billing, $passwords, $fromPractice, $practice) {
                $passwords->lockForUpdate();
                $terms = $fromPractice ? 'required' : 'sometimes';
                $price = $fromPractice ? 'required' : 'required_if:status,active';
                $data = $request->validate([
                    'isPractice' => ['sometimes', 'boolean:strict'],
                    'practiceSourceId' => ['sometimes', 'required', 'ulid'],
                    'practiceReviewed' => $fromPractice ? ['required', 'boolean:strict', 'accepted'] : ['missing'],
                    'realTenantId' => ['missing'],
                    'name' => ['required', 'string', 'max:160'], 'nameAr' => ['nullable', 'string', 'max:160'],
                    'companyCode' => ['required', 'alpha_dash:ascii', 'max:80', 'unique:tenants,company_code'],
                    'ownerName' => ['required', 'string', 'max:120'], 'ownerUsername' => ['required', 'string', 'max:80'],
                    'ownerEmail' => ['required', 'email', 'max:190', 'unique:tenants,owner_email'],
                    'ownerPassword' => ['required', 'string', $passwords->rule(), 'max:255'],
                    'plan' => [$terms, Rule::in(['trial', 'basic', 'pro'])],
                    'status' => [$terms, Rule::in(['trial', 'active'])],
                    'billingInterval' => [$price, Rule::in(['monthly', 'yearly'])],
                    'rate' => [$price, 'numeric', Money::AMOUNT, 'min:0'],
                    'planRevision' => [$terms, 'integer', 'min:1'],
                    'expectedTrialDurationDays' => [$fromPractice ? 'required_if:status,trial' : 'sometimes', 'integer', 'min:1', 'max:90'],
                    'billingStatus' => ['missing'], 'currency' => ['sometimes', 'in:ILS'],
                    'city' => ['nullable', 'string', 'max:80'],
                    ...$this->branchRules('branchName'),
                ]);
                if ($fromPractice && $practice) {
                    throw ValidationException::withMessages(['isPractice' => ['Start a real company from this practice shop.']]);
                }
                if ($practice && ($data['preset'] ?? 'blank') === 'blank') {
                    throw ValidationException::withMessages(['preset' => ['Choose samples for the practice shop.']]);
                }
                $this->requirePracticeForSamples($data, $practice);
                if (($data['status'] ?? 'trial') === 'trial' && isset($data['expectedTrialDurationDays'])
                    && (int) $data['expectedTrialDurationDays'] !== $billing::trialDurationDays()) {
                    throw ValidationException::withMessages(['expectedTrialDurationDays' => ['Trial length changed. Review the new terms.']]);
                }
                // Retirement locks the plan before scanning tenants. The insert itself locks a tenant.
                $planCode = $data['plan'] ?? 'trial';
                PlatformPlan::where('code', $planCode)->lockForUpdate()->first(['id']);
                $source = $fromPractice ? $this->lockPracticeSource($data) : null;
                $tenant = Tenant::create([
                    'is_practice' => $practice, 'practice_source_id' => $source?->id,
                    'company_code' => $data['companyCode'], 'name' => $data['name'], 'name_ar' => $data['nameAr'] ?? null,
                    'owner_name' => $data['ownerName'], 'owner_email' => $data['ownerEmail'],
                    'city' => $data['city'] ?? null, 'plan' => $planCode, 'status' => $data['status'] ?? 'trial',
                ]);
                $billing->initialSubscription($tenant, $data['billingInterval'] ?? 'monthly', $data['rate'] ?? null, $data['planRevision'] ?? null);
                $owner = $tenant->users()->create([
                    'name' => $data['ownerName'], 'username' => $data['ownerUsername'], 'email' => $data['ownerEmail'],
                    'password' => $data['ownerPassword'], 'active' => true,
                ]);
                $store = $this->branch($tenant, $data, 'branchName', $owner, $presets);

                return ['target' => $tenant->id, 'tenant' => $tenant->id,
                    'after' => $data + ['storeId' => $store->id, 'ownerId' => $owner->id]];
            }, requireKey: $practice || $fromPractice);
        } catch (UniqueConstraintViolationException) {
            if ($fromPractice && Tenant::withTrashed()->where('practice_source_id', $request->input('practiceSourceId'))->exists()) {
                throw ValidationException::withMessages(['practiceSourceId' => ['A real shop already exists for this practice shop.']]);
            }
            $key = Tenant::withTrashed()->where('company_code', $request->input('companyCode'))->exists() ? 'companyCode' : 'ownerEmail';
            throw ValidationException::withMessages([$key => ['This company code or owner email is already in use.']]);
        }
        $tenant = Tenant::withCount($this->counts())->findOrFail($action->target_id);
        $store = $tenant->stores()->findOrFail($action->after_json['storeId']);
        $owner = $store->users()->where('users.tenant_id', $tenant->id)->findOrFail($action->after_json['ownerId']);

        return response()->json(['data' => [
            'tenant' => $this->tenantData($tenant), 'store' => $this->storeData($store), 'owner' => $this->userData($owner),
        ]], 201);
    }

    private function lockPracticeSource(array $data): Tenant
    {
        $source = Tenant::whereKey($data['practiceSourceId'])->where('is_practice', true)->lockForUpdate()->first();
        if (! $source || $source->realTenant()->lockForUpdate()->first(['id'])) {
            throw ValidationException::withMessages(['practiceSourceId' => ['Choose a practice shop without an existing real shop.']]);
        }

        // Compare current credentials under the same locks as an owner reset. Never copy a hash.
        $owners = $source->users()->whereHas('stores', fn ($stores) => $stores
            ->where('stores.tenant_id', $source->id)->where('store_user.role', 'owner'))->lockForUpdate()->get();
        if (Hash::isHashed($data['ownerPassword']) || $owners->contains(fn (User $owner) => Hash::check($data['ownerPassword'], $owner->password))) {
            throw ValidationException::withMessages(['ownerPassword' => ['Choose a new password for the real shop.']]);
        }

        return $source;
    }

    public function update(Request $request, string $tenantId): JsonResponse
    {
        $this->normalize($request);
        PlatformAction::record($request, 'tenant.updated', 'tenant', function () use ($request, $tenantId) {
            $tenant = Tenant::whereKey($tenantId)->lockForUpdate()->firstOrFail();
            $data = $request->validate([
                'isPractice' => ['missing'], 'practiceSourceId' => ['missing'], 'realTenantId' => ['missing'],
                'name' => ['sometimes', 'required', 'string', 'max:160'], 'nameAr' => ['sometimes', 'nullable', 'string', 'max:160'],
                'ownerName' => ['sometimes', 'required', 'string', 'max:120'],
                'ownerEmail' => ['sometimes', 'required', 'email', 'max:190', Rule::unique('tenants', 'owner_email')->ignore($tenant)],
                'city' => ['sometimes', 'nullable', 'string', 'max:80'],
                'plan' => ['sometimes', Rule::in([$tenant->plan])],
                'status' => ['sometimes', Rule::in(['trial', 'active', 'suspended'])],
                'revision' => ['sometimes', 'string', 'size:64'],
                'reason' => ['nullable', 'string', 'max:500'],
            ]);
            $before = $this->tenantData($tenant);
            if (isset($data['revision']) && ! hash_equals($before['revision'], $data['revision'])) {
                throw ValidationException::withMessages(['revision' => ['Company details changed. Reload before editing.']]);
            }
            $status = $data['status'] ?? $tenant->status;
            if ($status !== $tenant->status) {
                $request->validate(['reason' => ['required', 'string', 'max:500']]);
                if ($status !== 'suspended' && $tenant->status !== 'suspended') {
                    throw ValidationException::withMessages(['status' => ['Change the subscription to start or end a trial.']]);
                }
                if ($status === 'suspended') {
                    $branches = $tenant->stores()->orderBy('id')->lockForUpdate()->pluck('id');
                    if (CashSession::whereIn('store_id', $branches)->where('status', 'open')->lockForUpdate()->first()) {
                        throw ValidationException::withMessages(['openShifts' => ['Close every open shift before locking the account.']]);
                    }
                    $tenant->users()->each(fn (User $user) => $user->tokens()->delete());
                } else {
                    $sub = $tenant->subscription;
                    $prior = $sub?->unpausedStatus();
                    $status = $prior === 'trialing' ? 'trial' : 'active';
                    if ($sub && $prior === null) {
                        // A company lock is independent of an imported subscription pause.
                        $lock = PlatformAuditLog::where('tenant_id', $tenant->id)->where('target_type', 'tenant')
                            ->where('target_id', $tenant->id)->where('action', 'tenant.suspended')
                            ->latest()->orderByDesc('id')->first(['before_json']);
                        $status = ($lock?->before_json['status'] ?? null) === 'trial' ? 'trial' : 'active';
                    }
                }
            }
            if (isset($data['ownerEmail']) && $data['ownerEmail'] !== $tenant->owner_email) {
                $contact = $tenant->users()->where('email', $tenant->owner_email)->lockForUpdate()->first();
                if ($contact) {
                    $request->validate(['ownerEmail' => [Rule::unique('users', 'email')->where('tenant_id', $tenantId)->ignore($contact)]]);
                    $contact->update(['email' => $data['ownerEmail']]);
                }
            }
            $tenant->fill(Arr::only($data, ['name', 'city']));
            foreach (['nameAr' => 'name_ar', 'ownerName' => 'owner_name', 'ownerEmail' => 'owner_email'] as $key => $column) {
                if (array_key_exists($key, $data)) {
                    $tenant->$column = $data[$key];
                }
            }
            $tenant->status = $status;
            $tenant->save();

            $after = $this->tenantData($tenant);
            if ($before['ownerName'] !== $after['ownerName'] || $before['ownerEmail'] !== $after['ownerEmail']) {
                $after['contactChanged'] = true;
            }

            $event = $before['status'] === $status ? 'tenant.updated'
                : ($status === 'suspended' ? 'tenant.suspended' : 'tenant.activated');

            return ['target' => $tenantId, 'tenant' => $tenantId, 'action' => $event, 'before' => $before,
                'after' => $after, 'reason' => $data['reason'] ?? null];
        });

        return response()->json(['data' => $this->tenantData(Tenant::withCount($this->counts())->findOrFail($tenantId))]);
    }

    public function createStore(Request $request, string $tenantId, CatalogPresetService $presets): JsonResponse
    {
        $action = PlatformAction::record($request, 'branch.created', 'store', function () use ($request, $tenantId, $presets) {
            $tenant = Tenant::whereKey($tenantId)->lockForUpdate()->firstOrFail();
            $data = $request->validate($this->branchRules('name'));
            $this->requirePracticeForSamples($data, $tenant->is_practice);
            $owners = $tenant->users()->where('active', true)->whereHas('stores', fn ($query) => $query
                ->where('stores.tenant_id', $tenantId)->where('store_user.role', 'owner'))->lockForUpdate()->get();
            $owner = $owners->firstWhere('email', $tenant->owner_email) ?? ($owners->count() === 1 ? $owners->first() : null);
            if (! $owner) {
                throw ValidationException::withMessages(['owner' => ['Confirm one active company owner first.']]);
            }
            $store = $this->branch($tenant, $data, 'name', $owner, $presets);

            return ['target' => $store->id, 'tenant' => $tenantId, 'after' => $this->storeData($store) + ['ownerId' => $owner->id]];
        });

        $data = $this->storeData(Store::where('tenant_id', $tenantId)->findOrFail($action->target_id));
        // PlatformAction verified this command. The owner may already have edited the store.
        if ($action->idempotency_key !== null) {
            $data['creationKey'] = TicketInput::key($request);
        }

        return response()->json(['data' => $data], 201);
    }

    private function normalize(Request $request): void
    {
        foreach (['companyCode', 'ownerUsername', 'ownerEmail'] as $key) {
            if (is_string($request->input($key))) {
                $request->merge([$key => mb_strtolower(trim($request->input($key)))]);
            }
        }
    }

    private function requirePracticeForSamples(array $data, bool $practice): void
    {
        if (! $practice && ($data['preset'] ?? 'blank') !== 'blank') {
            throw ValidationException::withMessages(['preset' => ['Samples are for practice shops only. Refresh and review your choices.']]);
        }
    }

    private function branchRules(string $name): array
    {
        return [
            $name => ['required', 'string', 'max:160'], $name.'Ar' => ['nullable', 'string', 'max:160'],
            'businessType' => ['nullable', 'string', 'max:80'], 'address' => ['nullable', 'string', 'max:255'],
            'phone' => ['nullable', 'string', 'max:40'], 'preset' => ['sometimes', Rule::in(['blank', 'cafe', 'market', 'bakery'])],
        ];
    }

    private function branch(Tenant $tenant, array $data, string $name, User $owner, CatalogPresetService $presets): Store
    {
        $store = $tenant->stores()->create([
            'name' => $data[$name], 'name_ar' => $data[$name.'Ar'] ?? null, 'currency' => 'ILS',
            'business_type' => $data['businessType'] ?? null, 'address' => $data['address'] ?? $data['city'] ?? null,
            'phone' => $data['phone'] ?? null,
        ]);
        $owner->stores()->attach($store->id, ['role' => 'owner']);
        $presets->seed($store, $data['preset'] ?? 'blank');

        return $store;
    }

    private function tenantData(Tenant $tenant): array
    {
        $contact = [
            'id' => $tenant->id, 'companyCode' => $tenant->company_code, 'name' => $tenant->name,
            'nameAr' => $tenant->name_ar, 'ownerName' => $tenant->owner_name,
            'ownerEmail' => $tenant->owner_email, 'city' => $tenant->city,
            'plan' => $tenant->plan, 'status' => $tenant->status,
        ];

        return $contact + [
            'isPractice' => $tenant->is_practice, 'realTenantId' => $tenant->is_practice ? $tenant->realTenant?->id : null,
            'revision' => hash('sha256', json_encode($contact, JSON_THROW_ON_ERROR)),
            'createdAt' => $tenant->created_at?->toIso8601String(),
            'storesCount' => $tenant->stores_count, 'usersCount' => $tenant->users_count,
            'activeUsersCount' => $tenant->active_users_count, 'productsCount' => $tenant->products_count,
            'openShiftsCount' => $tenant->open_shifts_count,
        ];
    }

    private function storeData(Store $store): array
    {
        return [
            'id' => $store->id, 'tenantId' => $store->tenant_id, 'name' => $store->name, 'nameAr' => $store->name_ar,
            'currency' => $store->currency, 'phone' => $store->phone, 'address' => $store->address, 'businessType' => $store->business_type,
        ];
    }

    private function userData(User $user): array
    {
        $memberships = $user->stores->where('tenant_id', $user->tenant_id);
        $membership = $user->pivot ?? $memberships->first()?->pivot;

        return [
            'id' => $user->id, 'tenantId' => $user->tenant_id, 'storeId' => $membership?->store_id,
            'storeIds' => $memberships->pluck('id')->values(), 'name' => $user->name, 'username' => $user->username,
            'rolesByStore' => $memberships->mapWithKeys(fn ($branch) => [$branch->id => $branch->pivot->role]),
            'role' => $membership?->role, 'active' => $user->active, 'createdAt' => $user->created_at?->toIso8601String(),
        ];
    }
}
