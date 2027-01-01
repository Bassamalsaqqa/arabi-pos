<?php

namespace App\Support;

use App\Models\InventoryTransfer;
use App\Models\InventoryTransferItem;
use App\Models\Product;
use App\Models\Store;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

final class TransferProducts
{
    private array $codes = [];

    public function __construct(Store $destination, iterable $lines, bool $lock = true)
    {
        $codes = [];
        foreach ($lines as $line) {
            foreach ([$line->sku, $line->barcode] as $code) {
                if ($code !== null && $code !== '') {
                    $codes[] = ProductCode::key($code);
                }
            }
        }
        $codes = array_values(array_unique($codes));
        if (! $codes) {
            return;
        }
        $matches = $destination->products()->where('active', true)
            ->where(fn ($q) => $q->whereIn(DB::raw('LOWER(sku)'), $codes)->orWhereIn(DB::raw('LOWER(barcode)'), $codes))
            ->orderBy('id')->when($lock, fn ($q) => $q->lockForUpdate())->get();
        foreach ($matches as $p) {
            foreach ([$p->sku, $p->barcode] as $code) {
                if ($code !== null && $code !== '') {
                    $this->codes[ProductCode::key($code)][$p->id] = $p;
                }
            }
        }
    }

    public function match(Product|InventoryTransferItem $source): ?Product
    {
        $matches = [];
        foreach ([$source->sku, $source->barcode] as $code) {
            if ($code !== null && $code !== '') {
                $matches += $this->codes[ProductCode::key($code)] ?? [];
            }
        }
        if (count($matches) !== 1) {
            return null;
        }
        $candidate = reset($matches);
        if (! $candidate->track_stock || $candidate->unit !== $source->unit) {
            return null;
        }
        $agrees = false;
        foreach (['sku', 'barcode'] as $column) {
            $from = ProductCode::key($source->$column ?? '');
            $to = ProductCode::key($candidate->$column ?? '');
            if ($from !== '' && $to !== '') {
                if ($from !== $to) {
                    return null;
                }
                $agrees = true;
            }
        }

        return $agrees ? $candidate : null;
    }

    public static function draft(Store $source, Store $destination, InventoryTransfer $transfer, array $inputs): void
    {
        $products = $source->products()->whereKey(array_column($inputs, 'productId'))->where('active', true)->where('track_stock', true)
            ->orderBy('id')->lockForUpdate()->get()->keyBy('id');
        if ($products->count() !== count($inputs)) {
            self::unmatched();
        }
        ProductCode::verifyScans($source, $inputs);
        $lookup = new self($destination, $products, false);
        foreach ($inputs as $index => $input) {
            $product = $products->get($input['productId']);
            if (isset($input['expectedSaleUnit']) && $input['expectedSaleUnit'] !== $product->unit) {
                throw ValidationException::withMessages(["items.$index.expectedSaleUnit" => ['Review the current sale unit.']]);
            }
            $quantity = StockQuantity::units($input['quantity']);
            StockQuantity::check("items.$index.quantity", $product->unit, $quantity);
            $transfer->items()->create([
                'source_product_id' => $product->id, 'destination_product_id' => $lookup->match($product)?->id,
                'product_name' => $product->name, 'product_name_ar' => $product->name_ar, 'sku' => $product->sku, 'barcode' => $product->barcode,
                'unit' => $product->unit, 'requested_quantity' => $quantity / 1000,
                ...TransferCosts::snapshot($product),
            ]);
        }
    }

    public static function dispatch(Store $source, Store $destination, InventoryTransfer $transfer, StockService $stock, User $user): void
    {
        $items = $transfer->items;
        $products = $source->products()->whereKey($items->pluck('source_product_id'))->where('active', true)->where('track_stock', true)
            ->orderBy('id')->lockForUpdate()->get()->keyBy('id');
        // Both saved identifiers drive branch matching. A second owner can appear
        // without changing either value on the selected source product.
        ProductCode::verifyScans($source, $items->map(fn ($item) => [
            'productId' => $item->source_product_id,
            'scannedCodes' => array_filter([$item->sku, $item->barcode], fn ($code) => $code !== null && $code !== ''),
        ])->all(), 'items');
        $lookup = new self($destination, $items);
        $matched = [];
        foreach ($items as $item) {
            $product = $products->get($item->source_product_id);
            $match = $lookup->match($item);
            if (! $product || $item->unit !== $product->unit || $item->barcode !== $product->barcode || $item->sku !== $product->sku ||
                ! $match || isset($matched[$match->id]) || ($item->destination_product_id && $match->id !== $item->destination_product_id)) {
                self::unmatched();
            }
            $matched[$match->id] = true;
            $item->update([
                'destination_product_id' => $match->id, 'sent_quantity' => $item->requested_quantity,
                ...TransferCosts::snapshot($product),
            ]);
            $stock->adjust($product, -$item->requested_quantity, 'transfer_out', $transfer->transfer_number, $user, 'inventory_transfer', $transfer->id);
        }
    }

    public static function unmatched(): never
    {
        throw ValidationException::withMessages(['items' => ['Check product codes, tracking and units in both branches.']]);
    }
}
