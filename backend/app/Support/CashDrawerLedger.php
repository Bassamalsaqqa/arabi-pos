<?php

namespace App\Support;

use App\Models\CashDrawerEvent;
use App\Models\CashSession;
use App\Models\Store;
use App\Models\User;
use Illuminate\Validation\ValidationException;

class CashDrawerLedger
{
    public function active(Store $store, User $user, ?string $sessionId): CashSession
    {
        RegisterContext::forUser($user, $store, true);
        $session = $store->cashSessions()->whereKey($sessionId ?? '')->where('status', 'open')->lockForUpdate()->first();
        if (! $session) {
            throw ValidationException::withMessages(['cashSessionId' => ['Select the open drawer for this cash payment.']]);
        }

        return $session;
    }

    public function record(
        CashSession $session,
        string $type,
        float $amount,
        string $sourceType,
        string $sourceId,
        ?User $user = null,
        ?string $reasonCode = null,
        ?string $reasonNote = null,
        ?string $idempotencyKey = null,
        ?string $approvedByUserId = null,
        ?string $registerId = null,
        ?string $requestHash = null,
        ?string $currency = null,
    ): CashDrawerEvent {
        return CashDrawerEvent::query()->firstOrCreate(
            [
                'cash_session_id' => $session->id,
                'source_type' => $sourceType,
                'source_id' => $sourceId,
            ],
            [
                'store_id' => $session->store_id, 'currency' => $currency,
                'register_id' => $registerId,
                'created_by_user_id' => $user?->id,
                'approved_by_user_id' => $approvedByUserId,
                'type' => $type,
                'amount' => round($amount, 2),
                'reason_code' => $reasonCode,
                'reason_note' => $reasonNote,
                'idempotency_key' => $idempotencyKey,
                'request_hash' => $requestHash,
            ],
        );
    }
}
