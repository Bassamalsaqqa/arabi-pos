<?php

use App\Http\Middleware\EnsureAccountActive;
use App\Http\Middleware\EnsurePlatformAdmin;
use App\Http\Middleware\RequireStoreContext;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware) {
        // This is a JSON API. Unauthenticated requests must never redirect to a
        // web login route that does not exist.
        $middleware->redirectGuestsTo(fn (): ?string => null);
        $middleware->trimStrings(except: ['ownerPassword']);
        $middleware->alias([
            'account.active' => EnsureAccountActive::class,
            'platform.admin' => EnsurePlatformAdmin::class,
            'store.context' => RequireStoreContext::class,
        ]);
    })
    ->withExceptions(function (Exceptions $exceptions) {
        $exceptions->shouldRenderJsonWhen(
            fn (Request $request, Throwable $exception): bool => $request->is('api/*') || $request->expectsJson(),
        );
        $exceptions->render(function (ValidationException $exception, Request $request) {
            if (! $request->is('api/*')) {
                return null;
            }

            return response()->json([
                'error' => [
                    'code' => 'validation_failed',
                    'message' => 'The request data is invalid.',
                    'fields' => $exception->errors(),
                ],
            ], $exception->status);
        });
        $exceptions->render(function (HttpExceptionInterface $exception, Request $request) {
            if (! $request->is('api/*')) {
                return null;
            }

            $status = $exception->getStatusCode();

            return response()->json([
                'error' => [
                    'code' => match ($status) {
                        401 => 'unauthenticated', 403 => 'forbidden', 404 => 'not_found',
                        429 => 'rate_limited', default => 'http_error',
                    },
                    'message' => $exception->getMessage() ?: match ($status) {
                        401 => 'Authentication is required.', 403 => 'This action is forbidden.',
                        404 => 'The requested resource was not found.', 429 => 'Too many requests.',
                        default => 'The request could not be completed.',
                    },
                ],
            ], $status, $exception->getHeaders());
        });
    })->create();
