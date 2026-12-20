<?php

namespace App\Support;

use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

final class TicketInput
{
    public static function rules(Request $request): array
    {
        $rules = [
            'expectedRegisterId' => ['sometimes', 'nullable', 'string', 'ulid'],
            'items' => ['required', 'array', 'list', 'min:1', 'max:200'],
            'items.*.expectedUnit' => ['sometimes', 'string', 'max:20'],
            'items.*.chosenCodes' => ['sometimes', 'array', 'max:2'],
            'items.*.chosenCodes.*' => ['required', 'string', 'max:120'],
            'items.*.scannedCodes' => ['sometimes', 'array', 'max:2'],
            'items.*.scannedCodes.*' => ['required', 'string', 'max:120'],
            'items.*.expectedUnitPrice' => ['sometimes', 'numeric', Money::AMOUNT],
            'items.*.productId' => ['required', 'string'], 'items.*.quantity' => ['required', 'numeric', Money::QUANTITY, 'gt:0'],
            'items.*.modifiers' => ['sometimes', 'array'], 'items.*.modifiers.*.groupId' => ['required', 'string'],
            'items.*.modifiers.*.optionId' => ['required', 'string'],
            'items.*.modifiers.*.expectedDelta' => ['sometimes', 'numeric', Money::SIGNED],
            'items.*.discount' => ['nullable', 'array'],
            'items.*.discount.type' => ['required_with:items.*.discount', Rule::in(['fixed', 'percentage'])],
            'items.*.discount.value' => ['required_with:items.*.discount', 'numeric', Money::AMOUNT, 'gt:0'],
            'items.*.discount.reasonCode' => ['required_with:items.*.discount', Rule::in(ControlledDiscounts::REASON_CODES)],
            'items.*.discount.reasonNote' => ['nullable', 'string', 'max:500'],
            'orderDiscount' => ['nullable', 'array'],
            'orderDiscount.type' => ['required_with:orderDiscount', Rule::in(['fixed', 'percentage'])],
            'orderDiscount.value' => ['required_with:orderDiscount', 'numeric', Money::AMOUNT, 'gt:0'],
            'orderDiscount.reasonCode' => ['required_with:orderDiscount', Rule::in(ControlledDiscounts::REASON_CODES)],
            'orderDiscount.reasonNote' => ['nullable', 'string', 'max:500'],
            'customerId' => ['nullable', 'string'],
            'note' => ['nullable', 'string', 'max:2000'],
        ];

        // Expanding every wildcard over an entire ticket is expensive. Keep
        // required fields and all supplied keys, even explicit nulls and zeroes.
        $items = $request->all()['items'] ?? null;
        $validList = is_array($items) && array_is_list($items) && count($items) <= 200;
        foreach (array_keys($rules) as $path) {
            if (! str_starts_with($path, 'items.*.')) {
                continue;
            }
            $field = explode('.', $path)[2];
            if ($validList && in_array($field, ['productId', 'quantity'], true)) {
                continue;
            }
            $values = $validList ? array_column($items, $field) : [];
            if (! $values || (str_contains($path, ".$field.*") && ! array_filter($values))) {
                unset($rules[$path]);
            }
        }

        return $rules;
    }

    public static function key(Request $request): string
    {
        $key = trim((string) $request->header('Idempotency-Key'));
        if ($key === '' || strlen($key) > 100) {
            throw ValidationException::withMessages(['idempotencyKey' => ['A valid Idempotency-Key header is required.']]);
        }

        return $key;
    }
}
