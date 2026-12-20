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

    public static function assertRetry(?string $stored, string $submitted, ?array $legacy = null): void
    {
        // Only callers that established the original actor, device and target
        // from stored columns may supply a pre-upgrade payload.
        if ($legacy !== null && hash_equals((string) $stored, hash('sha256', json_encode($legacy, JSON_THROW_ON_ERROR)))) {
            return;
        }
        if (! hash_equals((string) $stored, $submitted)) {
            throw ValidationException::withMessages(['idempotencyKey' => ['This action has already been recorded with different details.']]);
        }
    }
}
