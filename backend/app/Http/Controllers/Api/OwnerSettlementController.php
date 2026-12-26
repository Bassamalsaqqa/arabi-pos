<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\CustomerDebtMovement;
use App\Models\Store;
use App\Models\User;
use App\Support\CheckoutService;
use App\Support\ControlledDiscounts;
use App\Support\InterruptedPayment;
use App\Support\Money;
use App\Support\OwnerSettlement;
use App\Support\PosPayload;
use App\Support\Posting;
use App\Support\RegisterContext;
use App\Support\SubscriptionAccess;
use App\Support\TicketInput;
use App\Support\TicketRecovery;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\ValidationException;

final class OwnerSettlementController extends Controller
{
    public function review(Request $request, Store $store): JsonResponse
    {
        $actor = $request->user();
        $cashier = OwnerSettlement::member($store, $actor->id, $actor->currentAccessToken()->id, 'cashier');
        abort_unless($cashier && SubscriptionAccess::for($store->tenant)['mode'] === 'restricted', 403);
        $operation = $request->validate(InterruptedPayment::OPERATION)['operation'];
        $sale = $operation['path'] === 'orders';
        $body = $operation['body'];
        $key = $operation['idempotencyKey'];
        $session = $body['cashSessionId'] ?? null;
        if (! InterruptedPayment::needsOwner($store) || ! is_string($session)
            || ! $store->cashSessions()->whereKey($session)->where('status', 'open')->exists()
            || TicketRecovery::resolution($store, $sale ? 'sale' : 'collection', $actor->id, $key)
            || ($sale && $store->orders()->where('idempotency_key', $key)->exists())
            || (! $sale && CustomerDebtMovement::where('store_id', $store->id)->where('idempotency_key', $key)->exists())
            || (! $sale && ! preg_match('#^customers/([a-z0-9]{26})/payments$#iD', $operation['path'], $ids))) {
            OwnerSettlement::reject();
        }
        $register = RegisterContext::forTicket($actor, $store, $body);
        $customerId = $sale ? ($body['customerId'] ?? null) : $ids[1];
        $customer = $customerId && is_string($customerId)
            ? $store->customers()->whereKey($customerId)->where('active', true)->first() : null;
        if ($customerId !== null && ! $customer) {
            OwnerSettlement::reject();
        }
        $payments = Validator::make(['payments' => $sale ? ($body['payments'] ?? null) : [$body]], [
            'payments' => ['required', 'array', 'list', 'min:1', 'max:10'],
            'payments.*.method' => ['required', 'string', $sale ? 'in:cash,card,debt,store_credit' : 'in:cash'],
            'payments.*.amount' => ['required', 'numeric', Money::AMOUNT, 'gt:0'],
            'payments.*.terminalReference' => ['nullable', 'string', $sale ? 'max:80' : 'max:100'],
            'payments.*.terminalConfirmed' => ['accepted_if:payments.*.method,card'],
            'payments.*.tenderedAmount' => ['sometimes', 'numeric', Money::AMOUNT],
            'payments.*.changeAmount' => ['sometimes', 'numeric', Money::AMOUNT],
            ...($sale ? ['payments.*.customerId' => ['sometimes', 'string']] : []),
        ])->validate()['payments'];

        $summary = $sale ? $this->saleSummary($store, $cashier, $body, $payments) : [
            'items' => [], 'payments' => [Arr::only($payments[0], ['method', 'amount', 'terminalReference', 'tenderedAmount', 'changeAmount'])],
        ];
        // A locally accepted sale can reach the paused screen before its first POST. Freeze exactly
        // the browser's saved command on first presentation, never overwrite a prior rejection.
        if ($sale && array_key_exists('expectedRegisterId', $body) && preg_match('/^[a-z0-9-]+\.[a-z0-9-]+$/iD', $key)) {
            InterruptedPayment::freeze($request, $store, $key, 'orders', $body, $session);
        }
        if (! $sale && $request->has('inspection')) {
            // A submitted drawer record can outlive its first network request. Only the cashier
            // who inspected this exact unposted ticket can present it for independent verification.
            $input = $request->validate([
                'inspection' => ['required', 'string', 'max:1024'],
                'operation.body' => ['array:method,amount,cashSessionId,expectedRegisterId,note'],
                'operation.body.expectedRegisterId' => ['present', 'nullable', 'ulid'],
                'operation.body.note' => ['sometimes', 'string', 'max:500'],
            ]);
            $ticket = ['kind' => 'collection', 'key' => $key, 'cashierId' => $cashier->id, 'registerId' => $register?->id,
                'cashSessionId' => $session, 'subjectId' => $customer->id, 'session' => $cashier->currentAccessToken()->id,
                'cashHash' => Posting::hash($request, 'settlement/'.$operation['path'], $body)];
            if (! TicketRecovery::reviewed($request, $store, $ticket, 'unposted', $input['inspection'])
                || Money::cents($body['amount']) > Money::cents($customer->total_debt)
                || ! data_get($store->settings, 'payments.cashEnabled', true)) {
                OwnerSettlement::reject();
            }
            InterruptedPayment::freeze($request, $store, $key, $operation['path'], $body, $session);
        }
        $original = InterruptedPayment::match($request, $store, $operation);

        return $this->reply(OwnerSettlement::start($request, $store, $original, [
            'cashier' => $cashier->name, 'register' => $register?->name, 'customer' => $customer?->name,
            'kind' => $sale ? 'sale' : 'collection',
            ...($sale && $customer ? ['customerLabel' => PosPayload::customerLabel($customer)] : []),
            ...$summary,
        ]));
    }

