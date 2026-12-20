<?php

namespace App\Support;

use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

final class Posting
{
    public static function hash(Request $request, string $target, array $data): string
    {
        ksort($data);

        return hash('sha256', json_encode([
            $request->user()->id, $request->user()->currentAccessToken()?->register_id,
            $target, $data,
        ], JSON_THROW_ON_ERROR));
    }

    public static function assertRetry(?string $stored, string $submitted): void
    {
        if (! hash_equals((string) $stored, $submitted)) {
            throw ValidationException::withMessages(['idempotencyKey' => ['This action has already been recorded with different details.']]);
        }
    }
}
