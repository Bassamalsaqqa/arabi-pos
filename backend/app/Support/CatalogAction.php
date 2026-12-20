<?php

namespace App\Support;

use App\Models\BusinessAuditLog;
use App\Models\Store;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

final class CatalogAction
{
    /** @param Closure():array{string,array} $write returns the saved document ID and audit details. */
    public static function record(Request $request, Store $store, string $action, string $targetType, Closure $write): BusinessAuditLog
    {
        $key = TicketInput::key($request);
        $hash = Posting::hash($request, $action.'/'.$request->path(), $request->all());

        return DB::transaction(function () use ($store, $request, $action, $targetType, $write, $key, $hash): BusinessAuditLog {
            Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $prior = BusinessAuditLog::where('store_id', $store->id)->where('idempotency_key', $key)->first();
            if ($prior) {
                Posting::assertRetry($prior->request_hash, $hash);

                return $prior;
            }
            [$id, $details] = $write();

            return BusinessAuditLog::create([
                'store_id' => $store->id, 'user_id' => $request->user()->id,
                'action' => $action, 'target_type' => $targetType, 'target_id' => $id,
                'idempotency_key' => $key, 'request_hash' => $hash, 'metadata' => $details,
            ]);
        }, 3);
    }
}