    private function saleSummary(Store $store, User $cashier, array $body, array $payments): array
    {
        // TicketInput inspects the nested checkout body to choose its wildcard rules.
        $rules = TicketInput::rules(Request::create('/api/v1/orders', 'POST', $body));
        $rules['items.*.productId'][] = 'ulid';
        $ticket = Validator::make($body, $rules)->validate();
        [$snapshots] = app(CheckoutService::class)->snapshotItems($store, $ticket['items']);
        $discounts = app(ControlledDiscounts::class);
        $orderDiscount = $ticket['orderDiscount'] ?? null;
        [$lines, $subtotal, $discount, $total] = $discounts->calculate($snapshots, $orderDiscount);

        // Only project receipt fields. The checkout snapshots also contain product models and costs.
        $items = [];
        $orderAmount = 0;
        foreach ($lines as $index => $line) {
            $orderAmount += Money::cents($line['order_discount_share']);
            $items[] = [
                'name' => $line['name'], 'nameAr' => $line['name_ar'] ?? '',
                'sku' => $line['sku_snapshot'] ?? '', 'barcode' => $line['barcode_snapshot'] ?? '',
                'unit' => $line['unit'], 'quantity' => $line['quantity'], 'unitPrice' => $line['unit_price'],
                'modifiers' => array_map(fn (array $option) => [
                    'name' => $option['name'], 'nameAr' => $option['name_ar'] ?? '', 'priceDelta' => $option['price_delta'],
                ], $line['modifiers']),
                'lineTotal' => $line['line_total'],
                'discount' => $this->discount($ticket['items'][$index]['discount'] ?? null, $line['line_discount']),
                'orderDiscountShare' => $line['order_discount_share'],
                'netTotal' => Money::decimal(Money::cents($line['line_total']) - Money::cents($line['discount_share'])),
            ];
        }

        return [
            'items' => $items, 'payments' => $this->salePayments($payments, $total, $ticket['customerId'] ?? null),
            'subtotal' => Money::decimal($subtotal), 'discount' => Money::decimal($discount), 'total' => Money::decimal($total),
            'orderDiscount' => $this->discount($orderDiscount, Money::decimal($orderAmount)),
            'discountApprovalRequired' => $discounts->requiresApproval($store, $cashier, $subtotal, $discount),
        ];
    }

    private function discount(?array $input, float $amount): ?array
    {
        return $input ? [
            'type' => $input['type'], 'value' => (float) $input['value'], 'amount' => $amount,
            'reasonCode' => $input['reasonCode'], 'reasonNote' => $input['reasonNote'] ?? null,
        ] : null;
    }

