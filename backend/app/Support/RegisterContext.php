<?php

namespace App\Support;

use App\Models\Register;
use App\Models\Store;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;
use Laravel\Sanctum\PersonalAccessToken;

class RegisterContext
{
    public static function requireIfConfigured(Request $request, Store $store): ?Register
    {
        return self::forUser($request->user(), $store);
    }

    public static function forTicket(User $user, Store $store, array $ticket): ?Register
    {
        $register = self::forUser($user, $store, true);
        if (array_key_exists('expectedRegisterId', $ticket) && $register?->id !== $ticket['expectedRegisterId']) {
            throw ValidationException::withMessages(['register' => ['The active register has changed. Check the device before taking payment.']]);
        }

        return $register;
    }

    public static function forUser(User $user, Store $store, bool $lock = false): ?Register
    {
        $token = $user->currentAccessToken();
        $registerId = $token?->register_id;
        if ($lock && $token instanceof PersonalAccessToken) {
            $current = $user->tokens()->whereKey($token->id)->lockForUpdate()->first(['id', 'register_id']);
            abort_unless($current, 401);
            if ($current->register_id !== $registerId) {
                throw ValidationException::withMessages(['register' => ['The active register has changed.']]);
            }
        }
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
