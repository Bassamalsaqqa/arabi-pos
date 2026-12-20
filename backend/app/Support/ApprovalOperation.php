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
        if ($action === 'pos.settlement') {
            $body = $operation['body'];
            $paid = $path === 'orders' && is_array($body['payments'] ?? null)
                && collect($body['payments'])->contains(fn ($part) => is_array($part)
                    && (($part['method'] ?? null) === 'cash' || (($part['method'] ?? null) === 'card' && ($part['terminalConfirmed'] ?? false) === true)));
            $terminal = ($body['terminalConfirmed'] ?? false) === true
                && preg_match('#^(orders/(refunds|[a-z0-9]{26}/void)|customers/[a-z0-9]{26}/payments(/[a-z0-9]{26}/reverse)?)$#iD', $path);
            if (! $paid && ! $terminal) {
                throw ValidationException::withMessages(['operation' => ['Only a verified tender can be settled.']]);
            }

            return self::settlement($path, $body, $operation['idempotencyKey']);
        }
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
            $amounts = DrawerSummary::approvalAmounts(DrawerSummary::for($store, $session, closing: true));
        }

        return self::digest($path, $operation['body'], $amounts);
    }

    public static function forWrite(Request $request, ?array $amounts, string $action): string
    {
        $path = str($request->path())->after('api/v1/')->toString();

        return $action === 'pos.settlement'
            ? self::settlement($path, $request->all(), TicketInput::key($request))
            : self::digest($path, $request->all(), $amounts);
    }

    // Unlike a pre-payment approval, terminal evidence, cash tender and the retry key are now final.
    private static function settlement(string $path, array $body, string $key): string
    {
        return hash('sha256', json_encode([$path, self::ordered($body), $key], JSON_THROW_ON_ERROR));
    }

    private static function digest(string $path, array $body, ?array $amounts): string
    {
        // Terminal evidence is collected after approval. The allocated amount, method and customer stay bound.
        unset($body['terminalConfirmed'], $body['terminalReference']);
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