    private function salePayments(array $payments, int $total, ?string $customerId): array
    {
        $parts = [];
        $applied = 0;
        $received = false;
        foreach ($payments as $part) {
            $method = $part['method'];
            $amount = Money::cents($part['amount']);
            $applied += $amount;
            $summary = ['method' => $method, 'amount' => Money::decimal($amount)];
            if ((isset($part['customerId']) && $part['customerId'] !== $customerId)
                || ($method !== 'cash' && (isset($part['tenderedAmount']) || isset($part['changeAmount'])))) {
                OwnerSettlement::reject();
            }
            if ($method === 'cash') {
                $tendered = Money::cents($part['tenderedAmount'] ?? 0);
                $change = Money::cents($part['changeAmount'] ?? 0);
                if ($tendered - $change !== $amount) {
                    OwnerSettlement::reject();
                }
                $summary += ['tenderedAmount' => Money::decimal($tendered), 'changeAmount' => Money::decimal($change)];
                $received = true;
            } elseif ($method === 'card') {
                if (($part['terminalConfirmed'] ?? false) !== true) {
                    OwnerSettlement::reject();
                }
                $summary += Arr::only($part, ['terminalReference']);
                $received = true;
            } elseif (! $customerId) {
                OwnerSettlement::reject();
            }
            $parts[] = $summary;
        }
        // Account allocations alone never establish receipt of money, including on first local presentation.
        if (! $received || $applied !== $total) {
            OwnerSettlement::reject();
        }

        return $parts;
    }

    /** After renewal, find an existing decision only. Never freeze or start a new sale here. */
    public function resume(Request $request, Store $store): JsonResponse
    {
        $actor = $request->user();
        abort_unless(OwnerSettlement::member($store, $actor->id, $actor->currentAccessToken()->id, 'cashier'), 403);
        $operation = $request->validate(['operation.path' => ['required', 'in:orders']] + InterruptedPayment::OPERATION)['operation'];
        $original = InterruptedPayment::original($store, $operation['idempotencyKey']);
        if (! $original || $original->user_id !== $actor->id) {
            return $this->reply(['state' => 'none']);
        }
        InterruptedPayment::match($request, $store, $operation);

        return $this->reply(OwnerSettlement::resumeSale($request, $store, $original, $operation['idempotencyKey']));
    }

    public function lookup(Request $request, Store $store): JsonResponse
    {
        $this->owner($request, $store);
        $input = $request->validate(['reference' => OwnerSettlement::REFERENCE]);
        $review = OwnerSettlement::load($store, $input['reference']);
        OwnerSettlement::pendingCashier($store, $review);

        return $this->reply(['reviewId' => $review['reviewId']] + $review['summary']);
    }

    public function confirm(Request $request, Store $store): JsonResponse
    {
        $owner = $this->owner($request, $store);
        $input = $request->validate([
            'reference' => OwnerSettlement::REFERENCE, 'reviewId' => ['required', 'ulid'],
            'password' => ['required', 'string', 'max:255'], 'verified' => ['required', 'accepted'],
            'reason' => ['required', 'string', 'max:500'],
        ]);
        $review = OwnerSettlement::load($store, $input['reference'], $input['reviewId']);
        OwnerSettlement::pendingCashier($store, $review);
        if (! Hash::check($input['password'], $owner->password)) {
            throw ValidationException::withMessages(['password' => ['Check the owner password.']]);
        }
        OwnerSettlement::approve($store, $input['reference'], $review, $owner, $input['reason']);

        return $this->reply(['confirmed' => true]);
    }

    private function owner(Request $request, Store $store): User
    {
        $actor = $request->user();
        $owner = OwnerSettlement::member($store, $actor->id, $actor->currentAccessToken()->id, 'owner');
        abort_unless($owner && $owner->pivot->pin === null, 403);

        return $owner;
    }

    private function reply(array $data): JsonResponse
    {
        return response()->json(['data' => $data])->header('Cache-Control', 'private, no-store');
    }
}
