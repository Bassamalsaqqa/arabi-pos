<?php

declare(strict_types=1);

/**
 * Isolated backend scale benchmark for Arabi POS on disposable MySQL 8.4.
 *
 * Refuses to run against any database that is not a private unix-socket
 * MySQL 8.4 instance with networking disabled and READ-COMMITTED global
 * isolation (matching scripts/ci-mysql.php and Hostinger shared hosting).
 *
 * Run only via the disposable setup in docs/STUDIO_SCALE.md.
 */

use App\Models\CashSession;
use App\Models\PlatformPlan;
use App\Models\Register;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use App\Support\RoleAbilities;
use App\Support\StoreTime;
use Carbon\CarbonImmutable;
use Illuminate\Contracts\Console\Kernel as ConsoleKernel;
use Illuminate\Contracts\Http\Kernel as HttpKernel;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

function benchFailure(Throwable $error): never
{
    fwrite(STDERR, 'Benchmark failed: '.get_class($error).' code '.(int) $error->getCode().' at line '.$error->getLine().PHP_EOL);
    exit(1);
}

set_exception_handler('benchFailure');
$sections = array_slice($argv, 1) ?: ['catalog', 'tickets', 'concurrency', 'reports'];
if (array_diff($sections, ['catalog', 'tickets', 'concurrency', 'reports'])) {
    throw new InvalidArgumentException('Unknown benchmark section');
}
$historyDays = 732;
$ordersPerDay = 15;
$socket = getenv('BENCH_DB_SOCKET') ?: '';
if (! preg_match('~^/tmp/arabi-bench\.[a-zA-Z0-9]{8}/mysql\.sock$~D', $socket)
    || realpath($socket) !== $socket || filetype($socket) !== 'socket'
    || (fileperms(dirname($socket)) & 0777) !== 0700) {
    fwrite(STDERR, "Expected a fresh, private benchmark socket.\n");
    exit(1);
}

$dbName = 'arabi_pos_bench';
$root = dirname(__DIR__);
$backend = $root.'/backend';

