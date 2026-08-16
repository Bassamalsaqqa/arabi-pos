<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Store;
use App\Models\User;
use App\Support\PasswordPolicy;
use App\Support\RoleAbilities;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\Rule;

class UserController extends Controller
{
    public function capabilities(Request $request): JsonResponse
    {
        $this->authorizeManagement($request);

        return response()->json(['data' => collect(['owner', 'manager', 'cashier'])
            ->mapWithKeys(fn (string $role) => [$role => RoleAbilities::for($role)])]);
    }

    public function index(Request $request): JsonResponse
    {
        $this->authorizeManagement($request);
        $store = $this->currentStore($request);

        return response()->json([
            'data' => $store->users()->orderBy('name')->get()->map(fn (User $user) => $this->data($user))->values(),
        ]);
    }

    public function store(Request $request, PasswordPolicy $passwords): JsonResponse
    {
        $this->authorizeManagement($request);
        $store = $this->currentStore($request);
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'username' => [
                'required', 'string', 'max:80',
                Rule::unique('users')->where(fn ($query) => $query->where('tenant_id', $store->tenant_id)),
            ],
            'email' => ['nullable', 'email', 'max:190'],
            'password' => ['required', 'string', $passwords->rule(), 'max:255'],
            'role' => ['required', Rule::in(['owner', 'manager', 'cashier'])],
            'pin' => ['nullable', 'string', 'regex:/^[0-9]{4,6}$/'],
        ]);

        $user = DB::transaction(function () use ($validated, $store): User {
            $user = User::create([
                'tenant_id' => $store->tenant_id,
                'name' => $validated['name'],
                'username' => mb_strtolower(trim($validated['username'])),
                'email' => $validated['email'] ?? null,
                'password' => $validated['password'],
                'active' => true,
            ]);
            $user->stores()->attach($store->id, ['role' => $validated['role']]);
            if (! empty($validated['pin'])) {
                $store->users()->updateExistingPivot($user->id, ['pin' => Hash::make($validated['pin'])]);
            }

            return $user;
        });

        $member = $store->users()->whereKey($user->id)->firstOrFail();

        return response()->json(['data' => $this->data($member)], 201);
    }

    public function update(Request $request, string $userId, PasswordPolicy $passwords): JsonResponse
    {
        $this->authorizeManagement($request);
        $store = $this->currentStore($request);
        $user = $store->users()->whereKey($userId)->firstOrFail();
        $validated = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:120'],
            'username' => [
                'sometimes', 'required', 'string', 'max:80',
                Rule::unique('users')->where(fn ($query) => $query->where('tenant_id', $store->tenant_id))->ignore($user),
            ],
            'role' => ['sometimes', Rule::in(['owner', 'manager', 'cashier'])],
            'active' => ['sometimes', 'boolean'],
            'password' => ['sometimes', 'required', 'string', $passwords->rule(), 'max:255'],
            'pin' => ['sometimes', 'nullable', 'string', 'regex:/^[0-9]{4,6}$/'],
        ]);

        if (($validated['active'] ?? true) === false && $user->is($request->user())) {
            return response()->json([
                'error' => ['code' => 'cannot_deactivate_self', 'message' => 'You cannot deactivate your own account.'],
            ], 409);
        }

        $currentRole = $user->pivot->role;
        $removesOwner = $currentRole === 'owner'
            && (($validated['role'] ?? 'owner') !== 'owner' || ($validated['active'] ?? $user->active) === false);
        if ($removesOwner && ! $this->hasAnotherActiveOwner($store, $user)) {
            return response()->json([
                'error' => ['code' => 'last_owner_required', 'message' => 'The store must retain an active owner.'],
            ], 409);
        }

        DB::transaction(function () use ($validated, $store, $user): void {
            $user->update(collect($validated)->only(['name', 'username', 'active', 'password'])->all());
            if (isset($validated['role'])) {
                $store->users()->updateExistingPivot($user->id, ['role' => $validated['role']]);
            }
            if (array_key_exists('pin', $validated)) {
                $store->users()->updateExistingPivot($user->id, [
                    'pin' => $validated['pin'] ? Hash::make($validated['pin']) : null,
                ]);
            }
            if (array_intersect(['role', 'active', 'password'], array_keys($validated))) {
                $user->tokens()->delete();
            }
        });

        return response()->json(['data' => $this->data($store->users()->whereKey($user->id)->firstOrFail())]);
    }

    private function authorizeManagement(Request $request): void
    {
        abort_unless($request->user()->tokenCan('users.manage'), 403);
    }

    private function currentStore(Request $request): Store
    {
        return $request->attributes->get('store');
    }

    private function hasAnotherActiveOwner(Store $store, User $excluded): bool
    {
        return $store->users()
            ->where('users.id', '!=', $excluded->id)
            ->where('users.active', true)
            ->wherePivot('role', 'owner')
            ->exists();
    }

    private function data(User $user): array
    {
        return [
            'id' => $user->id,
            'tenantId' => $user->tenant_id,
            'storeId' => $user->pivot->store_id,
            'name' => $user->name,
            'username' => $user->username,
            'email' => $user->email,
            'role' => $user->pivot->role,
            'active' => $user->active,
            'pinConfigured' => (bool) $user->pivot->pin,
            'createdAt' => $user->created_at?->toIso8601String(),
        ];
    }
}
