<?php

namespace App\Http\Middleware;

use App\Models\BusinessAuditLog;
use App\Models\CashDrawerEvent;
use App\Models\CustomerDebtMovement;
use App\Models\InventoryTransfer;
use App\Models\Store;
use App\Models\Tenant;
use App\Support\ApprovalService;
use App\Support\BranchAction;
use App\Support\SubscriptionAccess;
use Closure;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\Response;

/** Billing restricts new trade. Role and device checks still apply to every recovery action. */
final class EnsureSubscriptionAccess
{
    private const RECOVERY = [
        'registers/select', 'staff/switch', 'cash-sessions/{sessionId}/close',
        'cash-sessions/recoveries', 'cash-sessions/recoveries/inspect',
        'orders/refunds/quote', 'orders/{orderId}/reprints',
        'customers/{customerId}/payments/{movementId}/reprints',
        'held-orders/{heldOrderId}/release', 'held-orders/{heldOrderId}/cancel',
    ];

    private const SETTLEMENT = [
        'orders', 'orders/refunds', 'orders/{orderId}/void',
        'customers/{customerId}/payments', 'customers/{customerId}/payments/{movementId}/reverse',
    ];

    public function handle(Request $request, Closure $next): Response
    {
        if ($request->isMethodSafe()) {
            return $next($request);
        }

        $store = $request->attributes->get('store');
        $path = str($request->route()->uri())->after('api/v1/')->toString();

        // Serialize changes to access with admission of a write, while allowing independent branches to trade.
        return DB::transaction(function () use ($request, $next, $store, $path) {
            $tenant = Tenant::whereKey($store->tenant_id)
                ->lock(in_array($path, ['users', 'users/{userId}', 'registers', 'registers/{registerId}'], true))
                ->firstOrFail();
            abort_if($tenant->status === 'suspended', 403);
            // Lock before the first non-locking read so a waiting till sees the winner's writes on MySQL.
            Store::whereKey($store->id)->where('tenant_id', $tenant->id)->lockForUpdate()->firstOrFail(['id']);
            $request->user()->setRelation('tenant', $tenant);
            $store->setRelation('tenant', $tenant);
            $access = SubscriptionAccess::for($tenant);
            if ($access['mode'] !== 'restricted') {
                return $this->dispatch($request, $next);
            }

            if ($this->recovery($request, $store, $path) || $this->replay($request, $store, $path)) {
                return $this->dispatch($request, $next);
            }
            if (in_array($path, self::SETTLEMENT, true) && $request->hasHeader('X-Settlement-Token')) {
                $grant = app(ApprovalService::class)->authorize($request, $store, 'pos.settlement', true);
                $request->attributes->set('settlement', $grant);
                $response = $this->dispatch($request, $next);
                $id = $response instanceof JsonResponse ? data_get($response->getData(), 'data.id') : null;
                abort_unless($id, 409);
                BusinessAuditLog::create([
                    'store_id' => $store->id, 'user_id' => $request->user()->id, 'action' => 'settlement.recorded',
                    'target_type' => str_starts_with($path, 'orders') ? 'order' : 'customer_debt_movement',
                    'target_id' => $id, 'metadata' => ['approvalId' => $grant->id, 'approvedByUserId' => $grant->approved_by_user_id,
                        'registerId' => $grant->register_id, 'operation' => $path],
                ]);

                return $response;
            }

            return new JsonResponse(['error' => [
                'code' => 'subscription_restricted', 'access' => $access,
                'message' => 'New trading is paused. Check pending receipts and close the shift.',
            ]], 409);
        }, 3);
    }

    private function dispatch(Request $request, Closure $next): Response
    {
        $response = $next($request);
        if (! $response->isSuccessful()) {
            // Laravel's router can render a lock timeout as a response before this transaction sees it.
            // Re-throw so the whole write rolls back and a retry can start from a clean snapshot.
            throw $response->exception ?? new HttpResponseException($response);
        }

        return $response;
    }

    private function recovery(Request $request, Store $store, string $path): bool
    {
        if (in_array($path, self::RECOVERY, true)) {
            return true;
        }
        if ($path === 'staff/approvals') {
            return $request->input('action') === 'pos.settlement'
                || ($request->input('action') === 'cash.adjust' && is_string($request->input('operation.path')) && str_ends_with($request->input('operation.path'), '/close'));
        }

        // Only the owner can reactivate a till, and only if the drawer cannot otherwise close.
        return $path === 'registers/{registerId}' && $request->all() === ['active' => true]
            && $store->cashSessions()->where('status', 'open')->exists()
            && ! $store->registers()->where('active', true)->exists();
    }

    /** Admit only a stored command to the controller's normal locked actor, device and payload comparison. */
    private function replay(Request $request, Store $store, string $path): bool
    {
        if ($path === 'expenses/{expenseId}' && $request->isMethod('DELETE')) {
            return $store->expenses()->onlyTrashed()->whereKey($request->route('expenseId'))->exists();
        }
        if ($path === 'orders/{orderId}/void') {
            return $store->orders()->whereKey($request->route('orderId'))->where('status', 'voided')
                ->where('voided_by_user_id', $request->user()->id)->exists();
        }
        $key = trim((string) $request->header('Idempotency-Key'));
        if ($key === '' || strlen($key) > 100) {
            return false;
        }

        return match ($path) {
            'products/import/preview', 'products/import/apply' => DB::table('catalog_import_batches')
                ->where('store_id', $store->id)->where('idempotency_key', $key)->exists(),
            'cash-sessions' => $store->cashSessions()->where('opening_key', $key)->exists(),
            'cash-sessions/{sessionId}/events' => CashDrawerEvent::where('store_id', $store->id)->where('idempotency_key', $key)->exists(),
            'orders', 'orders/refunds' => $store->orders()->where('idempotency_key', $key)->exists(),
            'held-orders' => $store->heldOrders()->where('idempotency_key', $key)->exists(),
            'held-orders/{heldOrderId}/claim' => $store->heldOrders()->whereKey($request->route('heldOrderId'))
                ->whereHas('activeClaim', fn ($query) => $query->where('key_hash', hash('sha256', $key)))->exists(),
            'expenses' => $store->expenses()->withTrashed()->where('idempotency_key', $key)->exists(),
            'customers/{customerId}/opening-balance', 'customers/{customerId}/payments',
            'customers/{customerId}/payments/{movementId}/reverse' => CustomerDebtMovement::where('store_id', $store->id)
                ->where('idempotency_key', $key)->exists(),
            'purchase-orders/{orderId}/receipts', 'purchase-orders/{orderId}/returns' => $store->purchaseOrders()
                ->whereKey($request->route('orderId'))->whereHas(str_ends_with($path, '/returns') ? 'returns' : 'receipts',
                    fn ($query) => $query->where('idempotency_key', $key))->exists(),
            'inventory-transfers/{transferId}/receipts' => InventoryTransfer::where('destination_store_id', $store->id)
                ->whereKey($request->route('transferId'))->whereHas('receipts', fn ($query) => $query->where('idempotency_key', $key))->exists(),
            'supplier-bills' => $store->supplierBills()->where('idempotency_key', $key)->exists(),
            'supplier-bills/{billId}/payments' => $store->supplierBills()->whereKey($request->route('billId'))
                ->whereHas('payments', fn ($query) => $query->where('idempotency_key', $key))->exists(),
            default => BranchAction::isReplay($request, $store, $key),
        };
    }
}
