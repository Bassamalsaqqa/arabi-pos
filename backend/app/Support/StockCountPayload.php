<?php

namespace App\Support;

use App\Models\StockCount;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

final class StockCountPayload
{
    public static function summary(StockCount $count, ?int $total = null, ?int $counted = null): array
    {
        return [
            'id' => $count->id, 'storeId' => $count->store_id, 'name' => $count->name, 'type' => $count->type,
            'status' => $count->status, 'notes' => $count->notes, 'createdAt' => $count->created_at->toISOString(),
            'startedAt' => $count->started_at?->toISOString(), 'submittedAt' => $count->submitted_at?->toISOString(),
            'approvedAt' => $count->approved_at?->toISOString(), 'cancelledAt' => $count->cancelled_at?->toISOString(),
            'reviewVersion' => $count->review_version,
            'totalLines' => (int) ($total ?? $count->total_lines),
            'countedLines' => (int) ($counted ?? $count->counted_lines),
        ];
    }

    public static function detail(StockCount $count): array
    {
        $items = self::lines($count)->orderBy('i.product_name')->orderBy('i.id')->get()->map(self::format(...));

        return [
            ...self::summary($count, $items->count(), $items->whereNotNull('countedQuantity')->count()),
            'items' => $items,
        ];
    }

    public static function line(StockCount $count, string $itemId): array
    {
        return self::format(self::lines($count)->where('i.id', $itemId)->firstOrFail());
    }

    /** Replays return the current rows, in command order, even after another count edit. */
    public static function observed(StockCount $count, array $ids): array
    {
        if (! $ids) {
            return [];
        }
        $rows = self::lines($count)->whereIn('i.id', $ids)->get()->keyBy('id');
        abort_unless($rows->count() === count($ids), 404);

        return array_map(fn (string $id) => self::format($rows->get($id)), $ids);
    }

    private static function lines(StockCount $count): Builder
    {
        $query = DB::table('stock_count_items as i')
            ->where('i.stock_count_id', $count->id)
            ->join('products as p', fn ($q) => $q->on('p.id', 'i.product_id')->where('p.store_id', $count->store_id))
            ->select('i.*', 'p.stock_qty', 'p.stock_version', 'p.unit as current_unit', 'p.active', 'p.track_stock', 'p.deleted_at');

        return $count->status === 'counting'
            ? $query->addSelect('p.sku as current_sku', 'p.barcode as current_barcode', 'p.name as current_name', 'p.name_ar as current_ar')
            : $query;
    }

    private static function format(object $row): array
    {
        $open = property_exists($row, 'current_sku');

        return [
            'id' => $row->id, 'productId' => $row->product_id, 'productName' => $open ? $row->current_name : $row->product_name,
            'productNameAr' => $open ? $row->current_ar : $row->product_name_ar, 'sku' => $open ? $row->current_sku : $row->sku,
            'barcode' => $open ? $row->current_barcode : $row->barcode, 'unit' => $row->unit,
            'expectedQuantity' => (float) $row->expected_quantity,
            'countedQuantity' => $row->counted_quantity === null ? null : (float) $row->counted_quantity,
            'approvedQuantity' => $row->approved_quantity === null ? null : (float) $row->approved_quantity,
            'variance' => $row->variance === null ? null : (float) $row->variance,
            'atCount' => $row->stock_at_count === null ? null : (float) $row->stock_at_count,
            'countedAt' => $row->counted_at ? str_replace(' ', 'T', $row->counted_at).'Z' : null,
            'revision' => (int) $row->revision, 'countedVersion' => $row->counted_version === null ? null : (int) $row->counted_version,
            'stockVersion' => (int) $row->stock_version, 'currentQuantity' => (float) $row->stock_qty,
            'available' => ! $row->deleted_at && $row->active && $row->track_stock && $row->unit === $row->current_unit,
        ];
    }
}
