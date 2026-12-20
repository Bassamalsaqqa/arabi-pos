<?php

namespace App\Support;

use App\Models\OrderItem;
use App\Models\Product;
use App\Models\StockMovement;
use App\Models\User;
use Illuminate\Support\Facades\DB;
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
            $balance = (StockQuantity::units($locked->stock_qty) + $units) / 1000;
            if ($units === 0 || $balance < 0 || $balance >= 1000000000) {
                throw ValidationException::withMessages(['delta' => ['The stock movement would make inventory negative.']]);
            }

            $locked->forceFill(['stock_qty' => $balance, 'stock_version' => $locked->stock_version + 1])->save();

            return StockMovement::create([
                'store_id' => $locked->store_id, 'product_id' => $locked->id,
                'created_by_user_id' => $user?->id, 'delta' => $delta, 'balance_after' => $balance,
                'unit_cost_snapshot' => $returnSource ? $returnSource->unit_cost_snapshot : ($unitCostSnapshot ?? $locked->cost), 'reason' => $reason, 'note' => $note,
                'reference_type' => $referenceType, 'reference_id' => $referenceId,
            ]);
        });
    }
}
