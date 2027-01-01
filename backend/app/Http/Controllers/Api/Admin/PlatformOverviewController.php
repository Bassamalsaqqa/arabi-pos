<?php

namespace App\Http\Controllers\Api\Admin;

use App\Http\Controllers\Controller;
use App\Support\PlatformOverview;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;

final class PlatformOverviewController extends Controller
{
    public function __invoke(): JsonResponse
    {
        return response()->json(['data' => DB::transaction(fn () => PlatformOverview::totals())])
            ->header('Cache-Control', 'private, no-store');
    }
}
