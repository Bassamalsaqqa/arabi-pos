<?php

namespace App\Support;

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
    ): StockMovement {
        return DB::transaction(function () use ($product, $delta, $reason, $note, $user, $referenceType, $referenceId): StockMovement {
            $locked = Product::query()->whereKey($product->id)->where('store_id', $product->store_id)->lockForUpdate()->firstOrFail();
            $balance = round((float) $locked->stock_qty + $delta, 3);
            if ($balance < 0 && $reason !== 'correction') {
                throw ValidationException::withMessages(['delta' => ['The stock movement would make inventory negative.']]);
            }

            $locked->update(['track_stock' => true, 'stock_qty' => $balance]);

            return StockMovement::create([
                'store_id' => $locked->store_id, 'product_id' => $locked->id,
                'created_by_user_id' => $user?->id, 'delta' => $delta, 'balance_after' => $balance,
                'unit_cost_snapshot' => $locked->cost, 'reason' => $reason, 'note' => $note,
                'reference_type' => $referenceType, 'reference_id' => $referenceId,
            ]);
        });
    }
}
