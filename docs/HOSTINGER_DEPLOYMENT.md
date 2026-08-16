# Hostinger Shared Hosting Deployment

## Online Menu Subdomain

The production package now contains two web roots:

```text
.build/hostinger-shared/public_html       -> domains/palsync.net/public_html/pos
.build/hostinger-shared/menu_public_html  -> domains/palsync.net/public_html/menu
```

Create `menu.palsync.net` once in hPanel, point its document root to `domains/palsync.net/public_html/menu`, and issue SSL. Both roots contain the reviewed `api.php` wrapper and `.htaccess`, so `/api/v1` executes the same Laravel application without CORS or a persistent process.

Set `MENU_URL=https://menu.palsync.net` in the backend production `.env`, then deploy and run:

```bash
cd ~/domains/palsync.net/arabi-pos/backend
composer install --no-dev --prefer-dist --optimize-autoloader --no-interaction
php artisan migrate --force
php artisan optimize:clear
php artisan config:cache
php artisan route:cache
php artisan view:cache
```

Verify `https://menu.palsync.net/{published-slug}` and `https://menu.palsync.net/api/v1/public/menu/{published-slug}`. Complete a physical QR scan and WhatsApp handoff on Android and iOS before advertising the menu.

## Runtime Model

The production target is a Hostinger Web/Cloud shared-hosting account, not a
VPS:

- `https://pos.palsync.net/` serves the prebuilt React files from `public_html`.
- Requests under `/api/v1` are rewritten to Laravel and executed by Hostinger's
  PHP runtime per request.
- Hostinger MySQL stores all durable application data.
- No Node process, `php artisan serve`, Nginx, systemd, or persistent queue
  worker runs in production.
- Laravel queues use `sync` for the MVP. The scheduler, if needed, uses one
  hPanel cron entry.

This is operationally static hosting plus PHP/MySQL, but it is not a
frontend-only static application. Laravel remains necessary for authentication,
tenant isolation, validation, transactional sales, receipt sequencing, and
authorization.

The local repository does not need to move into XAMPP `htdocs`. XAMPP remains
useful only for local MariaDB testing.

## Required Hostinger Features

Before deploying, confirm the selected plan provides:

1. PHP 8.2 or newer and the `pdo_mysql`, `mbstring`, `openssl`, `tokenizer`,
   `xml`, `ctype`, `json`, `curl`, `fileinfo`, and `bcmath` extensions.
2. MySQL/MariaDB database access.
3. SSH access and Composer 2. Installing dependencies on the target host is the
   preferred deployment method.
4. Apache `mod_rewrite` and `.htaccess` support.
5. A cron-job facility if scheduled Laravel commands are introduced.
6. HTTPS for `pos.palsync.net`.

Do not deploy client data if SSH/Composer, database backups, or restore access
are absent. Hostinger does not run Node.js applications on shared Web hosting;
that is acceptable because Vite runs locally or in CI and only `dist` is
uploaded.

## Filesystem Layout

For a subdomain that hPanel maps to `public_html/pos`, use this layout:

```text
domains/palsync.net/
|-- public_html/
|   `-- pos/                     # pos.palsync.net document root
|       |-- .htaccess
|       |-- index.html
|       |-- assets/
|       `-- api.php
`-- arabi-pos/                   # outside every public document root
    `-- backend/
        |-- app/
        |-- bootstrap/
        |-- config/
        |-- database/
        |-- routes/
        |-- storage/
        |-- vendor/
        |-- artisan
        `-- .env
