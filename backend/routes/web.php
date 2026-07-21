<?php

use Illuminate\Support\Facades\Route;

Route::get('/', function () {
    return response()->json([
        'data' => [
            'service' => 'arabi-pos-api',
            'api' => '/api/v1',
        ],
    ]);
});
