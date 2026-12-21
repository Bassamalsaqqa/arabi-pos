<?php

namespace App\Support;

use App\Models\ApprovalGrant;
use App\Models\Store;
use App\Models\User;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Support\Facades\Hash;

final class StaffMembership
{
    public static function ownerBranches(User $actor, Store $store): array
    {
        return $actor->stores()->where('stores.tenant_id', $store->tenant_id)
            ->wherePivot('role', 'owner')->pluck('stores.id')->all();
    }

    public static function canManageAccount(User $member, User $actor, array $owned): bool
    {
        return $member->is($actor) || $member->stores->every(fn (Store $branch) => in_array($branch->id, $owned, true));
    }

    /** The tenant lock serializes changes to accounts shared by multiple branches. */
    public static function update(Store $store, User $actor, User $member, array $data): array
    {
        $before = self::snapshot($member);
        $member->fill(collect($data)->only(['name', 'username', 'active', 'password'])->all());
        $role = $data['role'] ?? $member->pivot->role;
        $roleChanged = $role !== $member->pivot->role;
        $pinChanged = array_key_exists('pin', $data);
        $accountChanged = $member->isDirty();
        $accessChanged = $member->isDirty(['active', 'password']);
        $disabling = $member->isDirty('active') && ! $member->active;
        if ($disabling && $member->is($actor)) {
            self::conflict('cannot_deactivate_self', 'You cannot deactivate your own account.');
        }

        foreach ($member->stores as $branch) {
            $demoting = $branch->is($store) && $roleChanged && $role !== 'owner';
            if ($branch->pivot->role !== 'owner' || (! $disabling && ! $demoting)) {
                continue;
            }
            $replacement = $branch->users()->where('users.tenant_id', $store->tenant_id)
                ->where('users.id', '!=', $member->id)->where('users.active', true)
                ->wherePivot('role', 'owner')->lockForUpdate()->first(['users.id']);
            if (! $replacement) {
                self::conflict('last_owner_required', 'Each affected branch needs an active owner.');
            }
        }
        if ($accountChanged) {
            abort_unless(self::canManageAccount($member, $actor, self::ownerBranches($actor, $store)), 403);
        }
        $changed = array_keys($member->getDirty());
        if ($accountChanged) {
            $member->save();
        }
        $pivot = [];
        if ($roleChanged) {
            $pivot['role'] = $role;
            $changed[] = 'role';
        }
        if ($pinChanged) {
            $pivot['pin'] = $data['pin'] ? Hash::make($data['pin']) : null;
            $changed[] = 'pin';
        }
        if ($pivot) {
            $store->users()->updateExistingPivot($member->id, $pivot);
            $member->pivot->forceFill($pivot);
        }

        if ($accessChanged) {
            $member->tokens()->delete();
        } elseif ($roleChanged) {
            $member->tokens()->whereJsonContains('abilities', 'store:'.$store->id)->delete();
        }
        if ($accessChanged || $roleChanged || $pinChanged) {
            ApprovalGrant::whereIn('store_id', $accessChanged ? $member->stores->modelKeys() : [$store->id])
                ->where(fn ($q) => $q->where('approved_by_user_id', $member->id)->orWhere('requested_by_user_id', $member->id))
                ->whereNull('used_at')->where('expires_at', '>', now())->update(['expires_at' => now()]);
        }

        $details = ['before' => $before, 'after' => self::snapshot($member), 'changed' => $changed];
        if ($roleChanged) {
            $details['tenantId'] = $store->tenant_id;
            $details['reason'] = $data['reason'];
        }

        return $details;
    }

    public static function snapshot(User $member): array
    {
        return ['role' => $member->pivot->role, 'active' => $member->active, 'pinConfigured' => (bool) $member->pivot->pin];
    }

    private static function conflict(string $code, string $message): never
    {
        throw new HttpResponseException(response()->json(['error' => compact('code', 'message')], 409));
    }
}