```

Only React assets and the reviewed `api.php` front controller are public. Laravel
source, `.env`, logs, and Composer packages stay outside `public_html`. Confirm
the actual subdomain document root in hPanel before uploading; do not create an
additional `public_html` directory inside it.

Both reviewed `.htaccess` files enforce HSTS, deny framing and plugins, and
restrict scripts/API connections to the same origin. Styles permit inline
values for runtime theme variables. The POS and menu use local operating-system
font stacks and do not depend on a font CDN. Images permit HTTPS, `data:` and
`blob:` sources for store media, QR codes and downloads. Any new
third-party script, payment widget, analytics provider or CDN requires an
explicit policy review before deployment. Do not weaken `script-src` with
`unsafe-inline` or `unsafe-eval`.

The menu read request carries a contract-version query key. Keep the menu app
and production monitor on the same key, and advance it only when an edge-cached
menu representation or response contract must be invalidated.

## Build The Upload Package

Run from the repository root on the development machine:

```bash
npm ci
npm run build:hostinger-shared
```

The command forces these frontend values and fails closed if the production
bundle would use mock data:

```dotenv
VITE_APP_ENV=production
VITE_API_MODE=remote
VITE_API_BASE_URL=/api/v1
```

Output is written to `.build/hostinger-shared/`. It contains:

- `public_html/`: upload its **contents** directly into the subdomain document
  root (`domains/palsync.net/public_html/pos` for the current account).
- `arabi-pos/backend/`: upload to `domains/palsync.net/arabi-pos/backend`,
  outside the parent domain's `public_html`.
- `backend.env.production.example`: reference only; never publish it.

The package intentionally excludes `.env`, local databases/logs, tests,
development dependencies, and `vendor`. Do not upload the repository root or
`node_modules`.

The package also includes `recovery-tools/` for installation under the private
`domains/palsync.net/arabi-pos/recovery-tools` directory. These tools never
belong in a public web root. Every packaged backend includes a `REVISION` marker
used to bind encrypted backups to the exact source checkpoint. The package
contains mode-safe backup, verification and guarded isolated-restore commands,
plus secret-free configuration examples.

## Database And Environment

In hPanel, create one production database and one application user. Grant that
user privileges only on the application database. Copy
`deploy/hostinger-shared/backend.env.production.example` to
`arabi-pos/backend/.env` on the host and fill the real values.

Generate `APP_KEY` on the host:

```bash
cd ~/domains/palsync.net/arabi-pos/backend
php artisan key:generate
```

Keep these production settings:

```dotenv
APP_ENV=production
APP_DEBUG=false
APP_URL=https://pos.palsync.net
QUEUE_CONNECTION=sync
SESSION_SECURE_COOKIE=true
```

Hostinger commonly uses a database host/user/name assigned by hPanel; use the
exact values displayed there instead of assuming `127.0.0.1`.

## First Deployment

Upload both package directories, then connect with Hostinger SSH and run:

```bash
cd ~/domains/palsync.net/arabi-pos/backend
composer install --no-dev --prefer-dist --optimize-autoloader --no-interaction
php artisan migrate --force
php artisan optimize:clear
php artisan config:cache
php artisan route:cache
php artisan view:cache
php artisan app:bootstrap-admin admin@palsync.net
```

Use the simple temporary development password requested during bootstrap and
rotate it before onboarding a real client. Never run `app:seed-dev` in
production.

Ensure these directories are writable by the PHP account:

```bash
chmod -R u+rwX storage bootstrap/cache
```

Do not use `chmod 777`.

After deploying the register/approval milestone, confirm migrations
`2026_07_23_100000_create_held_order_tables` and
`2026_07_23_110000_create_register_and_approval_tables` are present in
`php artisan migrate:status`. Then, as the store owner:

1. Create each physical register from Users.
2. Assign a unique PIN to each employee.
3. Select the register from the sidebar switch control.
4. Enable `manager_pin_optional` only after at least one owner/manager PIN is
   configured.

Creating an active register intentionally makes POS writes fail closed on
unbound sessions. Complete register selection before resuming sales.

The controlled-discount milestone additionally requires migration
`2026_07_23_120000_add_controlled_discount_snapshots`. Run it before uploading
the matching frontend. Review the cashier direct discount percentage in Store
Settings after deployment; the default is 10 percent.

## Cron And Background Work

No background process is required by the current MVP. `QUEUE_CONNECTION=sync`
runs any future queued job in its originating request until the architecture is
deliberately changed.

If scheduled commands are added, configure one hPanel cron job every minute:

```cron
* * * * * /usr/bin/php /home/ACCOUNT/domains/palsync.net/arabi-pos/backend/artisan schedule:run >> /dev/null 2>&1
```

Replace `ACCOUNT` and the PHP path with values shown by Hostinger. Do not add a
cron entry before `php artisan schedule:list` shows an intentional task.

## Verification

Run these from a machine outside Hostinger after deployment:

```bash
curl -i https://pos.palsync.net/api/v1/health
curl -i https://pos.palsync.net/api/unknown
curl -i https://pos.palsync.net/products
```

Expected results:

- Health returns `200`, JSON, and `database: ok`.
- Unknown API routes return JSON `404`, never HTML or PHP source.
- A client-side route returns the React shell.
- POS, menu, API success, and API error responses return the reviewed CSP,
  HSTS, and `X-Content-Type-Options: nosniff` headers.
- `https://pos.palsync.net/arabi-pos/backend/.env` is inaccessible because the
  backend is outside the document root.

