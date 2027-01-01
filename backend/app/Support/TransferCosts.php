<?php

namespace App\Support;

use App\Models\Product;
use App\Models\Store;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

final class TransferCosts
{
    public static function snapshot(Product $product): array
    {
        // The original decimal is NOT NULL. Only the pair represents the saved value.
        return ['unit_cost_snapshot' => $product->cost ?? 0, 'unit_cost_known' => $product->cost !== null,
            ...CostBasis::snapshot($product)->columns()];
    }

    /** @return array<string, float|null> Source snapshot by transfer item ID. */
    public static function forTransfers(Store $store, iterable $transfers): array
    {
        $costs = $legacy = [];
        foreach ($transfers as $transfer) {
            foreach ($transfer->items as $item) {
                $amount = $item->unit_cost_snapshot;
                $known = $item->unit_cost_known ?? ($amount !== 0.0);
                $costs[$item->id] = $known ? $amount : null;
                if ($transfer->sent_at && $item->unit_cost_known === null && $amount === 0.0) {
                    $legacy[] = $item->id;
                }
            }
        }
        // Full-history requests may span many transfers. Keep the number of bindings bounded.
        foreach (array_chunk($legacy, 500) as $ids) {
            $free = self::freeLines($store)->whereIn('i.id', $ids)->pluck('i.id');
            foreach ($free as $id) {
                $costs[$id] = 0.0;
            }
        }

        return $costs;
    }

    /** @return array<string, float|null> Only transfer movements expose a source cost. */
    public static function forHistory(Store $store, Product $product, Collection $movements): array
    {
        $costs = $receipts = $returns = [];
        foreach ($movements as $row) {
            if (! in_array($row->reason, ['transfer_out', 'transfer_in', 'transfer_return'], true)) {
                continue;
            }
            $costs[$row->id] = $row->unit_cost_snapshot;
            if ($row->reason === 'transfer_out' || $row->unit_cost_snapshot !== 0.0 || $row->cost_basis_units !== null) {
                continue;
            }
            // A receipt or return posted before the fix may have copied a placeholder zero.
            $costs[$row->id] = null;
            if ($row->reason === 'transfer_in' && $row->reference_type === 'inventory_transfer_receipt') {
                $receipts[$row->reference_id] = $row->id;
            }
            if ($row->reason === 'transfer_return' && $row->reference_type === 'inventory_transfer_resolution') {
                $returns[$row->reference_id] = $row->id;
            }
        }
        if ($receipts) {
            $free = self::freeLines($store)
                ->join('inventory_transfer_receipt_items as ri', 'ri.inventory_transfer_item_id', '=', 'i.id')
                ->join('inventory_transfer_receipts as r', 'r.id', '=', 'ri.inventory_transfer_receipt_id')
                ->whereColumn('r.inventory_transfer_id', 't.id')->whereColumn('r.destination_store_id', 't.destination_store_id')
                ->whereColumn('ri.destination_product_id', 'i.destination_product_id')
                ->where('r.destination_store_id', $store->id)->where('ri.destination_product_id', $product->id)
                ->whereIn('r.id', array_keys($receipts))->groupBy('r.id')->pluck('r.id');
            foreach ($free as $id) {
                $costs[$receipts[$id]] = 0.0;
            }
        }
        if ($returns) {
            $free = self::freeLines($store)
                ->join('inventory_transfer_resolutions as r', 'r.inventory_transfer_item_id', '=', 'i.id')
                ->whereColumn('r.inventory_transfer_id', 't.id')->whereColumn('r.store_id', 't.source_store_id')
                ->where('r.action', 'returned')->where('r.store_id', $store->id)->where('i.source_product_id', $product->id)
                ->whereIn('r.id', array_keys($returns))->groupBy('r.id')->pluck('r.id');
            foreach ($free as $id) {
                $costs[$returns[$id]] = 0.0;
            }
        }

        return $costs;
    }

    /** Transit losses belong to the sender, even when the receiver recorded the damage. */
    public static function losses(Store $store, array $bounds): Collection
    {
        $free = self::freeLines($store)->select('i.id')->whereColumn('i.id', 'line.id');

        return DB::table('inventory_transfers as transfer')
            ->join('inventory_transfer_items as line', 'line.inventory_transfer_id', '=', 'transfer.id')
            ->join('inventory_transfer_resolutions as r', function ($join) {
                $join->on('r.inventory_transfer_item_id', '=', 'line.id')->on('r.inventory_transfer_id', '=', 'transfer.id');
            })
            ->where('transfer.tenant_id', $store->tenant_id)->where('transfer.source_store_id', $store->id)
            ->whereNotNull('transfer.sent_at')->whereBetween('r.created_at', $bounds)
            ->whereIn('r.action', ['damaged', 'missing'])
            ->selectRaw('ROUND(r.quantity * 1000) AS units, line.cost_basis_units, line.cost_basis_cents,
                CASE WHEN line.unit_cost_known = 1 THEN line.unit_cost_snapshot
                     WHEN line.unit_cost_known IS NULL AND (line.unit_cost_snapshot <> 0 OR EXISTS ('.$free->toSql().'))
                     THEN line.unit_cost_snapshot END AS unit_cost_snapshot', $free->getBindings())->get();
    }

    /** Only one matching source dispatch can verify a legacy zero. Never infer it from today's catalog. */
    private static function freeLines(Store $store): Builder
    {
        return DB::table('inventory_transfer_items as i')
            ->join('inventory_transfers as t', 't.id', '=', 'i.inventory_transfer_id')
            ->join('stock_movements as m', 'm.reference_id', '=', 't.id')
            ->where('t.tenant_id', $store->tenant_id)->whereNotNull('t.sent_at')
            ->where(fn ($q) => $q->where('t.source_store_id', $store->id)->orWhere('t.destination_store_id', $store->id))
            ->where('m.reference_type', 'inventory_transfer')->where('m.reason', 'transfer_out')
            ->whereColumn('m.store_id', 't.source_store_id')->whereColumn('m.product_id', 'i.source_product_id')
            ->where('i.sent_quantity', '>', 0)->where('i.unit_cost_snapshot', 0)->whereNull('i.cost_basis_units')
            ->where(fn ($q) => $q->whereNull('i.unit_cost_known')->orWhere('i.unit_cost_known', true))
            ->groupBy('i.id')
            ->havingRaw('COUNT(*) = 1 AND MAX(m.unit_cost_snapshot) = 0 AND MAX(m.delta) = -MAX(i.sent_quantity)');
    }
}
