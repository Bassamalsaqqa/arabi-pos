<?php

declare(strict_types=1);

const MENU_API_BASE = 'https://pos.palsync.net/api/v1/public/menu/';
const MENU_PUBLIC_BASE = 'https://menu.palsync.net/';
const MENU_SOCIAL_IMAGE = 'https://menu.palsync.net/social-preview.jpg';

function escape_meta(string $value): string
{
    return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function fetch_menu(string $slug): ?array
{
    $url = MENU_API_BASE.rawurlencode($slug);
    if (function_exists('curl_init')) {
        $handle = curl_init($url);
        curl_setopt_array($handle, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 2,
            CURLOPT_TIMEOUT => 4,
            CURLOPT_HTTPHEADER => ['Accept: application/json'],
            CURLOPT_USERAGENT => 'ArabiPOS-SocialPreview/1.0',
        ]);
        $body = curl_exec($handle);
        $status = (int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
        curl_close($handle);
        if (! is_string($body) || $status !== 200) return null;
    } else {
        $context = stream_context_create(['http' => [
            'timeout' => 4,
            'ignore_errors' => true,
            'header' => "Accept: application/json\r\nUser-Agent: ArabiPOS-SocialPreview/1.0\r\n",
        ]]);
        $body = @file_get_contents($url, false, $context);
        if (! is_string($body)) return null;
    }

    $decoded = json_decode($body, true);
    return is_array($decoded['data'] ?? null) ? $decoded['data'] : null;
}

// The same public URL also serves the static menu shell to browsers.
header('Cache-Control: private, no-store');
header('Vary: User-Agent', false);

$slug = isset($_GET['slug']) && is_string($_GET['slug']) ? $_GET['slug'] : '';
if (! preg_match('/^[A-Za-z0-9-]{1,80}$/', $slug)) $slug = '';
$menu = $slug !== '' ? fetch_menu($slug) : null;
$store = is_array($menu['store'] ?? null) ? $menu['store'] : [];
$title = (string) ($store['nameAr'] ?? $store['name'] ?? 'Online Menu');
$note = (string) ($menu['menuNoteAr'] ?? $menu['menuNote'] ?? 'Browse the store menu and send your request by WhatsApp.');
$canonical = MENU_PUBLIC_BASE.rawurlencode($slug);

$meta = sprintf(
    '<link rel="canonical" href="%1$s"/><meta property="og:title" content="%2$s"/><meta property="og:description" content="%3$s"/><meta property="og:site_name" content="Arabi POS"/><meta property="og:type" content="website"/><meta property="og:url" content="%1$s"/><meta property="og:locale" content="ar_PS"/><meta property="og:locale:alternate" content="en_US"/><meta property="og:image" content="%4$s"/><meta property="og:image:width" content="1200"/><meta property="og:image:height" content="630"/><meta name="twitter:card" content="summary_large_image"/><meta name="twitter:title" content="%2$s"/><meta name="twitter:description" content="%3$s"/><meta name="twitter:image" content="%4$s"/>',
    escape_meta($canonical),
    escape_meta($title),
    escape_meta($note),
    MENU_SOCIAL_IMAGE,
);

$html = file_get_contents(__DIR__.'/index.html');
if (! is_string($html)) {
    http_response_code(503);
    header('Content-Type: text/plain; charset=UTF-8');
    echo 'Menu temporarily unavailable';
    exit;
}

header('Content-Type: text/html; charset=UTF-8');
echo str_replace('<!-- SOCIAL_META -->', $meta, $html);
