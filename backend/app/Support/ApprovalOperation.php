<?php

namespace App\Support;

use App\Models\Store;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

final class ApprovalOperation
{
    public static function forGrant(Store $store, string $action, array $operation): string
    {
        $path = $operation['path'];
        $allowed = match ($action) {
            'pos.discount' => in_array($path, ['orders', 'held-orders'], true),
            'pos.refund' => $path === 'orders/refunds',
            'pos.void' => preg_match('#^orders/[a-z0-9]{26}/void$#iD', $path),
            'cash.adjust' => preg_match('#^cash-sessions/[a-z0-9]{26}/(events|close)$#iD', $path),
            'inventory.adjust' => preg_match('#^(products/[a-z0-9]{26}/stock-movements|stock-counts/[a-z0-9]{26}/approve)$#iD', $path),
            default => false,
        };
        if (! $allowed) {
            throw ValidationException::withMessages(['operation' => ['Choose the action to approve.']]);
        }
        $amounts = $action === 'pos.discount'
            ? [Money::cents($operation['total']), Money::cents($operation['discount'])]
            : null;

        if ($action === 'cash.adjust' && str_ends_with($path, '/close')) {
            $store = Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $session = $store->cashSessions()->whereKey(explode('/', $path)[1])
                ->where('status', 'open')->lockForUpdate()->firstOrFail();
            $amounts = DrawerSummary::approvalAmounts(DrawerSummary::reviewed($store, $session, $operation['body']['review'] ?? null));
        }

        return self::digest($path, $operation['body'], $amounts);
    }

    public static function forWrite(Request $request, ?array $amounts): string
    {
        return self::digest(str($request->path())->after('api/v1/')->toString(), $request->all(), $amounts);
    }

    private static function digest(string $path, array $body, ?array $amounts): string
    {
        // Terminal evidence is collected after approval. The allocated amount, method and customer stay bound.
        unset($body['terminalConfirmed'], $body['terminalReference']);
        if ($path === 'orders/refunds' || str_ends_with($path, '/void')) {
            // The quote ID or original order fixes every destination before terminal confirmation.
            unset($body['terminalReturns']);
        }
        if ($path === 'orders' && is_array($body['payments'] ?? null)) {
            foreach ($body['payments'] as $index => $payment) {
                if (! is_array($payment)) {
                    throw ValidationException::withMessages(['operation' => ['Check the payment details.']]);
                }
                unset($body['payments'][$index]['terminalConfirmed'], $body['payments'][$index]['terminalReference'],
                    $body['payments'][$index]['tenderedAmount'], $body['payments'][$index]['changeAmount']);
            }
        }

        return hash('sha256', json_encode([$path, self::ordered($body), $amounts], JSON_THROW_ON_ERROR));
    }

    private static function ordered(array $fields): array
    {
        if (! array_is_list($fields)) {
            ksort($fields);
        }
        foreach ($fields as $key => $value) {
            if (is_array($value)) {
                $fields[$key] = self::ordered($value);
            }
        }

        return $fields;
    }
}
