<?php

namespace App\Support;

use App\Models\BusinessAuditLog;
use App\Models\Store;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

/** First observation fixes the command. The owner independently verifies receipt of funds. */
final class InterruptedPayment
{
    public const OPERATION = [
        'operation' => ['required', 'array:path,body,idempotencyKey'],
        'operation.path' => ['required', 'string', 'max:120'],
        'operation.body' => ['required', 'array', 'max:40'],
        'operation.idempotencyKey' => ['required', 'string', 'max:100'],
    ];

    private static function path(Request $request, string $route): ?string
    {
        if (! in_array($route, ['orders', 'customers/{customerId}/payments'], true)
            || ! $request->isMethod('POST') || ! $request->user()->tokenCan('pos.sell')) {
            return null;
        }

        return $route === 'orders' ? 'orders' : 'customers/'.$request->route('customerId').'/payments';
    }

    /** Compare the same unfiltered command captured at cutoff, before either controller validates it. */
    public static function checkRetry(Request $request, Store $store, string $route): void
    {
        $path = self::path($request, $route);
        if ($path === null) {
            return;
        }
        $original = self::original($store, TicketInput::key($request));
        if ($original) {
            Posting::assertRetry($original->request_hash, Posting::hash($request, 'settlement/'.$path, $request->all()));
        }
    }

    public static function remember(Request $request, Store $store, string $route): void
    {
        $path = self::path($request, $route);
        if ($path === null || $store->pivot->role !== 'cashier') {
            return;
        }
        $key = trim((string) $request->header('Idempotency-Key'));
        $body = $request->all();
        $session = $body['cashSessionId'] ?? null;
        $parts = $route === 'orders' ? ($body['payments'] ?? []) : [$body];
        if ($key === '' || strlen($key) > 100 || ! is_string($session) || ! is_array($parts)
            || ! collect($parts)->contains(fn ($part) => is_array($part) && in_array($part['method'] ?? null, ['cash', 'card'], true))
            || ! $store->cashSessions()->whereKey($session)->where('status', 'open')->exists()
            || ! self::needsOwner($store)) {
            return;
        }

        // Keep only the first fingerprint, even when the refused request itself is retried.
        self::freeze($request, $store, $key, $path, $body, $session);
    }

    public static function freeze(Request $request, Store $store, string $key, string $path, array $body, string $session): void
    {
        BusinessAuditLog::firstOrCreate([
            'store_id' => $store->id, 'idempotency_key' => self::key($key),
        ], [
            'action' => 'payment.interrupted', 'target_type' => 'cash_session', 'target_id' => $session,
            'user_id' => $request->user()->id, 'request_hash' => Posting::hash($request, 'settlement/'.$path, $body),
        ]);
    }

    public static function needsOwner(Store $store): bool
    {
        $members = $store->users()->where('users.tenant_id', $store->tenant_id)->where('users.active', true);

        return (clone $members)->wherePivot('role', 'owner')->whereNull('store_user.pin')->exists()
            && ! $members->wherePivotIn('role', ['manager', 'owner'])->whereNotNull('store_user.pin')->exists();
    }

    public static function original(Store $store, string $key): ?BusinessAuditLog
    {
        return BusinessAuditLog::where('store_id', $store->id)
            ->where('action', 'payment.interrupted')->where('idempotency_key', self::key($key))
            ->lockForUpdate()->first();
    }

    public static function match(Request $request, Store $store, array $operation): BusinessAuditLog
    {
        $original = self::original($store, $operation['idempotencyKey']);
        if (! $original || $original->user_id !== $request->user()->id) {
            throw ValidationException::withMessages(['operation' => ['Check the original interrupted payment.']]);
        }
        Posting::assertRetry($original->request_hash, Posting::hash($request, 'settlement/'.$operation['path'], $operation['body']));

        return $original;
    }

    private static function key(string $key): string
    {
        return hash('sha256', 'interrupted/'.$key);
    }
}
