<?php

namespace App\Support;

use App\Models\BusinessAuditLog;
use App\Models\Store;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

/** Only this response may commit a failed checkout's decision, never the sale itself. */
final class RejectedCheckout extends JsonResponse
{
    // Orders reserve a key across the entire store, even if the operator changes.
    public static function key(string $command): string
    {
        return hash('sha256', 'rejected-sale/'.$command);
    }

    public static function resolve(Request $request, Store $store, string $key, array $input, ValidationException $error): self
    {
        $actor = $request->user();
        $fields = $error->errors();
        $register = $actor->currentAccessToken()?->register_id;
        $hash = Posting::hash($request, 'orders', $input);
        if (isset($fields['reconciled'])) {
            throw $error;
        }
        $decision = BusinessAuditLog::where('store_id', $store->id)->where('reconciled_ticket', self::key($key))->first();
        if ($decision) {
            Posting::assertRetry($decision->request_hash, $hash);
            $fields = $decision->metadata['fields'];
        } else {
            // The controller has validated the shape, and complete() rolled back to its
            // savepoint inside the subscription middleware's locked store transaction.
            // Never retire an approval, identity conflict or uncertain payment.
            foreach (array_keys($fields) as $field) {
                if (! preg_match('/^(delta|productId|items|payments|orderDiscount|customerId|heldOrderId)(\\.|$)/', $field)) {
                    throw $error;
                }
            }
            if (! $fields || ! collect($input['payments'])->contains(fn ($part) => $part['method'] === 'cash'
                || ($part['method'] === 'card' && ($part['terminalConfirmed'] ?? false)))
                || InterruptedPayment::original($store, $key)
                || $store->orders()->where('idempotency_key', $key)->lockForUpdate()->exists()) {
                throw $error;
            }
            BusinessAuditLog::create([
                'store_id' => $store->id, 'user_id' => $actor->id, 'action' => 'checkout.rejected',
                'target_type' => 'cash_session', 'target_id' => $input['cashSessionId'],
                'reconciled_ticket' => self::key($key),
                'request_hash' => $hash, 'metadata' => ['registerId' => $register, 'fields' => $fields],
            ]);
        }

        return new self(['error' => [
            'code' => 'checkout_rejected', 'message' => 'The saved sale cannot be posted.',
            'fields' => $fields + ['rejectedCheckout' => [$key, $store->id, $actor->id, $register ?? '', $input['cashSessionId']]],
        ]], 422);
    }
}
