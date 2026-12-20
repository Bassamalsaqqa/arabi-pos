<?php

namespace Tests\Feature;

use App\Support\ControlledDiscounts;
use App\Support\Money;
use PHPUnit\Framework\TestCase;

final class DiscountAllocationTest extends TestCase
{
    public function test_rounding_never_gives_a_negative_net_line(): void
    {
        $service = new ControlledDiscounts;
        foreach ([[1, 1, 1, 1], [1, 0, 3, 0, 1], [0, 0], [91, 92, 1], [0, 1]] as $values) {
            $gross = array_sum($values);
            for ($discount = 0; $discount <= $gross; $discount++) {
                [$items, $subtotal, $deduction, $total] = $service->calculate(
                    array_map(fn (int $cents) => ['line_total' => Money::decimal($cents)], $values),
                    $discount ? ['type' => 'fixed', 'value' => Money::decimal($discount), 'reasonCode' => 'promotion'] : null
                );
                self::assertSame([$gross, $discount, $gross - $discount], [$subtotal, $deduction, $total]);
                $allocated = 0;
                foreach ($items as $index => $item) {
                    $share = Money::cents($item['order_discount_share']);
                    self::assertGreaterThanOrEqual(0, $share);
                    self::assertLessThanOrEqual($values[$index], $share);
                    $allocated += $share;
                }
                self::assertSame($discount, $allocated);
            }
        }
    }

    public function test_fully_discounted_lines_are_excluded_from_allocation(): void
    {
        $promo = ['type' => 'fixed', 'value' => 0.01, 'reasonCode' => 'promotion'];
        [$items, , , $total] = (new ControlledDiscounts)->calculate([
            ['line_total' => 0.01, 'discount_input' => $promo],
            ['line_total' => 0.02],
        ], $promo);
        self::assertSame(0, Money::cents($items[0]['order_discount_share']));
        self::assertSame(1, Money::cents($items[1]['order_discount_share']));
        self::assertSame(1, $total);
    }
}
