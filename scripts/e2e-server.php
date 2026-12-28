<?php

use Monolog\Formatter\LineFormatter;
use Monolog\LogRecord;

// Keep the normal Laravel router and entry point. Only this test server loads
// the formatter, so even the first failed request can be diagnosed safely.
require_once __DIR__.'/../backend/vendor/autoload.php';

final class E2eExceptionFormatter extends LineFormatter
{
    public function format(LogRecord $record): string
    {
        $error = $record->context['exception'] ?? null;
        if (! $error instanceof Throwable) {
            return '';
        }

        // Never print messages, SQL, bindings, raw URLs, request or log context.
        $request = app()->bound('request') ? request() : null;
        $route = $request?->route()?->uri() ?? 'unknown';
        $method = $request?->method() ?? 'unknown';
        $class = $error::class;
        $sql = '-';
        if ($error instanceof PDOException && isset($error->errorInfo[0], $error->errorInfo[1])) {
            $sql = $error->errorInfo[0].'/'.$error->errorInfo[1];
        }
        $location = '-';
        $root = dirname(__DIR__).'/backend/';
        $origin = ['file' => $error->getFile(), 'line' => $error->getLine()];
        foreach ([$origin, ...$error->getTrace()] as $frame) {
            if (str_starts_with($frame['file'] ?? '', $root.'app/')) {
                $location = 'backend/'.substr($frame['file'], strlen($root)).':'.$frame['line'];
                break;
            }
        }

        return "E2E_EXCEPTION $method $route $class $sql $location\n";
    }
}

if (PHP_SAPI === 'cli-server') {
    if ($_SERVER['REQUEST_URI'] === '/api/v1/health') {
        $limit = ini_parse_quantity(ini_get('memory_limit'));
        $cache = function_exists('opcache_get_status') ? opcache_get_status(false) : false;
        $jit = (int) ($cache['jit']['on'] ?? false);
        $enabled = (int) ($cache['opcache_enabled'] ?? false);
        file_put_contents('php://stderr', "E2E_RUNTIME memory_limit=$limit opcache=$enabled jit=$jit\n");
    }

    return require __DIR__.'/../backend/vendor/laravel/framework/src/Illuminate/Foundation/resources/server.php';
}
