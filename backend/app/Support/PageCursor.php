<?php

namespace App\Support;

use Illuminate\Http\Request;
use Illuminate\Pagination\Cursor;
use Illuminate\Validation\ValidationException;

final class PageCursor
{
    public static function read(Request $request, string ...$columns): ?Cursor
    {
        if (! $request->filled('cursor')) {
            return null;
        }
        $encoded = $request->validate(['cursor' => ['string', 'max:4096']])['cursor'];
        $values = json_decode(base64_decode(strtr($encoded, '-_', '+/'), true) ?: '', true);
        if (! is_array($values) || ($values['_pointsToNextItems'] ?? null) !== true) {
            throw ValidationException::withMessages(['cursor' => ['Invalid page cursor.']]);
        }
        foreach ($columns as $column) {
            if (! is_string($values[$column] ?? null)) {
                throw ValidationException::withMessages(['cursor' => ['Invalid page cursor.']]);
            }
        }

        return new Cursor(array_intersect_key($values, array_flip($columns)), true);
    }
}
