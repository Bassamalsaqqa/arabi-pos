<?php

namespace App\Support;

use App\Models\Customer;
use App\Models\CustomerStoreCreditMovement;
use App\Models\Order;
use App\Models\Store;
use App\Models\User;
use Illuminate\Validation\ValidationException;

class StoreCreditLedger
{
    public function issue(Store $store, Customer $customer, Order $order, User $user, int $amountCents, string $note): void
    {
        $this->change($store, $customer, $order, $user, 'issue', $amountCents, $note, true);
    }

    public function redeem(Store $store, Customer $customer, Order $order, User $user, int $amountCents, string $note): void
    {
        $this->change($store, $customer, $order, $user, 'redeem', -$amountCents, $note, true);
    }

    public function restore(Store $store, Customer $customer, Order $order, User $user, int $amountCents, string $note): void
    {
        $this->change($store, $customer, $order, $user, 'restore', $amountCents, $note, false);
    }

    private function change(Store $store, Customer $customer, Order $order, User $user, string $type, int $signedCents, string $note, bool $requiresActive): void
    {
        if ($signedCents === 0) {
            return;
        }
        $customer = Customer::query()->where('store_id', $store->id)->whereKey($customer->id)->lockForUpdate()->firstOrFail();
        if ($requiresActive && ! $customer->active) {
            throw ValidationException::withMessages(['customerId' => ['Store credit requires an active customer.']]);
        }
        $balanceCents = Money::cents($customer->store_credit_balance) + $signedCents;
        if ($balanceCents < 0 || $balanceCents > Money::MAX_CENTS) {
            throw ValidationException::withMessages(['payments' => ['Store credit payment exceeds the customer balance.']]);
        }
        $customer->update(['store_credit_balance' => Money::decimal($balanceCents)]);
        CustomerStoreCreditMovement::create([
            'store_id' => $store->id,
            'customer_id' => $customer->id,
            'order_id' => $order->id,
            'created_by_user_id' => $user->id,
            'type' => $type,
            'amount' => Money::decimal(abs($signedCents)),
            'balance_after' => Money::decimal($balanceCents),
            'note' => $note,
        ]);
    }
}
