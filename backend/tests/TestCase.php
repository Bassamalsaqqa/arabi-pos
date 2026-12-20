<?php

namespace Tests;

use Illuminate\Foundation\Testing\TestCase as BaseTestCase;

abstract class TestCase extends BaseTestCase
{
    protected function drawerReview(string $id): string
    {
        return $this->getJson("/api/v1/cash-sessions/$id/stats")->assertOk()->json('data.review');
    }

    protected function quotedRefund(array $input): array
    {
        unset($input['quoteId']);
        $quote = $this->postJson('/api/v1/orders/refunds/quote', $input)->assertOk()->json('data');

        return [...$input, 'quoteId' => $quote['quoteId']];
    }
}
