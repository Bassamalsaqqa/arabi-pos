<?php

use App\Http\Controllers\Api\Admin\AdminAuthController;
use App\Http\Controllers\Api\Admin\TenantController;
use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\StoreController;
use App\Http\Controllers\Api\UserController;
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

    Route::post('/auth/login', [AuthController::class, 'login'])->middleware('throttle:5,1');
    Route::post('/admin/auth/login', [AdminAuthController::class, 'login'])->middleware('throttle:5,1');

    Route::prefix('admin')->middleware(['auth:sanctum', 'platform.admin'])->group(function (): void {
        Route::get('/auth/me', [AdminAuthController::class, 'me']);
        Route::post('/auth/logout', [AdminAuthController::class, 'logout']);
        Route::get('/tenants', [TenantController::class, 'index']);
        Route::post('/tenants', [TenantController::class, 'store']);
        Route::get('/tenants/{tenantId}', [TenantController::class, 'show']);
        Route::patch('/tenants/{tenantId}', [TenantController::class, 'update']);
        Route::post('/tenants/{tenantId}/stores', [TenantController::class, 'createStore']);
    });

    Route::middleware(['auth:sanctum', 'account.active'])->group(function (): void {
        Route::get('/auth/me', [AuthController::class, 'me']);
        Route::get('/auth/stores', [AuthController::class, 'stores']);
        Route::post('/auth/select-store', [AuthController::class, 'selectStore']);
        Route::post('/auth/logout', [AuthController::class, 'logout']);

        Route::middleware('store.context')->group(function (): void {
            Route::get('/store', [StoreController::class, 'show']);
            Route::patch('/store', [StoreController::class, 'update']);
            Route::get('/store/settings', [StoreController::class, 'settings']);
            Route::patch('/store/settings', [StoreController::class, 'updateSettings']);
            Route::get('/users', [UserController::class, 'index']);
            Route::post('/users', [UserController::class, 'store']);
            Route::patch('/users/{userId}', [UserController::class, 'update']);
        });
    });
});
