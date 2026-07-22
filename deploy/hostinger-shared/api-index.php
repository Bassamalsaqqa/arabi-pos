<?php

use Illuminate\Foundation\Application;
use Illuminate\Http\Request;

define('LARAVEL_START', microtime(true));

// For a subdomain rooted at domains/DOMAIN/public_html/SUBDOMAIN, keep Laravel
// outside public_html at domains/DOMAIN/arabi-pos/backend.
$backend = dirname(__DIR__, 3).'/arabi-pos/backend';

if (! is_file($backend.'/vendor/autoload.php')) {
    http_response_code(503);
    header('Content-Type: application/json; charset=UTF-8');
    echo json_encode([
        'error' => [
            'code' => 'deployment_incomplete',
            'message' => 'API dependencies are not installed.',
        ],
    ], JSON_UNESCAPED_SLASHES);
    exit;
}

if (is_file($maintenance = $backend.'/storage/framework/maintenance.php')) {
    require $maintenance;
}

require $backend.'/vendor/autoload.php';

/** @var Application $app */
$app = require_once $backend.'/bootstrap/app.php';
$app->handleRequest(Request::capture());
