<?php

namespace App\Support;

use App\Models\Register;
use App\Models\Store;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

class RegisterContext
{
    public static function requireIfConfigured(Request $request, Store $store): ?Register
    {
        $registerId = $request->user()->currentAccessToken()?->register_id;
        if (! $registerId) {
            if ($store->registers()->where('active', true)->exists()) {
                throw ValidationException::withMessages([
                    'register' => ['An active register must be selected before using POS operations.'],
                ]);
            }

            return null;
        }

        $register = $store->registers()->whereKey($registerId)->where('active', true)->first();
        if (! $register) {
            throw ValidationException::withMessages([
                'register' => ['The selected register is inactive or unavailable.'],
            ]);
        }
        $register->update(['last_seen_at' => now()]);

        return $register;
    }
}
