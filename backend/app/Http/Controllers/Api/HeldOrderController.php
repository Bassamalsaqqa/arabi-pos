<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\HeldOrder;
use App\Models\Store;
use App\Support\ApprovalService;
use App\Support\CheckoutService;
use App\Support\ControlledDiscounts;
use App\Support\Money;
use App\Support\PosPayload;
use App\Support\RegisterContext;
use App\Support\StoreDefaults;
use App\Support\TicketInput;
use App\Support\TicketRecovery;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class HeldOrderController extends Controller
{
    public function index(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        if ($request->boolean('count')) {
            return response()->json(['data' => $store->heldOrders()->where('status', 'active')->count()]);
        }

        $query = $store->heldOrders()->with(['items.modifiers', 'activeClaim'])
            ->where('status', 'active')->orderByDesc('id');
        if ($request->boolean('page')) {
            $request->validate(['cursor' => ['nullable', 'ulid']]);
            if ($request->filled('cursor')) {
                $query->where('id', '<', $request->input('cursor'));
            }
            $batch = $query->limit(26)->get();
            $page = $batch->take(25);

            return response()->json(['data' => ['rows' => $page->map(PosPayload::heldOrder(...))->values(),
                'nextCursor' => $batch->count() > 25 ? $page->last()->id : null]]);
        }
        $orders = $query->limit(250)->get();

        return response()->json(['data' => $orders->map(PosPayload::heldOrder(...))->values()]);
    }

    public function store(
        Request $request,
        Store $store,
        CheckoutService $checkout,
        ControlledDiscounts $discounts,
        ApprovalService $approvals,
    ): JsonResponse {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        // An unkeyed request cannot be a retry. Keep the register prompt for older tills.
        if (! $request->hasHeader('Idempotency-Key')) {
            RegisterContext::requireIfConfigured($request, $store);
        }
        $key = TicketInput::key($request);
        $data = $request->validate([
            ...TicketInput::rules($request),
            'paymentMethod' => ['required', Rule::in(['cash', 'card', 'debt', 'store_credit'])],
        ]);
        $hash = hash('sha256', json_encode($data, JSON_THROW_ON_ERROR));
        [$order, $created] = DB::transaction(function () use ($request, $store, $checkout, $discounts, $approvals, $data, $key, $hash): array {
            $store = Store::query()->whereKey($store->id)->lockForUpdate()->firstOrFail();
            TicketRecovery::ensureOpen($store, 'hold', $request->user()->id, $key);
            // Resolve a committed hold even if the first register was configured after the lost response.
            if ($existing = $store->heldOrders()->where('idempotency_key', $key)->lockForUpdate()->first()) {
                $originalRegister = array_key_exists('expectedRegisterId', $data)
                    ? $data['expectedRegisterId'] : $request->user()->currentAccessToken()?->register_id;
                if ($existing->held_by_user_id !== $request->user()->id || $existing->register_id !== $originalRegister
                    || ! hash_equals($existing->request_hash, $hash)) {
                    throw ValidationException::withMessages(['idempotencyKey' => ['This key already belongs to another ticket.']]);
                }

                return [$existing->load('items.modifiers'), false];
            }
            $register = RegisterContext::forTicket($request->user(), $store, $data)?->id;
            [$snapshots, $subtotalCents] = $checkout->snapshotItems($store, $data['items']);
            [$snapshots, $subtotalCents, $discountCents, $totalCents] = $discounts->calculate(
                $snapshots,
                $data['orderDiscount'] ?? null,
            );
            $discountApprovedByUserId = null;
            if ($discounts->requiresApproval($store, $request->user(), $subtotalCents, $discountCents)) {
                $grant = $approvals->authorize($request, $store, 'pos.discount', true, [$totalCents, $discountCents]);
                $discountApprovedByUserId = $grant?->approved_by_user_id;
            }
            $payments = $store->settings['payments'] ?? StoreDefaults::settings($store)['payments'];
            $enabled = $data['paymentMethod'] === 'store_credit' ? 'storeCreditEnabled' : $data['paymentMethod'].'Enabled';
            if (! ($payments[$enabled] ?? false)) {
                throw ValidationException::withMessages(['paymentMethod' => ['Payment method is disabled.']]);
            }
            if (in_array($data['paymentMethod'], ['debt', 'store_credit'], true) && empty($data['customerId'])) {
                throw ValidationException::withMessages(['customerId' => ['Debt payment requires a customer.']]);
            }
            if (! empty($data['customerId']) && ! $store->customers()->whereKey($data['customerId'])->where('active', true)->exists()) {
                throw ValidationException::withMessages(['customerId' => ['Customer is invalid for this store.']]);
            }

            do {
                $label = 'H-'.Str::upper(Str::random(6));
            } while ($store->heldOrders()->where('ticket_label', $label)->exists());

            $order = $store->heldOrders()->create([
                'idempotency_key' => $key, 'request_hash' => $hash, 'register_id' => $register,
                'held_by_user_id' => $request->user()->id,
                'customer_id' => $data['customerId'] ?? null,
                'ticket_label' => $label,
                'payment_method' => $data['paymentMethod'],
                'subtotal' => Money::decimal($subtotalCents),
                'discount' => Money::decimal($discountCents),
                'discount_type' => $data['orderDiscount']['type'] ?? null,
                'discount_value' => $data['orderDiscount']['value'] ?? null,
                'discount_reason_code' => $data['orderDiscount']['reasonCode'] ?? null,
                'discount_reason_note' => $data['orderDiscount']['reasonNote'] ?? null,
                'discount_approved_by_user_id' => $discountApprovedByUserId,
                'total' => Money::decimal($totalCents),
                'status' => 'active',
                'note' => $data['note'] ?? null,
            ]);

            foreach ($snapshots as $index => $snapshot) {
                $snapshot['scanned_codes'] = $data['items'][$index]['scannedCodes'] ?? null;
                $snapshot['chosen_codes'] = $data['items'][$index]['chosenCodes'] ?? null;
                $item = $order->items()->create(Arr::except($snapshot, ['product', 'modifiers']));
                foreach ($snapshot['modifiers'] as $modifier) {
                    $item->modifiers()->create($modifier);
                }
            }

            $this->audit($request, $store, 'held_order.created', $order);

            return [$order->load('items.modifiers'), true];
        }, 3);

        return response()->json(['data' => PosPayload::heldOrder($order)], $created ? 201 : 200);
    }

    public function show(Request $request, Store $store, string $heldOrderId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $order = $store->heldOrders()->whereKey($heldOrderId)->where('status', 'active')->with('items.modifiers')->firstOrFail();

        return response()->json(['data' => PosPayload::heldOrder($order)]);
    }

    public function cancel(Request $request, Store $store, string $heldOrderId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        RegisterContext::requireIfConfigured($request, $store);
        $order = DB::transaction(function () use ($request, $store, $heldOrderId): HeldOrder {
            $order = $store->heldOrders()->whereKey($heldOrderId)->lockForUpdate()->firstOrFail();
            if ($order->status !== 'active' || $order->activeClaim()->exists()) {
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
