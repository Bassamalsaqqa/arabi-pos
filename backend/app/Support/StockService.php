<?php

namespace App\Support;

use App\Models\Order;
use App\Models\OrderItem;
use App\Models\Product;
use App\Models\StockMovement;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class StockService
{
    public function adjust(
        Product $product,
        float $delta,
        string $reason,
        ?string $note,
        ?User $user,
        ?string $referenceType = null,
        ?string $referenceId = null,
        ?OrderItem $returnSource = null,
        ?float $unitCostSnapshot = null,
    ): StockMovement {
        return DB::transaction(function () use ($product, $delta, $reason, $note, $user, $referenceType, $referenceId, $returnSource, $unitCostSnapshot): StockMovement {
            $locked = Product::query()->when($returnSource, fn ($query) => $query->withTrashed())->whereKey($product->id)->where('store_id', $product->store_id)->lockForUpdate()->firstOrFail();
            $units = StockQuantity::units($delta);
            if ($returnSource) {
                $unit = $returnSource->unit ?? $locked->unit;
                if ($locked->unit !== $unit) {
                    throw ValidationException::withMessages(['productId' => ['Restore the original unit before restocking this return.']]);
                }
                StockQuantity::check('delta', $unit, $units);
            } else {
                if (! $locked->active || ! $locked->track_stock) {
                    throw ValidationException::withMessages(['productId' => ['Choose an active, stock-tracked product.']]);
                }
                $before = StockQuantity::units($locked->stock_qty);
                $reconcileLegacy = $reason === 'correction' && $referenceType === 'stock_count' && $referenceId
                    && ! StockQuantity::fits($locked->unit, $before) && StockQuantity::fits($locked->unit, $before + $units);
                if (! $reconcileLegacy) {
                    StockQuantity::check('delta', $locked->unit, $units);
                }
            }
            $balance = $this->balance(StockQuantity::units($locked->stock_qty), $units) / 1000;
            $locked->forceFill(['stock_qty' => $balance, 'stock_version' => $locked->stock_version + 1])->save();

            return StockMovement::create([
                'store_id' => $locked->store_id, 'product_id' => $locked->id,
                'created_by_user_id' => $user?->id, 'delta' => $delta, 'balance_after' => $balance,
                'unit_cost_snapshot' => $returnSource ? $returnSource->unit_cost_snapshot : ($unitCostSnapshot ?? $locked->cost), 'reason' => $reason, 'note' => $note,
                'reference_type' => $referenceType, 'reference_id' => $referenceId,
            ]);
        });
    }

    /** Checkout has already locked these products in ID order in the sale transaction. */
    public function recordSale(Order $order, User $actor, array $snapshots): array
    {
        if (DB::transactionLevel() === 0) {
            throw new \LogicException('Inventory must post with the sale.');
        }
        $changes = $movements = $stock = [];
        foreach ($snapshots as $line) {
            $product = $line['product'];
            if (! $product->active || $product->store_id !== $order->store_id) {
                throw ValidationException::withMessages(['productId' => ['Choose an active product in the current store.']]);
            }
            $id = $product->id;
            // Tracking may have changed since the cashier loaded the catalogue.
            $stock[$id] ??= ['productId' => $id, 'trackStock' => $product->track_stock,
                'stockQty' => $product->stock_qty, 'stockVersion' => $product->stock_version];
            if (! $product->track_stock) {
                continue;
            }
            $delta = -StockQuantity::units($line['quantity']);
            StockQuantity::check('delta', $product->unit, $delta);
            $changes[$id] ??= ['units' => StockQuantity::units($product->stock_qty), 'initial' => $product->stock_version, 'count' => 0];
            $units = $this->balance($changes[$id]['units'], $delta);
            $changes[$id]['units'] = $units;
            $changes[$id]['count']++;
            $stock[$id]['stockQty'] = $units / 1000;
            $stock[$id]['stockVersion'] = $changes[$id]['initial'] + $changes[$id]['count'];
            $movements[] = [
                'id' => strtolower((string) Str::ulid()), 'store_id' => $order->store_id, 'product_id' => $id,
                'created_by_user_id' => $actor->id, 'delta' => $delta / 1000, 'balance_after' => $units / 1000,
                'unit_cost_snapshot' => $line['unit_cost_snapshot'], 'reason' => 'sale', 'note' => 'Sale '.$order->receipt_number,
                'reference_type' => 'order', 'reference_id' => $order->id,
                'created_at' => $order->created_at, 'updated_at' => $order->created_at,
            ];
        }

        // A product may occur on several lines with different modifiers. Keep
        // each movement, but write its final balance and version only once.
        foreach (array_chunk($changes, 100, true) as $batch) {
            $this->updateBalances($order, $batch);
        }
        foreach (array_chunk($movements, 75) as $batch) {
            DB::table('stock_movements')->insert($batch);
        }

        return array_values($stock);
    }

    private function balance(int $before, int $delta): int
    {
        $after = $before + $delta;
        if ($delta === 0 || $after < 0 || $after >= 1_000_000_000_000) {
            throw ValidationException::withMessages(['delta' => ['The stock movement would make inventory negative.']]);
        }

        return $after;
    }

    private function updateBalances(Order $order, array $batch): void
    {
        $quantities = $versions = $guards = [];
        foreach ($batch as $id => $row) {
            array_push($quantities, $id, $row['units'] / 1000);
            array_push($versions, $id, $row['initial'] + $row['count']);
            array_push($guards, $id, $row['initial']);
        }
        $cases = str_repeat(' WHEN ? THEN ?', count($batch));
        $ids = implode(', ', array_fill(0, count($batch), '?'));
        $updated = DB::update("UPDATE products SET stock_qty = CASE id $cases END,
            stock_version = CASE id $cases END, updated_at = ?
            WHERE store_id = ? AND active = 1 AND track_stock = 1 AND deleted_at IS NULL AND id IN ($ids)
            AND stock_version = CASE id $cases END",
            [...$quantities, ...$versions, $order->created_at, $order->store_id, ...array_keys($batch), ...$guards]);
        if ($updated !== count($batch)) {
            throw ValidationException::withMessages(['productId' => ['Inventory changed. Check the ticket before retrying.']]);
        }
    }
}
