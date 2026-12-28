# Hostinger shared hosting

## Build and stage

1. Confirm HTTPS, document roots, rewrites, headers, CLI and web PHP, Composer 2, MySQL/MariaDB and space for staging and rollback. Complete [candidate verification](NEXT_SESSION.md#verify-the-candidate) and [release gates](PRODUCTION_CHECKLIST.md). Stop on failure. When publication is authorized, verify GitHub and clean local HEAD point to the same full SHA.
2. Run `npm ci` then `npm run build:hostinger-shared` locally. The [packager](../scripts/build-hostinger-shared.mjs) archives HEAD and builds both sites in production remote mode at `/api/v1`. Match the packaged backend `REVISION` to the full SHA.
3. Upload archives including dotfiles to fresh private staging on the destination filesystem. Compare SHA-256 before extraction. On Windows save binary archives to disk and compare `certutil -hashfile` with host `sha256sum`. Never upload the checkout, local environment, fixtures or development dependencies.

Map directory **contents** from `.build/hostinger-shared/` relative to `~/domains/palsync.net/`.

| Package | Final path | Serves |
| --- | --- | --- |
| `public_html/` | `public_html/pos/` | `https://pos.palsync.net` |
| `menu_public_html/` | `public_html/menu/` | `https://menu.palsync.net` |
| `arabi-pos/backend/` | `arabi-pos/backend/` | Shared private Laravel |
| `recovery-tools/` | `arabi-pos/recovery-tools/` | Complete private tools including `backup-checks.sh` |

Keep each site’s own `.htaccess`. Both rewrite `/api/*` to root-level `api.php` before SPA fallback. Nesting it can strip the prefix on LiteSpeed. Keep menu `social.php` with the `<!-- SOCIAL_META -->` marker. It reads the POS origin. Keep Laravel, dependencies, storage, logs, configuration, staging and backups outside all web roots.

Preserve the host `.env`, original `APP_KEY` and database settings. Confirm production, debug off, secure cookies, `QUEUE_CONNECTION=sync`, `APP_URL=https://pos.palsync.net` and `MENU_URL=https://menu.palsync.net`. Ensure PHP can write `storage` and `bootstrap/cache`. In the staged backend run `composer install --no-dev --prefer-dist --optimize-autoloader --no-interaction` then `composer check-platform-reqs --no-dev`. Build caches only at final paths.

For stale tabs, carry forward missing immutable hashed files from each site’s own `assets/`. Stop if matching names differ in content. Use only new shells, controllers and rewrites. Swap directories by same-filesystem renames, moving old trees to private rollback space first. Never overlay live files. Swaps across roots are not atomic.

## Coordinated cutover

For compatible static-only changes, take a [pre-release backup](DISASTER_RECOVERY.md), swap only affected roots and run [public acceptance](#public-acceptance) without Laravel downtime. For API or schema changes, staff a maintenance window.

For [saved checkout recovery](API_CONTRACT.md#retries-and-interrupted-trade), pause trade and drain old writers first. Install Laravel before the POS, then reload every till before resuming trade. Old tabs can misinterpret an ordinary rejection. New tills keep a retry pending if the API lacks rejection proof. No migration is needed for this change. Preserve `business_audit_logs` entries for `checkout.rejected` and the existing unique `one_resolution_per_ticket` index on `(store_id, reconciled_ticket)` indefinitely, including on restore.

1. Pause writers. Before refreshing any till, follow [shift recovery](NEXT_SESSION.md#protect-an-interrupted-shift). Older tabs hold baskets and keys in memory. Match sales, returns, supplier payments and holds on another device. Finish approvals. Save verified unpaid lines once, including resumed baskets. Leave unresolved tabs open and stop on uncertainty.
2. Run `php artisan down --retry=60` in the active backend. Confirm API maintenance on both origins even if shells load. Drain writes. Privately snapshot the revision, migration names, branch access, currency, timezone, open registers and drawers, holds, receipt sequences, cash, balances, stock and business totals. Keep sessions open.
3. Review local and remote pruning. Run staged `backup-encrypted.sh` with its complete toolset against the **old** backend. Verify the encrypted database, `.env` and `storage/app` off-host. Prove [offline restore](DISASTER_RECOVERY.md#prove-recovery-in-isolation) from the original archive with a separately held key, isolated empty database and fresh disposable configuration. Use UTC in every isolated MariaDB import and comparison session so `TIMESTAMP` values match the host. Match the independent hash and old SHA. Preserve the archive outside pruning plus matching backend, full storage, tools and both sites. Stop if recovery fails.
4. Replace the private tools. Copy final host `.env` and all `storage/`, including maintenance state, into the staged backend. Swap backends. Confirm both APIs remain down. At the final path run `php artisan migrate:status`. Compare every pending name with the pinned files. The 2026-12-28 cutover from `9ed1947` applied **25 additions (31 → 56)** from `2026_12_20_100000_preserve_receipt_and_return_sources.php` through `2026_12_26_061000_preserve_transfer_cost_certainty.php`. Stop on mismatch. Never seed, reset or mark migrations manually.

   ```sh
   set -e
   php artisan migrate --force
   php artisan migrate:status
   php artisan config:cache
   php artisan route:cache
   php artisan view:cache
   ```

5. Match all applied names to the pinned files. Verify `SELECT @@session.tx_isolation` returns `REPEATABLE-READ` on Laravel’s MariaDB connection. Leave server defaults unchanged. Check `card_return_claims`, `supplier_bill_payments.reversal_of_id` and nullable `inventory_transfer_items.unit_cost_known`. Existing rows must retain `NULL` in this flag. Treat a legacy zero as unknown unless exactly one matching dispatch proves zero cost. Compare missing, zero and nonzero [dispatch costs](../backend/app/Support/TransferCosts.php) through receipt and physical return.
6. Reconcile the snapshot, drawer backfills, reversals, posting dates and invoice events. Migrations cannot reconstruct terminal payouts. Check trial deadlines, manual access, pauses, grace, renewal dates and historical rates. Expiry beyond grace can block sales and return menu 404. Investigate every discrepancy before reopening.
7. Swap both web roots. Verify shells, assets, API maintenance on both origins and final revision. Run `php artisan up` with trade still paused.

## Public acceptance

- Set `MENU_SMOKE_SLUG` to the slug of an eligible, published non-client menu with visible products. Run `npm run check:production-health`. Require [all seven probes](PRODUCTION_MONITORING.md), including both menu cache keys and security headers on success and error.
- Compare live shells and referenced JS/CSS with the package. Verify MIME types, immutable assets, revalidating shells, `/pos` and `/admin/login`. Verify ETag revalidation on the [unversioned menu GET](ONLINE_MENU_SPEC.md#public-requests). Send the returned ETag in `If-None-Match` and require `304` for unchanged content. Hostinger can drop the weak `W/` prefix on a 304. Compare the quoted opaque digest exactly after removing only that optional prefix. POST one available unit to its `/check` endpoint. Expect empty `unavailable` and `no-store`. Check store-specific Open Graph metadata and canonical URL with a crawler request. If automated browsing is blocked, check a physical phone and record the limitation.
- Reload reconciled tabs on their original devices. Older tabs lack card return reservations. Verify branch, cashier, register, original open drawer, latest receipt, cash and holds including units, options and prices. Record sanitized results by revision, migration status and recovery reference before trading. Keep authorized disposable transaction checks separate.

## Recovery

Stop writers. Preserve failed trees, logs and database state.

After a checkout rejection, any rollback must retain the store-wide rejection check in `CheckoutService` and the matching client recovery logic. Older code can admit a delayed original or clear a pending tender prematurely. If a compatible rollback is unavailable, keep writes paused and repair forward.

- **Static only.** Restore prior web roots and repeat public acceptance.
- **Backend before migration.** Put both APIs in maintenance. Restore the matching release with current data.
- **Migration or backfill started.** Keep both APIs down. Preserve and reconcile intervening writes before replacing data. Use approved production recovery to restore the verified pre-cutover database, backend, configuration, storage, tools and both sites together. Never use the isolated restore script or `migrate:rollback` in production.

After backend recovery, rebuild caches at final paths. Verify the old revision, schema and snapshot before lifting maintenance. Repeat public acceptance before resuming trade.
