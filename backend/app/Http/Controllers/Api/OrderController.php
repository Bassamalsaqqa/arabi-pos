<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\Order;
use App\Models\Store;
use App\Support\ApprovalService;
use App\Support\CardReturns;
use App\Support\CheckoutService;
use App\Support\Money;
use App\Support\OrderReversalService;
use App\Support\PosPayload;
use App\Support\ReceiptSearch;
use App\Support\RefundQuote;
use App\Support\RegisterContext;
use App\Support\RejectedCheckout;
use App\Support\TicketInput;
use App\Support\TicketRecovery;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpFoundation\Response;

class OrderController extends Controller
{
    public function index(Request $request, Store $store): JsonResponse
    {
        $query = ReceiptSearch::query($store, $request);
        if ($request->boolean('page')) {
            return response()->json(['data' => DB::transaction(fn () => ReceiptSearch::page($query, $request))]);
        }
        $orders = $query->with(['items.modifiers', 'payments'])->latest()->orderByDesc('id')
            ->limit((int) $request->query('limit', 100))->get();

        return response()->json(['data' => $orders->map(PosPayload::order(...))->values()]);
    }

    public function csv(Request $request, Store $store): Response
    {
        return DB::transaction(fn () => ReceiptSearch::csv(ReceiptSearch::query($store, $request), $store, $request));
    }

    public function show(Request $request, Store $store, string $orderId, OrderReversalService $reversal): JsonResponse
    {
        $order = $store->orders()->with(['items.modifiers', 'payments'])->whereKey($orderId)->firstOrFail();
        if ($request->boolean('forVoid')) {
            abort_unless($request->user()->tokenCan('pos.sell'), 403);
            RegisterContext::requireIfConfigured($request, $store);
            [, , , $destinations] = $reversal->voidContext($store, $order);
        }

        $data = PosPayload::order($order);
        if (isset($destinations)) {
            $data['cardDestinations'] = $destinations;
        }

        return response()->json(['data' => $data])->header('Cache-Control', 'private, no-store');
    }

    public function checkoutResult(Request $request, Store $store, CheckoutService $checkout): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $data = $request->validate(['cashSessionId' => ['required', 'string']]);
        $key = TicketInput::key($request);
        TicketRecovery::ensureOpen($store, 'sale', $request->user()->id, $key);
        $order = $store->orders()->where('idempotency_key', $key)->whereNull('refund_of_order_id')->first();
        if ($order) {
            abort_unless($order->cash_session_id === $data['cashSessionId']
                && $order->cashier_id === $request->user()->id
                && $order->register_id === $request->user()->currentAccessToken()?->register_id, 403);
        }

        if ($request->isMethod('POST')) {
            // Verification must never post a missing sale or reprice a historical one.
            abort_unless($order, 404);
            $checkout->assertReplay($order, $store, $request->user(), $this->checkoutInput($request));

            return response()->json(['data' => ['matchedOrderId' => $order->id]])->header('Cache-Control', 'private, no-store');
        }

