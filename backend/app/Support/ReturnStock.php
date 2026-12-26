<?php

namespace App\Support;

use App\Models\CardReturnClaim;
use App\Models\Order;
use App\Models\OrderItem;
use App\Models\Product;
use App\Models\StockMovement;
use Illuminate\Validation\ValidationException;

final class ReturnStock
{
    /** A void restores every tracked sale line. Refunds restore only the selected restocks. */
    public static function lines(Order $sale, ?array $lines): array
    {
        $items = $sale->items->keyBy('id');
        $quantities = $lines === null ? $items->pluck('quantity', 'id')->all() : array_column(
            array_filter($lines, fn ($line) => $line['disposition'] === 'restock'), 'quantity', 'orderItemId'
        );
        $changes = [];
        foreach ($quantities as $itemId => $quantity) {
            // Pending claims may have been loaded only for the affected products.
            $source = $items->get($itemId);
            if (! $source) {
                continue;
            }
            // Only pre-snapshot lines need the original sale movements. A recorded false wins.
            if ($source->stock_tracked === null) {
                $sold ??= StockMovement::where('store_id', $sale->store_id)
                    ->where('reference_type', 'order')->where('reference_id', $sale->id)
                    ->where('reason', 'sale')->pluck('product_id')->flip();
            }
            if ($source->stock_tracked ?? isset($sold[$source->product_id])) {
                $changes[] = [$source, StockQuantity::units($quantity)];
            }
        }

        return $changes;
    }

    public static function checkLine(?Product $product, OrderItem $source, int $units): void
    {
        if (! $product || ($source->unit !== null && $source->unit !== $product->unit)
            || $units <= 0 || ! StockQuantity::fits($product->unit, $units)) {
            throw ValidationException::withMessages(['restock' => ['The item cannot be restocked in this unit. Check the quantity and disposition before paying out.']]);
        }
    }

    /** Preview is read-only. Reservation and posting hold the branch and sale locks. */
    public static function check(Order $sale, ?array $lines, bool $lock): void
    {
        $changes = self::lines($sale, $lines);
        if (! $changes) {
            return;
        }
        $ids = array_unique(array_map(fn ($change) => $change[0]->product_id, $changes));
        $products = Product::withTrashed()->where('store_id', $sale->store_id)->whereKey($ids)
            ->orderBy('id')->when($lock, fn ($query) => $query->lockForUpdate())->get(['id', 'unit', 'stock_qty'])->keyBy('id');
        $balances = [];
        foreach ($changes as [$source, $units]) {
            $id = $source->product_id;
            $product = $products->get($id);
            self::checkLine($product, $source, $units);
            $balances[$id] = StockQuantity::balance($balances[$id] ?? StockQuantity::units($product->stock_qty), $units, 'restock');
        }
        self::ensureRoom($sale->store_id, $balances, $sale->id);
    }

    /** Keep room for payouts already authorized on other receipts, without storing another stock ledger. */
    public static function ensureRoom(string $storeId, array $balances, ?string $saleId = null): void
    {
        $claims = CardReturnClaim::where('store_id', $storeId)->where('active', true)
            ->when($saleId, fn ($query) => $query->where('order_id', '!=', $saleId))
            ->whereExists(fn ($query) => $query->selectRaw('1')->from('order_items')
                ->whereColumn('order_items.order_id', 'card_return_claims.order_id')
                ->whereIn('order_items.product_id', array_keys($balances)))
            ->get(['order_id', 'kind', 'body'])->keyBy('order_id');
        if ($claims->isEmpty()) {
            return;
        }
        $sales = Order::where('store_id', $storeId)->whereKey($claims->keys()->all())
            ->with(['items' => fn ($query) => $query->whereIn('product_id', array_keys($balances))
                ->select(['id', 'order_id', 'product_id', 'quantity', 'stock_tracked'])])
            ->get(['id', 'store_id']);
        foreach ($sales as $sale) {
            $claim = $claims[$sale->id];
            foreach (self::lines($sale, $claim->kind === 'void' ? null : $claim->body['lines']) as [$source, $units]) {
                $id = $source->product_id;
                if (($balances[$id] += $units) > StockQuantity::MAX_UNITS) {
                    if ($saleId === null) {
                        CardReturnClaim::conflict();
                    }
                    throw ValidationException::withMessages(['restock' => ['There is not enough room in stock while another card return is pending.']]);
                }
            }
        }
    }
}
