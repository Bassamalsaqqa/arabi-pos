<?php

namespace App\Support;

use App\Models\Store;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Validation\ValidationException;

final class ProductCode
{
    /** Keep punctuation, spaces within the code and leading zeroes intact. */
    public static function digits(string $code): string
    {
        return strtr(trim($code), [
            '٠' => '0', '١' => '1', '٢' => '2', '٣' => '3', '٤' => '4', '٥' => '5', '٦' => '6', '٧' => '7', '٨' => '8', '٩' => '9',
            '۰' => '0', '۱' => '1', '۲' => '2', '۳' => '3', '۴' => '4', '۵' => '5', '۶' => '6', '۷' => '7', '۸' => '8', '۹' => '9',
        ]);
    }

    public static function key(string $code): string
    {
        return mb_strtolower(self::digits($code));
    }

    public static function matches(Store $store, string $code): HasMany
    {
        $key = self::key($code);

        return $store->products()->where(fn (Builder $query) => $query->whereRaw('LOWER(sku) = ?', [$key])
            ->orWhereRaw('LOWER(barcode) = ?', [$key]));
    }

    public static function check(Store $store, array $data, ?string $exceptId = null): void
    {
        foreach (['sku', 'barcode'] as $field) {
            if (! isset($data[$field])) {
                continue;
            }
            $query = self::matches($store, $data[$field]);
            if ($exceptId) {
                $query->whereKeyNot($exceptId);
            }
            if ($query->withTrashed()->exists()) {
                throw ValidationException::withMessages([$field => ['This code already belongs to another product.']]);
            }
        }
    }
}
