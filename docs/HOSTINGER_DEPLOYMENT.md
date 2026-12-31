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

The practice-shop upgrade requires a coordinated API and POS release. Install Laravel before the POS and reload every till before resuming trade. Old tabs can misinterpret an ordinary rejection. New tills keep a saved sale pending if the API cannot provide matching rejection proof or verify a receipt through `POST /orders/checkout-result`. [Saved checkout recovery](API_CONTRACT.md#retries-and-interrupted-trade) uses the existing audit index. For the [practice workflow](PILOT_RUNBOOK.md#private-practice-shops), migrate under maintenance before serving the new UI. Reload admin tabs too. An older API can silently ignore practice fields.

1. Pause writers. Before refreshing any till, follow [shift recovery](NEXT_SESSION.md#protect-an-interrupted-shift). Older tabs hold baskets and keys in memory. Match sales, returns, supplier payments and holds on another device. Finish approvals. Save verified unpaid lines once, including resumed baskets. Leave unresolved tabs open and stop on uncertainty.
2. Run `php artisan down --retry=60` in the active backend. Confirm API maintenance on both origins even if shells load. Drain writes. Privately snapshot the revision, migration names, branch access, currency, timezone, open registers and drawers, holds, receipt sequences, cash, balances, stock and business totals. Record existing unit costs, cost basis values and transfer flags by row ID for step 5. Keep sessions open.
3. Review local and remote pruning. Run staged `backup-encrypted.sh` with its complete toolset against the **old** backend. Verify the encrypted database, `.env` and `storage/app` off-host. Prove [offline restore](DISASTER_RECOVERY.md#prove-recovery-in-isolation) from the original archive with a separately held key, isolated empty database and fresh disposable configuration. Use UTC in every isolated MariaDB import and comparison session so `TIMESTAMP` values match the host. Match the independent hash and old SHA. Preserve the archive outside pruning plus matching backend, full storage, tools and both sites. Stop if recovery fails.
4. Replace the private tools. Copy final host `.env` and all `storage/`, including maintenance state, into the staged backend. Swap backends. Confirm both APIs remain down. At the final path run `php artisan migrate:status`. For **57 → 58**, match all 57 applied names through [discounted cost basis](../backend/database/migrations/2026_12_28_090000_preserve_discounted_cost_basis.php). Expect only [the practice migration](../backend/database/migrations/2026_12_29_080000_mark_practice_tenants.php) pending. Verify the [checkout audit index](#recovery) is present. Stop on mismatch. Never seed, reset or mark migrations manually.

   ```sh
   set -e
   php artisan migrate --force
   php artisan migrate:status
   php artisan config:cache
   php artisan route:cache
   php artisan view:cache
   ```

5. Match all 58 applied names to the pinned files with none pending. Verify every existing tenant remains unmarked with a null source, `is_practice` defaults to false and `practice_source_id` has a unique index and a delete-restricting foreign key to `tenants.id`. Before allowing writes, verify nullable unsigned `BIGINT` columns `cost_basis_cents` and `cost_basis_units` on `products`, `stock_movements`, `order_items` and `inventory_transfer_items`. Both must match the snapshot, including nulls. Compare `products.cost` and `unit_cost_snapshot` on the other three tables against the snapshot. Preserve each `inventory_transfer_items.unit_cost_known` value (`true`, `false` or legacy `NULL`). Only a unique matching [dispatch](../backend/app/Support/TransferCosts.php) can prove a legacy zero was free.
6. Verify `SELECT @@session.tx_isolation` returns `REPEATABLE-READ` on Laravel’s MariaDB connection. Leave server defaults unchanged. Check `card_return_claims` and `supplier_bill_payments.reversal_of_id`. Reconcile the snapshot, drawer entries, terminal payouts, reversals, posting dates and invoice events. Check trial deadlines, manual access, pauses, grace, renewal dates and historical rates. Expiry beyond grace can block sales and return menu 404. Investigate every discrepancy before reopening.
7. Swap both web roots. Verify shells, assets, API maintenance on both origins and final revision. Run `php artisan up` with trade still paused.

## Practice showcase activation

Before pausing, compare the published fixture’s immutable tenant, branch and menu IDs against a verified isolated restore from the earlier practice release. Match all three again under maintenance. Do not infer identity from a slug or display name. Retain the previous private environment unchanged. In the candidate environment set only `MENU_SHOWCASE_STORE_ID` to the verified branch ID. Check the exact configuration difference privately. Rebuild caches at the final paths and check the effective ID.

Before reopening, call both menu controller paths against the pinned fixture under maintenance. Require the bilingual practice notice, sample branch labels, no customer contact and a null WhatsApp number. Switch the POS and menu together. Run the seven checks with `MENU_SMOKE_MODE=showcase`. Send both old ETags to the corresponding URLs and require fresh simulated responses. Verify a previously opened basket cannot copy or dispatch a request, then check fresh QR navigation and restart.

## Public acceptance

- Set `MENU_SMOKE_SLUG` to the slug of an eligible, published non-client menu with visible products. Run `npm run check:production-health`. Require [all seven probes](PRODUCTION_MONITORING.md), including both menu cache keys and security headers on success and error.
- Compare live shells and referenced JS/CSS with the package. Verify MIME types, immutable assets, revalidating shells, `/pos` and `/admin/login`. Verify ETag revalidation on the [unversioned menu GET](ONLINE_MENU_SPEC.md#public-requests). Send the returned ETag in `If-None-Match` and require `304` for unchanged content. Hostinger can drop the weak `W/` prefix on a 304. Compare the quoted opaque digest exactly after removing only that optional prefix. POST one available unit to its `/check` endpoint. Expect empty `unavailable` and `no-store`. Check store-specific Open Graph metadata and canonical URL with a crawler request. If automated browsing is blocked, check a physical phone and record the limitation.
- Reload reconciled tabs on their original devices. Verify branch, cashier, register, original open drawer, latest receipt, cash and holds including units, options and prices. Record sanitized results by revision, migration status and recovery reference before trading. Keep authorized disposable transaction checks separate.

## Recovery

If rollback would restore an orderable showcase, keep both origins in maintenance until the sample is blocked independently on both or a compatible API and menu are restored. Restoring old files alone never authorizes reopening. After any attempted reopening, preserve the admission marker and both trees, pause traffic again and reconcile intervening writes. Use a fresh staged forward repair with a new frozen backup, review and checks. Never clear the marker to retry a failed switch.

Stop writers. Preserve failed trees, logs and database state. Apply these limits to every restore and rollback, including drills and static swaps.

- Retain every `checkout.rejected` record in `business_audit_logs` and the unique `one_resolution_per_ticket` index on `(store_id, reconciled_ticket)` indefinitely. Keep the store-wide rejection check in `CheckoutService`. The till must verify recovered receipts, require matching rejection proof before releasing a saved sale for correction and preserve the replacement key through interrupted cleanup.
- Once either cost basis column contains a value on any of the four tables, the migration refuses rollback. After exact costs are written, never downgrade to a schema or application that loses or ignores them.
- Once any practice company or source link exists, **never revert to a UI or API that ignores practice safeguards**, even with the new schema intact. The migration refuses to drop these fields. Preserve all companies, links and ledgers. Keep writes paused and repair forward with a compatible release.

If any guarantee cannot be met, **keep writes paused and repair forward**. Otherwise use the applicable path below.

- **Static only.** Restore compatible web roots and repeat public acceptance.
- **Backend before migration.** Put both APIs in maintenance. Restore the matching release with current data.
- **Migration or backfill started.** Keep both APIs down. Preserve and reconcile intervening writes before replacing data. Use approved production recovery to restore the verified pre-cutover database, backend, configuration, storage, tools and both sites together. Never use the isolated restore script or `migrate:rollback` in production.

After backend recovery, rebuild caches at final paths. Verify the recovery revision, schema and reconciled data before lifting maintenance. Repeat public acceptance before resuming trade.
