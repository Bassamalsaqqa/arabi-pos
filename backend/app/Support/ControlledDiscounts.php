<?php

namespace App\Support;

use App\Models\Store;
use App\Models\User;
use Illuminate\Validation\ValidationException;

final class ControlledDiscounts
{
    public const REASON_CODES = ['promotion', 'loyalty', 'complaint', 'damaged', 'staff', 'other'];

    /**
     * Applies line discounts first, then allocates the order discount over the
     * remaining line value. All calculations use integer cents.
     */
    public function calculate(array $snapshots, ?array $orderDiscount): array
    {
        $grossSubtotal = 0;
        $lineDiscountTotal = 0;
        foreach ($snapshots as $index => &$snapshot) {
            $gross = Money::cents($snapshot['line_total']);
            $grossSubtotal += $gross;
            $discount = $snapshot['discount_input'] ?? null;
            $amount = $this->amount($gross, $discount, "items.$index.discount");
            $snapshot['line_discount'] = Money::decimal($amount);
            $snapshot['order_discount_share'] = 0;
            $snapshot['discount_share'] = Money::decimal($amount);
            $this->copySnapshot($snapshot, $discount);
            unset($snapshot['discount_input']);
            $lineDiscountTotal += $amount;
        }
        unset($snapshot);

        $afterLines = $grossSubtotal - $lineDiscountTotal;
        $orderAmount = $this->amount($afterLines, $orderDiscount, 'orderDiscount');
        $allocated = 0;
        $eligible = 0;
        foreach ($snapshots as &$snapshot) {
            $netLine = Money::cents($snapshot['line_total']) - Money::cents($snapshot['line_discount']);
            $eligible += $netLine;
            // Allocate differences between cumulative targets. The last line
            // cannot absorb a residual larger than its remaining sale value.
            $target = $eligible === $afterLines
                ? $orderAmount
                : Money::prorate($orderAmount, $eligible, $afterLines);
            $remaining = $orderAmount - $allocated;
            $minimum = max(0, $remaining - ($afterLines - $eligible));
            $share = max($minimum, min($netLine, $remaining, $target - $allocated));
            $snapshot['order_discount_share'] = Money::decimal($share);
            $snapshot['discount_share'] = Money::decimal(Money::cents($snapshot['line_discount']) + $share);
            $allocated += $share;
        }
        unset($snapshot);

        return [
            $snapshots,
            $grossSubtotal,
            $lineDiscountTotal + $orderAmount,
            $grossSubtotal - $lineDiscountTotal - $orderAmount,
        ];
    }

    public function requiresApproval(Store $store, User $user, int $subtotalCents, int $discountCents): bool
    {
        if ($discountCents <= 0) {
            return false;
        }
        $role = $store->users()->whereKey($user->id)->firstOrFail()->pivot->role;
        if (in_array($role, ['owner', 'manager'], true)) {
            return false;
        }
        $settings = $store->settings ?? StoreDefaults::settings($store);
        $mode = $settings['operations']['permissionMode'] ?? 'cashier_self_service';
        $limit = $mode === 'cashier_self_service'
            ? (float) ($settings['discounts']['cashierMaxPercent'] ?? 10)
            : 0.0;

        return $discountCents * 10_000 > $subtotalCents * Money::cents($limit);
    }

    private function amount(int $baseCents, ?array $discount, string $path): int
    {
        if (! $discount) {
            return 0;
        }
        $this->validateSnapshot($discount, $path);
        $value = (float) $discount['value'];
        $amount = $discount['type'] === 'percentage'
            ? Money::prorate($baseCents, Money::cents($value), 10000)
            : Money::cents($value);
        if ($amount < 0 || $amount > $baseCents) {
            throw ValidationException::withMessages([$path => ['Discount cannot exceed its eligible amount.']]);
        }

        return $amount;
    }

    private function validateSnapshot(array $discount, string $path): void
    {
        if (! in_array($discount['type'] ?? null, ['fixed', 'percentage'], true)) {
            throw ValidationException::withMessages([$path.'.type' => ['Discount type is invalid.']]);
        }
        $value = (float) ($discount['value'] ?? 0);
        if ($value <= 0 || $value >= 1_000_000_000 || ($discount['type'] === 'percentage' && $value > 100)) {
            throw ValidationException::withMessages([$path.'.value' => ['Discount value is invalid.']]);
        }
        if (! in_array($discount['reasonCode'] ?? null, self::REASON_CODES, true)) {
            throw ValidationException::withMessages([$path.'.reasonCode' => ['A valid discount reason is required.']]);
        }
        if (($discount['reasonCode'] ?? null) === 'other' && trim((string) ($discount['reasonNote'] ?? '')) === '') {
            throw ValidationException::withMessages([$path.'.reasonNote' => ['A note is required for the other reason.']]);
        }
    }

    private function copySnapshot(array &$target, ?array $discount): void
    {
        $target['discount_type'] = $discount['type'] ?? null;
        $target['discount_value'] = $discount['value'] ?? null;
        $target['discount_reason_code'] = $discount['reasonCode'] ?? null;
        $target['discount_reason_note'] = $discount['reasonNote'] ?? null;
    }
}
