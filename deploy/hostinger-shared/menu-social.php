<?php

declare(strict_types=1);

const MENU_API_BASE = 'https://pos.palsync.net/api/v1/public/menu/';
const MENU_PUBLIC_BASE = 'https://menu.palsync.net/';
const MENU_SOCIAL_IMAGE = 'https://menu.palsync.net/social-preview.jpg';

function escape_meta(string $value): string
{
    return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function first_non_empty(array $values, string $fallback): string
{
    foreach ($values as $value) {
        if (! is_string($value)) continue;
        $trimmed = trim($value);
        if ($trimmed !== '') return $trimmed;
    }

    return $fallback;
}

function safe_https_image(mixed $value): ?string
{
    if (! is_string($value)) return null;
    $trimmed = trim($value);
    if ($trimmed === '' || preg_match('/[\s\x00-\x1f\x7f]/', $trimmed)) return null;
    if (filter_var($trimmed, FILTER_VALIDATE_URL) === false) return null;
    $parts = parse_url($trimmed);
    if (! is_array($parts)) return null;
    if (strtolower((string) ($parts['scheme'] ?? '')) !== 'https') return null;
    if (($parts['host'] ?? '') === '') return null;
    if (isset($parts['user']) || isset($parts['pass'])) return null;

    return $trimmed;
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
$defaultLocale = ($menu['defaultLocale'] ?? 'ar') === 'en' ? 'en' : 'ar';
$ogLocale = $defaultLocale === 'en' ? 'en_US' : 'ar_PS';
$ogAltLocale = $defaultLocale === 'en' ? 'ar_PS' : 'en_US';
$names = [$store['nameAr'] ?? null, $store['name'] ?? null];
$notes = [$menu['menuNoteAr'] ?? null, $menu['menuNote'] ?? null];
$title = first_non_empty($defaultLocale === 'ar' ? $names : array_reverse($names), 'Online Menu');
$note = first_non_empty($defaultLocale === 'ar' ? $notes : array_reverse($notes), 'Browse the store menu and send your request by WhatsApp.');
$siteName = $menu !== null ? $title : 'Online Menu';
$canonical = MENU_PUBLIC_BASE.rawurlencode($slug);
$storeLogo = safe_https_image($store['logoUrl'] ?? null);
$imageUrl = $storeLogo ?? MENU_SOCIAL_IMAGE;
$cardMeta = $storeLogo !== null
    ? '<meta name="twitter:card" content="summary"/>'
    : '<meta property="og:image:width" content="1200"/><meta property="og:image:height" content="630"/><meta name="twitter:card" content="summary_large_image"/>';

$meta = sprintf(
    '<link rel="canonical" href="%1$s"/><meta property="og:title" content="%2$s"/><meta property="og:description" content="%3$s"/><meta property="og:site_name" content="%4$s"/><meta property="og:type" content="website"/><meta property="og:url" content="%1$s"/><meta property="og:locale" content="%5$s"/><meta property="og:locale:alternate" content="%6$s"/><meta property="og:image" content="%7$s"/>%8$s<meta name="twitter:title" content="%2$s"/><meta name="twitter:description" content="%3$s"/><meta name="twitter:image" content="%7$s"/>',
    escape_meta($canonical),
    escape_meta($title),
    escape_meta($note),
    escape_meta($siteName),
    escape_meta($ogLocale),
    escape_meta($ogAltLocale),
    escape_meta($imageUrl),
    $cardMeta,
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
