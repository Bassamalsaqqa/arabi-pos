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
    /** @param Closure():array{target:string,action?:string,tenant?:string,before?:array,after?:array,reason?:string|null} $write */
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

            return PlatformAuditLog::create([
                'platform_admin_id' => $actor, 'action' => $change['action'] ?? $action,
                'target_type' => $type, 'target_id' => $change['target'], 'tenant_id' => $change['tenant'] ?? null,
                'before_json' => self::visible($change['before'] ?? null),
                'after_json' => self::visible($change['after'] ?? null),
                'reason' => $change['reason'] ?? null,
                'idempotency_key' => $key, 'request_hash' => $hash,
                'ip_address' => $request->ip(), 'user_agent' => $request->userAgent(),
            ]);
        }, 3);
    }

    /** The same allow-list applies to older rows that included contact or authentication fields. */
    public static function visible(?array $snapshot): ?array
    {
        if ($snapshot === null) {
            return null;
        }
        $fields = Arr::only($snapshot, [
            'name', 'nameAr', 'companyCode', 'city', 'contactChanged', 'storeId', 'ownerId', 'role', 'active', 'businessType',
            'minimumPasswordLength', 'trialDurationDays', 'status', 'billingStatus', 'billingInterval',
            'plan', 'planId', 'rate', 'trialEndsAt', 'currentPeriodStartsAt', 'currentPeriodEndsAt', 'renewsAt', 'graceEndsAt',
            'cancelledAt', 'amount', 'currency', 'invoiceNumber', 'periodStart', 'periodEnd', 'dueDate', 'paidAt',
            'paymentMethod', 'replacesInvoiceId', 'monthlyPrice', 'yearlyPrice', 'maxBranches', 'maxUsers',
            'maxProducts', 'onlineMenu', 'sortOrder', 'access', 'interval', 'eventId', 'reasonCode',
        ]);

        return array_filter($fields, fn ($value) => is_scalar($value) || $value === null);
    }
}
