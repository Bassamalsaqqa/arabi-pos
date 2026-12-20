<?php

namespace App\Support;

use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

final class TicketInput
{
    public static function rules(): array
    {
        return [
            'expectedRegisterId' => ['sometimes', 'nullable', 'string', 'ulid'],
            'items' => ['required', 'array', 'min:1', 'max:200'],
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
