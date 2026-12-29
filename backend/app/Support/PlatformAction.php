<?php

namespace App\Support;

use App\Models\PlatformAdmin;
use App\Models\PlatformAuditLog;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;

/** Each successful platform write and its retry identity share a transaction. */
final class PlatformAction
{
    /** @param Closure():array{target:string,action?:string,tenant?:string,before?:array,after?:array,reason?:string|null,related?:array} $write */
    public static function record(Request $request, string $action, string $type, Closure $write, bool $requireKey = false): PlatformAuditLog
    {
        $key = $requireKey || $request->hasHeader('Idempotency-Key') ? hash('sha256', TicketInput::key($request)) : null;
        $actor = $request->user()->id;
        // Onboarding and reset payloads can contain credentials. Persist only a keyed comparison.
        $hash = $key !== null ? hash_hmac('sha256',
            Posting::hash($request, $action.'/'.$request->path(), $request->all()), config('app.key')) : null;

        return DB::transaction(function () use ($request, $actor, $key, $hash, $action, $type, $write): PlatformAuditLog {
            $admin = PlatformAdmin::whereKey($actor)->lockForUpdate()->firstOrFail();
            abort_unless($admin->active, 403);
            if ($key !== null) {
                $previous = PlatformAuditLog::where('platform_admin_id', $actor)->where('idempotency_key', $key)->lockForUpdate()->first();
                if ($previous) {
                    Posting::assertRetry($previous->request_hash, $hash);

                    return $previous;
                }
            }

            $change = $write();

            // Only the primary action owns the request key. A retry replays both
            // effects without appending a second history entry for either.
            if (isset($change['related'])) {
                self::append($request, $type, $change['related']);
            }

            return self::append($request, $type, $change + ['action' => $action], $key, $hash);
        }, 3);
    }

    private static function append(Request $request, string $type, array $change, ?string $key = null, ?string $hash = null): PlatformAuditLog
    {
        return PlatformAuditLog::create([
            'platform_admin_id' => $request->user()->id, 'action' => $change['action'],
            'target_type' => $type, 'target_id' => $change['target'], 'tenant_id' => $change['tenant'] ?? null,
            'before_json' => self::visible($change['before'] ?? null),
            'after_json' => self::visible($change['after'] ?? null),
            'reason' => $change['reason'] ?? null,
            'idempotency_key' => $key, 'request_hash' => $hash,
            'ip_address' => $request->ip(), 'user_agent' => $request->userAgent(),
        ]);
    }

    /** The same allow-list applies to older rows that included contact or authentication fields. */
    public static function visible(?array $snapshot): ?array
    {
        if ($snapshot === null) {
            return null;
        }
        $fields = Arr::only($snapshot, [
            'name', 'nameAr', 'companyCode', 'city', 'contactChanged', 'storeId', 'ownerId', 'role', 'active', 'businessType',
            'isPractice', 'practiceSourceId', 'practiceReviewed', 'preset', 'planRevision', 'expectedTrialDurationDays',
            'minimumPasswordLength', 'trialDurationDays', 'status', 'billingStatus', 'billingInterval',
            'plan', 'planId', 'rate', 'anchorDate', 'trialEndsAt', 'currentPeriodStartsAt', 'currentPeriodEndsAt', 'renewsAt', 'graceEndsAt',
            'cancelledAt', 'amount', 'currency', 'invoiceNumber', 'periodStart', 'periodEnd', 'dueDate', 'paidAt',
            'paymentMethod', 'replacesInvoiceId', 'replacementNumber', 'originalNumber', 'monthlyPrice', 'yearlyPrice', 'maxBranches', 'maxUsers',
            'maxProducts', 'onlineMenu', 'sortOrder', 'access', 'interval', 'eventId', 'reasonCode',
        ]);

        return array_filter($fields, fn ($value) => is_scalar($value) || $value === null);
    }
}
