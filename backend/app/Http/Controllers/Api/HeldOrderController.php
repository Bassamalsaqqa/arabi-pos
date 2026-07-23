<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\HeldOrder;
use App\Models\Store;
use App\Support\ApprovalService;
use App\Support\CheckoutService;
use App\Support\Money;
use App\Support\PosPayload;
use App\Support\RegisterContext;
use App\Support\StoreDefaults;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class HeldOrderController extends Controller
{
    public function index(Store $store): JsonResponse
    {
        $orders = $store->heldOrders()->with('items.modifiers')
            ->where('status', 'active')->latest()->limit(250)->get();

        return response()->json(['data' => $orders->map(PosPayload::heldOrder(...))->values()]);
    }

    public function store(
        Request $request,
        Store $store,
        CheckoutService $checkout,
        ApprovalService $approvals,
    ): JsonResponse {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        RegisterContext::requireIfConfigured($request, $store);
        $data = $request->validate([
            'items' => ['required', 'array', 'min:1', 'max:200'],
            'items.*.productId' => ['required', 'string'],
            'items.*.quantity' => ['required', 'numeric', 'gt:0'],
            'items.*.modifiers' => ['sometimes', 'array'],
            'items.*.modifiers.*.groupId' => ['required', 'string'],
            'items.*.modifiers.*.optionId' => ['required', 'string'],
            'discount' => ['sometimes', 'numeric', 'min:0'],
            'paymentMethod' => ['required', Rule::in(['cash', 'card', 'debt'])],
            'customerId' => ['nullable', 'string'],
            'note' => ['nullable', 'string', 'max:2000'],
        ]);
        $order = DB::transaction(function () use ($request, $store, $checkout, $approvals, $data): HeldOrder {
            if (($data['discount'] ?? 0) > 0) {
                $approvals->authorize($request, $store, 'pos.discount');
            }
            Store::query()->whereKey($store->id)->lockForUpdate()->firstOrFail();
            [$snapshots, $subtotalCents] = $checkout->snapshotItems($store, $data['items']);
            $discountCents = Money::cents($data['discount'] ?? 0);
            if ($discountCents < 0 || $discountCents > $subtotalCents) {
                throw ValidationException::withMessages(['discount' => ['Discount must be between zero and the subtotal.']]);
            }
            $payments = $store->settings['payments'] ?? StoreDefaults::settings($store)['payments'];
            if (! ($payments[$data['paymentMethod'].'Enabled'] ?? false)) {
                throw ValidationException::withMessages(['paymentMethod' => ['Payment method is disabled.']]);
            }
            if (($data['paymentMethod'] === 'debt') && empty($data['customerId'])) {
                throw ValidationException::withMessages(['customerId' => ['Debt payment requires a customer.']]);
            }
            if (! empty($data['customerId']) && ! $store->customers()->whereKey($data['customerId'])->exists()) {
                throw ValidationException::withMessages(['customerId' => ['Customer is invalid for this store.']]);
            }

            do {
                $label = 'H-'.Str::upper(Str::random(6));
            } while ($store->heldOrders()->where('ticket_label', $label)->exists());

            $order = $store->heldOrders()->create([
                'held_by_user_id' => $request->user()->id,
                'customer_id' => $data['customerId'] ?? null,
                'ticket_label' => $label,
                'payment_method' => $data['paymentMethod'],
                'subtotal' => Money::decimal($subtotalCents),
                'discount' => Money::decimal($discountCents),
                'total' => Money::decimal($subtotalCents - $discountCents),
                'status' => 'active',
                'note' => $data['note'] ?? null,
            ]);

            foreach ($snapshots as $snapshot) {
                $item = $order->items()->create(Arr::except($snapshot, ['product', 'modifiers']));
                foreach ($snapshot['modifiers'] as $modifier) {
                    $item->modifiers()->create($modifier);
                }
            }

            $this->audit($request, $store, 'held_order.created', $order);

            return $order->load('items.modifiers');
        }, 3);

        return response()->json(['data' => PosPayload::heldOrder($order)], 201);
    }

    public function consume(Request $request, Store $store, string $heldOrderId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        RegisterContext::requireIfConfigured($request, $store);
        $order = DB::transaction(function () use ($request, $store, $heldOrderId): HeldOrder {
            $order = $store->heldOrders()->whereKey($heldOrderId)->lockForUpdate()->firstOrFail();
            if ($order->status !== 'active') {
                throw ValidationException::withMessages(['heldOrderId' => ['This held order is no longer available.']]);
            }
            $order->update([
                'status' => 'consumed',
                'consumed_by_user_id' => $request->user()->id,
                'consumed_at' => now(),
            ]);
            $this->audit($request, $store, 'held_order.consumed', $order);

            return $order->load('items.modifiers');
        }, 3);

        return response()->json(['data' => PosPayload::heldOrder($order)]);
    }

    public function cancel(Request $request, Store $store, string $heldOrderId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        RegisterContext::requireIfConfigured($request, $store);
        $order = DB::transaction(function () use ($request, $store, $heldOrderId): HeldOrder {
            $order = $store->heldOrders()->whereKey($heldOrderId)->lockForUpdate()->firstOrFail();
            if ($order->status !== 'active') {
                throw ValidationException::withMessages(['heldOrderId' => ['This held order is no longer available.']]);
            }
            $order->update(['status' => 'cancelled', 'cancelled_at' => now()]);
            $this->audit($request, $store, 'held_order.cancelled', $order);

            return $order->load('items.modifiers');
        }, 3);

        return response()->json(['data' => PosPayload::heldOrder($order)]);
    }

    private function audit(Request $request, Store $store, string $action, HeldOrder $order): void
    {
        BusinessAuditLog::create([
            'store_id' => $store->id,
            'user_id' => $request->user()->id,
            'action' => $action,
            'target_type' => 'held_order',
            'target_id' => $order->id,
            'metadata' => ['ticketLabel' => $order->ticket_label, 'total' => $order->total],
            'ip_address' => $request->ip(),
            'user_agent' => $request->userAgent(),
        ]);
    }
}
