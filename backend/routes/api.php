<?php

use Illuminate\Support\Facades\Route;

Route::prefix('v1')->group(function (): void {
    Route::get('/health', function () {
        return response()->json([
            'data' => [
                'status' => 'ok',
                'service' => 'arabi-pos-api',
                'version' => 1,
                'timestamp' => now()->utc()->toIso8601String(),
            ],
        ]);
    })->name('api.v1.health');
});

