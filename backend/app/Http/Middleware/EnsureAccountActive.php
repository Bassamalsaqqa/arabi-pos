<?php

namespace App\Http\Middleware;

use App\Models\User;
use Closure;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class EnsureAccountActive
{
    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();
        $tenant = $user?->tenant;

        if (! $user?->active || ! $tenant || $tenant->status === 'suspended') {
            if ($user instanceof User) {
                $user->currentAccessToken()?->delete();
            }

            return new JsonResponse([
                'error' => [
                    'code' => $tenant?->status === 'suspended' ? 'tenant_suspended' : 'account_inactive',
                    'message' => 'This account is not active.',
                ],
            ], 403);
        }

        return $next($request);
    }
}
