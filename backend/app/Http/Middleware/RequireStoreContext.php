<?php

namespace App\Http\Middleware;

use App\Models\Store;
use App\Support\RoleAbilities;
use Closure;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class RequireStoreContext
{
    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();
        $token = $user?->currentAccessToken();
        $storeAbility = collect($token?->abilities ?? [])->first(
            fn (string $ability): bool => str_starts_with($ability, 'store:'),
        );
        $storeId = $storeAbility ? substr($storeAbility, 6) : null;

        $store = $storeId
            ? $user->stores()->whereKey($storeId)->where('stores.tenant_id', $user->tenant_id)->first()
            : null;

        if (! $store) {
            return new JsonResponse([
                'error' => ['code' => 'store_context_required', 'message' => 'Select an accessible store first.'],
            ], 409);
        }

        // A long-lived token may predate a branch-role change.
        $allowed = [...RoleAbilities::for($store->pivot->role), 'store:'.$store->id];
        if (array_diff($token->abilities, $allowed)) {
            $token->delete();

            return new JsonResponse([
                'error' => ['code' => 'role_changed', 'message' => 'Your permissions changed. Sign in again.'],
            ], 403);
        }

        app()->instance(Store::class, $store);
        $request->attributes->set('store', $store);

        return $next($request);
    }
}
