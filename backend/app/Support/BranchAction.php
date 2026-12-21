<?php

namespace App\Support;

use App\Models\BusinessAuditLog;
use App\Models\Store;
use App\Models\Tenant;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

final class BranchAction
{
    /** @param Closure():array{string,array} $write returns the saved document ID and audit details. */
    public static function record(Request $request, Store $store, string $action, string $targetType, Closure $write, ?string $reconciledTicket = null): BusinessAuditLog
    {
        return self::save($request, $store, $action, $targetType, $write, TicketInput::key($request), false, $reconciledTicket);
    }

    /** The collection PATCH carries individual retries of PATCH .../items/{itemId}?line=1. */
    public static function recordObservation(Request $request, Store $store, string $itemId, string $key, array $input, Closure $write): BusinessAuditLog
    {
        $action = 'stock_count.observed';
        $hash = Posting::hash($request, $action.'/'.$request->path().'/'.$itemId, [...$input, 'line' => '1']);

        return self::save($request, $store, $action, 'stock_count_item', $write, $key, false, hash: $hash);
    }

    /** Older staff clients send no key. Still serialize, check the actor again and record the change. */
    public static function manage(Request $request, Store $store, string $action, string $targetType, Closure $write): BusinessAuditLog
    {
        abort_unless($request->user()->tokenCan('users.manage'), 403);
        $key = $request->hasHeader('Idempotency-Key') ? TicketInput::key($request) : null;

        return self::save($request, $store, $action, $targetType, $write, $key, true);
    }

    public static function isReplay(Request $request, Store $store, string $key): bool
    {
        $prior = BusinessAuditLog::where('store_id', $store->id)->where('user_id', $request->user()->id)
            ->where('idempotency_key', $key)->first();
        if (! $prior?->request_hash) {
            return false;
        }
        $hash = Posting::hash($request, $prior->action.'/'.$request->path(), $request->all());

        return hash_equals($prior->request_hash, $hash)
            || hash_equals($prior->request_hash, hash_hmac('sha256', $hash, config('app.key')));
    }

    private static function save(Request $request, Store $store, string $action, string $targetType, Closure $write, ?string $key, bool $management, ?string $reconciledTicket = null, ?string $hash = null): BusinessAuditLog
    {
        $hash ??= $key !== null ? Posting::hash($request, $action.'/'.$request->path(), $request->all()) : null;
        // Staff payloads can contain short PINs. Never store their plain digest in an audit record.
        if ($management && $hash) {
            $hash = hash_hmac('sha256', $hash, config('app.key'));
        }

        return DB::transaction(function () use ($store, $request, $action, $targetType, $write, $key, $hash, $management, $reconciledTicket): BusinessAuditLog {
            if ($management) {
                Tenant::whereKey($store->tenant_id)->lockForUpdate()->firstOrFail();
            }
            Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            if ($management) {
                $owner = $store->users()->where('users.tenant_id', $store->tenant_id)
                    ->whereKey($request->user()->id)->where('users.active', true)->wherePivot('role', 'owner')
                    ->lockForUpdate()->first();
                abort_unless($owner, 403);
            }
            if ($key !== null) {
                $prior = BusinessAuditLog::where('store_id', $store->id)->where('idempotency_key', $key)->first();
                if ($prior) {
                    Posting::assertRetry($prior->request_hash, $hash);

                    return $prior;
                }
            }
            [$id, $details] = $write();

            return BusinessAuditLog::create([
                'store_id' => $store->id, 'user_id' => $request->user()->id,
                'action' => $action, 'target_type' => $targetType, 'target_id' => $id,
                'idempotency_key' => $key, 'request_hash' => $hash, 'metadata' => $details, 'reconciled_ticket' => $reconciledTicket,
            ]);
        }, 3);
    }
}