        return $this->checkoutResponse($request, $store, $order);
    }

    private function checkoutInput(Request $request): array
    {
        return $request->validate([
            ...TicketInput::rules($request),
            'cashSessionId' => ['required', 'string'],
            'heldOrderId' => ['nullable', 'string'],
            'heldClaimKey' => ['nullable', 'string', 'max:100'],
            'payments' => ['required', 'array', 'min:1', 'max:10'],
            'payments.*.terminalConfirmed' => ['sometimes', 'boolean'],
            'payments.*.terminalReference' => ['nullable', 'string', 'max:80'],
            'payments.*.method' => ['required', Rule::in(['cash', 'card', 'debt', 'store_credit'])],
            'payments.*.amount' => ['required', 'numeric', Money::AMOUNT, 'gt:0'], 'payments.*.tenderedAmount' => ['sometimes', 'numeric', Money::AMOUNT, 'min:0'],
            'payments.*.changeAmount' => ['sometimes', 'numeric', Money::AMOUNT, 'min:0'], 'payments.*.customerId' => ['sometimes', 'string'],
        ]);
    }

    public function store(
        Request $request,
        Store $store,
        CheckoutService $checkout,
        ApprovalService $approvals,
    ): JsonResponse {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $idempotencyKey = TicketInput::key($request);
        $recovery = $request->header('X-Checkout-Recovery');
        abort_if($recovery !== null && $recovery !== $store->id.'/'.$request->user()->id, 403);
        $data = $this->checkoutInput($request);
        try {
            [$order, $created, $stock] = $checkout->complete(
                $store, $request->user(), $data, $idempotencyKey,
                fn (int $total, int $discount) => $request->attributes->get('settlement') ?? $approvals->authorize($request, $store, 'pos.discount', true, [$total, $discount])?->approved_by_user_id,
            );
        } catch (ValidationException $error) {
            if ($recovery === null) {
                throw $error;
            }

            return RejectedCheckout::resolve($request, $store, $idempotencyKey, $data, $error);
        }

        return $this->checkoutResponse($request, $store, $order, $stock, $created ? 201 : 200);
    }

    private function checkoutResponse(Request $request, Store $store, ?Order $order, ?array $stock = null, int $status = 200): JsonResponse
    {
        $payload = ['data' => $order ? PosPayload::order($order) : null];
        if ($order && $request->header('X-Checkout-Stock') === '1') {
            // Recovery and idempotent retries need the current shelf, even after a return.
            $payload['stock'] = $stock ?? $store->products()->whereKey($order->items->pluck('product_id')->unique()->all())
                ->toBase()->get(['id', 'track_stock', 'stock_qty', 'stock_version'])->map(fn ($row) => [
                    'productId' => $row->id, 'trackStock' => (bool) $row->track_stock,
                    'stockQty' => (float) $row->stock_qty, 'stockVersion' => (int) $row->stock_version,
                ]);
        }

        return response()->json($payload, $status)->header('Cache-Control', 'private, no-store');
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

    public function quote(Request $request, Store $store, RefundQuote $quotes): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        RegisterContext::requireIfConfigured($request, $store);
        $data = $this->refundInput($request, false);
        if (! $store->cashSessions()->whereKey($data['cashSessionId'])->where('status', 'open')->exists()) {
            throw ValidationException::withMessages(['cashSessionId' => ['An open session is required.']]);
        }
        $sale = $store->orders()->with(['items', 'payments'])->whereKey($data['originalOrderId'])->firstOrFail();

        $quote = $quotes->calculate($store, $sale, $data);
        unset($quote['cardSources']);
        // Even a zero-cent allocation is a method-to-cents map on the wire.
        $quote['sources'] = (object) $quote['sources'];

        return response()->json(['data' => $quote]);
    }

    public function refundInput(Request $request, bool $commit): array
    {
        return $request->validate([
            'originalOrderId' => ['required', 'string'], 'cashSessionId' => ['required', 'string'],
            'lines' => ['required', 'array', 'min:1', 'max:200'],
            'lines.*.orderItemId' => ['required', 'string', 'distinct'],
            'lines.*.quantity' => ['required', 'numeric', Money::QUANTITY, 'gt:0'],
            'lines.*.disposition' => ['required', Rule::in(['restock', 'damaged', 'waste', 'no_restock'])],
            'quoteId' => [$commit ? 'required' : 'sometimes', 'string', 'size:64'],
            'expectedRegisterId' => ['sometimes', 'nullable', 'ulid'],
            'terminalConfirmed' => ['sometimes', 'boolean'],
            'terminalReference' => ['nullable', 'string', 'max:80'],
            ...($commit ? CardReturns::rules() : []),
            'refundMethod' => ['required', Rule::in(['original', 'cash', 'card', 'debt', 'store_credit'])],
            'customerId' => ['nullable', 'string'], 'note' => ['nullable', 'string', 'max:2000'],
            'reason' => ['nullable', 'string', 'max:500'],
            'reasonCode' => ['required', Rule::in(['changed_mind', 'wrong_item', 'damaged', 'defective', 'quality', 'other'])],
            'mode' => ['required', Rule::in(['refund', 'exchange'])],
            'exchangeOrderId' => ['required_if:mode,exchange', 'nullable', 'string'],
        ]);
    }

    public function refund(
        Request $request,
        Store $store,
        OrderReversalService $reversal,
        ApprovalService $approvals,
    ): JsonResponse {
        $key = TicketInput::key($request);
        $data = $this->refundInput($request, true);
        [$order, $created] = DB::transaction(function () use (
            $request,
            $store,
            $reversal,
            $approvals,
            $data,
            $key,
        ): array {
            $store = Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            if (! $request->attributes->has('settlement') && ! $request->user()->tokenCan('pos.refund')
                && ! $store->orders()->where('idempotency_key', $key)->exists()) {
                $approvals->authorize($request, $store, 'pos.refund');
            }

            return $reversal->refund($store, $request->user(), $data, $key, [
                'ip' => $request->ip(), 'userAgent' => $request->userAgent(),
                'settlement' => $request->attributes->has('settlement'),
                'returnedCashCents' => $request->attributes->get('returnedCashCents', 0),
            ]);
        }, 3);

        return response()->json(['data' => PosPayload::order($order)], $created ? 201 : 200);
    }

    public function voidInput(Request $request): array
    {
        return $request->validate([
            'reason' => ['required', 'string', 'max:500'],
            'expectedRegisterId' => ['sometimes', 'nullable', 'ulid'],
            'terminalConfirmed' => ['sometimes', 'boolean'],
            'terminalReference' => ['nullable', 'string', 'max:80'],
            ...CardReturns::rules(),
        ]);
    }

    public function void(
        Request $request,
        Store $store,
        string $orderId,
        OrderReversalService $reversal,
        ApprovalService $approvals,
    ): JsonResponse {
        $data = $this->voidInput($request);
        $order = DB::transaction(function () use (
            $request,
            $store,
            $orderId,
            $reversal,
            $approvals,
            $data,
        ) {
            $store = Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $order = $store->orders()->whereKey($orderId)->firstOrFail();
            if (! $request->attributes->has('settlement') && ($order->status !== 'voided' || $order->voided_by_user_id !== $request->user()->id)) {
                $approvals->authorize($request, $store, 'pos.void');
            }

            return $reversal->void($store, $request->user(), $order, $data, [
                'key' => $request->hasHeader('Idempotency-Key') || array_key_exists('expectedRegisterId', $data) ? TicketInput::key($request) : null,
                'ip' => $request->ip(), 'userAgent' => $request->userAgent(),
                'settlement' => $request->attributes->has('settlement'),
                'returnedCashCents' => $request->attributes->get('returnedCashCents', 0),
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
            'action' => 'receipt.reprint_requested',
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
}
