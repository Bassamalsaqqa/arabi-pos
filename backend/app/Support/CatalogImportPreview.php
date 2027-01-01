<?php

namespace App\Support;

use App\Models\Product;
use App\Models\Store;

final class CatalogImportPreview
{
    private const FIELDS = ['name', 'nameAr', 'category', 'price', 'cost', 'sku', 'barcode', 'active', 'soldOut', 'trackStock',
        'lowStockThreshold', 'unit', 'productType', 'openingQty', 'costAmount', 'costQuantity'];

    public function inspect(Store $store, array $rows, string $policy): array
    {
        $categories = [];
        foreach ($store->categories()->where('active', true)->get(['id', 'name', 'name_ar']) as $category) {
            foreach ([$category->name, $category->name_ar] as $name) {
                if ($name !== null && trim($name) !== '') {
                    $categories[mb_strtolower(trim($name))][$category->id] = $category->id;
                }
            }
        }
        $byCode = $withoutCode = [];
        $products = $store->products()->withTrashed()->get(['id', 'category_id', 'name', 'name_ar', 'sku', 'barcode', 'price', 'cost',
            'cost_basis_cents', 'cost_basis_units', 'active', 'sold_out', 'track_stock', 'low_stock_threshold', 'unit', 'product_type', 'deleted_at']);
        foreach ($products as $product) {
            foreach ([$product->sku, $product->barcode] as $code) {
                if ($code !== null && $code !== '') {
                    $byCode[ProductCode::key($code)][$product->id] = $product;
                }
            }
            $withoutCode[$product->category_id.'/'.mb_strtolower(trim($product->name))] = true;
        }

        $seen = $targets = $inspected = [];
        $summary = ['create' => 0, 'update' => 0, 'invalid' => 0, 'total' => count($rows)];
        foreach ($rows as $index => $row) {
            $errors = [];
            $values = [];
            foreach ($row as $field => $value) {
                if (! in_array($field, self::FIELDS, true) || (! is_scalar($value) && $value !== null)) {
                    $errors[] = 'unsupported_column';
                } elseif ($value !== null && (is_bool($value) || trim((string) $value) !== '')) {
                    $values[$field] = is_bool($value) ? ($value ? 'true' : 'false') : trim((string) $value);
                }
            }
            $data = ['name' => $values['name'] ?? ''];
            if (isset($values['nameAr'])) {
                $data['nameAr'] = $values['nameAr'];
            }
            if ($data['name'] === '' || mb_strlen($data['name']) > 160 || mb_strlen($data['nameAr'] ?? '') > 160) {
                $errors[] = 'name_required';
            }
            $category = $categories[mb_strtolower($values['category'] ?? '')] ?? [];
            if (count($category) !== 1) {
                $errors[] = $category ? 'category_ambiguous' : 'category_not_found';
            }
            $data['categoryId'] = reset($category) ?: null;

            foreach (['price', 'cost', 'lowStockThreshold', 'openingQty', 'costAmount', 'costQuantity'] as $field) {
                if ($field !== 'price' && ! isset($values[$field])) {
                    continue;
                }
                $amount = in_array($field, ['price', 'cost', 'costAmount'], true);
                // A comma and three digits can be a thousands group. Never infer a quantity from it.
                $number = str_replace($amount ? ['٫', '،'] : ['٫'], '.', ProductCode::digits($values[$field] ?? ''));
                if (! preg_match($amount ? '/^\d{1,10}(?:\.\d{1,2})?$/D' : '/^\d{1,9}(?:\.\d{1,3})?$/D', $number)) {
                    $errors[] = in_array($field, ['costAmount', 'costQuantity'], true) ? 'cost_basis_invalid' : $field.'_invalid';
                } else {
                    $data[$field] = (float) $number;
                }
            }

            $matches = $codes = [];
            foreach (['sku', 'barcode'] as $field) {
                if (! isset($values[$field])) {
                    continue;
                }
                $data[$field] = ProductCode::digits($values[$field]);
                $key = ProductCode::key($data[$field]);
                if (mb_strlen($key) > 80 || preg_match('/[\x00-\x1F]/', $key)) {
                    $errors[] = 'code_invalid';
                }
                if (isset($seen[$key])) {
                    $errors[] = 'code_duplicate_in_file';
                }
                $codes[$key] = true;
                $matches += $byCode[$key] ?? [];
            }
            $seen += $codes;
            if (count($matches) > 1) {
                $errors[] = 'codes_match_different_products';
            }
            $product = reset($matches) ?: null;
            if ($product) {
                if (! $product->active || $product->trashed()) {
                    $errors[] = 'archived_product';
                } elseif ($policy !== 'update') {
                    $errors[] = 'existing_product';
                } elseif (isset($targets[$product->id])) {
                    $errors[] = 'duplicate_target';
                }
                $targets[$product->id] = true;
                if (isset($data['openingQty'])) {
                    $errors[] = 'opening_existing';
                }
            } elseif (! $codes) {
                $key = $data['categoryId'].'/'.mb_strtolower($data['name']);
                if (isset($withoutCode[$key])) {
                    $errors[] = 'name_needs_code';
                }
                $withoutCode[$key] = true;
            }
            foreach (['active', 'soldOut', 'trackStock'] as $field) {
                if (! isset($values[$field])) {
                    continue;
                }
                $value = match (mb_strtolower(ProductCode::digits($values[$field]))) {
                    'true','yes','y','1','نعم' => true,
                    'false','no','n','0','لا' => false,
                    default => null,
                };
                if ($value === null) {
                    $errors[] = 'boolean_invalid';
                } else {
                    $data[$field] = $value;
                }
            }
            foreach (['unit' => ['piece', 'box', 'kg', 'liter'], 'productType' => ['retail_item', 'prepared_item', 'service']] as $field => $allowed) {
                if (isset($values[$field])) {
                    $data[$field] = $values[$field];
                    if (! in_array($values[$field], $allowed, true)) {
                        $errors[] = $field.'_invalid';
                    }
                }
            }
            $unit = $data['unit'] ?? $product?->unit ?? 'piece';
            if (isset($values['costAmount']) || isset($values['costQuantity'])) {
                $amountCents = Money::cents($data['costAmount'] ?? 0);
                $quantityUnits = StockQuantity::units($data['costQuantity'] ?? 0);
                unset($data['costAmount'], $data['costQuantity']);
                if (isset($values['cost']) || ! $amountCents || ! $quantityUnits || ! StockQuantity::fits($unit, $quantityUnits)
                    || Money::prorate($amountCents, 1000, $quantityUnits) > Money::MAX_CENTS) {
                    $errors[] = 'cost_basis_invalid';
                } elseif ($product && ! CostBasis::snapshot($product)->matchesPreview(compact('amountCents', 'quantityUnits'))) {
                    $errors[] = 'cost_basis_conflict';
                } else {
                    $data['cost'] = Money::decimal(Money::prorate($amountCents, 1000, $quantityUnits));
                    if (($amountCents * 1000) % $quantityUnits !== 0) {
                        $data['costBasis'] = ['amount' => Money::decimal($amountCents), 'quantity' => $quantityUnits / 1000];
                    }
                }
            }
            if ($product && ($unit !== $product->unit || ($data['trackStock'] ?? $product->track_stock) !== $product->track_stock || ! ($data['active'] ?? true))) {
                $errors[] = 'edit_tracking_separately';
            }
            foreach (['openingQty', 'lowStockThreshold'] as $field) {
                if (isset($data[$field]) && ! StockQuantity::fits($unit, StockQuantity::units($data[$field]))) {
                    $errors[] = $field.'_invalid';
                }
            }
            if (($data['openingQty'] ?? 0) > 0 && (! ($data['active'] ?? true) || ! ($data['trackStock'] ?? false))) {
                $errors[] = 'opening_tracking';
            }

            $action = $errors ? 'invalid' : ($product ? 'update' : 'create');
            $summary[$action]++;
            $inspected[] = [
                'row' => $index + 2, 'action' => $action, 'productId' => $product?->id, 'errors' => array_values(array_unique($errors)),
                'data' => $data, 'previous' => $product ? $this->previous($product) : null,
            ];
        }
        $digest = hash('sha256', json_encode([$store->id, $policy, $inspected], JSON_THROW_ON_ERROR));

        return ['previewId' => $digest, 'rows' => $inspected, 'summary' => $summary, 'applied' => false];
    }

    private function previous(Product $product): array
    {
        return [
            'name' => $product->name, 'nameAr' => $product->name_ar, 'categoryId' => $product->category_id,
            'price' => $product->price, ...CatalogPayload::cost($product), 'sku' => $product->sku, 'barcode' => $product->barcode,
            'active' => $product->active, 'soldOut' => $product->sold_out, 'unit' => $product->unit, 'productType' => $product->product_type,
            'trackStock' => $product->track_stock, 'lowStockThreshold' => $product->low_stock_threshold,
        ];
    }
}
