<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\CustomerDebtMovement;
use App\Models\Store;
use App\Models\User;
use App\Support\InterruptedPayment;
use App\Support\Money;
use App\Support\OwnerSettlement;
use App\Support\RegisterContext;
use App\Support\SubscriptionAccess;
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
            'payments.*.method' => ['required', $sale ? 'in:cash,card' : 'in:cash'],
            'payments.*.amount' => ['required', 'numeric', Money::AMOUNT, 'gt:0'],
            'payments.*.terminalReference' => ['nullable', 'string', 'max:100'],
            'payments.*.terminalConfirmed' => ['accepted_if:payments.*.method,card'],
            'payments.*.tenderedAmount' => ['sometimes', 'numeric', Money::AMOUNT],
            'payments.*.changeAmount' => ['sometimes', 'numeric', Money::AMOUNT],
        ])->validate()['payments'];

        $payments = array_map(fn (array $part) => Arr::only($part, [
            'method', 'amount', 'terminalReference', 'tenderedAmount', 'changeAmount',
        ]), $payments);
        $items = $sale ? $this->items($store, $body) : [];
        // A locally accepted sale can reach the paused screen before its first POST. Freeze exactly
        // the browser's saved command on first presentation, never overwrite a prior rejection.
        if ($sale && array_key_exists('expectedRegisterId', $body) && preg_match('/^[a-z0-9-]+\.[a-z0-9-]+$/iD', $key)) {
            InterruptedPayment::freeze($request, $store, $key, 'orders', $body, $session);
        }
        $original = InterruptedPayment::match($request, $store, $operation);

        return $this->reply(OwnerSettlement::start($request, $store, $original, [
            'cashier' => $cashier->name, 'register' => $register?->name, 'customer' => $customer?->name,
            'kind' => $sale ? 'sale' : 'collection', 'payments' => $payments, 'items' => $items,
        ]));
    }

    private function items(Store $store, array $body): array
    {
        $lines = Validator::make($body, [
            'items' => ['required', 'array', 'list', 'min:1', 'max:200'],
            'items.*.productId' => ['required', 'string', 'ulid'],
            'items.*.quantity' => ['required', 'numeric', Money::QUANTITY, 'gt:0'],
        ])->validate()['items'];
        $products = $store->products()->whereKey(array_unique(array_column($lines, 'productId')))
            ->where('active', true)->get(['id', 'name', 'name_ar', 'unit'])->keyBy('id');

        return array_map(function (array $line) use ($products) {
            $product = $products->get($line['productId']);
            if (! $product) {
                OwnerSettlement::reject();
            }

            return ['name' => $product->name, 'nameAr' => $product->name_ar ?? '', 'unit' => $product->unit, 'quantity' => (float) $line['quantity']];
        }, $lines);
    }

    public function lookup(Request $request, Store $store): JsonResponse
    {
        $this->owner($request, $store);
        $input = $request->validate(['reference' => OwnerSettlement::REFERENCE]);
        $review = OwnerSettlement::load($store, $input['reference']);
        OwnerSettlement::cashier($store, $review);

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
        OwnerSettlement::cashier($store, $review);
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
