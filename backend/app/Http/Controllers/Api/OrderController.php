<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Store;
use App\Support\CheckoutService;
use App\Support\PosPayload;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class OrderController extends Controller
{
    public function index(Request $request, Store $store): JsonResponse
    {
        $query = $store->orders()->with(['items.modifiers', 'payments'])->latest();
        if ($request->boolean('today')) {
            $query->whereDate('created_at', today());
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

    public function store(Request $request, Store $store, CheckoutService $checkout): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $idempotencyKey = trim((string) $request->header('Idempotency-Key'));
        if ($idempotencyKey === '' || strlen($idempotencyKey) > 100) {
            throw ValidationException::withMessages(['idempotencyKey' => ['A valid Idempotency-Key header is required.']]);
        }
        $data = $request->validate([
            'cashSessionId' => ['required', 'string'], 'items' => ['required', 'array', 'min:1', 'max:200'],
            'items.*.productId' => ['required', 'string'], 'items.*.quantity' => ['required', 'numeric', 'gt:0'],
            'items.*.modifiers' => ['sometimes', 'array'], 'items.*.modifiers.*.groupId' => ['required', 'string'],
            'items.*.modifiers.*.optionId' => ['required', 'string'],
            'discount' => ['sometimes', 'numeric', 'min:0'], 'payments' => ['required', 'array', 'min:1', 'max:10'],
            'payments.*.method' => ['required', Rule::in(['cash', 'card', 'debt'])],
            'payments.*.amount' => ['required', 'numeric', 'gt:0'], 'payments.*.tenderedAmount' => ['sometimes', 'numeric', 'min:0'],
            'payments.*.changeAmount' => ['sometimes', 'numeric', 'min:0'], 'payments.*.customerId' => ['sometimes', 'string'],
            'customerId' => ['nullable', 'string'], 'note' => ['nullable', 'string', 'max:2000'],
        ]);
        [$order, $created] = $checkout->complete($store, $request->user(), $data, $idempotencyKey);

        return response()->json(['data' => PosPayload::order($order)], $created ? 201 : 200);
    }

    public function refundedByItem(Store $store, string $orderId): JsonResponse
    {
        $store->orders()->whereKey($orderId)->firstOrFail();

        return response()->json(['data' => []]);
    }
}
