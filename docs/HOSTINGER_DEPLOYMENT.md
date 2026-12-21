# Hostinger shared hosting

## Release layout

Confirm HTTPS, document roots, PHP CLI and web versions, Composer 2, MySQL/MariaDB access, rewrite and header support, and space for staging and recovery. PHP runs Laravel per request with `QUEUE_CONNECTION=sync`. Build Vite locally. No persistent worker is required.

Map the **contents** of each directory under `.build/hostinger-shared/` to these paths relative to `~/domains/palsync.net/`.

| Package | Destination | Purpose |
| --- | --- | --- |
| `public_html/` | `public_html/pos/` | `https://pos.palsync.net` |
| `menu_public_html/` | `public_html/menu/` | `https://menu.palsync.net` |
| `arabi-pos/backend/` | `arabi-pos/backend/` | Shared private Laravel application |
| `recovery-tools/` | `arabi-pos/recovery-tools/` | Private scripts including `backup-checks.sh` |

Preserve both distinct `.htaccess` files. Both roots rewrite `/api/*` to root-level `api.php` before SPA fallback. Moving the controller inside `api/` can strip the prefix on LiteSpeed. Both wrappers resolve the same private backend two directories up. Keep menu `social.php` and the HTML `<!-- SOCIAL_META -->` marker together. The crawler wrapper reads the public menu from the POS origin.

## Build and stage

1. Pin the reviewed full commit in a clean Git checkout. Complete [release gates](PRODUCTION_CHECKLIST.md) against that revision using disposable test databases. Stop on failure. Run `npm ci` and `npm run build:hostinger-shared` in the clean checkout. The packager archives HEAD, builds both sites in production remote mode at `/api/v1`, and writes the SHA to backend `REVISION`. Compare it to the pin. Never transfer a working tree, local environment, test fixture or development dependencies.
2. Transfer the four directories including dotfiles into fresh private staging on the destination filesystem. Verify archive SHA-256 values against local originals before extraction. On Windows, save archives to disk before uploading. Piping binary tar through Windows PowerShell may corrupt it. Compare `certutil -hashfile <archive> SHA256` locally with `sha256sum <archive>` on the host. Retain previous release directories privately. Keep backups, staging, Laravel, Composer dependencies, logs, `.env` and all storage outside every document root.
3. Preserve the host `.env` including its original `APP_KEY` and database settings. Use `backend.env.production.example` only as a reference. Confirm production mode, debug off, secure cookies, `APP_URL=https://pos.palsync.net` and `MENU_URL=https://menu.palsync.net`. Ensure PHP can write `storage` and `bootstrap/cache`. In the staged backend run `composer install --no-dev --prefer-dist --optimize-autoloader --no-interaction` and `composer check-platform-reqs --no-dev`. Leave path-dependent caches for the final location.
4. Add missing previous hashed assets from each site's own `assets/` to its staged counterpart for stale tabs. Verify matching names have identical content. Keep only the new shells, controllers and rewrite rules. Never overlay a release on a live tree.

## Coordinated cutover

For compatible static-only changes, swap just the affected web directories and verify them without Laravel downtime. For API or schema changes, use a staffed maintenance window.

1. Pause all writers. Check each till and tab before refreshing. Older versions keep baskets and checkout keys in memory. Leave unresolved tabs open. On another device, match sales, returns, supplier payments and holds to receipts, cash and terminal records. A hold alone cannot prove no payment was taken. Stop on uncertainty. Save verified unpaid lines once, including resumed baskets. Record the active revision, migration list, open drawer identities, balances and business totals privately. Leave open sessions intact. Check existing subscriptions and menu eligibility. Expiry outside grace can restrict new sales and return a menu 404.
2. Run `php artisan down --retry=60` in the active backend. Confirm API maintenance on both origins and drain in-flight writes. Static shells may still load. Keep writers paused throughout verification.
3. Take a consistent pre-migration backup under the **old** revision. Follow [disaster recovery](DISASTER_RECOVERY.md) for encrypted database, `.env`, `storage/app`, off-host verification and isolated restore. Run the complete staged recovery toolset against the active backend. Review automatic local and remote pruning first. Keep the matching backend, full storage and both web roots separately. Stop if recovery cannot be established.
4. Retain the previous private tools and install the complete replacement directory. Carry forward the final host `.env` and complete `storage/` including file maintenance state into the staged backend. Swap directories by same-filesystem renames, moving the old backend to private rollback space first. Confirm the replacement remains down on both origins before migrating. The sequence of renames is not atomic across roots.
5. Run `php artisan migrate:status` from the final backend path. Confirm the exact pending list against the release before proceeding. Stop on any mismatch or error.

```sh
set -e
php artisan migrate --force
php artisan migrate:status
php artisan config:cache
php artisan route:cache
php artisan view:cache
```

6. Check that `SELECT @@session.tx_isolation` on the Laravel MariaDB connection returns `REPEATABLE-READ`. Leave the shared server default unchanged. Compare applied names against the pinned migration files. For a baseline matching `9ed1947`, expect 24 additions (31 → 55), from `2026_12_20_100000_preserve_receipt_and_return_sources.php` through `2026_12_21_002000_link_supplier_payment_reversals.php`. Verify `card_return_claims` and `supplier_bill_payments.reversal_of_id`. Migrations cannot reconstruct earlier terminal payouts. Reconcile drawer backfills, open sessions, invoice events and trial changes. Investigate unmatched reversals, missing posting dates or unexpected access restrictions before reopening. Never seed, reset or manually mark migrations complete.
7. Swap both staged web directories into place, keeping the prior trees private. Verify both shells, asset references, PHP routing under maintenance and the final revision. Run `php artisan up` with trade still paused, then check both public origins immediately. Reload every reconciled tab on its original device. Verify branch, cashier, register, drawer, latest receipt, cash and active holds before trading. Recheck units, options and prices on older holds. Keep the original drawer open. Older tabs lack the card return reservation step.

## Public acceptance

- Set `MENU_SMOKE_SLUG` to an entitled, published menu with visible products and run `npm run check:production-health`. Expect seven passes covering POS `/api/v1/health` with database OK, `/`, `/products`, JSON 404 at `/api/monitoring-not-found`, menu `/{slug}`, and the menu API both with and without `?contract=2026-08`. Check CSP, HSTS and nosniff on successful and error responses.
- Check the browser's unversioned menu GET at `/api/v1/public/menu/{slug}` on the menu host. Expect current JSON, ETag and revalidation. Check the read-only basket POST at the same path plus `/check` with JSON `{"lines":[{"key":"<visible product ULID>","quantity":1}]}`. Expect `unavailable` to be empty for an available item and `Cache-Control: no-store`. Verify a crawler request to `/{slug}` returns store-specific Open Graph metadata and the canonical menu URL.
- Compare both live shells and referenced JS/CSS with the package. Check correct content types, immutable hashed assets, revalidating shells, and POS `/pos` and `/admin/login` deep links. Record sanitized evidence, migration status and recovery references. Keep business acceptance writes separate from public checks.

## Recovery

On failure keep or put the API down and stop all writers. Retain failed trees, database state and logs. For a static-only failure restore the previous web directories. After any migration or backfill, restore the verified pre-cutover database **and** matching backend, configuration, storage, tools and both sites together under maintenance. The guarded restore script is for isolated empty targets only. Use an approved production recovery procedure. A code swap or `migrate:rollback` cannot undo all imported history. If writes resumed, preserve and reconcile intervening transactions before any replacement. Rebuild caches at the final paths and verify the old revision, schema, balances and drawer state before lifting maintenance. Repeat public checks before resuming trade.
