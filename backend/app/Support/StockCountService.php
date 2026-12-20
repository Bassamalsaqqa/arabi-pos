<?php

namespace App\Support;

use App\Models\Product;
use App\Models\StockCount;
use App\Models\StockCountItem;
use App\Models\Store;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

final class StockCountService
{
    public function __construct(private StockService $stock) {}

    /** The caller holds the branch lock. Do not allow two open adjustments for the same SKU. */
    public function begin(Store $store, array $data, User $operator): StockCount
    {
        $query = $store->products()->where('active', true)->where('track_stock', true);
        $cycle = $data['type'] === 'cycle';
        if ($cycle) {
            $query->whereKey($data['productIds']);
        }
        $products = $query->orderBy('id')->lockForUpdate()->toBase()->get(['id', 'name', 'name_ar', 'sku', 'barcode', 'unit', 'stock_qty']);
        if ($products->isEmpty() || ($cycle && $products->count() !== count($data['productIds']))) {
            throw ValidationException::withMessages(['productIds' => ['Select active, tracked products from this branch.']]);
        }
        $open = $store->stockCounts()->whereIn('status', ['counting', 'review'])->select('id');
        if (StockCountItem::whereIn('stock_count_id', $open)->whereIn('product_id', $products->pluck('id'))->exists()) {
            throw ValidationException::withMessages(['overlap' => ['Finish the open count for these products first.']]);
        }
        $count = $store->stockCounts()->create([
            'name' => $data['name'], 'type' => $data['type'], 'status' => 'counting',
            'notes' => $data['notes'] ?? null, 'created_by_user_id' => $operator->id, 'started_at' => now(),
        ]);
        $time = now();
        foreach ($products->chunk(75) as $chunk) {
            DB::table('stock_count_items')->insert($chunk->map(fn ($p) => [
                'id' => strtolower((string) Str::ulid()), 'stock_count_id' => $count->id,
                'product_id' => $p->id, 'product_name' => $p->name, 'product_name_ar' => $p->name_ar, 'sku' => $p->sku,
                'barcode' => $p->barcode, 'unit' => $p->unit, 'expected_quantity' => $p->stock_qty,
                'created_at' => $time, 'updated_at' => $time,
            ])->values()->all());
        }

        return $count;
    }

    public function observe(Store $store, StockCountItem $line, array $data, User $operator): void
    {
        $p = $store->products()->whereKey($line->product_id)->lockForUpdate()->firstOrFail();
        $this->available($line, $p);
        ProductCode::verifyScans($store, [['productId' => $p->id, 'scannedCodes' => $data['scannedCodes'] ?? []]]);
        if ((int) $data['revision'] !== $line->revision || (int) $data['stockVersion'] !== $p->stock_version) {
            throw ValidationException::withMessages(['recount' => ['This line or stock changed. Check the shelf again.']]);
        }
        $units = StockQuantity::units($data['countedQuantity']);
        StockQuantity::check('countedQuantity', $line->unit, $units);
        $line->update([
            'product_name' => $p->name, 'product_name_ar' => $p->name_ar, 'sku' => $p->sku, 'barcode' => $p->barcode,
            'counted_quantity' => $units / 1000, 'counted_at' => now(), 'stock_at_count' => $p->stock_qty,
            'variance' => ($units - StockQuantity::units($p->stock_qty)) / 1000, 'revision' => $line->revision + 1,
            'counted_version' => $p->stock_version, 'counted_by_user_id' => $operator->id,
        ]);
    }

    public function complete(StockCount $count): void
    {
        if ($count->items()->where(function ($q) {
            $q->whereNull('counted_quantity')->orWhereNull('stock_at_count')->orWhereNull('counted_version')
                ->orWhereNull('counted_at')->orWhereNull('variance');
        })->exists()) {
            throw ValidationException::withMessages(['items' => ['Count every item, including empty shelves, before approval.']]);
        }
    }

    public function apply(Store $store, StockCount $count, User $operator): void
    {
        $this->complete($count);
        $lines = $count->items()->orderBy('product_id')->get();
        // Counts opened before overlap prevention may already be in review together.
        $other = $store->stockCounts()->whereKeyNot($count->id)->whereIn('status', ['counting', 'review'])->select('id');
        if (StockCountItem::whereIn('stock_count_id', $other)->whereIn('product_id', $lines->pluck('product_id'))->exists()) {
            throw ValidationException::withMessages(['overlap' => ['Cancel the duplicate count before approving.']]);
        }
        $products = $store->products()->whereKey($lines->pluck('product_id'))->orderBy('id')->lockForUpdate()->get()->keyBy('id');
        foreach ($lines as $line) {
            $p = $products->get($line->product_id);
            $this->available($line, $p);
            $delta = StockQuantity::units($line->counted_quantity) - StockQuantity::units($line->stock_at_count);
            $after = StockQuantity::units($p->stock_qty) + $delta;
            if ($p->stock_version < $line->counted_version || $delta !== StockQuantity::units($line->variance) ||
                $after < 0 || ! StockQuantity::fits($line->unit, $after)) {
                throw ValidationException::withMessages(['recount' => ['Review the count after intervening movements.']]);
            }
            if ($delta !== 0) {
                // Move only the difference observed at count time. Later sales and receipts stay posted.
                $this->stock->adjust($p, $delta / 1000, 'correction', $count->name, $operator, 'stock_count', $count->id);
            }
        }
        $balance = DB::table('products')->select('stock_qty')->where('store_id', $store->id)
            ->whereColumn('products.id', 'stock_count_items.product_id');
        DB::table('stock_count_items')->where('stock_count_id', $count->id)->update(['approved_quantity' => $balance]);
    }

    private function available(StockCountItem $line, ?Product $product): void
    {
        if (! $product?->active || ! $product->track_stock || $product->unit !== $line->unit) {
            throw ValidationException::withMessages(['product' => ['Restore the tracked product and its original unit first.']]);
        }
    }
}