// Verify private MySQL 8.4 instance before touching Laravel or migrating.
$probe = new PDO("mysql:unix_socket={$socket}", 'root', '');
$probe->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
[$version, $globalIso, $sessionIso, $actualSocket, $datadir, $skipNet, $port] = $probe->query(
    'SELECT VERSION(), @@global.transaction_isolation, @@session.transaction_isolation,
            @@socket, @@datadir, @@skip_networking, @@port'
)->fetch(PDO::FETCH_NUM);
if (! str_starts_with((string) $version, '8.4.') || $globalIso !== 'READ-COMMITTED') {
    fwrite(STDERR, "ERROR: Expected MySQL 8.4 with global READ-COMMITTED, got {$version} / {$globalIso}.\n");
    exit(1);
}
if ($actualSocket !== $socket || rtrim((string) $datadir, '/') !== dirname($socket).'/data' || ! $skipNet || (int) $port !== 0) {
    fwrite(STDERR, "ERROR: Refusing non-isolated MySQL instance (skip_networking={$skipNet}, port={$port}).\n");
    exit(1);
}
// CREATE deliberately fails on reuse. Never replace an existing database.
$probe->exec("CREATE DATABASE `{$dbName}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
$probe = null;

// Force isolated runtime environment without reading or modifying backend/.env.
$appKey = 'base64:'.base64_encode(random_bytes(32));
$envOverrides = [
    'APP_ENV' => 'testing',
    'APP_KEY' => $appKey,
    'APP_DEBUG' => 'false',
    'APP_URL' => 'http://127.0.0.1',
    'APP_CONFIG_CACHE' => dirname($socket).'/nonexistent-config-cache.php',
    'APP_ROUTES_CACHE' => dirname($socket).'/nonexistent-routes-cache.php',
    'APP_EVENTS_CACHE' => dirname($socket).'/nonexistent-events-cache.php',
    'DB_CONNECTION' => 'mysql',
    'DB_SOCKET' => $socket,
    'DB_HOST' => 'invalid.invalid',
    'DB_DATABASE' => $dbName,
    'DB_USERNAME' => 'root',
    'DB_PASSWORD' => '',
    'DB_URL' => '',
    'CACHE_STORE' => 'array',
    'SESSION_DRIVER' => 'array',
    'QUEUE_CONNECTION' => 'sync',
    'MAIL_MAILER' => 'array',
    'LOG_CHANNEL' => 'null',
    'BCRYPT_ROUNDS' => '4',
];
foreach ($envOverrides as $k => $v) {
    putenv("{$k}={$v}");
    $_ENV[$k] = $v;
    $_SERVER[$k] = $v;
}

require $backend.'/vendor/autoload.php';

/** @return \Illuminate\Foundation\Application */
function bootApp(string $backend): \Illuminate\Foundation\Application
{
    $app = require $backend.'/bootstrap/app.php';
    $app->useEnvironmentPath(dirname(getenv('BENCH_DB_SOCKET')));
    $app->make(ConsoleKernel::class)->bootstrap();

    return $app;
}

$app = bootApp($backend);

// Wrap the benchmark body so uncaught exceptions print clearly and exit non-zero
// even after Laravel's console bootstrap installs its own exception handler.
try {

// Migrate fresh disposable database.
fwrite(STDERR, "[migrate] Starting...\n");
$tMigrate = hrtime(true);
$exit = $app->make(ConsoleKernel::class)->call('migrate', ['--force' => true]);
if ($exit !== 0) {
    fwrite(STDERR, "ERROR: Migrations failed with code {$exit}.\n");
    exit(1);
}
$migrateMs = (hrtime(true) - $tMigrate) / 1e6;
fwrite(STDERR, '[migrate] Done in '.round($migrateMs, 1)." ms.\n");

$sessionIsoAfter = DB::selectOne('SELECT @@session.transaction_isolation AS iso')->iso;

$results = [
    'meta' => [
        'timestamp' => gmdate('c'),
        'gitSha' => trim((string) shell_exec('git -C '.escapeshellarg($root).' rev-parse HEAD')),
        'phpVersion' => PHP_VERSION,
        'opcacheEnabled' => function_exists('opcache_get_status') && (bool) (opcache_get_status(false)['opcache_enabled'] ?? false),
        'mysqlVersion' => $version,
        'mysqlGlobalIsolation' => $globalIso,
        'mysqlSessionIsolation' => $sessionIsoAfter,
        'cpuCount' => (int) trim((string) shell_exec('nproc')),
        'loadAverageStart' => sys_getloadavg(),
        'migrateMs' => round($migrateMs, 1),
        'historyDays' => $historyDays,
        'ordersPerDay' => $ordersPerDay,
        'maxConcurrency' => 2,
        'sections' => $sections,
    ],
];

// Create a shared plan with onlineMenu enabled.
$plan = PlatformPlan::query()->firstOrCreate(
    ['code' => 'pro'],
    [
        'id' => (string) Str::ulid(),
        'name' => 'Pro',
        'name_ar' => 'احترافي',
        'description' => 'Benchmark plan',
        'description_ar' => 'خطة اختبار',
        'monthly_price' => 100,
        'yearly_price' => 1000,
        'currency' => 'ILS',
        'max_branches' => 10,
        'max_users' => 20,
        'max_products' => 20000,
        'features' => ['POS'],
        'features_ar' => ['نقطة بيع'],
        'capabilities' => ['onlineMenu' => true],
        'active' => true,
        'sort_order' => 1,
        'revision' => 1,
    ],
);

// Helper functions.
function percentile(array $values, float $p): float
{
    sort($values, SORT_NUMERIC);
    $n = count($values);
    if ($n === 0) {
        return 0.0;
    }
    $idx = max(0, min($n - 1, (int) ceil(($p / 100.0) * $n) - 1));

    return round($values[$idx], 2);
}

function summarize(array $samples, int $queries, int $payloadBytes = 0, array $extra = []): array
{
    return [
        'n' => count($samples),
        'medianMs' => percentile($samples, 50),
        'p95Ms' => percentile($samples, 95),
        'maxMs' => round(max($samples), 2),
        'minMs' => round(min($samples), 2),
        'queries' => $queries,
        'payloadBytes' => $payloadBytes,
        ...$extra,
    ];
}

function innodbStatus(): array
{
    $rows = DB::select("SHOW GLOBAL STATUS WHERE Variable_name IN (
        'Innodb_row_lock_waits', 'Innodb_row_lock_time', 'Innodb_row_lock_time_max',
        'Innodb_deadlocks', 'Innodb_buffer_pool_reads', 'Innodb_buffer_pool_read_requests',
        'Questions', 'Handler_read_rnd_next'
    )");
    $out = [];
    foreach ($rows as $row) {
        $out[$row->Variable_name] = (int) $row->Value;
    }

    return $out;
}

function innodbDelta(array $before, array $after): array
{
    $delta = [];
    foreach ($after as $k => $v) {
        $delta[$k] = $k === 'Innodb_row_lock_time_max' ? $v : ($v - ($before[$k] ?? 0));
    }

    return $delta;
}

function makeToken(User $user, Store $store, string $role, ?Register $register = null): string
{
    $abilities = [...RoleAbilities::for($role), 'store:'.$store->id];
    $newToken = $user->createToken('bench-'.$role.'-'.Str::random(4), $abilities);
    if ($register) {
        $newToken->accessToken->forceFill(['register_id' => $register->id])->save();
    }

    return $newToken->plainTextToken;
}

function provisionStore(PlatformPlan $plan, string $codePrefix, int $registerCount = 2, bool $withMenu = false): array
{
    $now = now()->utc();
    $tenant = Tenant::create([
        'company_code' => $codePrefix.'-'.strtolower(Str::random(5)),
        'name' => 'Bench Shop '.$codePrefix,
        'name_ar' => 'متجر اختبار '.$codePrefix,
        'owner_name' => 'Owner',
        'owner_email' => strtolower($codePrefix.'-'.Str::random(5)).'@example.test',
        'city' => 'Ramallah',
        'plan' => 'pro',
        'status' => 'active',
        'is_practice' => false,
    ]);
    $tenant->forceFill(['billing_managed' => true])->save();
    DB::table('platform_subscriptions')->insert([
        'id' => (string) Str::ulid(),
        'tenant_id' => $tenant->id,
        'plan_id' => $plan->id,
        'status' => 'active',
        'starts_at' => $now->copy()->subYears(3)->toDateTimeString(),
        'current_period_starts_at' => $now->copy()->subMonth()->toDateTimeString(),
        'current_period_ends_at' => $now->copy()->addYear()->toDateTimeString(),
        'renews_at' => $now->copy()->addYear()->toDateTimeString(),
        'billing_status' => 'ok',
        'billing_interval' => 'monthly',
        'anchor_date' => $now->copy()->subMonth()->toDateString(),
        'rate' => 100.00,
        'currency' => 'ILS',
        'revision' => 1,
        'created_at' => $now->toDateTimeString(),
        'updated_at' => $now->toDateTimeString(),
    ]);

    $store = Store::create([
        'tenant_id' => $tenant->id,
        'name' => 'Main Branch '.$codePrefix,
        'name_ar' => 'الفرع الرئيسي '.$codePrefix,
        'currency' => 'ILS',
        'business_type' => 'supermarket',
        'settings' => [
            'timezone' => 'Asia/Jerusalem',
            'discounts' => ['cashierMaxPercent' => 10],
            'cashControl' => ['blindClose' => false],
        ],
    ]);

    $owner = User::create([
        'tenant_id' => $tenant->id,
        'name' => 'Owner '.$codePrefix,
        'username' => 'owner_'.strtolower($codePrefix).'_'.Str::lower(Str::random(4)),
        'email' => 'owner_'.strtolower(Str::random(6)).'@example.test',
        'password' => bcrypt('bench-pass-123'),
        'active' => true,
    ]);
    DB::table('store_user')->insert([
        'store_id' => $store->id,
        'user_id' => $owner->id,
        'role' => 'owner',
        'created_at' => $now->toDateTimeString(),
        'updated_at' => $now->toDateTimeString(),
    ]);

    $registers = [];
    $cashiers = [];
    for ($i = 1; $i <= $registerCount; $i++) {
        $reg = Register::create([
            'store_id' => $store->id,
            'name' => "Till {$i}",
            'code' => "T{$i}",
            'active' => true,
        ]);
        $registers[] = $reg;

        $cashier = User::create([
            'tenant_id' => $tenant->id,
            'name' => "Cashier {$i}",
            'username' => "cashier_{$i}_".strtolower($codePrefix).'_'.Str::lower(Str::random(4)),
            'email' => "c{$i}_".strtolower(Str::random(6)).'@example.test',
            'password' => bcrypt('bench-pass-123'),
            'active' => true,
        ]);
        DB::table('store_user')->insert([
            'store_id' => $store->id,
            'user_id' => $cashier->id,
            'role' => 'cashier',
            'created_at' => $now->toDateTimeString(),
            'updated_at' => $now->toDateTimeString(),
        ]);
        $cashiers[] = [
            'user' => $cashier,
            'register' => $reg,
            'token' => makeToken($cashier, $store, 'cashier', $reg),
        ];
    }

    $ownerToken = makeToken($owner, $store, 'owner', $registers[0] ?? null);

    $menuSlug = null;
    if ($withMenu) {
        $menuSlug = 'bench-menu-'.strtolower(Str::random(6));
        DB::table('store_online_menus')->insert([
            'id' => (string) Str::ulid(),
            'store_id' => $store->id,
            'slug' => $menuSlug,
            'enabled' => true,
            'default_locale' => 'ar',
            'timezone' => 'Asia/Jerusalem',
            'service_modes' => json_encode(['pickup', 'delivery']),
            'published_at' => $now->toDateTimeString(),
            'created_at' => $now->toDateTimeString(),
            'updated_at' => $now->toDateTimeString(),
        ]);
    }

    $session = CashSession::create([
        'store_id' => $store->id,
        'opened_by_user_id' => $owner->id,
        'opened_by_name' => $owner->name,
        'opened_at' => $now,
        'opening_float' => 100.00,
        'status' => 'open',
        'open_key' => $store->id,
    ]);
    DB::table('cash_drawer_events')->insert([
        'id' => (string) Str::ulid(),
        'store_id' => $store->id,
        'cash_session_id' => $session->id,
        'created_by_user_id' => $owner->id,
        'register_id' => $registers[0]->id ?? null,
        'type' => 'opening_float',
        'amount' => 100.00,
        'source_type' => 'cash_session',
        'source_id' => $session->id,
        'created_at' => $now->toDateTimeString(),
    ]);

    return compact('tenant', 'store', 'owner', 'ownerToken', 'registers', 'cashiers', 'session', 'menuSlug');
}

/**
 * Seed a realistic catalog mirroring e2e/busy-till.spec.ts (10 featured items
 * + $bulkCount imported pack variants across 2 bulk categories, total = 10 + $bulkCount).
 */
function seedCatalog(Store $store, int $bulkCount = 1000, bool $menuVisible = true): array
{
    $now = now()->utc()->toDateTimeString();
    $featuredCatId = (string) Str::ulid();
    $catAId = (string) Str::ulid();
    $catBId = (string) Str::ulid();

    DB::table('categories')->insert([
        ['id' => $featuredCatId, 'store_id' => $store->id, 'name' => 'Grab and go', 'name_ar' => 'وجبات سريعة', 'color' => '#16a34a', 'sort_order' => 10, 'active' => 1, 'menu_visible' => $menuVisible ? 1 : 0, 'menu_sort_order' => 10, 'created_at' => $now, 'updated_at' => $now],
        ['id' => $catAId, 'store_id' => $store->id, 'name' => 'Pantry', 'name_ar' => 'مؤونة', 'color' => '#0284c7', 'sort_order' => 20, 'active' => 1, 'menu_visible' => $menuVisible ? 1 : 0, 'menu_sort_order' => 20, 'created_at' => $now, 'updated_at' => $now],
        ['id' => $catBId, 'store_id' => $store->id, 'name' => 'Chilled', 'name_ar' => 'مبردات', 'color' => '#f59e0b', 'sort_order' => 30, 'active' => 1, 'menu_visible' => $menuVisible ? 1 : 0, 'menu_sort_order' => 30, 'created_at' => $now, 'updated_at' => $now],
    ]);

    $modGroupId = (string) Str::ulid();
    DB::table('modifier_groups')->insert([
        'id' => $modGroupId, 'store_id' => $store->id, 'name' => 'Roast', 'name_ar' => 'التحميص',
        'selection_type' => 'single', 'required' => 1, 'min_select' => 1, 'max_select' => 1,
        'created_at' => $now, 'updated_at' => $now,
    ]);
    DB::table('modifier_options')->insert([
        ['id' => (string) Str::ulid(), 'modifier_group_id' => $modGroupId, 'name' => 'Dark', 'name_ar' => 'غامق', 'price_delta' => 0.75, 'created_at' => $now, 'updated_at' => $now],
        ['id' => (string) Str::ulid(), 'modifier_group_id' => $modGroupId, 'name' => 'Medium', 'name_ar' => 'وسط', 'price_delta' => 0.00, 'created_at' => $now, 'updated_at' => $now],
    ]);

    $market = [
        ['Orange juice', 'عصير برتقال'],
        ['Arabic coffee with cardamom · medium roast 500 g', 'قهوة عربية بالهيل متوسطة التحميص ٥٠٠ غرام'],
        ['Butter croissant', 'كرواسان بالزبدة'],
        ['Chocolate cake', 'كيكة الشوكولاتة'],
        ['Fresh milk', 'حليب طازج'],
        ['Cold brew', 'قهوة باردة'],
        ['Dates 250 g', 'تمر ٢٥٠ غرام'],
        ['Eggs · dozen', 'بيض · دزينة'],
        ['Garden salad', 'سلطة خضراء'],
        ['Halloumi kaak', 'كعك بالحلوم'],
    ];

    $products = [];
    $pivots = [];
    $productRows = [];
    foreach ($market as $idx => [$name, $nameAr]) {
        $id = (string) Str::ulid();
        $sku = 'PS-'.(310 + $idx);
        $barcode = '0598000'.$idx;
        $price = 4 + $idx;
        $productRows[] = [
            'id' => $id, 'store_id' => $store->id, 'category_id' => $featuredCatId,
            'name' => $name, 'name_ar' => $nameAr,
            'description' => 'Benchmark item '.$name, 'description_ar' => 'صنف اختبار '.$nameAr,
            'price' => $price, 'cost' => round($price * 0.5, 2),
            'sku' => $sku, 'barcode' => $barcode, 'image_url' => null,
            'active' => 1, 'menu_visible' => $menuVisible ? 1 : 0, 'menu_sort_order' => $idx,
            'sold_out' => 0, 'track_stock' => 1, 'stock_qty' => 100000, 'low_stock_threshold' => 10,
            'unit' => 'piece', 'product_type' => 'simple', 'created_at' => $now, 'updated_at' => $now,
        ];
        if ($idx === 1) {
            $pivots[] = ['product_id' => $id, 'modifier_group_id' => $modGroupId];
        }
        $products[] = ['id' => $id, 'sku' => $sku, 'barcode' => $barcode, 'price' => $price, 'cost' => round($price * 0.5, 2), 'name' => $name, 'name_ar' => $nameAr, 'category_id' => $featuredCatId, 'category_name' => 'Grab and go', 'unit' => 'piece'];
    }

    for ($i = 0; $i < $bulkCount; $i++) {
        [$baseName, $baseNameAr] = $market[$i % 10];
        $size = 2 + intdiv($i, 10) % 10;
        $pack = intdiv($i, 100) + 1;
        $id = (string) Str::ulid();
        $sku = 'B-'.$i;
        $barcode = (string) (93000000 + $i);
        $price = (float) ($size * $pack);
        $catId = ($i % 2 === 0) ? $catAId : $catBId;
        $catName = ($i % 2 === 0) ? 'Pantry' : 'Chilled';
        $stockQty = ($i % 50 === 0) ? 3 : 100000;
        $name = "{$baseName} · {$size} × {$pack} packs";
        $nameAr = "{$baseNameAr} · {$size} × {$pack} عبوات";
        $productRows[] = [
            'id' => $id, 'store_id' => $store->id, 'category_id' => $catId,
            'name' => $name, 'name_ar' => $nameAr,
            'description' => null, 'description_ar' => null,
            'price' => $price, 'cost' => round($price * 0.55, 2),
            'sku' => $sku, 'barcode' => $barcode, 'image_url' => null,
            'active' => 1, 'menu_visible' => $menuVisible ? 1 : 0, 'menu_sort_order' => 100 + $i,
            'sold_out' => 0, 'track_stock' => 1, 'stock_qty' => $stockQty, 'low_stock_threshold' => 5,
            'unit' => 'piece', 'product_type' => 'simple', 'created_at' => $now, 'updated_at' => $now,
        ];
        $products[] = ['id' => $id, 'sku' => $sku, 'barcode' => $barcode, 'price' => $price, 'cost' => round($price * 0.55, 2), 'name' => $name, 'name_ar' => $nameAr, 'category_id' => $catId, 'category_name' => $catName, 'unit' => 'piece'];
    }

    foreach (array_chunk($productRows, 500) as $chunk) {
        DB::table('products')->insert($chunk);
    }
    if ($pivots) {
        DB::table('product_modifier_group')->insert($pivots);
    }

    return $products;
}

function dispatchApi(\Illuminate\Foundation\Application $app, string $method, string $uri, string $token = '', array $payload = [], array $headers = []): array
{
    $kernel = $app->make(HttpKernel::class);
    $server = ['HTTP_ACCEPT' => 'application/json'];
    if ($token !== '') {
        $server['HTTP_AUTHORIZATION'] = 'Bearer '.$token;
    }
    foreach ($headers as $k => $v) {
        $server['HTTP_'.strtoupper(str_replace('-', '_', $k))] = $v;
    }
    $content = null;
    if ($method === 'POST' || $method === 'PATCH' || $method === 'PUT') {
        $server['CONTENT_TYPE'] = 'application/json';
        $content = json_encode($payload, JSON_THROW_ON_ERROR);
    }
    $request = Request::create($uri, $method, [], [], [], $server, $content);

    $queryCount = 0;
    $dispatcher = DB::getEventDispatcher();
    $listener = function () use (&$queryCount): void {
        ++$queryCount;
    };
    $dispatcher->listen('Illuminate\\Database\\Events\\QueryExecuted', $listener);

    // Clear cached Sanctum/auth guard state and bound Store between in-process requests.
    if ($app->resolved('auth')) {
        $app->make('auth')->forgetGuards();
    }
    $app->forgetInstance(Store::class);

    $t0 = hrtime(true);
    try {
        $response = $kernel->handle($request);
        $body = $response instanceof \Symfony\Component\HttpFoundation\StreamedResponse
            ? (function () use ($response): string {
                ob_start();
                $response->sendContent();

                return (string) ob_get_clean();
            })()
            : (string) $response->getContent();
        $status = $response->getStatusCode();
        $kernel->terminate($request, $response);
    } finally {
        $elapsedMs = (hrtime(true) - $t0) / 1e6;
        $dispatcher->forget('Illuminate\\Database\\Events\\QueryExecuted');
    }

    return [
        'status' => $status,
        'ms' => $elapsedMs,
        'queries' => $queryCount,
        'bytes' => strlen($body),
        'body' => $body,
    ];
}

function benchGet(\Illuminate\Foundation\Application $app, string $uri, string $token, int $n, array $headers = []): array
{
    fwrite(STDERR, '[GET] '.parse_url($uri, PHP_URL_PATH)." n={$n}\n");
    // One warm-up call (excluded from timing).
    $warm = dispatchApi($app, 'GET', $uri, $token, [], $headers);
    if ($warm['status'] !== 200) {
        throw new RuntimeException("GET {$uri} failed during warm-up with HTTP {$warm['status']}");
    }

    $samples = [];
    $queries = $warm['queries'];
    $bytes = $warm['bytes'];
    for ($i = 0; $i < $n; $i++) {
        $r = dispatchApi($app, 'GET', $uri, $token, [], $headers);
        if ($r['status'] !== 200) {
            throw new RuntimeException('GET failed', $r['status']);
        }
        $samples[] = $r['ms'];
        $queries = $r['queries'];
        $bytes = $r['bytes'];
    }

    return summarize($samples, $queries, $bytes);
}

// =====================================================================
// SECTION 1: CATALOG BENCHMARKS (1,010 products)
// =====================================================================
if (in_array('catalog', $sections, true)) {
    fwrite(STDERR, "[catalog] Seeding 1,010-product store...\n");
    $cat1010 = provisionStore($plan, 'CAT1K', 2, true);
    $prods1010 = seedCatalog($cat1010['store'], 1000, true);

    $catalogResults = [
        '1010_products' => [
            'products_till_cashier' => benchGet($app, '/api/v1/products?till=1', $cat1010['cashiers'][0]['token'], 15),
            'products_search_en' => benchGet($app, '/api/v1/products?till=1&search=cardamom', $cat1010['cashiers'][0]['token'], 15),
            'products_search_ar' => benchGet($app, '/api/v1/products?till=1&search='.rawurlencode('قهوة'), $cat1010['cashiers'][0]['token'], 15),
            'find_by_code_last_barcode' => benchGet($app, '/api/v1/products/find-by-code?code=93000999', $cat1010['cashiers'][0]['token'], 20),
            'public_menu_all_visible' => benchGet($app, '/api/v1/public/menu/'.$cat1010['menuSlug'], '', 10),
        ],
    ];
    $results['catalog'] = $catalogResults;
    fwrite(STDERR, "[catalog] Done.\n");
}

// =====================================================================
// SECTION 2: LONG TICKET CHECKOUTS (1, 30, 40, 200 lines)
// =====================================================================
if (in_array('tickets', $sections, true)) {
    fwrite(STDERR, "[tickets] Benchmarking checkout across 1, 30, 40, and 200 lines...\n");
    $ticketEnv = provisionStore($plan, 'TKT', 1, false);
    $ticketProds = seedCatalog($ticketEnv['store'], 1000, false);
    // Avoid featured item index 1 (required modifier). Use bulk products starting at index 10.
    $simpleProds = array_values(array_slice($ticketProds, 10));
    foreach ($simpleProds as $p) {
        // Ensure plenty of stock across repeated benchmarks.
    }
    DB::table('products')->where('store_id', $ticketEnv['store']->id)->update(['stock_qty' => 1000000]);

    $buildPayload = function (array $pool, int $lines, string $sessionId, string $registerId, bool $withScans = false): array {
        $items = [];
        $total = 0.0;
        for ($i = 0; $i < $lines; $i++) {
            $p = $pool[$i % count($pool)];
            $entry = ['productId' => $p['id'], 'quantity' => 1];
            if ($withScans) {
                $entry['scannedCodes'] = [$p['barcode']];
            }
            $items[] = $entry;
            $total += (float) $p['price'];
        }
        $total = round($total, 2);

        return [
            'cashSessionId' => $sessionId,
            'expectedRegisterId' => $registerId,
            'items' => $items,
            'payments' => [['method' => 'cash', 'amount' => $total, 'tenderedAmount' => $total, 'changeAmount' => 0]],
        ];
    };

    $expectedCashCents = 10000; // opening float
    $expectedOrders = 0;
    $ticketResults = [];

    foreach ([
        ['key' => 'lines_1', 'lines' => 1, 'n' => 15, 'scans' => false],
        ['key' => 'lines_30', 'lines' => 30, 'n' => 12, 'scans' => false],
        ['key' => 'lines_40', 'lines' => 40, 'n' => 12, 'scans' => false],
        ['key' => 'lines_200', 'lines' => 200, 'n' => 8, 'scans' => false],
        ['key' => 'lines_200_with_scans', 'lines' => 200, 'n' => 8, 'scans' => true],
    ] as $cfg) {
        $payload = $buildPayload($simpleProds, $cfg['lines'], $ticketEnv['session']->id, $ticketEnv['cashiers'][0]['register']->id, $cfg['scans']);
        $saleCents = (int) round($payload['payments'][0]['amount'] * 100);
        // Warm-up (counted toward reconciliation).
        $w = dispatchApi($app, 'POST', '/api/v1/orders', $ticketEnv['cashiers'][0]['token'], $payload, ['Idempotency-Key' => 'tkt-warm-'.$cfg['key']]);
        if ($w['status'] !== 201) {
            throw new RuntimeException("Ticket warm-up {$cfg['key']} failed HTTP {$w['status']}");
        }
        $expectedCashCents += $saleCents;
        $expectedOrders++;

        $samples = [];
        $queries = $w['queries'];
        $bytes = $w['bytes'];
        for ($i = 0; $i < $cfg['n']; $i++) {
            $r = dispatchApi($app, 'POST', '/api/v1/orders', $ticketEnv['cashiers'][0]['token'], $payload, ['Idempotency-Key' => "tkt-{$cfg['key']}-{$i}"]);
            if ($r['status'] !== 201) {
                throw new RuntimeException("Ticket {$cfg['key']} #{$i} failed HTTP {$r['status']}");
            }
            $samples[] = $r['ms'];
            $queries = $r['queries'];
            $bytes = $r['bytes'];
            $expectedCashCents += $saleCents;
            $expectedOrders++;
        }
        $ticketResults[$cfg['key']] = summarize($samples, $queries, $bytes, ['lines' => $cfg['lines'], 'withScannedCodes' => $cfg['scans']]);
    }

    $actualOrders = DB::table('orders')->where('store_id', $ticketEnv['store']->id)->count();
    $actualCashCents = (int) round((float) DB::table('cash_drawer_events')->where('cash_session_id', $ticketEnv['session']->id)->sum('amount') * 100);
    $actualUniqueReceipts = DB::table('orders')->where('store_id', $ticketEnv['store']->id)->distinct('receipt_number')->count('receipt_number');
    $results['tickets'] = [
        'scenarios' => $ticketResults,
        'reconciled' => [
            'expectedOrders' => $expectedOrders,
            'actualOrders' => $actualOrders,
            'uniqueReceipts' => $actualUniqueReceipts,
            'expectedCash' => round($expectedCashCents / 100, 2),
            'actualCash' => round($actualCashCents / 100, 2),
            'ok' => $expectedOrders === $actualOrders && $actualOrders === $actualUniqueReceipts && $expectedCashCents === $actualCashCents,
        ],
    ];
    if (! $results['tickets']['reconciled']['ok']) {
        throw new RuntimeException('Ticket reconciliation failed');
    }
    fwrite(STDERR, "[tickets] Done. Reconciled=".($results['tickets']['reconciled']['ok'] ? 'OK' : 'MISMATCH')."\n");
}

// =====================================================================
// SECTION 3: CONCURRENT CASHIERS (pcntl_fork + real InnoDB locks)
// =====================================================================
if (in_array('concurrency', $sections, true)) {
    if (! function_exists('pcntl_fork')) {
        throw new RuntimeException('pcntl extension is required for concurrency benchmarks.');
    }

    /**
     * Spawn $workers independent child processes, each with its own Laravel
     * app instance and fresh MySQL connection, wait on a synchronized start
     * timestamp, execute requests, and reconcile DB state in the parent.
     */
    $runConcurrent = function (string $name, array $workerConfigs, string $backend, string $tmpDir): array {
        $lockBefore = innodbStatus();
        $barrierAt = microtime(true) + 0.6;
        $pids = [];
        $resultFiles = [];

        // Disconnect parent PDO before fork so children never share the socket fd.
        DB::disconnect();

        foreach ($workerConfigs as $wIdx => $wCfg) {
            $resFile = "{$tmpDir}/conc_{$name}_{$wIdx}.json";
            if (! fclose(fopen($resFile, 'x'))) {
                throw new RuntimeException('Expected a fresh output file');
            }
            $resultFiles[] = $resFile;
            $pid = pcntl_fork();
            if ($pid === -1) {
                throw new RuntimeException("pcntl_fork failed for worker {$wIdx}");
            }
            if ($pid === 0) {
                $childApp = bootApp($backend);
                DB::purge();
                // Warm worker (auth/query cache/autoload) with a harmless health check.
                dispatchApi($childApp, 'GET', '/api/v1/health');
                // Wait until barrier timestamp.
                $remaining = $barrierAt - microtime(true);
                if ($remaining > 0) {
                    usleep((int) ($remaining * 1_000_000));
                }

                $records = [];
                $errors = 0;
                $startedAt = microtime(true);
                $endReason = 'count';

                if (($wCfg['mode'] ?? 'checkout') === 'checkout') {
                    $count = (int) $wCfg['count'];
                    for ($i = 0; $i < $count; $i++) {
                        $prod = $wCfg['products'][$i % count($wCfg['products'])];
                        $lines = $wCfg['lines'] ?? 1;
                        $items = [];
                        $total = 0.0;
                        for ($l = 0; $l < $lines; $l++) {
                            $lp = $wCfg['products'][($i + $l) % count($wCfg['products'])];
                            $items[] = ['productId' => $lp['id'], 'quantity' => 1];
                            $total += (float) $lp['price'];
                        }
                        $total = round($total, 2);
                        $payload = [
                            'cashSessionId' => $wCfg['sessionId'],
                            'expectedRegisterId' => $wCfg['registerId'],
                            'items' => $items,
                            'payments' => [['method' => 'cash', 'amount' => $total, 'tenderedAmount' => $total, 'changeAmount' => 0]],
                        ];
                        $r = dispatchApi($childApp, 'POST', '/api/v1/orders', $wCfg['token'], $payload, ['Idempotency-Key' => "conc-{$name}-w{$wIdx}-{$i}"]);
                        $ok = $r['status'] === 201;
                        if (! $ok) {
                            $errors++;
                        }
                        $records[] = [
                            'op' => 'checkout',
                            'ms' => $r['ms'],
                            'queries' => $r['queries'],
                            'status' => $r['status'],
                            'ok' => $ok,
                            'amountCents' => $ok ? (int) round($total * 100) : 0,
                        ];
                    }
                } else {
                    // Reader worker for mixed workload.
                    foreach ($wCfg['ops'] as $op) {
                        $r = dispatchApi($childApp, 'GET', $op['uri'], $wCfg['token']);
                        $ok = $r['status'] === 200;
                        if (! $ok) {
                            $errors++;
                        }
                        $records[] = [
                            'op' => $op['label'],
                            'ms' => $r['ms'],
                            'queries' => $r['queries'],
                            'status' => $r['status'],
                            'ok' => $ok,
                            'amountCents' => 0,
                        ];
                    }
                }

                $endedAt = microtime(true);
                file_put_contents($resFile, json_encode([
                    'worker' => $wIdx,
                    'startedAt' => $startedAt,
                    'endedAt' => $endedAt,
                    'errors' => $errors,
                    'records' => $records,
                ], JSON_THROW_ON_ERROR));
                exit(0);
            }
            $pids[] = $pid;
        }

        foreach ($pids as $pid) {
            if (pcntl_waitpid($pid, $status) !== $pid || ! pcntl_wifexited($status) || pcntl_wexitstatus($status) !== 0) {
                throw new RuntimeException('Benchmark worker failed');
            }
        }

        // Reconnect parent.
        DB::reconnect();
        $lockAfter = innodbStatus();

        $allStarts = [];
        $allEnds = [];
        $byOp = [];
        $totalErrors = 0;
        $totalOkCheckouts = 0;
        $totalOkCents = 0;
        $errorSamples = [];

        foreach ($resultFiles as $rf) {
            $data = json_decode((string) file_get_contents($rf), true, 512, JSON_THROW_ON_ERROR);
            @unlink($rf);
            $allStarts[] = $data['startedAt'];
            $allEnds[] = $data['endedAt'];
            $totalErrors += $data['errors'];
            foreach ($data['records'] as $rec) {
                $byOp[$rec['op']]['ms'][] = $rec['ms'];
                $byOp[$rec['op']]['queries'] = $rec['queries'];
                if ($rec['op'] === 'checkout' && $rec['ok']) {
                    $totalOkCheckouts++;
                    $totalOkCents += $rec['amountCents'];
                }
                if (! $rec['ok'] && count($errorSamples) < 5) {
                    $errorSamples[] = $rec['status'];
                }
            }
        }

        $wallMs = (max($allEnds) - min($allStarts)) * 1000.0;
        $opsSummary = [];
        foreach ($byOp as $op => $info) {
            $opsSummary[$op] = summarize($info['ms'], $info['queries'], 0, [
                'throughputRps' => $wallMs > 0 ? round(count($info['ms']) / ($wallMs / 1000.0), 2) : 0,
            ]);
        }

        return [
            'wallMs' => round($wallMs, 1),
            'errors' => $totalErrors,
            'errorSamples' => $errorSamples,
            'okCheckouts' => $totalOkCheckouts,
            'okCashCents' => $totalOkCents,
            'ops' => $opsSummary,
            'innodbDelta' => innodbDelta($lockBefore, $lockAfter),
        ];
    };

    $tmpDir = dirname($socket);
    $concurrencyResults = [];

    // Each synthetic store starts with 100.00 in its drawer.
    $reconcile = static function (array $res, array $storeIds, int $lines, int $expectedOrders): array {
        $actualOrders = DB::table('orders')->whereIn('store_id', $storeIds)->count();
        $actualUniqueReceipts = 0;
        $sequentialOk = true;
        foreach ($storeIds as $storeId) {
            $receipts = DB::table('orders')->where('store_id', $storeId)->orderBy('receipt_number')->pluck('receipt_number')->all();
            $actualUniqueReceipts += count(array_unique($receipts));
            $expectedSeq = array_map(fn ($num) => 'R-'.str_pad((string) $num, 6, '0', STR_PAD_LEFT), range(1, count($receipts)));
            if ($receipts !== $expectedSeq) {
                $sequentialOk = false;
            }
        }
        $actualCashCents = (int) round((float) DB::table('cash_drawer_events')->whereIn('store_id', $storeIds)->sum('amount') * 100);
        $expectedCashCents = 10000 * count($storeIds) + $res['okCashCents'];

        $expectedUnits = $res['okCheckouts'] * $lines;
        $actualDeltaSum = (int) round((float) DB::table('stock_movements')->whereIn('store_id', $storeIds)->sum('delta'));

        return [
            'actualOrders' => $actualOrders,
            'uniqueReceipts' => $actualUniqueReceipts,
            'sequentialReceipts' => $sequentialOk,
            'expectedCash' => round($expectedCashCents / 100, 2),
            'actualCash' => round($actualCashCents / 100, 2),
            'expectedStockDelta' => -$expectedUnits,
            'actualStockDelta' => $actualDeltaSum,
            'ok' => $res['okCheckouts'] === $expectedOrders
                && $actualOrders === $res['okCheckouts']
                && $actualUniqueReceipts === $actualOrders
                && $sequentialOk
                && $expectedCashCents === $actualCashCents
                && $actualDeltaSum === -$expectedUnits,
        ];
    };

    $concCases = [
        ['name' => 'two_tills_same_store_distinct', 'stores' => 1, 'tillsPerStore' => 2, 'count' => 12, 'hotSku' => false, 'lines' => 3],
        ['name' => 'two_tills_same_store_hot_sku', 'stores' => 1, 'tillsPerStore' => 2, 'count' => 12, 'hotSku' => true, 'lines' => 1],
        ['name' => 'two_tills_two_stores', 'stores' => 2, 'tillsPerStore' => 1, 'count' => 12, 'hotSku' => false, 'lines' => 3],
    ];

    foreach ($concCases as $cc) {
        fwrite(STDERR, "[concurrency] Running {$cc['name']}...\n");
        $storeIds = [];
        $workerConfigs = [];

        for ($s = 0; $s < $cc['stores']; $s++) {
            $env = provisionStore($plan, 'C'.$s.substr(md5($cc['name']), 0, 3), $cc['tillsPerStore'], false);
            $prods = seedCatalog($env['store'], 1000, false);
            DB::table('products')->where('store_id', $env['store']->id)->update(['stock_qty' => 100000]);
            $simple = array_values(array_slice($prods, 10));
            $storeIds[] = $env['store']->id;

            for ($t = 0; $t < $cc['tillsPerStore']; $t++) {
                $pool = $cc['hotSku']
                    ? [$simple[0]]
                    : array_slice($simple, $t * 30, 30);
                $workerConfigs[] = [
                    'mode' => 'checkout',
                    'token' => $env['cashiers'][$t]['token'],
                    'sessionId' => $env['session']->id,
                    'registerId' => $env['cashiers'][$t]['register']->id,
                    'products' => $pool,
                    'count' => $cc['count'],
                    'lines' => $cc['lines'],
                ];
            }
        }

        $res = $runConcurrent($cc['name'], $workerConfigs, $backend, $tmpDir);

        $res['stores'] = $cc['stores'];
        $res['tillsPerStore'] = $cc['tillsPerStore'];
        $res['linesPerTicket'] = $cc['lines'];
        $res['hotSku'] = $cc['hotSku'];
        $res['reconciled'] = $reconcile($res, $storeIds, $cc['lines'], $cc['count'] * count($workerConfigs));
        $concurrencyResults[$cc['name']] = $res;
    }

    // Mixed 2-till scenario: Till 1 posts 12 ten-line sales while Till 2 reads catalog, barcodes, and daily report.
    fwrite(STDERR, "[concurrency] Running two_tills_mixed_read_write...\n");
    $mixEnv = provisionStore($plan, 'CMIX', 2, false);
    $mixProds = seedCatalog($mixEnv['store'], 1000, false);
    DB::table('products')->where('store_id', $mixEnv['store']->id)->update(['stock_qty' => 100000]);
    $mixSimple = array_values(array_slice($mixProds, 10));
    $today = StoreTime::today($mixEnv['store']);
    $readerOps = [];
    for ($i = 0; $i < 5; $i++) {
        $readerOps[] = ['label' => 'read_products_till', 'uri' => '/api/v1/products?till=1'];
        $readerOps[] = ['label' => 'read_find_by_code', 'uri' => '/api/v1/products/find-by-code?code=93000999'];
        $readerOps[] = ['label' => 'read_daily_report', 'uri' => "/api/v1/reports/daily?date={$today}"];
    }
    $mixRes = $runConcurrent('two_tills_mixed_read_write', [
        [
            'mode' => 'checkout',
            'token' => $mixEnv['cashiers'][0]['token'],
            'sessionId' => $mixEnv['session']->id,
            'registerId' => $mixEnv['cashiers'][0]['register']->id,
            'products' => array_slice($mixSimple, 0, 50),
            'count' => 12,
            'lines' => 10,
        ],
        [
            'mode' => 'read',
            'token' => $mixEnv['ownerToken'],
            'ops' => $readerOps,
        ],
    ], $backend, $tmpDir);
    $mixRes['reconciled'] = $reconcile($mixRes, [$mixEnv['store']->id], 10, 12);
    $concurrencyResults['two_tills_mixed_read_write'] = $mixRes;
    foreach ($concurrencyResults as $result) {
        if ($result['errors'] || ! ($result['reconciled']['ok'] ?? false)) {
            throw new RuntimeException('Concurrent checkout failed reconciliation');
        }
    }
    $results['concurrency'] = $concurrencyResults;
    fwrite(STDERR, "[concurrency] Done.\n");
}

// =====================================================================
// SECTION 4: LONGER REPORTING PERIODS (732-day / 2-year history)
// =====================================================================
$reportStore = null;
$reportOpenSessionId = null;
$reportToken = null;
$todayDate = null;

if (in_array('reports', $sections, true)) {
    fwrite(STDERR, "[reports] Seeding {$historyDays} days × {$ordersPerDay} orders/day synthetic history...\n");
    $tSeed = hrtime(true);
    $repEnv = provisionStore($plan, 'REP', 2, false);
    $reportStore = $repEnv['store'];
    $reportToken = $repEnv['ownerToken'];
    $reportOpenSessionId = $repEnv['session']->id;
    $repProds = seedCatalog($reportStore, 1000, false);
    // Pick 200 products to distribute sales realistically (heavy head, long tail).
    $headProds = array_slice($repProds, 0, 200);
    $tz = StoreTime::timezone($reportStore);
    $today = CarbonImmutable::now($tz)->startOfDay();
    $todayDate = $today->toDateString();

    // Seed 100 customers and 20 suppliers.
    $customers = [];
    $custRows = [];
    for ($i = 0; $i < 100; $i++) {
        $cid = (string) Str::ulid();
        $customers[] = ['id' => $cid, 'name' => "Customer {$i}", 'debt' => ($i < 40) ? round(50 + $i * 7.5, 2) : 0.00];
        $custRows[] = [
            'id' => $cid, 'store_id' => $reportStore->id, 'name' => "Customer {$i}",
            'phone' => sprintf('0599%06d', $i), 'total_debt' => ($i < 40) ? round(50 + $i * 7.5, 2) : 0.00,
            'store_credit_balance' => 0.00, 'payment_terms_days' => 30, 'active' => 1,
            'created_at' => $today->subDays($historyDays)->utc()->toDateTimeString(),
            'updated_at' => $today->utc()->toDateTimeString(),
        ];
    }
    DB::table('customers')->insert($custRows);

    $suppliers = [];
    $suppRows = [];
    for ($i = 0; $i < 20; $i++) {
        $sid = (string) Str::ulid();
        $suppliers[] = ['id' => $sid, 'name' => "Supplier {$i}"];
        $suppRows[] = [
            'id' => $sid, 'store_id' => $reportStore->id, 'name' => "Supplier {$i}",
            'phone' => sprintf('0229%05d', $i),
            'created_at' => $today->subDays($historyDays)->utc()->toDateTimeString(),
            'updated_at' => $today->utc()->toDateTimeString(),
        ];
    }
    DB::table('suppliers')->insert($suppRows);

    $orderRows = [];
    $itemRows = [];
    $paymentRows = [];
    $stockMoveRows = [];
    $sessionRows = [];
    $expenseRows = [];
    $debtRows = [];
    $billRows = [];
    $billPayRows = [];

    $counts = ['orders' => 0, 'refunds' => 0, 'voids' => 0, 'items' => 0, 'fractionalItems' => 0, 'payments' => 0, 'sessions' => 0, 'expenses' => 0, 'collections' => 0, 'supplierPayments' => 0];
    $receiptSeq = 1;
    $refSeq = 1;
    $ownerId = $repEnv['owner']->id;
    $cashierIds = [$repEnv['cashiers'][0]['user']->id, $repEnv['cashiers'][1]['user']->id];
    $cashierNames = [$repEnv['cashiers'][0]['user']->name, $repEnv['cashiers'][1]['user']->name];
    $regIds = [$repEnv['cashiers'][0]['register']->id, $repEnv['cashiers'][1]['register']->id];
    $sellerJson = json_encode(['currency' => 'ILS', 'storeName' => $reportStore->name]);
    mt_srand(20261231);

    $flush = function () use (&$orderRows, &$itemRows, &$paymentRows, &$stockMoveRows, &$sessionRows, &$expenseRows, &$debtRows, &$billRows, &$billPayRows): void {
        if ($sessionRows) {
            DB::table('cash_sessions')->insert($sessionRows);
            $sessionRows = [];
        }
        if ($orderRows) {
            foreach (array_chunk($orderRows, 500) as $c) {
                DB::table('orders')->insert($c);
            }
            $orderRows = [];
        }
        if ($itemRows) {
            foreach (array_chunk($itemRows, 500) as $c) {
                DB::table('order_items')->insert($c);
            }
            $itemRows = [];
        }
        if ($paymentRows) {
            foreach (array_chunk($paymentRows, 500) as $c) {
                DB::table('payments')->insert($c);
            }
            $paymentRows = [];
        }
        if ($stockMoveRows) {
            foreach (array_chunk($stockMoveRows, 500) as $c) {
                DB::table('stock_movements')->insert($c);
            }
            $stockMoveRows = [];
        }
        if ($expenseRows) {
            foreach (array_chunk($expenseRows, 500) as $c) {
                DB::table('expenses')->insert($c);
            }
            $expenseRows = [];
        }
        if ($debtRows) {
            foreach (array_chunk($debtRows, 500) as $c) {
                DB::table('customer_debt_movements')->insert($c);
            }
            $debtRows = [];
        }
        if ($billRows) {
            foreach (array_chunk($billRows, 500) as $c) {
                DB::table('supplier_bills')->insert($c);
            }
            $billRows = [];
        }
        if ($billPayRows) {
            foreach (array_chunk($billPayRows, 500) as $c) {
                DB::table('supplier_bill_payments')->insert($c);
            }
            $billPayRows = [];
        }
    };

    for ($d = $historyDays - 1; $d >= 0; $d--) {
        $day = $today->subDays($d);
        $isToday = ($d === 0);
        if ($isToday) {
            $sessionId = $reportOpenSessionId;
        } else {
            $sessionId = (string) Str::ulid();
            $openedAt = $day->setTime(8, 0, 0)->utc()->toDateTimeString();
            $closedAt = $day->setTime(22, 0, 0)->utc()->toDateTimeString();
            $diff = ($d % 9 === 0) ? 2.50 : 0.00;
            $sessionRows[] = [
                'id' => $sessionId, 'store_id' => $reportStore->id,
                'opened_by_user_id' => $ownerId, 'opened_by_name' => 'Owner REP',
                'closed_by_user_id' => $ownerId, 'closed_by_name' => 'Owner REP',
                'opened_at' => $openedAt, 'closed_at' => $closedAt,
                'opening_float' => 100.00, 'expected_cash' => 500.00,
                'closing_amount' => 500.00 + $diff, 'difference' => $diff,
                'status' => 'closed', 'open_key' => null,
                'created_at' => $openedAt, 'updated_at' => $closedAt,
            ];
            $counts['sessions']++;
        }

        for ($o = 0; $o < $ordersPerDay; $o++) {
            $orderId = (string) Str::ulid();
            $hour = 8 + ($o % 13);
            $minute = ($o * 7) % 60;
            $ts = $day->setTime($hour, $minute, 0)->utc()->toDateTimeString();
            $cIdx = $o % 2;
            $lineCount = ($o % 5 === 0) ? 5 : (($o % 3 === 0) ? 3 : 2);
            $subtotalCents = 0;
            $orderItems = [];
            for ($l = 0; $l < $lineCount; $l++) {
                // Bias toward first 30 products so top products & categories aggregate realistically.
                $pIdx = ($l === 0 && ($o % 2 === 0)) ? (($o * 3 + $d) % 30) : (($o * 11 + $l * 17 + $d) % count($headProds));
                $prod = $headProds[$pIdx];
                $qty = ($o % 7 === 0) ? 2 : 1;
                $unitCents = (int) round($prod['price'] * 100);
                $lineCents = $unitCents * $qty;
                $subtotalCents += $lineCents;
                // 5% of lines carry fractional cost basis to exercise DiscountedCosts.
                $isFractional = (($o * 3 + $l) % 20 === 0);
                if ($isFractional) {
                    $counts['fractionalItems']++;
                }
                $orderItems[] = [
                    'id' => (string) Str::ulid(),
                    'order_id' => $orderId,
                    'product_id' => $prod['id'],
                    'sku_snapshot' => $prod['sku'],
                    'barcode_snapshot' => $prod['barcode'],
                    'name' => $prod['name'],
                    'name_ar' => $prod['name_ar'],
                    'category_id_snapshot' => $prod['category_id'],
                    'category_name_snapshot' => $prod['category_name'],
                    'unit' => $prod['unit'],
                    'stock_tracked' => 1,
                    'position' => $l,
                    'unit_price' => number_format($unitCents / 100, 2, '.', ''),
                    'unit_cost_snapshot' => number_format($prod['cost'], 2, '.', ''),
                    'cost_basis_cents' => $isFractional ? 301 : null,
                    'cost_basis_units' => $isFractional ? 9000 : null,
                    'quantity' => $qty,
                    'line_total' => number_format($lineCents / 100, 2, '.', ''),
                    'line_discount' => '0.00',
                    'order_discount_share' => '0.00',
                    'discount_share' => '0.00',
                    'created_at' => $ts,
                    'updated_at' => $ts,
                ];
            }

            $isVoid = ($o === 1 && $d % 3 === 0);
            $hasDiscount = (! $isVoid && $o % 10 === 0);
            $discountCents = $hasDiscount ? (int) round($subtotalCents * 0.12) : 0;
            if ($discountCents > 0) {
                $remainingDisc = $discountCents;
                foreach ($orderItems as $idx => &$it) {
                    $share = ($idx === count($orderItems) - 1)
                        ? $remainingDisc
                        : (int) floor($discountCents * ((int) round((float) $it['line_total'] * 100) / $subtotalCents));
                    $it['order_discount_share'] = number_format($share / 100, 2, '.', '');
                    $it['discount_share'] = number_format($share / 100, 2, '.', '');
                    $remainingDisc -= $share;
                }
                unset($it);
            }
            $totalCents = $subtotalCents - $discountCents;
            $status = $isVoid ? 'voided' : 'completed';
            $voidedAt = $isVoid ? $day->setTime(min(22, $hour + 1), $minute, 0)->utc()->toDateTimeString() : null;
            $custId = ($o % 12 === 0) ? $customers[$o % 40]['id'] : null;

            $orderRows[] = [
                'id' => $orderId,
                'store_id' => $reportStore->id,
                'receipt_number' => 'R-'.str_pad((string) $receiptSeq++, 6, '0', STR_PAD_LEFT),
                'idempotency_key' => "seed-{$d}-{$o}",
                'request_hash' => hash('sha256', "seed-{$d}-{$o}"),
                'cash_session_id' => $sessionId,
                'register_id' => $regIds[$cIdx],
                'cashier_id' => $cashierIds[$cIdx],
                'cashier_name' => $cashierNames[$cIdx],
                'customer_id' => $custId,
                'seller_snapshot' => $sellerJson,
                'subtotal' => number_format($subtotalCents / 100, 2, '.', ''),
                'discount' => number_format($discountCents / 100, 2, '.', ''),
                'discount_type' => $hasDiscount ? 'percentage' : null,
                'discount_value' => $hasDiscount ? 12.00 : null,
                'discount_reason_code' => $hasDiscount ? 'loyalty' : null,
                'total' => number_format($totalCents / 100, 2, '.', ''),
                'status' => $status,
                'refund_of_order_id' => null,
                'refunded_amount' => '0.00',
                'voided_at' => $voidedAt,
                'created_at' => $ts,
                'updated_at' => $voidedAt ?? $ts,
            ];
            $counts['orders']++;
            if ($isVoid) {
                $counts['voids']++;
            }
            array_push($itemRows, ...$orderItems);
            $counts['items'] += count($orderItems);

            if ($o % 20 === 5 && ! $isVoid) {
                // Split cash + card payment.
                $cashPart = intdiv($totalCents, 2);
                $cardPart = $totalCents - $cashPart;
                $paymentRows[] = ['id' => (string) Str::ulid(), 'order_id' => $orderId, 'method' => 'cash', 'amount' => number_format($cashPart / 100, 2, '.', ''), 'tendered_amount' => number_format($cashPart / 100, 2, '.', ''), 'change_amount' => '0.00', 'customer_id' => null, 'created_at' => $ts, 'updated_at' => $ts];
                $paymentRows[] = ['id' => (string) Str::ulid(), 'order_id' => $orderId, 'method' => 'card', 'amount' => number_format($cardPart / 100, 2, '.', ''), 'tendered_amount' => null, 'change_amount' => null, 'customer_id' => null, 'created_at' => $ts, 'updated_at' => $ts];
                $counts['payments'] += 2;
            } else {
                $method = ($o % 3 === 0) ? 'card' : (($o % 15 === 0 && $custId) ? 'debt' : 'cash');
                $paymentRows[] = [
                    'id' => (string) Str::ulid(), 'order_id' => $orderId, 'method' => $method,
                    'amount' => number_format($totalCents / 100, 2, '.', ''),
                    'tendered_amount' => $method === 'cash' ? number_format($totalCents / 100, 2, '.', '') : null,
                    'change_amount' => $method === 'cash' ? '0.00' : null,
                    'customer_id' => $method === 'debt' ? $custId : null,
                    'created_at' => $ts, 'updated_at' => $ts,
                ];
                $counts['payments']++;
            }

            // Create 1 refund per 20 orders to exercise return disposition & uncertain_returns subquery.
            if (! $isVoid && $o % 20 === 0) {
                $refId = (string) Str::ulid();
                $firstItem = $orderItems[0];
                $refTs = $day->setTime(min(22, $hour + 1), ($minute + 15) % 60, 0)->utc()->toDateTimeString();
                $refCents = -((int) round(((float) $firstItem['line_total'] - (float) $firstItem['discount_share']) * 100));
                $orderRows[] = [
                    'id' => $refId, 'store_id' => $reportStore->id,
                    'receipt_number' => 'R-'.str_pad((string) $receiptSeq++, 6, '0', STR_PAD_LEFT),
                    'idempotency_key' => "seed-ref-{$d}-{$o}",
                    'request_hash' => hash('sha256', "seed-ref-{$d}-{$o}"),
                    'cash_session_id' => $sessionId, 'register_id' => $regIds[$cIdx],
                    'cashier_id' => $cashierIds[$cIdx], 'cashier_name' => $cashierNames[$cIdx],
                    'customer_id' => $custId, 'seller_snapshot' => $sellerJson,
                    'subtotal' => number_format($refCents / 100, 2, '.', ''),
                    'discount' => '0.00', 'discount_type' => null, 'discount_value' => null, 'discount_reason_code' => null,
                    'total' => number_format($refCents / 100, 2, '.', ''),
                    'status' => 'completed', 'refund_of_order_id' => $orderId, 'refunded_amount' => '0.00',
                    'voided_at' => null, 'created_at' => $refTs, 'updated_at' => $refTs,
                ];
                $itemRows[] = [
                    'id' => (string) Str::ulid(), 'order_id' => $refId,
                    'product_id' => $firstItem['product_id'],
                    'sku_snapshot' => $firstItem['sku_snapshot'], 'barcode_snapshot' => $firstItem['barcode_snapshot'],
                    'name' => $firstItem['name'], 'name_ar' => $firstItem['name_ar'],
                    'category_id_snapshot' => $firstItem['category_id_snapshot'],
                    'category_name_snapshot' => $firstItem['category_name_snapshot'],
                    'unit' => $firstItem['unit'], 'stock_tracked' => 1, 'position' => 0,
                    'unit_price' => $firstItem['unit_price'],
                    'unit_cost_snapshot' => $firstItem['unit_cost_snapshot'],
                    'cost_basis_cents' => $firstItem['cost_basis_cents'],
                    'cost_basis_units' => $firstItem['cost_basis_units'],
                    'quantity' => -$firstItem['quantity'],
                    'line_total' => number_format(-((float) $firstItem['line_total']), 2, '.', ''),
                    'line_discount' => '0.00',
                    'order_discount_share' => number_format(-((float) $firstItem['order_discount_share']), 2, '.', ''),
                    'discount_share' => number_format(-((float) $firstItem['discount_share']), 2, '.', ''),
                    'created_at' => $refTs, 'updated_at' => $refTs,
                ];
                $paymentRows[] = [
                    'id' => (string) Str::ulid(), 'order_id' => $refId, 'method' => 'cash',
                    'amount' => number_format($refCents / 100, 2, '.', ''),
                    'tendered_amount' => '0.00', 'change_amount' => '0.00', 'customer_id' => null,
                    'created_at' => $refTs, 'updated_at' => $refTs,
                ];
                $stockMoveRows[] = [
                    'id' => (string) Str::ulid(), 'store_id' => $reportStore->id,
                    'product_id' => $firstItem['product_id'], 'created_by_user_id' => $ownerId,
                    'delta' => $firstItem['quantity'], 'balance_after' => 100000,
                    'unit_cost_snapshot' => $firstItem['unit_cost_snapshot'],
                    'cost_basis_cents' => $firstItem['cost_basis_cents'],
                    'cost_basis_units' => $firstItem['cost_basis_units'],
                    'reason' => 'return', 'note' => 'Benchmark return',
                    'reference_type' => 'order', 'reference_id' => $refId,
                    'created_at' => $refTs, 'updated_at' => $refTs,
                ];
                $counts['orders']++;
                $counts['refunds']++;
                $counts['items']++;
                $counts['payments']++;
            }
        }

        // 3 expenses per day.
        for ($e = 0; $e < 3; $e++) {
            $eTs = $day->setTime(10 + $e * 3, 15, 0)->utc()->toDateTimeString();
            $expenseRows[] = [
                'id' => (string) Str::ulid(), 'store_id' => $reportStore->id,
                'cash_session_id' => $sessionId, 'created_by_user_id' => $ownerId,
                'category' => ['utilities', 'supplies', 'delivery'][$e],
                'amount' => 15.00 + $e * 5, 'payment_method' => 'cash', 'currency' => 'ILS',
                'reference' => "EXP-{$d}-{$e}", 'note' => 'Daily opex',
                'created_at' => $eTs, 'updated_at' => $eTs,
            ];
            $counts['expenses']++;
        }

        // 2 customer collections per day.
        for ($c = 0; $c < 2; $c++) {
            $cTs = $day->setTime(11 + $c * 4, 30, 0)->utc()->toDateTimeString();
            $cust = $customers[($d + $c) % 40];
            $debtRows[] = [
                'id' => (string) Str::ulid(), 'store_id' => $reportStore->id,
                'customer_id' => $cust['id'], 'cash_session_id' => $sessionId,
                'created_by_user_id' => $ownerId, 'source' => 'collection',
                'type' => 'payment', 'method' => $c === 0 ? 'cash' : 'transfer',
                'amount' => 25.00, 'balance_after' => 100.00, 'currency' => 'ILS',
                'reference_number' => 'COL-'.str_pad((string) $refSeq++, 6, '0', STR_PAD_LEFT),
                'receipt_snapshot' => json_encode(['customerName' => $cust['name']]),
                'created_at' => $cTs, 'updated_at' => $cTs,
            ];
            $counts['collections']++;
        }

        // 1 supplier bill & payment every 2 days.
        if ($d % 2 === 0) {
            $sTs = $day->setTime(14, 0, 0)->utc()->toDateTimeString();
            $supp = $suppliers[$d % 20];
            $billId = (string) Str::ulid();
            $paid = ($d % 6 !== 0);
            $billRows[] = [
                'id' => $billId, 'store_id' => $reportStore->id, 'supplier_id' => $supp['id'],
                'supplier_name' => $supp['name'], 'invoice_number' => "INV-{$d}",
                'total_amount' => 250.00, 'paid_amount' => $paid ? 250.00 : 0.00,
                'remaining_amount' => $paid ? 0.00 : 250.00,
                'due_date' => $day->addDays(15)->toDateString(),
                'status' => $paid ? 'paid' : 'open',
                'created_at' => $sTs, 'updated_at' => $sTs,
            ];
            if ($paid) {
                $billPayRows[] = [
                    'id' => (string) Str::ulid(), 'supplier_bill_id' => $billId,
                    'cash_session_id' => $sessionId, 'created_by_user_id' => $ownerId,
                    'idempotency_key' => "seed-sbp-{$d}", 'request_hash' => hash('sha256', "seed-sbp-{$d}"),
                    'amount' => 250.00, 'method' => 'cash', 'currency' => 'ILS',
                    'paid_at' => $sTs, 'created_at' => $sTs, 'updated_at' => $sTs,
                ];
                $counts['supplierPayments']++;
            }
        }

        if ($d % 30 === 0) {
            $flush();
        }
    }
    $flush();
    DB::statement('ANALYZE TABLE orders, order_items, payments, stock_movements, cash_sessions, expenses, customer_debt_movements, supplier_bills, supplier_bill_payments, products');
    $seedMs = round((hrtime(true) - $tSeed) / 1e6, 1);
    fwrite(STDERR, "[reports] Seeded in {$seedMs} ms: ".json_encode($counts)."\n");

    $from30 = $today->subDays(29)->toDateString();
    $from366 = $today->subDays(365)->toDateString();

    $results['reports'] = [
        'dataset' => [...$counts, 'seedMs' => $seedMs, 'days' => $historyDays],
        'daily_today' => benchGet($app, "/api/v1/reports/daily?date={$todayDate}", $reportToken, 10),
        'range_30d' => benchGet($app, "/api/v1/reports/range?from={$from30}&to={$todayDate}", $reportToken, 5),
        'range_366d' => benchGet($app, "/api/v1/reports/range?from={$from366}&to={$todayDate}", $reportToken, 3),
        'range_csv_366d' => benchGet($app, "/api/v1/reports/range.csv?from={$from366}&to={$todayDate}", $reportToken, 3),
        'accountant_csv_366d' => benchGet($app, "/api/v1/reports/accountant.csv?from={$from366}&to={$todayDate}", $reportToken, 3),
        'accountant_controls_csv_366d' => benchGet($app, "/api/v1/reports/accountant.csv?from={$from366}&to={$todayDate}&controls=1", $reportToken, 3),
        'orders_page_366d_posted' => benchGet($app, "/api/v1/orders?page=1&limit=40&from={$from366}&to={$todayDate}&kind=posted", $reportToken, 5),
    ];
    fwrite(STDERR, "[reports] Done.\n");

}

// =====================================================================
$results['meta']['loadAverageEnd'] = sys_getloadavg();

$encoded = json_encode($results, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
echo $encoded."\n";
} catch (Throwable $error) {
    benchFailure($error);
}
