<?php

namespace App\Support;

use App\Models\BusinessAuditLog;
use App\Models\CashDrawerEvent;
use App\Models\Order;
use App\Models\Store;
use Illuminate\Contracts\Encryption\DecryptException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Validation\ValidationException;

final class TicketRecovery
{
    public static function reviewed(Request $request, Store $store, array $input, string $status, string $review): bool
    {
        try {
            $proof = json_decode(Crypt::decryptString($review), true);
        } catch (DecryptException) {
            return false;
        }
        $identity = Posting::hash($request, 'review/'.$store->id.'/'.$status, $input);

        return ($proof['until'] ?? 0) > now()->timestamp && hash_equals($identity, $proof['ticket'] ?? '');
    }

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

    /** A different marker is evidence of a competing command only for a fully matched cash void. */
    public static function competingCashVoid(Order $order, BusinessAuditLog $event, string $ticket, string $cashierId, ?string $registerId): bool
    {
        $meta = $event->metadata;
        if (! $event->reconciled_ticket || $event->reconciled_ticket === $ticket
            || $order->status !== 'voided' || $order->refund_of_order_id || $order->voided_by_user_id !== $cashierId
            || $event->user_id !== $cashierId || $event->store_id !== $order->store_id
            || $event->action !== 'order.voided' || $event->target_type !== 'order' || $event->target_id !== $order->id
            || ($meta['result'] ?? null) !== 'posted' || ($meta['subjectId'] ?? null) !== $order->id
            || ($meta['documentId'] ?? null) !== $order->id || ($meta['cashSessionId'] ?? null) !== $order->cash_session_id
            || ! array_key_exists('registerId', $meta) || $meta['registerId'] !== $registerId
            || Money::cents($meta['amount'] ?? 0) !== Money::cents($order->total)) {
            return false;
        }

        $payments = $order->loadMissing('payments')->payments;
        if ($payments->isEmpty() || $payments->contains(fn ($part) => $part->method !== 'cash' || $part->amount <= 0)
            || $payments->sum(fn ($part) => Money::cents($part->amount)) !== Money::cents($order->total)) {
            return false;
        }
        $events = CashDrawerEvent::where('store_id', $order->store_id)->where('cash_session_id', $order->cash_session_id)
            ->where('created_by_user_id', $cashierId)->where('register_id', $registerId)
            ->where('type', 'void')->where('source_type', 'payment_void')->whereIn('source_id', $payments->modelKeys())
            ->pluck('amount', 'source_id');

        return $payments->every(fn ($part) => Money::cents($events[$part->id] ?? 0) === -Money::cents($part->amount));
    }

    /** Read both decisions under the store lock, including for legacy and supervisor submissions. */
    public static function ensureSaleOpen(Store $store, string $cashier, string $command): void
    {
        $review = self::key('sale', $cashier, $command);
        $rejection = RejectedCheckout::key($command);
        $decisions = BusinessAuditLog::where('store_id', $store->id)
            ->whereIn('reconciled_ticket', [$review, $rejection])->get()->keyBy('reconciled_ticket');
        if ($decisions->get($review)?->metadata['result'] === 'unposted') {
            throw ValidationException::withMessages(['reconciled' => ['A supervisor already settled this ticket.']]);
        }
        if ($decisions->has($rejection)) {
            throw ValidationException::withMessages(['idempotencyKey' => ['This checkout was rejected.']]);
        }
    }

    public static function ensureOpen(Store $store, string $kind, string $cashier, string $command): void
    {
        if (self::resolution($store, $kind, $cashier, $command)?->metadata['result'] === 'unposted') {
            throw ValidationException::withMessages(['reconciled' => ['A supervisor already settled this ticket.']]);
        }
    }
}
