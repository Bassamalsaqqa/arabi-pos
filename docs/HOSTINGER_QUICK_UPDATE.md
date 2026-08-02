# Hostinger Shared-Hosting Quick Update

Updated: 2026-08-02.

This is the short release procedure for the current production layout:

- Public web root: `~/domains/palsync.net/public_html/pos`
- Public menu root: `~/domains/palsync.net/public_html/menu`
- Private Laravel backend: `~/domains/palsync.net/arabi-pos/backend`
- Live URL: `https://pos.palsync.net`

The private `arabi-pos` folder is intentional. `public_html/pos/api.php` loads
Laravel from that folder so `.env`, application source, logs, and Composer
packages are not publicly accessible.

Never put a password in a command or committed file. The `ssh` commands below
prompt for it.

## 1. Take A Backup

In hPanel, create a fresh database backup before applying migrations. Do not
continue with a client production release until the backup is available.

## 2. Build And Upload The Backend

Open **Command Prompt** in:

```text
C:\Users\bassa\Documents\arabi-pos
```

Run:

```bat
npm run build:hostinger-shared
tar -C .build\hostinger-shared\arabi-pos -cf - backend | ssh -p 65002 u556956644@89.116.192.222 "tar -C ~/domains/palsync.net/arabi-pos -xf -"
```

The package does not contain `.env`, `vendor`, runtime logs, or customer data.
It also excludes generated Laravel package, configuration, route, view,
session, and application cache files. Extracting it updates application code
without replacing host runtime state.

## 3. Migrate And Optimize Laravel

Connect:

```bat
ssh -p 65002 u556956644@89.116.192.222
```

Then run each command and stop if any command reports an error:

```bash
cd ~/domains/palsync.net/arabi-pos/backend
composer install --no-dev --prefer-dist --optimize-autoloader --no-interaction
php artisan down --retry=60
php artisan migrate --force
php artisan optimize:clear
php artisan config:cache
php artisan route:cache
php artisan view:cache
chmod -R u+rwX storage bootstrap/cache
php artisan migrate:status
php artisan up
exit
```

If a command fails after maintenance mode starts, leave the application in
maintenance mode, capture the error, and fix or restore before running
`php artisan up`.

## 4. Upload The Frontend And Verify

Back in the local Command Prompt:

```bat
tar -C .build\hostinger-shared\public_html -cf - . | ssh -p 65002 u556956644@89.116.192.222 "tar -C ~/domains/palsync.net/public_html/pos -xf -"
tar -C .build\hostinger-shared\menu_public_html -cf - . | ssh -p 65002 u556956644@89.116.192.222 "tar -C ~/domains/palsync.net/public_html/menu -xf -"
curl -i https://pos.palsync.net/api/v1/health
curl -i https://pos.palsync.net/products
curl -i https://pos.palsync.net/api/unknown
curl -i https://menu.palsync.net/test-store
```

Expected:

- Health returns `200` and JSON with `"database":"ok"`.
- `/products` returns `200` and the React `index.html`.
- `/api/unknown` returns `404` with JSON, not Hostinger HTML.
- The menu slug returns `200` and the menu React `index.html`; replace
  `test-store` with a known published acceptance slug when needed.

Open the site in a private browser window and verify:

1. Merchant login.
2. Reports page loads the new date-range report.
3. Open cash session, add a product, hold/resume, and complete a cash sale.
4. Receipt/order appears and reports reconcile.
5. Platform administrator login still works.

For customer-account releases, also verify:

1. Create and search a customer.
2. Edit credit limit and payment terms.
3. Archive and restore a zero-balance customer.
4. Confirm an archived customer is absent from POS debt selection.
5. Record a payment on a test debt account and print the `CP-000001` receipt.

## One-Time Stale Folder Cleanup

The current public root contains old `api/` and `old/` directories. They are
not part of the active deployment. The root `.htaccess` sends `/api/*` to
`api.php`, and the current SPA uses root `index.html` and `assets/`.

After the updated release is verified, archive those directories instead of
deleting them:

```bash
mkdir -p ~/backups/pos-public-stale-2026-07-26
mv ~/domains/palsync.net/public_html/pos/api ~/backups/pos-public-stale-2026-07-26/
mv ~/domains/palsync.net/public_html/pos/old ~/backups/pos-public-stale-2026-07-26/
```

This cleanup is optional and should be performed only once.
