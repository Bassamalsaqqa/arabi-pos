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
    ): StockMovement {
        return DB::transaction(function () use ($product, $delta, $reason, $note, $user, $referenceType, $referenceId, $returnSource): StockMovement {
            $locked = Product::query()->when($returnSource, fn ($query) => $query->withTrashed())->whereKey($product->id)->where('store_id', $product->store_id)->lockForUpdate()->firstOrFail();
            $balance = ((int) round($locked->stock_qty * 1000) + (int) round($delta * 1000)) / 1000;
            if ($balance < 0 || $balance >= 1000000000) {
                throw ValidationException::withMessages(['delta' => ['The stock movement would make inventory negative.']]);
            }

            $locked->update(['track_stock' => $returnSource ? $locked->track_stock : true, 'stock_qty' => $balance]);

            return StockMovement::create([
                'store_id' => $locked->store_id, 'product_id' => $locked->id,
                'created_by_user_id' => $user?->id, 'delta' => $delta, 'balance_after' => $balance,
                'unit_cost_snapshot' => $returnSource ? $returnSource->unit_cost_snapshot : $locked->cost, 'reason' => $reason, 'note' => $note,
                'reference_type' => $referenceType, 'reference_id' => $referenceId,
            ]);
        });
    }
}
