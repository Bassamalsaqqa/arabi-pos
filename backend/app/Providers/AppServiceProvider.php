<?php

namespace App\Providers;

use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        //
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        RateLimiter::for('api', function (Request $request): Limit {
            $identity = $request->user()?->getAuthIdentifier();

            $key = $identity ? "user:$identity" : "ip:{$request->ip()}";

            // Even rejected or malformed questions must leave the selling allowance intact.
            return Limit::perMinute(180)->by($request->routeIs('shop.questions') ? "questions:$key" : $key);
        });
        RateLimiter::for('public-menu', fn (Request $request): Limit => Limit::perMinute(60)->by("menu:{$request->ip()}"));
    }
}
