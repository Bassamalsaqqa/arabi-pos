<?php

namespace App\Support;

use App\Models\Register;
use App\Models\Store;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

class RegisterContext
{
    public static function requireIfConfigured(Request $request, Store $store): ?Register
    {
        return self::forUser($request->user(), $store);
    }

    public static function forUser(User $user, Store $store, bool $lock = false): ?Register
    {
        $registerId = $user->currentAccessToken()?->register_id;
        $registers = $store->registers();
        if ($lock) {
            $registers->lockForUpdate();
        }
        if (! $registerId) {
            if ($registers->first(['id'])) {
                throw ValidationException::withMessages([
                    'register' => ['An active register must be selected before using POS operations.'],
                ]);
            }

            return null;
        }

        $register = $registers->whereKey($registerId)->where('active', true)->first();
        if (! $register) {
            throw ValidationException::withMessages([
                'register' => ['The selected register is inactive or unavailable.'],
            ]);
        }

        return $register;
    }
}
