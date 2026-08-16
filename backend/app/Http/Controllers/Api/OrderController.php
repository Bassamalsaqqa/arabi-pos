<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\Store;
use App\Support\ApprovalService;
use App\Support\CheckoutService;
use App\Support\ControlledDiscounts;
use App\Support\OrderReversalService;
use App\Support\PosPayload;
use App\Support\RegisterContext;
use App\Support\StoreTime;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class OrderController extends Controller
{
    public function index(Request $request, Store $store): JsonResponse
    {
        $query = $store->orders()->with(['items.modifiers', 'payments'])->latest();
        if ($request->boolean('today')) {
            $query->whereBetween('created_at', StoreTime::todayBoundsUtc($store));
        }
        if ($search = trim((string) $request->query('search'))) {
            $query->where(fn (Builder $builder) => $builder->where('receipt_number', 'like', "%{$search}%")
                ->orWhereHas('items', fn (Builder $items) => $items->where('name', 'like', "%{$search}%")));
        }
        $limit = min(max((int) $request->query('limit', 100), 1), 250);

        return response()->json(['data' => $query->limit($limit)->get()->map(PosPayload::order(...))->values()]);
    }

    public function show(Store $store, string $orderId): JsonResponse
    {
        $order = $store->orders()->with(['items.modifiers', 'payments'])->whereKey($orderId)->firstOrFail();

        return response()->json(['data' => PosPayload::order($order)]);
    }

    public function store(
        Request $request,
        Store $store,
        CheckoutService $checkout,
        ControlledDiscounts $discounts,
        ApprovalService $approvals,
    ): JsonResponse {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        RegisterContext::requireIfConfigured($request, $store);
        $idempotencyKey = trim((string) $request->header('Idempotency-Key'));
        if ($idempotencyKey === '' || strlen($idempotencyKey) > 100) {
            throw ValidationException::withMessages(['idempotencyKey' => ['A valid Idempotency-Key header is required.']]);
        }
        $data = $request->validate([
            'cashSessionId' => ['required', 'string'], 'items' => ['required', 'array', 'min:1', 'max:200'],
            'items.*.productId' => ['required', 'string'], 'items.*.quantity' => ['required', 'numeric', 'gt:0'],
            'items.*.modifiers' => ['sometimes', 'array'], 'items.*.modifiers.*.groupId' => ['required', 'string'],
            'items.*.modifiers.*.optionId' => ['required', 'string'],
            'items.*.discount' => ['nullable', 'array'],
            'items.*.discount.type' => ['required_with:items.*.discount', Rule::in(['fixed', 'percentage'])],
            'items.*.discount.value' => ['required_with:items.*.discount', 'numeric', 'gt:0'],
            'items.*.discount.reasonCode' => ['required_with:items.*.discount', Rule::in(ControlledDiscounts::REASON_CODES)],
            'items.*.discount.reasonNote' => ['nullable', 'string', 'max:500'],
            'orderDiscount' => ['nullable', 'array'],
            'orderDiscount.type' => ['required_with:orderDiscount', Rule::in(['fixed', 'percentage'])],
            'orderDiscount.value' => ['required_with:orderDiscount', 'numeric', 'gt:0'],
            'orderDiscount.reasonCode' => ['required_with:orderDiscount', Rule::in(ControlledDiscounts::REASON_CODES)],
            'orderDiscount.reasonNote' => ['nullable', 'string', 'max:500'],
            'payments' => ['required', 'array', 'min:1', 'max:10'],
            'payments.*.method' => ['required', Rule::in(['cash', 'card', 'debt', 'store_credit'])],
            'payments.*.amount' => ['required', 'numeric', 'gt:0'], 'payments.*.tenderedAmount' => ['sometimes', 'numeric', 'min:0'],
            'payments.*.changeAmount' => ['sometimes', 'numeric', 'min:0'], 'payments.*.customerId' => ['sometimes', 'string'],
            'customerId' => ['nullable', 'string'], 'note' => ['nullable', 'string', 'max:2000'],
        ]);
        [$order, $created] = DB::transaction(function () use (
            $request,
            $store,
            $checkout,
            $discounts,
            $approvals,
            $data,
            $idempotencyKey,
        ): array {
            $discountApproved = $store->orders()->where('idempotency_key', $idempotencyKey)->exists();
            $discountApprovedByUserId = null;
            if (! $discountApproved) {
                [$snapshots, $subtotal] = $checkout->snapshotItems($store, $data['items']);
                [, , $discountAmount] = $discounts->calculate($snapshots, $data['orderDiscount'] ?? null);
                if ($discounts->requiresApproval($store, $request->user(), $subtotal, $discountAmount)) {
                    $grant = $approvals->authorize($request, $store, 'pos.discount', true);
                    $discountApprovedByUserId = $grant?->approved_by_user_id;
                    $discountApproved = true;
                }
            }

            return $checkout->complete(
                $store, $request->user(), $data, $idempotencyKey, $discountApproved,
                $discountApprovedByUserId,
            );
        }, 3);

        return response()->json(['data' => PosPayload::order($order)], $created ? 201 : 200);
    }

    public function refundedByItem(Store $store, string $orderId): JsonResponse
    {
        $order = $store->orders()->whereKey($orderId)->firstOrFail();
        $quantities = DB::table('order_items')->join('orders', 'orders.id', '=', 'order_items.order_id')
            ->where('orders.store_id', $store->id)->where('orders.refund_of_order_id', $order->id)
            ->whereNotNull('order_items.refund_of_order_item_id')
            ->groupBy('order_items.refund_of_order_item_id')
            ->selectRaw('order_items.refund_of_order_item_id, SUM(ABS(order_items.quantity)) as quantity')
            ->pluck('quantity', 'refund_of_order_item_id')->map(fn ($value) => (float) $value);

        return response()->json(['data' => $quantities]);
    }

    public function refund(
        Request $request,
        Store $store,
        OrderReversalService $reversal,
        ApprovalService $approvals,
    ): JsonResponse {
        RegisterContext::requireIfConfigured($request, $store);
        $key = $this->idempotencyKey($request);
        $data = $request->validate([
            'originalOrderId' => ['required', 'string'], 'cashSessionId' => ['required', 'string'],
            'lines' => ['required', 'array', 'min:1', 'max:200'],
            'lines.*.orderItemId' => ['required', 'string', 'distinct'],
            'lines.*.quantity' => ['required', 'numeric', 'gt:0'],
            'lines.*.disposition' => ['required', Rule::in(['restock', 'damaged', 'waste', 'no_restock'])],
            'refundMethod' => ['required', Rule::in(['cash', 'card', 'debt', 'store_credit'])],
            'customerId' => ['nullable', 'string'], 'note' => ['nullable', 'string', 'max:2000'],
            'reason' => ['nullable', 'string', 'max:500'],
            'reasonCode' => ['required', Rule::in(['changed_mind', 'wrong_item', 'damaged', 'defective', 'quality', 'other'])],
            'mode' => ['required', Rule::in(['refund', 'exchange'])],
            'exchangeOrderId' => ['required_if:mode,exchange', 'nullable', 'string'],
        ]);
        [$order, $created] = DB::transaction(function () use (
            $request,
            $store,
            $reversal,
            $approvals,
            $data,
            $key,
        ): array {
            if (! $request->user()->tokenCan('pos.refund')
                && ! $store->orders()->where('idempotency_key', $key)->exists()) {
                $approvals->authorize($request, $store, 'pos.refund');
            }

            return $reversal->refund($store, $request->user(), $data, $key, [
                'ip' => $request->ip(), 'userAgent' => $request->userAgent(),
            ]);
        }, 3);

        return response()->json(['data' => PosPayload::order($order)], $created ? 201 : 200);
    }

    public function void(
        Request $request,
        Store $store,
        string $orderId,
        OrderReversalService $reversal,
        ApprovalService $approvals,
    ): JsonResponse {
        RegisterContext::requireIfConfigured($request, $store);
        $data = $request->validate(['reason' => ['required', 'string', 'max:500']]);
        $order = DB::transaction(function () use (
            $request,
            $store,
            $orderId,
            $reversal,
            $approvals,
            $data,
        ) {
            $approvals->authorize($request, $store, 'pos.void');
            $order = $store->orders()->whereKey($orderId)->firstOrFail();

            return $reversal->void($store, $request->user(), $order, $data['reason'], [
                'ip' => $request->ip(), 'userAgent' => $request->userAgent(),
            ]);
        }, 3);

        return response()->json(['data' => PosPayload::order($order)]);
    }

    public function recordReprint(Request $request, Store $store, string $orderId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $data = $request->validate([
            'reasonCode' => ['required', Rule::in(['customer_request', 'printer_failure', 'accounting_copy', 'duplicate', 'other'])],
            'reasonNote' => ['required_if:reasonCode,other', 'string', 'max:500'],
            'copies' => ['required', 'integer', 'min:1', 'max:3'],
        ]);
        $order = $store->orders()->whereKey($orderId)->firstOrFail();
        BusinessAuditLog::create([
            'store_id' => $store->id,
            'user_id' => $request->user()->id,
            'action' => 'receipt.reprinted',
            'target_type' => 'order',
            'target_id' => $order->id,
            'metadata' => [
                'receiptNumber' => $order->receipt_number,
                'reasonCode' => $data['reasonCode'],
                'reasonNote' => $data['reasonNote'] ?? null,
                'copies' => $data['copies'],
            ],
            'ip_address' => $request->ip(),
            'user_agent' => $request->userAgent(),
        ]);

        return response()->json(['data' => ['recorded' => true]]);
    }

    private function idempotencyKey(Request $request): string
    {
        $key = trim((string) $request->header('Idempotency-Key'));
        if ($key === '' || strlen($key) > 100) {
            throw ValidationException::withMessages(['idempotencyKey' => ['A valid Idempotency-Key header is required.']]);
        }

        return $key;
    }
}
