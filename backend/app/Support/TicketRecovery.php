<?php

namespace App\Support;

use App\Models\BusinessAuditLog;
use App\Models\Store;
use Illuminate\Validation\ValidationException;

final class TicketRecovery
{
    // Moving a device to another register or shift cannot revive an already resolved command.
    public static function key(string $kind, string $cashier, string $command): string
    {
        return hash('sha256', json_encode([$kind, strtolower($cashier), $command], JSON_THROW_ON_ERROR));
    }

    public static function resolution(Store $store, string $kind, string $cashier, string $command): ?BusinessAuditLog
    {
        return BusinessAuditLog::where('store_id', $store->id)
            ->where('reconciled_ticket', self::key($kind, $cashier, $command))->first();
    }

    public static function ensureOpen(Store $store, string $kind, string $cashier, string $command): void
    {
        if (self::resolution($store, $kind, $cashier, $command)?->metadata['result'] === 'unposted') {
            throw ValidationException::withMessages(['reconciled' => ['A supervisor already settled this ticket.']]);
        }
    }
}
