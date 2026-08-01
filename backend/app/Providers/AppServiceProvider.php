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

            return Limit::perMinute(180)->by($identity ? "user:$identity" : "ip:{$request->ip()}");
        });
        RateLimiter::for('public-menu', fn (Request $request): Limit => Limit::perMinute(60)->by("menu:{$request->ip()}"));
    }
}
