<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Store;
use App\Models\User;
use App\Support\BranchAction;
use App\Support\PasswordPolicy;
use App\Support\RoleAbilities;
use App\Support\StaffMembership;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\Rule;

class UserController extends Controller
{
    public function capabilities(Request $request): JsonResponse
    {
        abort_unless($request->user()->tokenCan('users.manage'), 403);

        return response()->json(['data' => collect(['owner', 'manager', 'cashier'])
            ->mapWithKeys(fn (string $role) => [$role => RoleAbilities::for($role)])]);
    }

    public function index(Request $request, Store $store): JsonResponse
    {
        $actor = $request->user();
        abort_unless($actor->tokenCan('users.manage'), 403);
        $owned = StaffMembership::ownerBranches($actor, $store);

        return response()->json(['data' => $this->members($store)->orderBy('users.name')->orderBy('users.id')->get()
            ->map(fn (User $user) => $this->data($user, $actor, $owned))->values()]);
    }

    public function store(Request $request, PasswordPolicy $passwords): JsonResponse
    {
        $store = $request->attributes->get('store');
        $audit = BranchAction::manage($request, $store, 'staff.created', 'user', function () use ($store, $request, $passwords) {
            $input = $this->validateMember($request, $store, $passwords);
            $user = User::create([
                'tenant_id' => $store->tenant_id, 'name' => $input['name'], 'username' => $input['username'],
                'email' => $input['email'] ?? null, 'password' => $input['password'], 'active' => $input['active'] ?? true,
            ]);
            $store->users()->attach($user->id, [
                'role' => $input['role'], 'pin' => isset($input['pin']) ? Hash::make($input['pin']) : null,
            ]);

            return [$user->id, ['after' => ['role' => $input['role'], 'active' => $user->active, 'pinConfigured' => isset($input['pin'])]]];
        });

        return $this->saved($store, $request->user(), $audit->target_id, 201);
    }

    public function update(Request $request, string $userId, PasswordPolicy $passwords): JsonResponse
    {
        $store = $request->attributes->get('store');
        $audit = BranchAction::manage($request, $store, 'staff.updated', 'user', function () use ($store, $request, $passwords, $userId) {
            $member = $this->members($store)->whereKey($userId)->lockForUpdate()->firstOrFail();
            $input = $this->validateMember($request, $store, $passwords, $member);

            return [$member->id, StaffMembership::update($store, $request->user(), $member, $input)];
        });

        return $this->saved($store, $request->user(), $audit->target_id, 200);
    }

    private function validateMember(Request $request, Store $store, PasswordPolicy $passwords, ?User $user = null): array
    {
        if (is_string($request->input('username'))) {
            $request->merge(['username' => mb_strtolower(trim($request->input('username')))]);
        }
        $changingRole = $user && $request->has('role') && $request->input('role') !== $user->pivot->role;
        if ($changingRole && is_string($request->input('reason'))) {
            $request->merge(['reason' => trim(preg_replace('/[\p{Z}\p{Cc}\p{Cf}]+/u', ' ', $request->input('reason')))]);
        }
        $required = $user ? ['sometimes', 'required'] : ['required'];
        $unique = Rule::unique('users', 'username')->where('tenant_id', $store->tenant_id);
        if ($user) {
            $unique->ignore($user);
        }

        return $request->validate([
            'name' => [...$required, 'string', 'max:120'],
            'username' => [...$required, 'string', 'max:80', $unique],
            'email' => $user ? ['prohibited'] : ['nullable', 'email', 'max:190', Rule::unique('users', 'email')->where('tenant_id', $store->tenant_id)],
            'password' => [...$required, 'string', $passwords->rule(), 'max:255'],
            'role' => [...$required, Rule::in(['owner', 'manager', 'cashier'])],
            'reason' => [Rule::excludeIf(! $changingRole), 'bail', 'required', 'string', 'max:500', 'regex:/^(?:[^\p{L}]*\p{L}){3}/u'],
            'active' => ['sometimes', 'boolean'],
            'pin' => ['sometimes', 'nullable', 'string', 'regex:/^[0-9]{4,6}$/D'],
        ]);
    }

    private function members(Store $store): BelongsToMany
    {
        return $store->users()->where('users.tenant_id', $store->tenant_id)->with([
            'stores' => fn ($stores) => $stores->where('stores.tenant_id', $store->tenant_id)->select('stores.id'),
        ]);
    }

    private function saved(Store $store, User $actor, string $id, int $status): JsonResponse
    {
        $member = $this->members($store)->whereKey($id)->firstOrFail();

        return response()->json(['data' => $this->data($member, $actor, StaffMembership::ownerBranches($actor, $store))], $status);
    }

    private function data(User $user, User $actor, array $owned): array
    {
        return [
            'id' => $user->id, 'tenantId' => $user->tenant_id, 'storeId' => $user->pivot->store_id,
            'name' => $user->name, 'username' => $user->username, 'email' => $user->email,
            'branchCount' => $user->stores->count(),
            'canManageAccount' => StaffMembership::canManageAccount($user, $actor, $owned),
            ...StaffMembership::snapshot($user),
            'createdAt' => $user->created_at?->toIso8601String(),
        ];
    }
}
