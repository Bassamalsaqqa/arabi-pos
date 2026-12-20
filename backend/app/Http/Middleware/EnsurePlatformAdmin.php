<?php

namespace App\Http\Middleware;

use App\Models\PlatformAdmin;
use Closure;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class EnsurePlatformAdmin
{
    public function handle(Request $request, Closure $next): Response
    {
        $admin = $request->user();
        if (! $admin instanceof PlatformAdmin || ! $admin->active || ! $admin->tokenCan('admin.tenants.manage')) {
            if ($admin instanceof PlatformAdmin) {
                $admin->currentAccessToken()?->delete();
            }

            return new JsonResponse([
                'error' => ['code' => 'admin_forbidden', 'message' => 'Platform administrator access is required.'],
            ], 403);
        }

        return $next($request);
    }
}
