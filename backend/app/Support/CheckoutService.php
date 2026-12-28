<?php

namespace App\Support;

use App\Models\BusinessAuditLog;
use App\Models\CardReturnClaim;
use App\Models\CashDrawerEvent;
use App\Models\CashSession;
use App\Models\CollectionReturnClaim;
use App\Models\Customer;
use App\Models\CustomerDebtMovement;
use App\Models\Order;
use App\Models\Store;
use App\Models\StoreReceiptSequence;
use App\Models\User;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class CheckoutService
{
    public function __construct(
        private readonly StockService $stock,
        private readonly ControlledDiscounts $discounts,
        private readonly CashDrawerLedger $cashLedger,
        private readonly StoreCreditLedger $storeCredit,
    ) {}

    public function complete(
        Store $store,
        User $user,
        array $input,
        string $idempotencyKey,
        ?callable $authorizeDiscount = null,
    ): array {
        return DB::transaction(function () use ($store, $user, $input, $idempotencyKey, $authorizeDiscount): array {
            $store = Store::query()->whereKey($store->id)->lockForUpdate()->firstOrFail();
            TicketRecovery::ensureSaleOpen($store, $user->id, $idempotencyKey);
            $existing = $store->orders()->where('idempotency_key', $idempotencyKey)->lockForUpdate()->first();
            if ($existing) {
                $this->assertReplay($existing, $store, $user, $input);
                if ($existing->seller_snapshot === null && $existing->register_id === null) {
                    // Keep the existing register lock for legacy sale retries only.
                    RegisterContext::forUser($user, $store, true);
                }

                return [$existing->load(['items.modifiers', 'payments']), false, null];
            }

            if (CardReturnClaim::byKey($store, $idempotencyKey)) {
                CardReturnClaim::conflict();
            }
            $register = RegisterContext::forTicket($user, $store, $input);
            $session = CashSession::query()->where('store_id', $store->id)->whereKey($input['cashSessionId'])
                ->where('status', 'open')->lockForUpdate()->first();
            if (! $session) {
                throw ValidationException::withMessages(['cashSessionId' => ['An open cash session is required.']]);
            }
            $held = null;
            if (isset($input['heldOrderId'])) {
                $held = $store->heldOrders()->whereKey($input['heldOrderId'])->where('status', 'active')->lockForUpdate()->first();
                $claim = $held?->activeClaim()->lockForUpdate()->first();
                if (! $claim) {
                    throw ValidationException::withMessages(['heldOrderId' => ['Resume this ticket again before checkout.']]);
                }
                $claim->verify($user, $register?->id, $input['heldClaimKey'] ?? null);
            }
            [$itemSnapshots, $subtotalCents] = $this->snapshotItems($store, $input['items']);
            [$itemSnapshots, $subtotalCents, $discountCents, $totalCents] = $this->discounts->calculate(
                $itemSnapshots,
                $input['orderDiscount'] ?? null,
            );
            $discountApprovedByUserId = null;
            if ($this->discounts->requiresApproval($store, $user, $subtotalCents, $discountCents)) {
                $discountApprovedByUserId = $authorizeDiscount ? $authorizeDiscount($totalCents, $discountCents) : null;
                abort_unless($discountApprovedByUserId, 403);
            }
            $customer = $this->validatePayments($store, $input['payments'], $totalCents, $input['customerId'] ?? null);

            $sequence = StoreReceiptSequence::query()->firstOrCreate(['store_id' => $store->id], ['next_number' => 1]);
            $sequence = StoreReceiptSequence::query()->whereKey($store->id)->lockForUpdate()->firstOrFail();
            $receipt = 'R-'.str_pad((string) $sequence->next_number, 6, '0', STR_PAD_LEFT);
            $sequence->increment('next_number');

            $order = $store->orders()->create([
                'seller_snapshot' => self::seller($store) + ($customer ? ['customerLabel' => PosPayload::customerLabel($customer)] : []),
                'held_order_id' => $held?->id,
                'register_id' => $user->currentAccessToken()?->register_id,
                'receipt_number' => $receipt, 'idempotency_key' => $idempotencyKey, 'request_hash' => self::fingerprint($input),
                'cash_session_id' => $session->id, 'cashier_id' => $user->id, 'cashier_name' => $user->name, 'customer_id' => $customer?->id,
                'subtotal' => Money::decimal($subtotalCents), 'discount' => Money::decimal($discountCents),
                'discount_type' => $input['orderDiscount']['type'] ?? null,
                'discount_value' => $input['orderDiscount']['value'] ?? null,
                'discount_reason_code' => $input['orderDiscount']['reasonCode'] ?? null,
                'discount_reason_note' => $input['orderDiscount']['reasonNote'] ?? null,
                'discount_approved_by_user_id' => $discountApprovedByUserId,
                'total' => Money::decimal($totalCents), 'status' => 'completed',
                'note' => $input['note'] ?? $held?->note, 'refunded_amount' => 0,
            ]);

            $this->saveItems($order, $itemSnapshots);
            $stock = $this->stock->recordSale($order, $user, $itemSnapshots);

            foreach ($input['payments'] as $payment) {
                $method = $payment['method'];
                $createdPayment = $order->payments()->create([
                    'terminal_reference' => $method === 'card' ? ($payment['terminalReference'] ?? null) : null,
                    'method' => $method, 'amount' => Money::decimal(Money::cents($payment['amount'])),
                    'tendered_amount' => $method === 'cash' ? Money::decimal(Money::cents($payment['tenderedAmount'])) : null,
                    'change_amount' => $method === 'cash' ? Money::decimal(Money::cents($payment['changeAmount'] ?? 0)) : null,
                    'customer_id' => in_array($method, ['debt', 'store_credit'], true) ? $customer?->id : null,
                ]);
                if ($method === 'cash') {
                    $this->cashLedger->record(
                        $session, 'sale', (float) $createdPayment->amount,
                        'payment', $createdPayment->id, $user,
                        registerId: $user->currentAccessToken()?->register_id,
                    );
                }
            }

            $debtCents = collect($input['payments'])->where('method', 'debt')->sum(fn (array $payment) => Money::cents($payment['amount']));
            if ($debtCents > 0 && $customer) {
                CollectionReturnClaim::ensureClear($store, $customer->id);
                $lockedCustomer = $customer;
                $balanceCents = Money::cents($lockedCustomer->total_debt) + $debtCents;
                if ($balanceCents > Money::MAX_CENTS || ($lockedCustomer->credit_limit !== null && $balanceCents > Money::cents($lockedCustomer->credit_limit))) {
                    throw ValidationException::withMessages(['customerId' => ['This sale exceeds the customer credit limit.']]);
                }
                $balance = Money::decimal($balanceCents);
                $lockedCustomer->update(['total_debt' => $balance]);
                CustomerDebtMovement::create([
                    'store_id' => $store->id, 'customer_id' => $lockedCustomer->id, 'order_id' => $order->id,
                    'created_by_user_id' => $user->id, 'type' => 'charge',
                    'amount' => Money::decimal($debtCents), 'balance_after' => $balance,
                    'due_at' => now()->addDays($lockedCustomer->payment_terms_days),
                    'note' => 'Sale '.$receipt,
                ]);
            }

            $creditCents = collect($input['payments'])->where('method', 'store_credit')->sum(fn (array $payment) => Money::cents($payment['amount']));
            if ($creditCents > 0 && $customer) {
                $this->storeCredit->redeem($store, $customer, $order, $user, $creditCents, 'Sale '.$receipt);
            }

            if ($held) {
                $claim->update(['active' => null, 'consumed_at' => now()]);
                $held->update(['status' => 'consumed', 'consumed_by_user_id' => $user->id, 'consumed_at' => now()]);
                BusinessAuditLog::create([
                    'store_id' => $store->id, 'user_id' => $user->id, 'action' => 'held_order.consumed',
                    'target_type' => 'held_order', 'target_id' => $held->id,
                    'metadata' => ['ticketLabel' => $held->ticket_label, 'orderId' => $order->id, 'receiptNumber' => $receipt],
                ]);
            }

            return [$order->load(['items.modifiers', 'payments']), true, $stock];
        }, 3);
    }

    private static function fingerprint(array $input): string
    {
        return hash('sha256', json_encode($input, JSON_THROW_ON_ERROR));
    }

    public function assertReplay(Order $order, Store $store, User $user, array $input): void
    {
        if (! $order->request_hash || ! $this->matchesCheckout($order, $store, $user, $input)) {
            throw ValidationException::withMessages(['idempotencyKey' => ['This idempotency key was already used for a different checkout.']]);
        }
    }

    private function matchesCheckout(Order $order, Store $store, User $user, array $input): bool
    {
        if ($order->cashier_id !== $user->id || $order->refund_of_order_id !== null || $order->cash_session_id !== $input['cashSessionId']) {
            return false;
        }
        if ($order->seller_snapshot !== null || $order->register_id !== null) {
            return $order->register_id === $user->currentAccessToken()?->register_id && hash_equals($order->request_hash, self::fingerprint($input));
        }

        // Receipts predating seller snapshots validated cashSessionId first.
        // Keep every field in the comparison. Only the sequence changes.
        $legacy = ['cashSessionId' => $input['cashSessionId']] + $input;
        if (array_key_exists('expectedRegisterId', $input) || ! hash_equals($order->request_hash, self::fingerprint($legacy))) {
            return false;
        }

        // Legacy sales recorded the register on cash drawer entries only.
        $registerId = $user->currentAccessToken()?->register_id;

        return ! CashDrawerEvent::query()->where('store_id', $store->id)->where('cash_session_id', $order->cash_session_id)
            ->where('type', 'sale')->where('source_type', 'payment')->whereIn('source_id', $order->payments()->select('id'))
            ->whereNotNull('register_id')->where('register_id', '!=', $registerId)->exists();
    }

    /** Only server-calculated fields reach these inserts. Preserve position across batches. */
    private function saveItems(Order $order, array $snapshots): void
    {
        $posted = ['created_at' => $order->created_at, 'updated_at' => $order->created_at];
        $items = $modifiers = [];
        foreach ($snapshots as $snapshot) {
            $id = strtolower((string) Str::ulid());
            $items[] = ['id' => $id, 'order_id' => $order->id] + $posted + CostBasis::snapshot($snapshot['product'])->columns()
                + Arr::except($snapshot, ['product', 'modifiers']);
            foreach ($snapshot['modifiers'] as $option) {
                $modifiers[] = ['id' => strtolower((string) Str::ulid()), 'order_item_id' => $id] + $posted + $option;
            }
        }

        // Keep each query below the 999-parameter limit on older SQLite builds.
        foreach (array_chunk($items, 33) as $lines) {
            DB::table('order_items')->insert($lines);
        }
        foreach (array_chunk($modifiers, 100) as $rows) {
            DB::table('order_item_modifiers')->insert($rows);
        }
    }

    public static function seller(Store $store): array
    {
        return [
            'name' => $store->name, 'nameAr' => $store->name_ar, 'address' => $store->address,
            'taxNumber' => $store->tax_number, 'phone' => $store->phone, 'currency' => $store->currency,
            'logoUrl' => $store->logo_url, 'footer' => data_get($store->settings, 'receipt.footerNote'),
            'timezone' => StoreTime::timezone($store),
        ];
    }

    public function snapshotItems(Store $store, array $items): array
    {
        $snapshots = [];
        $subtotal = 0;
        // Wildcard validation groups supplied fields by name, which can put a
        // scanned line first. Restore ticket positions after hashing for retries.
        ksort($items, SORT_NUMERIC);
        ProductCode::verifyScans($store, $items);
        $products = $store->products()->whereKey(array_unique(array_column($items, 'productId')))
            ->where('active', true)->where('sold_out', false)
            ->with(['category', 'modifierGroups.options'])
            ->orderBy('id')->lockForUpdate()->get()->keyBy('id');
        foreach ($items as $index => $inputItem) {
            $product = $products->get($inputItem['productId']);
            if (! $product) {
                throw ValidationException::withMessages(["items.$index.productId" => ['Product is unavailable.']]);
            }

            if (isset($inputItem['expectedUnit']) && $product->unit !== $inputItem['expectedUnit']) {
                throw ValidationException::withMessages(["items.$index.expectedUnit" => ['The product unit changed. Choose it again.']]);
            }
            if (isset($inputItem['expectedUnitPrice']) && Money::cents($inputItem['expectedUnitPrice']) !== Money::cents($product->price)) {
                throw ValidationException::withMessages(["items.$index.expectedUnitPrice" => ['Price changed. Review the ticket before taking payment.']]);
            }
            $units = StockQuantity::units($inputItem['quantity']);
            StockQuantity::check("items.$index.quantity", $product->unit, $units);
            $quantity = $units / 1000;
            $byOption = collect($inputItem['modifiers'] ?? [])->keyBy('optionId');
            $selectedIds = collect($inputItem['modifiers'] ?? [])->pluck('optionId')->all();
            $modifierSnapshots = [];
            foreach ($product->modifierGroups as $group) {
                $selected = $group->options->whereIn('id', $selectedIds);
                [$minimum, $maximum] = ModifierRules::limits($group);
                if ($selected->count() < $minimum || ($maximum !== null && $selected->count() > $maximum)) {
                    throw ValidationException::withMessages(["items.$index.modifiers" => ['Modifier selections do not satisfy the product rules.']]);
                }
                foreach ($selected as $option) {
                    $chosen = $byOption->get($option->id);
                    if ($chosen['groupId'] !== $group->id || (isset($chosen['expectedDelta']) && Money::cents($chosen['expectedDelta']) !== Money::cents($option->price_delta))) {
                        throw ValidationException::withMessages(["items.$index.modifiers" => ['Option or price changed. Check your selection.']]);
                    }
                    $modifierSnapshots[] = [
                        'group_id' => $group->id, 'option_id' => $option->id,
                        'name' => $option->name, 'name_ar' => $option->name_ar, 'price_delta' => $option->price_delta,
                    ];
                }
            }
            $validIds = collect($modifierSnapshots)->pluck('option_id')->all();
            if (count($selectedIds) !== count($validIds) || count(array_unique($selectedIds)) !== count($validIds)) {
                throw ValidationException::withMessages(["items.$index.modifiers" => ['A modifier is invalid for this product.']]);
            }
            $unitCents = Money::cents($product->price) + collect($modifierSnapshots)->sum(fn (array $modifier) => Money::cents($modifier['price_delta']));
            if ($unitCents < 0 || $unitCents > Money::MAX_CENTS || $units < 1 || $units > Money::MAX_CENTS ||
                $unitCents > intdiv((Money::MAX_CENTS - $subtotal) * 1000 + 499, $units)) {
                throw ValidationException::withMessages(["items.$index" => ['Check quantity and price. The ticket is outside the allowed range.']]);
            }
            $lineCents = Money::prorate($unitCents, $units, 1000);
            $subtotal += $lineCents;
            $snapshots[] = [
                'product' => $product, 'product_id' => $product->id,
                'category_id_snapshot' => $product->category_id,
                'category_name_snapshot' => $product->category?->name,
                'name' => $product->name, 'name_ar' => $product->name_ar,
                'sku_snapshot' => $product->sku, 'barcode_snapshot' => $product->barcode,
                'unit' => $product->unit, 'position' => count($snapshots), 'stock_tracked' => $product->track_stock,
                'unit_price' => $product->price, 'unit_cost_snapshot' => $product->cost,
                'quantity' => $quantity, 'line_total' => Money::decimal($lineCents),
                'discount_input' => $inputItem['discount'] ?? null, 'modifiers' => $modifierSnapshots,
            ];
        }

        return [$snapshots, $subtotal];
    }

    private function validatePayments(Store $store, array $payments, int $totalCents, ?string $customerId): ?Customer
    {
        $enabled = $store->settings['payments'] ?? StoreDefaults::settings($store)['payments'];
        $applied = 0;
        $needsCustomer = false;
        foreach ($payments as $index => $payment) {
            $method = $payment['method'];
            if (isset($payment['customerId']) && $payment['customerId'] !== $customerId) {
                throw ValidationException::withMessages(["payments.$index.customerId" => ['All payments must use the same customer.']]);
            }
            $settingKey = $method === 'store_credit' ? 'storeCreditEnabled' : $method.'Enabled';
            if (! ($enabled[$settingKey] ?? false)) {
                throw ValidationException::withMessages(["payments.$index.method" => ['Payment method is disabled.']]);
            }
            $amount = Money::cents($payment['amount']);
            if ($amount <= 0) {
                throw ValidationException::withMessages(["payments.$index.amount" => ['Payment amount must be positive.']]);
            }
            if ($method === 'card' && ($payment['terminalConfirmed'] ?? false) !== true) {
                throw ValidationException::withMessages(["payments.$index.terminalConfirmed" => ['Confirm the approval on the payment terminal first.']]);
            }
            $applied += $amount;
            if ($method === 'cash') {
                $tendered = Money::cents($payment['tenderedAmount'] ?? 0);
                $change = Money::cents($payment['changeAmount'] ?? 0);
                if ($tendered < $amount || $change !== $tendered - $amount) {
                    throw ValidationException::withMessages(["payments.$index.tenderedAmount" => ['Cash tender and change are invalid.']]);
                }
            } elseif (isset($payment['tenderedAmount']) || isset($payment['changeAmount'])) {
                throw ValidationException::withMessages(["payments.$index" => ['Tender and change are cash-only.']]);
            }
            $needsCustomer = $needsCustomer || in_array($method, ['debt', 'store_credit'], true);
        }
        if ($applied !== $totalCents) {
            throw ValidationException::withMessages(['payments' => ['Applied payments must equal the server-calculated total.']]);
        }
        if (! $needsCustomer && ! $customerId) {
            return null;
        }
        if (! $customerId) {
            throw ValidationException::withMessages(['customerId' => ['Debt and store credit payments require a customer.']]);
        }
        $customer = $store->customers()->whereKey($customerId)->where('active', true)->lockForUpdate()->first();
        if (! $customer) {
            throw ValidationException::withMessages(['customerId' => ['Customer is inactive or invalid for this store.']]);
        }

        return $customer;
    }
}
