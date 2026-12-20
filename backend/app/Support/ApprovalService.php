<?php

namespace App\Support;

use App\Models\ApprovalGrant;
use App\Models\BusinessAuditLog;
use App\Models\Store;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class ApprovalService
{
    public const ACTION_ABILITIES = [
        'pos.discount' => 'pos.discount',
        'pos.refund' => 'pos.refund',
        'pos.void' => 'pos.void',
        'pos.settlement' => 'pos.void',
        'inventory.adjust' => 'inventory.adjust',
        'cash.adjust' => 'expenses.write',
    ];

    public function authorize(Request $request, Store $store, string $action, bool $force = false, ?array $amounts = null): ?ApprovalGrant
    {
        $ability = self::ACTION_ABILITIES[$action] ?? null;
        abort_unless($ability, 500);
        if (! $force && $request->user()->tokenCan($ability)) {
            return null;
        }

        // The supervisor already approved this entire saved command, including its tender.
        $settlement = $request->attributes->get('settlement');
        if ($settlement instanceof ApprovalGrant && in_array($action, ['pos.discount', 'pos.refund', 'pos.void'], true)) {
            return $settlement;
        }
        $plainToken = trim((string) $request->header($action === 'pos.settlement' ? 'X-Settlement-Token' : 'X-Approval-Token'));
        if ($plainToken === '') {
            throw ValidationException::withMessages([
                'approval' => ['Manager approval is required for this action.'],
            ]);
        }

        return DB::transaction(function () use ($request, $store, $action, $plainToken, $amounts): ApprovalGrant {
            $grant = ApprovalGrant::query()
                ->where('store_id', $store->id)
                ->where('token_hash', hash('sha256', $plainToken))
                ->lockForUpdate()
                ->first();
            if (! $grant || $grant->action !== $action || $grant->used_at || $grant->expires_at->isPast()) {
                throw ValidationException::withMessages([
                    'approval' => ['Manager approval is invalid, expired, or already used.'],
                ]);
            }

            $registerId = $request->user()->currentAccessToken()?->register_id;
            if ($grant->requested_by_user_id !== $request->user()->id
                || $grant->register_id !== $registerId) {
                throw ValidationException::withMessages([
                    'approval' => ['Manager approval does not belong to this user and register.'],
                ]);
            }

            if (! $grant->operation_hash || ! hash_equals($grant->operation_hash, ApprovalOperation::forWrite($request, $amounts, $action))) {
                throw ValidationException::withMessages(['approval' => ['The transaction changed. Request a new approval.']]);
            }

            $manager = $store->users()->whereKey($grant->approved_by_user_id)
                ->where('users.tenant_id', $store->tenant_id)->where('users.active', true)
                ->whereNotNull('store_user.pin')->lockForUpdate()->first();
            if (! $manager || ! in_array(self::ACTION_ABILITIES[$action], RoleAbilities::for($manager->pivot->role), true)) {
                throw ValidationException::withMessages(['approval' => ['Manager authorization has changed.']]);
            }

            $grant->update(['used_at' => now()]);
            BusinessAuditLog::create([
                'store_id' => $store->id, 'user_id' => $request->user()->id,
                'action' => 'approval.used', 'target_type' => 'approval_grant',
                'target_id' => $grant->id,
                'metadata' => [
                    'approvedByUserId' => $grant->approved_by_user_id,
                    'approvedAction' => $grant->action,
                    'registerId' => $grant->register_id,
                ],
                'ip_address' => $request->ip(), 'user_agent' => $request->userAgent(),
            ]);

            return $grant;
        }, 3);
    }
}
