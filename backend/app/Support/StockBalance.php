<?php

namespace App\Support;

use App\Models\Product;
use Illuminate\Support\Facades\DB;

/** Reconcile the recorded shelf balance without inventing an opening for older stock. */
final class StockBalance
{
    public static function forProduct(Product $product): array
    {
        $groups = $product->stockMovements()->where('store_id', $product->store_id)
            ->select('reason', 'reference_type')
            ->selectRaw('SUM(ROUND(delta * 1000)) AS units')
            ->selectRaw('SUM(CASE WHEN reference_id IS NULL OR reference_type IS NULL THEN 1 ELSE 0 END) AS unlinked')
            ->groupBy('reason', 'reference_type')->get();
        $changes = [];
        $missing = 0;
        foreach ($groups as $movement) {
            $key = match ($movement->reference_type) {
                'opening', 'catalog_import' => 'opening',
                'stock_count' => 'count',
                default => $movement->reason,
            };
            $changes[$key] = ($changes[$key] ?? 0) + (int) $movement->units;
            $missing += (int) $movement->unlinked;
        }
        $net = array_sum($changes);
        $damaged = DB::table('order_items as i')->join('orders as o', 'o.id', '=', 'i.order_id')
            ->where('o.store_id', $product->store_id)->where('i.product_id', $product->id)
            ->where('i.return_disposition', 'damaged')->whereNotNull('i.refund_of_order_item_id')
            ->sum(DB::raw('ROUND(-i.quantity * 1000)'));

        return [
            'stockQty' => $product->stock_qty, 'net' => $net / 1000,
            'unexplained' => (StockQuantity::units($product->stock_qty) - $net) / 1000,
            'missingSources' => $missing, 'returnedDamaged' => $damaged / 1000,
            'changes' => (object) array_map(fn ($units) => $units / 1000, $changes),
        ] + self::transit($product);
    }

    /** An unresolved rejection still travels. Attribute transit losses once, at the source. */
    private static function transit(Product $product): array
    {
        $result = ['outgoing' => 0, 'incoming' => 0, 'lost' => 0, 'broken' => 0];
        foreach (['source' => 'outgoing', 'destination' => 'incoming'] as $side => $key) {
            $lines = DB::table('inventory_transfer_items as i')->join('inventory_transfers as t', 't.id', '=', 'i.inventory_transfer_id')
                ->where("t.{$side}_store_id", $product->store_id)->where("i.{$side}_product_id", $product->id)->whereNotNull('t.sent_at');
            $units = (int) (clone $lines)->sum(DB::raw('ROUND((i.sent_quantity - i.received_quantity) * 1000)'));
            $losses = $lines->join('inventory_transfer_resolutions as r', function ($join) {
                $join->on('r.inventory_transfer_item_id', '=', 'i.id')->on('r.inventory_transfer_id', '=', 't.id');
            })->whereIn('r.action', ['returned', 'damaged', 'missing'])->groupBy('r.action')
                ->pluck(DB::raw('SUM(ROUND(r.quantity * 1000)) AS units'), 'r.action');
            $result[$key] = ($units - $losses->sum()) / 1000;
            if ($side === 'source') {
                $result['lost'] = ($losses['missing'] ?? 0) / 1000;
                $result['broken'] = ($losses['damaged'] ?? 0) / 1000;
            }
        }

        return $result;
    }
}