Then run the same-origin merchant login, cash session, sale, refund, debt,
expense, supplier payment, report, and platform-admin acceptance flows. Record
evidence in `docs/PRODUCTION_CHECKLIST.md`.

## Updating A Release

For the current account's concise copy/paste procedure, use
`docs/HOSTINGER_QUICK_UPDATE.md`. The detailed rules and recovery guidance in
this document remain authoritative.

Shared hosting does not provide this repository's atomic VPS symlink strategy.
For each update:

1. Create and download a database backup in hPanel.
2. Build a fresh package locally from the exact Git commit being released.
3. Upload backend files outside `public_html`; preserve host `.env` and
   `storage` contents.
4. Run `composer install --no-dev --prefer-dist --optimize-autoloader`.
5. Run `php artisan migrate --force` and rebuild Laravel caches.
6. Replace the static `public_html` assets, `.htaccess`, and API front
  controller. The controller stays at document-root `api.php`; placing it in an
  `api/` directory makes LiteSpeed strip the route prefix before Laravel
  matches `/api/v1`.
7. Run health and critical-flow smoke tests immediately.

Use Hostinger maintenance mode or a maintenance window while backend files and
database migrations are changing. Keep migrations backward-compatible with the
previous frontend where practical.

## Backup, Restore, And Rollback

Use `DISASTER_RECOVERY.md` for the encrypted backup configuration, independent
off-site upload, integrity verification and isolated restore drill. The shared-
host tooling fails closed when no off-site destination is configured unless an
operator explicitly selects local-only staging mode. Its restore command refuses
production or non-empty targets and quarantines the backed-up production `.env`.

Enable Hostinger's available automatic backup schedule and take an explicit
backup before every release. Export a second encrypted copy off the hosting
account. Plan availability and retention vary by Hostinger plan, so verify them
in hPanel rather than assuming a schedule.

Before client onboarding, restore a backup into a separate staging database,
run migrations, and complete a smoke test. A download alone is not a verified
backup.

Code rollback means re-uploading the previous known-good package. It does not
reverse migrations. For a schema incident, enable maintenance mode, restore the
verified pre-release database, deploy matching code, run smoke tests, and only
then reopen access.

## Shared Hosting Limits

- Resource and request-time limits are lower than a VPS. Monitor slow reports,
  checkout latency, storage, and concurrent terminal use during the pilot.
- There is no persistent queue worker or atomic release switch.
- Edge rate limiting and server-wide Nginx controls are unavailable; Laravel's
  API/login throttles remain active.
- Host-level logs and monitoring are less flexible. Use external HTTPS health
  monitoring and inspect Laravel logs regularly.
- Shared hosting is acceptable for a controlled MVP only after the staging,
  restore, hardware, and seven-day reconciliation gates pass. Move to a VPS or
  managed platform when concurrency, background work, observability, or
  deployment reliability exceeds these limits.

The prior VPS tooling remains in `deploy/hostinger/` as an optional future
migration path. It is not used by the shared-hosting release process.
