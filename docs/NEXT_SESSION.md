# Next Session Handoff

Updated: 2026-07-23.

## Objective

Convert Arabi POS from a frontend mock into a Hostinger-deployed, same-origin
React + Laravel + MySQL product at `pos.palsync.net`.

## Read First

1. `AGENTS.md`
2. `docs/PRODUCTION_READINESS.md`
3. `docs/PRODUCTION_ROADMAP.md`
4. `docs/HOSTINGER_DEPLOYMENT.md`
5. `docs/API_CONTRACT_BACKEND_DRAFT.md`
6. `docs/DATABASE_MODEL_DRAFT.md`

## Current Phase

Phase 7 - Hostinger Staging And Operations.

## Rules

- Production mode must never silently fall back to mock data.
- Keep mock mode available for explicit demos and tests.
- Keep all UI data access behind `src/services/api`.
- All production business writes must be server-authorized, store-scoped,
  validated, idempotent where relevant, and transactional.
- Do not add Supabase.
- Preserve Arabic RTL, English LTR, and Western digits.
- Do not commit secrets or production `.env` files.

## Resume Procedure

1. Run `git status -sb` and preserve unrelated changes.
2. Read the latest section below.
3. Run frontend checks and backend checks before editing.
4. Work only on the next incomplete roadmap item.
5. Update this file with work completed, verification, blockers, and exact next step.

## Work Log

### 2026-07-20

- Completed a full production-readiness audit.
- Chose Hostinger VPS, same-origin SPA/API, Laravel, and MySQL.
- Recorded MVP decisions and release gates.
- Added explicit demo/remote runtime configuration and blocked mock mode when
  `VITE_APP_ENV=production`.
- Added a same-origin JSON HTTP client, application error boundary, and lazy
  route loading.
- Added Hostinger Nginx, worker, scheduler, and Apache static-demo examples.
- Added frontend/backend GitHub Actions checks.
- Added a Laravel 12 scaffold with `/api/v1/health` and JSON-only API errors.
- Frontend verification passed after a clean `npm ci`: typecheck, build, 52
  tests, and lint with 24 warnings and no errors. The main bundle dropped to
  about 501 kB after route splitting, but still triggers Vite's 500 kB warning.
- Reconciled the forced Vite 8 lockfile change back to the Vite 7 requirement
  in `package.json`, then applied a non-breaking `npm audit fix`. The successful
  audit reported zero vulnerabilities and installed Vite 7.3.6 and Vitest
  3.2.7. A later sandboxed audit retry could not reach the npm audit endpoint.
- ESLint now ignores generated Laravel dependency/runtime directories. Of the
  remaining warnings, 23 are Fast Refresh structure warnings and one is a
  potentially meaningful missing `bill` dependency in
  `features/supplier-bills/SupplierBillsPage.tsx`.
- PHP syntax checks and `composer validate --no-check-publish` passed.
- Laravel tests are blocked because `backend/vendor/autoload.php` is absent.
  Two `composer install` attempts stalled, including one with unrestricted
  network access. No Composer/PHP process was intentionally left running.

### 2026-07-21

- User completed `composer install` under XAMPP PHP and generated the local
  application key.
- Re-ran `php artisan test`: 2 tests passed with 14 assertions.
- Verified `GET http://127.0.0.1:8000/api/v1/health` returns the expected
  versioned JSON contract.
- Closed the Phase 0 exit gate. There are no remaining foundation blockers.
- Installed Laravel Sanctum 4.3 and added ULID identity migrations for tenants,
  stores, tenant users, per-store memberships, and personal access tokens.
- Implemented login, logout, current session, accessible stores, and selected
  store endpoints. Multi-store context is bound to the current token.
- Added centralized role abilities and mandatory selected-store middleware.
- Implemented selected-store profile read/update and owner-only store user
  list/create/update endpoints with last-owner and self-deactivation guards.
- Added JSON validation/authorization/not-found error envelopes.
- Backend verification currently passes 13 tests with 80 assertions, including
  token revocation, suspended tenants, multi-store selection, role permissions,
  and cross-tenant read/write rejection.
- Added per-request account-state enforcement so an existing token stops working
  immediately after tenant suspension or user deactivation. Sensitive user
  changes revoke all target-user tokens.
- Full verification passed: Pint, Composer security audit, backend tests,
  TypeScript, frontend tests, lint with 24 warnings/no errors, and production
  build. The existing approximately 501 kB main-chunk warning remains.
- Added separate platform-administrator accounts, Sanctum sessions, and an
  `app:bootstrap-admin` command with no committed default credentials.
- Added transactional tenant/store/owner provisioning, branch creation,
  platform audit logs, tenant suspension, and merchant-token revocation.
- Added remote frontend adapters for merchant auth, platform admin, selected
  store settings, and store-user administration. Tokens use `sessionStorage`;
  remembered company code remains non-sensitive `localStorage` state.
- Added explicit fail-closed proxies for catalog, inventory, POS, accounting,
  and reporting domains that have not moved to Laravel. Remote mode can no
  longer silently read or mutate mock business data.
- Added Vite's local `/api` proxy to `http://127.0.0.1:8000`; the repository
  does not need to move into XAMPP `htdocs` and XAMPP Apache is not required.
- Added real password capture for tenant owners and store users.
- Backend verification now passes 20 tests with 132 assertions. Frontend
  typecheck, 52 tests, lint (24 warnings/no errors), and production build pass.
- Created the ignored local `backend/database/database.sqlite` database and ran
  all five migrations successfully.
- Added `app:seed-dev`, which is idempotent and refuses production. Verified the
  platform account `admin@palsync.test` / `admin123` and merchant account
  `demo-shop` / `owner` / `owner123` through the real Laravel HTTP API.
- Added frontend route guards and permission-filtered navigation using the same
  ability names Laravel issues. Mock mode now follows that ability vocabulary.
- Closed the Phase 1 exit gate. Final verification: Pint passed; 21 Laravel
  tests passed with 141 assertions; TypeScript passed; 55 frontend tests passed;
  lint passed with 24 existing warnings and no errors; production build passed.
- Remaining known frontend warnings: one approximately 508 kB entry chunk,
  stale Browserslist data, dependency `use client` notices from Vite, 23 Fast
  Refresh warnings, and the supplier-bills missing-hook-dependency warning.
- Started XAMPP MySQL directly and identified it as MariaDB 10.4.32. Created
  local database `arabi_pos_dev`, ran all identity migrations from scratch, and
  seeded both development accounts successfully. SQLite remains the default test
  database; Hostinger MySQL still requires staging validation.
- Completed Phase 2 catalog/inventory: migrations, models, category/product/
  modifier endpoints, remote frontend adapters, archive semantics, scoped code
  uniqueness, starter presets, and transactional stock movements with cost
  snapshots.
- Product create/edit and stock adjustment cannot change cached stock without
  a matching movement. Product rows are locked during adjustments; invalid
  cross-store relations and negative non-correction movements are rejected.
- Verified Phase 2 with an actual Laravel HTTP login/category/product/restock
  flow and clean XAMPP MariaDB migration. Full backend verification now passes
  27 tests with 194 assertions. Frontend typecheck, 55 tests, lint with 24
  warnings/no errors, and a fail-closed remote production build pass.
- Implemented Phase 3 cash sessions, customers, orders, item/modifier/payment
  snapshots, debt charges, receipt sequences, sale stock movements, and remote
  frontend adapters. Refund and completed-order void remain fail-closed pending
  their reversal logic in Phase 4.
- Checkout requires an idempotency key, compares a request hash on replay,
  recalculates all prices/totals server-side in cents, checks payment settings,
  and commits order/payment/debt/stock writes atomically under row locks.
- Added a MySQL 8.4 CI job. The Phase 3 tests pass against local MariaDB and the
  persistent HTTP API returned the same `R-000001` order for a duplicate retry.
  Full checks: 33 backend tests / 247 assertions, 56 frontend tests, TypeScript,
  lint with 24 warnings/no errors, and remote production build.
- Closed the Phase 3 concurrency gate with a real two-process MariaDB checkout
  race. Both workers returned the same order, and assertions confirmed exactly
  one order/payment/stock decrement/sale movement.

- Implemented the first Phase 4 checkpoint: transactional partial/full refunds,
  completed-order voids, stock/debt reversal, open-session expenses, audit logs,
  and session reconciliation. Refund retries require a stable idempotency key;
  refund values are derived from discounted order-item snapshots.
- Exposed remote refund, void, and expense adapters only after endpoint tests
  passed. Closed sessions reject cash-expense removal and completed-order voids.
- Verification: 36 backend tests / 294 assertions (one MySQL-only test skipped in
  SQLite suite), 56 frontend tests, TypeScript, lint with 24 existing warnings,
  remote production build, and clean MariaDB migrations all pass.

- Completed Phase 4 supplier cash control and Phase 5 MVP accounting. Supplier
  bills and debt payments are transactional, row locked, idempotent, audited,
  and store scoped. Cash bill payments reconcile against their open session.
- Daily reports use persisted order/payment/expense and item cost snapshots,
  net refunds correctly, and export real UTF-8 CSV with formula-injection
  protection. Catalog price/cost edits do not alter historical report fixtures.
- Verification: 42 backend tests / 352 assertions (one MySQL-only test skipped
  in SQLite), 56 frontend tests, TypeScript, lint with 23 existing Fast Refresh
  warnings, and clean MariaDB migrations pass.

- Persisted platform plans, one subscription per tenant, sequential manual
  invoices, and platform billing audit events. Tenant provisioning now creates
  its subscription in the same transaction, and plan changes synchronize the
  tenant and subscription.
- Added complete remote adapters for platform billing. No service in
  `src/services/api/index.ts` now falls back to or fails closed because a remote
  implementation is missing.
- MariaDB exposed a multi-TIMESTAMP compatibility issue in the new billing
  migration; business dates now use portable DATETIME columns. Clean migration
  passes on local MariaDB 10.4.
- Verification: 44 backend tests / 389 assertions (one MySQL-only test skipped
  in SQLite), 56 frontend tests, TypeScript, lint with 23 Fast Refresh warnings,
  and clean MariaDB migrations pass.

- Completed the local Phase 6 production UX implementation. Added centralized
  API reachability state, visible offline/retry banners, fetch-failure mapping,
  and a fail-closed remote write guard. Authentication bootstraps now release
  loading state when the API is unavailable.
- Namespaced persisted theme, sidebar, held-cart, POS layout, and favorite state
  by tenant/store/user. Branch changes no longer erase unrelated stores' local
  preferences.
- Added a disposable real-API Playwright harness. It creates and migrates an
  isolated SQLite database, seeds known development accounts, owns its Laravel
  and Vite process trees, and tests merchant cash checkout, AR/EN document
  direction, and persisted platform-plan access using installed Chrome.
- Added the Playwright critical path to `npm run test:e2e`; the command passed
  all 3 browser tests and exited cleanly in 31.5 seconds.
- Phase 6 verification: Pint passed; Laravel passed 44 tests / 389 assertions
  with the MySQL-only concurrency test skipped in SQLite; TypeScript passed; 58
  frontend tests passed; lint has 24 Fast Refresh warnings and no errors; the
  fail-closed remote production build passed. `npm audit fix` applied a
  non-breaking transitive repair and the final audit reported 0 vulnerabilities.
- Physical keyboard-wedge scanner, 80mm printer, and broad tablet/mobile
  accessibility checks remain staging/pilot acceptance work because they
  require the selected hardware and deployment environment.
- Implemented the Phase 7 repository operations layer: immutable commit-based
  release deployment, atomic symlink switches, pre-migration backups, guarded
  rollback, release retention, shell preflight, database restore, and external
  smoke checks. All shell files pass Git Bash syntax validation.
- Added production backend/deploy/backup environment templates, Nginx
  same-origin routing with CSP/security headers/rate limiting, systemd queue and
  scheduler services, and a nightly backup service/timer.
- Added a CI real-API E2E job plus opt-in protected staging and manual production
  deployment jobs. Deployments are disabled until the relevant GitHub
  environment sets `DEPLOY_ENABLED=true`; SSH host keys are pinned from a
  protected secret.
- Health now verifies the database and returns JSON `503` when unavailable.
  Corrected mojibake HTML metadata and replaced the stale root README.
- Added `docs/PRODUCTION_CHECKLIST.md` to separate local PASS evidence from
  external Hostinger, hardware, restore, rollback, and pilot gates.
- Final local verification for this pass: Pint passed; Laravel passed 44 tests
  / 391 assertions with the MySQL-only test skipped in SQLite; TypeScript and
  58 frontend tests passed; lint has 24 warnings/no errors; real-API Playwright
  passed 3 tests; remote production build passed; npm and Composer audits both
  report no known vulnerabilities; all deployment shell scripts parse under
  Git for Windows Bash.
- Continued the completion audit with the entire Laravel suite on XAMPP
  MariaDB 10.4: all 45 tests and 396 assertions passed, including the real
  two-process duplicate-checkout test.
- Added a user/IP-keyed Laravel throttle to all `/api/v1` routes; login retains
  its stricter five-per-minute throttle and Nginx retains its edge limit.
- Enabled strict TypeScript permanently after a strict compile passed without
  errors. Removed the unused fail-closed adapter and hid the obsolete mock-plan
  warning in remote mode.
- Replaced the stale pre-backend production assessment with current guarantees,
  verification evidence, MVP boundaries, and external release gates.
- Disabled Laravel's unused local temporary storage routes by default. Hardened
  Nginx API routing so `/api/*` can never resolve PHP as a static file, and made
  the smoke test probe explicitly for PHP source exposure.
- Converted remaining semantic spacing/alignment in shared menus, commands,
  alerts, pagination, tables, sheets, and sidebar actions to logical RTL/LTR
  utilities. The authenticated Playwright direction test now proves the sidebar
  is on the right in Arabic and left in English.
- Current verification after this audit: SQLite 46 tests / 404 assertions;
  XAMPP MariaDB 47 tests / 409 assertions including process concurrency; strict
  TypeScript and 58 frontend tests pass; Playwright 3/3 passes; lint has 24
  warnings and no errors.

### 2026-07-22 - Shared-hosting deployment correction

- Replaced the active VPS requirement with Hostinger shared Web hosting after
  the owner clarified the intended operating model.
- React is prebuilt into static `public_html` files. Laravel executes per
  `/api/v1` request through Hostinger PHP and persists to Hostinger MySQL; no
  Node server, Artisan server, systemd service, or queue daemon is required.
- Added `npm run build:hostinger-shared`. It creates and verifies
  `.build/hostinger-shared`, excludes secrets/local data/vendor, and supplies
  Apache SPA/API routing plus a fail-closed Laravel front controller.
- Laravel lives beside, not inside, `public_html`. Shared production uses
  `QUEUE_CONNECTION=sync`; cron is optional until scheduled tasks exist.
- Replaced the automatic VPS SSH workflow with a commit-specific upload
  artifact. Shared-host deployment remains manual because backup, migrations,
  cache rebuilds, and smoke tests must be coordinated.
- Preserved `deploy/hostinger/` as an explicitly optional VPS upgrade path.
- Verification passed: production shared-host package/build, strict TypeScript,
  58 Vitest tests, ESLint with 24 existing Fast Refresh warnings and no errors,
  46 Laravel tests with 404 assertions (the MySQL-only race test skipped under
  SQLite), PHP syntax for the shared front controller, and `git diff --check`.

### 2026-07-22 - Actual Hostinger directory discovery

- Hostinger maps `pos.palsync.net` to
  `~/domains/palsync.net/public_html/pos`, not a separate
  `~/domains/pos.palsync.net/public_html` domain directory.
- The first upload placed the package wrappers inside that document root,
  producing `pos/public_html/index.html` and an HTTP 403 at `/`. API and SPA
  routes therefore never reached the package `.htaccess`.
- Corrected the package front controller to load Laravel from
  `~/domains/palsync.net/arabi-pos/backend`, outside all public web roots.
- Upload the contents of the package's `public_html` folder directly into
  `public_html/pos`; never upload that wrapper folder itself.

### 2026-07-23 - LiteSpeed API prefix correction

- Live probing proved `api/index.php` executed Laravel, but LiteSpeed treated
  `/api` as the front-controller base path and Laravel received `/v1/...`
  instead of `/api/v1/...`, producing an HTML 404.
- Moved the generated front controller to document-root `api.php`; `.htaccess`
  now rewrites `/api/*` to that file while retaining the complete request path.
- Prevented `StoreProvider` from requesting the merchant store before a merchant
  store is selected. This removes the unauthenticated promise rejection from
  merchant and platform login pages.
- Removed local demo credentials and demo-company controls from remote login
  screens. Admin authentication failures now render an inline localized error
  instead of escaping as an unhandled promise rejection.

### 2026-07-23 - Production evidence and product-scope audit

- Owner confirmed successful production platform-admin login after resetting
  `admin@palsync.net`. The temporary password and previously exposed database
  password/`APP_KEY` are not recorded in Git and must be rotated before client
  onboarding.
- Recorded live Hostinger evidence in
  `docs/PRODUCTION_VALIDATION_2026-07-23.md`: React and SPA fallback return 200,
  health returns JSON 200 with database `ok`, and unknown API paths return JSON
  404. LiteSpeed runs PHP 8.3 and Laravel throttle/security headers are visible.
- Expanded Playwright from 3 to 5 tests. Every merchant and platform-admin route
  now renders against Laravel without page errors or API 5xx responses.
- Re-ran strict TypeScript, ESLint, 58 Vitest tests, 46 Laravel tests / 404
  assertions, Pint, npm audit, Composer audit, and the production package.
- Added `docs/SMALL_BUSINESS_POS_GAP_ANALYSIS.md`. The existing app is a strong
  transactional MVP, but held orders are browser-local; purchase-order
  receiving, inventory counts, ingredient recipes/waste, variants, kitchen
  workflow, and period reports remain priority product gaps.

### 2026-07-23 - Global POS and workflow benchmark

- Benchmarked representative global and regional small-business systems:
  Square, Shopify POS, Lightspeed, Toast, Foodics, Poster, SumUp, and Loyverse.
- Added `docs/POS_GLOBAL_BENCHMARK_2026-07-23.md`, covering start-shift,
  checkout, kitchen handoff, returns, receiving/counting, close-shift, and owner
  review workflows rather than comparing feature names alone.
- Chose progressive capability as the product model: a small universal core,
  with retail and food profiles enabling only their relevant workflows.
- Recommended the next universal slice as durable held orders, register/PIN
  identity and approvals, controlled discounts, stronger drawer controls,
  date-range exception reporting, stock counts, purchase-order receiving,
  customer history, and dependable receipt/hardware behavior.
- Deferred payroll, full accounting, marketing automation, full-service table
  management, and AI recommendations from the default product experience.

### 2026-07-23 - Product roadmap and durable held tickets

- Added `docs/PRODUCT_IMPLEMENTATION_ROADMAP.md`, which converts the global
  workflow benchmark into universal, food-profile, retail-profile, and optional
  phases with explicit engineering and exit gates.
- Completed Phase A1 durable held tickets. Laravel now owns store-scoped held
  order, item, and modifier snapshots with active/consumed/cancelled lifecycle,
  audit events, and row-locked single-consume protection.
- Added `/api/v1/held-orders` list/create/consume/cancel endpoints and matching
  remote/mock services. Holding has no payment, debt, stock, receipt, or cash
  session side effect.
- Removed browser storage as held-ticket authority. POS hold, reload, resume,
  and cancel use React Query mutations; resume restores product/modifier
  selections but intentionally resets provisional payments and cash tender.
- Reused the checkout catalog snapshot validator so held and completed orders
  cannot drift on product availability, modifier validity, pricing, discounts,
  or enabled payment methods.
- Added API/database contract documentation and migration
  `2026_07_23_100000_create_held_order_tables.php`. Deploying this milestone
  requires `php artisan migrate --force` before the new frontend is exposed.
- Resolved pre-existing committed merge markers in `index.html` and
  `src/components/ui/table.tsx`; a repository-wide search now finds none.
- Verification passed: strict TypeScript, production build, ESLint with 24
  existing warnings/no errors, 60 Vitest tests, 49 Laravel tests / 440
  assertions with one MySQL-only skip, Pint, and 6 Playwright real-API paths.

### 2026-07-23 - Register identity, staff PIN, and approvals

- Completed roadmap Phase A2 locally. Added store-scoped registers and bound
  the selected register to the current Sanctum token; branch changes clear the
  binding and configured stores fail closed on POS writes until a register is
  selected.
- Added 4-6 digit per-user/store PINs. Only hashes are stored on `store_user`;
  API payloads expose `pinConfigured` only. Removed the unused plaintext
  `managerPin` frontend type and explicitly strip it from settings updates.
- PIN switching rotates the merchant token, preserves the register, applies the
  target employee's role abilities, deletes the previous token, clears frontend
  query caches, and writes a staff-switch audit event.
- Added two-minute, single-use approval grants bound to requesting user, store,
  register, and action. Tokens are stored only as SHA-256 hashes and consumed
  under a row lock in the same transaction as the protected operation.
- Wired approvals for checkout and held-ticket discounts, refunds, completed
  order voids, and inventory adjustments. Frontend approval prompts cover POS
  discount checkout plus order refund/void workflows.
- Added owner register management and PIN configuration to the Users screen,
  plus a compact sidebar register/staff switch dialog in Arabic and English.
- Added `docs/REGISTER_AND_APPROVAL_CONTRACT.md` and migration
  `2026_07_23_110000_create_register_and_approval_tables.php`.
- Verification passed: strict TypeScript, production build, ESLint with 24
  existing warnings/no errors, 60 Vitest tests, 53 Laravel tests / 480
  assertions with one MySQL-only skip, Pint, and 7 Playwright real-API paths.

### 2026-07-23 - Controlled discounts

- Completed roadmap Phase A3 locally. Replaced the trusted numeric discount
  input with fixed/percentage snapshots at line and order scope.
- Added mandatory reason codes and an `other` reason note. The POS uses a
  tablet-friendly dialog, restores discounts from held tickets, and continues
  to normalize pasted Arabic/Persian numerals.
- Laravel calculates in cents. Line discounts apply first; the order discount
  applies to the remainder and is proportionally allocated with deterministic
  rounding.
- Added `discounts.cashierMaxPercent`, default 10. Over-limit cashier discounts
  require a single-use approval and snapshot the approving manager.
- Daily JSON and CSV reports group discount amount and count by reason. Refunds
  continue deriving value from immutable per-line allocations.
- Added `docs/CONTROLLED_DISCOUNTS.md` and migration
  `2026_07_23_120000_add_controlled_discount_snapshots.php`.
- Automatic promotions, coupons, schedules, customer groups, and BOGO remain
  deferred and must later emit the same snapshot contract.
- Verification passed: strict TypeScript, production build, ESLint with 24
  existing warnings/no errors, 63 Vitest tests, 56 Laravel tests / 513
  assertions with one MySQL-only skip, Pint, and 8 Playwright real-API paths.

Next exact step: rotate all exposed production credentials, create a dedicated
Hostinger test tenant, and execute the production financial acceptance matrix
without using client data. Then complete backup restore, rollback, external
monitoring, tablet, scanner, printer, and seven-day pilot gates before accepting
real transactions. Product implementation should continue with Phase A4 drawer
operations and close controls in `docs/PRODUCT_IMPLEMENTATION_ROADMAP.md`.

### 2026-07-24 - Drawer operations and controlled close

- Completed product roadmap Phase A4 locally.
- Added append-only `cash_drawer_events` as the expected-cash authority.
  Opening float, cash sales/refunds/voids, cash expenses, and cash supplier
  payments journal in their existing transactions.
- Added idempotent pay-in, pay-out, safe-drop, and correction endpoints with
  reasons, register identity, audit records, and cashier manager approval.
- Added direct or denomination close, blind close, configurable variance
  threshold, held-ticket close blocking, and complete shift reports.
- Added owner settings controls and focused tablet-friendly movement/counting
  UI while preserving Western-digit parsing and RTL/LTR behavior.
- Added `docs/CASH_DRAWER_CONTROL.md` and migration
  `2026_07_24_090000_create_cash_drawer_ledger.php`.
- Final verification: strict TypeScript and production build passed; 63 Vitest
  tests passed; ESLint passed with 24 existing Fast Refresh warnings and no
  errors; Pint passed; Laravel passed 59 tests / 533 assertions with one
  MySQL-only skip; the Hostinger shared-hosting package built successfully; all
  8 real-API Playwright paths passed.

Next product phase after Phase A4 verification is A5 reporting and exception
inbox. Production deployment must run `php artisan migrate --force` before
uploading the matching frontend.

### 2026-07-26 - Reporting and exception inbox

- Completed product roadmap Phase A5 locally.
- Added inclusive range reports up to 366 days with the immediately preceding
  equal-period comparison.
- Added server-derived sales, payment, product, category, hour, cashier,
  discount, refund, void, expense, gross-margin, and estimated-profit metrics.
- Added immutable cashier and category snapshots at checkout and refund time,
  preserving historical report attribution after catalog/user changes.
- Added the store-scoped exception inbox for cash variance, negative stock,
  high discounts, refunds, outstanding customer debt, overdue supplier bills,
  and unresolved integration incidents.
- Added durable `integration_incidents`; future adapters must record an
  incident only after retry exhaustion and resolve it after recovery.
- Kept daily report endpoints compatible and added protected range CSV export.
- Added `docs/REPORTING_AND_EXCEPTIONS.md` and migrations
  `2026_07_26_090000_add_reporting_snapshots.php` and
  `2026_07_26_100000_create_integration_incidents.php`.
- Verification passed: strict TypeScript and production build; 63 Vitest
  tests; ESLint with 24 existing warnings/no errors; Pint; 59 Laravel tests /
  569 assertions with one MySQL-only skip; Hostinger shared package; all 8
  real-API Playwright paths.

Next product phase is B1 stock counts. Implement full/cycle count documents,
frozen expected-quantity snapshots, scanned/manual entries, review/approval,
and one transactional inventory-ledger posting per approved count. Production
deployment must run `php artisan migrate --force` before uploading this
phase's matching frontend.

### 2026-07-26 - Hostinger live-layout audit

- Confirmed `~/domains/palsync.net/arabi-pos/backend` is the active and
  intentional private Laravel location used by public `pos/api.php`.
- Confirmed the live API health/database checks, SPA fallback, and JSON API
  404 behavior are healthy.
- The live release is behind local code: its frontend is dated 2026-07-23 and
  production migration status ends at
  `2026_07_21_180000_create_platform_billing_tables`.
- Added `docs/HOSTINGER_QUICK_UPDATE.md` with the exact build, backend upload,
  migration/cache, frontend upload, verification, and optional stale-folder
  archival commands for the current Hostinger paths.
- The public `api/` and `old/` directories are leftovers, not active release
  inputs. Archive them only after the updated release passes smoke tests.

### 2026-07-26 - Password policy and stock counts

- Replaced the fixed production 12-character merchant password rule with an
  audited platform setting, default/minimum 6 and maximum 64.
- Added the platform-admin Security menu. Policy changes affect future user
  creation/password changes and never rewrite existing hashes.
- Completed product roadmap B1 with full/cycle counts, frozen product and
  expected-quantity snapshots, scanner/manual entry, completeness checks,
  variance review, cancellation, and idempotent transactional approval.
- Count variances post one append-only correction movement per changed product
  and preserve legitimate ledger activity after the count snapshot.
- Added `docs/PASSWORD_POLICY.md`, `docs/STOCK_COUNTS.md`, platform settings and
  stock count migrations.
- Corrected Hostinger quick-update ordering: Composer must run before the first
  Artisan command after new source is uploaded, avoiding stale dev-provider
  discovery such as the harmless Pail error observed during the July 26 update.
- Final verification passed: strict TypeScript; production build; 63 Vitest
  tests; ESLint with 24 existing Fast Refresh warnings and no errors; Pint; 62
  Laravel tests / 593 assertions with one MySQL-only concurrency test skipped
  by SQLite; all 8 real-API Playwright tests, including the stock-count and
  platform-security route sweeps.

Next product phase is B2 purchase orders and receiving. Production must deploy
the matching frontend and run `php artisan migrate --force` first.

### 2026-07-26 - Purchase orders and receiving

- Completed product roadmap B2 locally.
- Added frozen draft/order snapshots and sent/partial/received/cancelled
  lifecycle controls.
- Added idempotent partial receipts with accepted, damaged, rejected,
  backordered, and reviewed-cost values. Accepted stock posts transactionally.
- Added optional receipt-to-supplier-bill linkage without conflating
  procurement, receiving, and accounts payable.
- Added bounded idempotent supplier returns and inventory reversals.
- Added `/purchase-orders` and `docs/PURCHASE_ORDERS.md`.
- Verification passed: strict TypeScript; production build; 63 Vitest tests;
  ESLint with 24 existing warnings and no errors; Pint; 64 Laravel tests / 619
  assertions with one MySQL-only concurrency test skipped by SQLite; and all 8
  real-API Playwright tests.

Next product phase is B3 catalog productivity. Deploy migration
`2026_07_26_130000_create_purchase_order_tables.php` with the matching
frontend before pilot use.

### 2026-07-26 - Catalog productivity

- Completed product roadmap B3 locally.
- Added atomic server-revalidated CSV import preview/apply and UTF-8 CSV export.
- Import updates preserve stock balances and modifier links; stock, recipes,
  images, and modifier relationships remain in their controlled workflows.
- Added store-scoped atomic bulk price/cost/percentage/sold-out operations with
  audit events and cross-store rejection.
- Added explicit manual sold-out state enforced by POS and Laravel checkout.
- Added printable Code 128 labels, preserving Western-digit normalization.
- Preserved scoped favorites and added scoped 24-item POS recent history.
- Added `docs/CATALOG_PRODUCTIVITY.md` and migration
  `2026_07_26_140000_add_catalog_productivity_fields.php`.
- Final verification passed: strict TypeScript; production build; 65 Vitest
  tests; ESLint with 24 existing Fast Refresh warnings and no errors; Pint; 66
  Laravel tests / 644 assertions with one MySQL-only concurrency skip; and the
  Hostinger shared-hosting package.
- `npm audit fix` updated non-breaking dependencies. The remaining npm audit
  findings require breaking React Router 7 / ESLint 10 upgrades; no
  user-controlled navigation target is used, but those upgrades remain tracked.

Next product phase is B4 inter-store transfers. Do not start it until catalog
B3 full verification and physical label/scanner acceptance are recorded.
Production must deploy the B2 and B3 migrations before uploading the matching
frontend.

### 2026-07-30 - Hostinger B1-B3 production deployment

- Deployed commit `87c456e` package to the established Hostinger shared-hosting
  layout.
- Created timestamped private code, public web-root, and transactional MySQL
  backups under `~/backups` before publishing.
- Ran Composer before Artisan, then applied platform settings, stock counts,
  purchase orders, and catalog productivity migrations through
  `2026_07_26_140000_add_catalog_productivity_fields.php`.
- Rebuilt Laravel config, route, and view caches and confirmed maintenance mode
  was disabled.
- Published the matching frontend asset
  `assets/index-CkRAMUUu.js`.
- Live verification passed: `/api/v1/health` returned `200` with
  `"database":"ok"`, `/products` returned the SPA with `200`, and
  `/api/unknown` returned a JSON `404`.
- Remaining manual acceptance: merchant/admin login, stock count, purchase
  receipt, catalog import/bulk edit, physical barcode print/scan, and a complete
  cash sale/report reconciliation.
- Rotate the temporary SSH and application credentials disclosed during setup.

### 2026-07-30 - Live acceptance and B4 inventory transfers

- Completed a production acceptance sweep using the dedicated non-client test
  tenant. All seven admin routes and fifteen deployed merchant routes rendered
  without an error boundary.
- Created identifiable acceptance catalog data, completed cash receipt
  `R-000001`, and reconciled the daily report to the persisted order/payment,
  cash session, and cost snapshot.
- Verified B3 sold-out POS blocking, bulk mutation, and invalid CSV conflict
  preview against the live API. Physical label/scanner testing remains a
  hardware gate.
- Implemented B4 inventory transfers locally with draft/edit/send/partial
  receipt/received/cancelled states and an Arabic/English operational screen.
- Dispatch removes source stock and creates in-transit quantity. Destination
  receipts are idempotent, bounded, transactional, and post destination stock.
- Destination matching uses active SKU then barcode matches and is revalidated
  at dispatch. Unmatched lines remain visible in draft but block sending.
- Added tenant/store scope enforcement, movement references, immutable line and
  cost snapshots, business audits, and 50 focused backend assertions.
- Added `docs/INVENTORY_TRANSFERS.md`, API contract details, and database model
  details.
- Local full verification passed: strict TypeScript, production and Hostinger
  builds, 65 Vitest tests, ESLint with 24 existing warnings/no errors, Pint,
  70 Laravel tests / 700 assertions with one MySQL-only skip, and all eight
  real-API Playwright tests.
- Deployed B4 to Hostinger after taking private code, public root, and
  transactional MySQL backups. The first migration attempt exposed MySQL's
  64-character identifier limit; the new empty partial tables were removed,
  constraint names were shortened, and the migration then completed in batch
  4 without changing existing business data.
- Fixed API guest handling discovered by external smoke testing. Protected API
  routes now return JSON `401` instead of trying to resolve a nonexistent web
  login route and returning `500`.
- Hardened the shared-hosting packager to exclude local Laravel
  `bootstrap/cache` and `storage/framework` runtime files. Composer must still
  run before the first Artisan command after every backend upload.
- Final live checks passed: database health `200`, transfer SPA fallback `200`,
  protected transfer endpoint JSON `401`, authenticated Arabic transfer page,
  transfer/products/store APIs `200`, and zero browser console errors.
- Closed B4 production acceptance by provisioning clearly labeled
  `Acceptance Branch` and matching `TRANSFER-ACCEPT-001` test products.
  `TR-000001` dispatched 4 units, accepted an idempotent 1-unit partial receipt,
  completed with 3 units, and reconciled source/destination stock to 6/4 with
  exactly two receipts.

Next product phase is roadmap C1 customer accounts: edit/archive/search, order
history, statements, debt aging, credit limits, payment receipts, and overdue
status. Physical label/scanner/printer/cash-drawer acceptance remains a
hardware release gate.

### 2026-07-30 - C1 customer accounts

- Completed and deployed roadmap C1.
- Added profile editing, search, reversible archive/restore, optional credit
  limits, payment terms, active-only POS selection, order history, and account
  statements.
- Debt checkout rejects inactive customers and atomically rolls back sales
  above a server-enforced credit limit.
- Charge movements snapshot due dates. Statements derive FIFO current, 1-30,
  31-60, and 61+ aging without mutating the append-only ledger.
- Debt collections remain transactional/idempotent and now receive per-store
  sequential `CP-000001` numbers with an 80 mm printable receipt.
- Added migration `2026_07_30_100000_expand_customer_accounts.php`,
  `docs/CUSTOMER_ACCOUNTS.md`, contract updates, and focused lifecycle,
  isolation, aging, receipt, and checkout tests.
- Local verification passed: Pint, strict TypeScript, production and Hostinger
  builds, 66 Vitest tests, ESLint with 24 existing warnings/no errors, and 74
  Laravel tests / 742 assertions with one MySQL-only skip; all eight real-API
  Playwright workflows passed.
- Production deployment used timestamped private/public/MySQL backups. Migration
  batch 5 and frontend `assets/index-BryjE9fk.js` are live.
- Live acceptance passed health/database, SPA/API boundaries, create/search,
  policy display, archive/filter/restore, Persian/Arabic input normalization,
  Arabic RTL, mobile/desktop overflow, and zero console issues.
  `C1 Acceptance Customer` remains as a labeled zero-balance test record.
- Mock checkout prevalidates aggregate credit before inserting an order so
  rejected demo/test sales cannot leave partial state.

Next product phase is C2 return and exchange workflow. Before pilot release,
physically test receipt/payment printing, barcode labels/scanning, and the cash
drawer on intended hardware.

### 2026-07-30 - C2 return and exchange checkpoint

- Added structured return reason codes and per-line inventory disposition:
  `restock`, `damaged`, `waste`, and `no_restock`.
- Only `restock` posts a positive sellable-stock movement. Other dispositions
  remain immutable order-item snapshots and do not inflate available stock.
- Added explicit `refund` versus `exchange` mode. An exchange links the refund
  receipt to one distinct completed replacement sale in the same store; the
  backend rejects invalid, refund, voided, self-linked, cross-store, and reused
  replacement orders.
- The cashier workflow rings the replacement as an ordinary sale first, then
  links that receipt while returning the original. This preserves independent
  payment, total, stock, and receipt records instead of disguising the
  difference as a discount.
- Added migration
  `2026_07_30_090000_add_return_workflow_snapshots.php`, API/type/mock parity,
  bilingual tablet-friendly controls, Western-digit input normalization,
  `docs/RETURN_EXCHANGE_WORKFLOW.md`, and focused backend coverage.
- Local verification at this checkpoint: 75 Laravel tests / 754 assertions
  passed with one MySQL-only concurrency skip; strict TypeScript passed; 66
  Vitest tests passed; ESLint reported the existing 24 Fast Refresh warnings
  and no errors; production and Hostinger package builds passed; all eight
  real-API Playwright workflows passed.
- Deployed the checkpoint to Hostinger shared hosting after creating validated
  timestamped backups:
  `arabi-pos-backend-20260730T100329Z.tar.gz`,
  `arabi-pos-public-20260730T100329Z.tar.gz`, and
  `arabi-pos-db-20260730T100329Z.sql.gz`.
- Production migration batch 6 contains
  `2026_07_30_090000_add_return_workflow_snapshots`; batch 7 contains the
  follow-up database uniqueness guard
  `2026_07_30_110000_enforce_unique_exchange_links`.
  Frontend asset `assets/index-CRp85WY9.js` is live.
- Live checks passed: health/database JSON 200, Orders SPA fallback 200,
  unknown API JSON 404, merchant authentication, store selection, and
  store-scoped order reads. The authenticated read used `Acceptance Branch`
  and made no business-data writes.

### 2026-08-01 - C2 customer store-credit checkpoint

- Added a store-scoped, immutable customer store-credit ledger with `issue`,
  `redeem`, and `restore` movements and a transactionally maintained customer
  balance.
- Refunds can issue store credit to an active customer. Checkout can redeem it
  without exceeding the locked balance, including split tender. Voiding a sale
  restores redeemed credit even if the customer was archived after checkout.
- Store credit remains separate from debt, cash, and discounts. Customers with
  a positive debt or store-credit balance cannot be archived.
- Added the Store Settings enable/disable control, POS tender and refund flows,
  customer account balance/history, and store-wide outstanding liability.
- Added migration
  `2026_08_01_090000_create_customer_store_credit_ledger.php`, real API and mock
  parity, TypeScript contracts, bilingual labels, and focused backend/frontend
  coverage.

Verification passed: strict TypeScript; 68 Vitest tests; ESLint with zero errors
and the existing 24 Fast Refresh warnings; production and Hostinger builds; 77
Laravel tests / 776 assertions with one MySQL-only concurrency skip; Pint; and
all eight real-API Playwright workflows.

Deployed to Hostinger after validated backups
`arabi-pos-backend-20260801T081320Z.tar.gz`,
`arabi-pos-public-20260801T081320Z.tar.gz`, and
`arabi-pos-db-20260801T081320Z.sql.gz`. Production migration batch 8 contains
`2026_08_01_090000_create_customer_store_credit_ledger`; frontend asset
`assets/index-SHvSch7j.js` is live. See
`docs/PRODUCTION_VALIDATION_2026-08-01_C2_STORE_CREDIT.md`.

The next product phase is C3 receipt and hardware reliability. Keep arbitrary
store-credit adjustments, imports, cross-store balances, gift cards, and expiry
outside C3; each needs a separate accounting and authorization contract.

### 2026-08-01 - C3 receipt and hardware reliability software checkpoint

- Replaced the receipt placeholder with persisted controls for enablement,
  browser auto-print, 58/80 mm width, logo, address, phone, tax number, cashier,
  and footer content.
- Historical printing now requires a structured reason. The backend writes a
  store-scoped `receipt.reprinted` business audit entry before the browser print
  dialog opens; `other` requires a note.
- Added F2 search, F4 held tickets, F8 guarded checkout, and Escape search reset.
  Global shortcuts do not hijack editable controls.
- Replaced the faux camera screen with an honest keyboard-wedge scanner
  diagnostic that normalizes Arabic/Persian digits and identifies rapid input.
- Documented browser limitations, supported device classes, configuration, and
  physical sign-off in `docs/RECEIPT_HARDWARE_RELIABILITY.md`.
- Verification passed: strict TypeScript; 70 Vitest tests; ESLint with zero
  errors and the existing 24 Fast Refresh warnings; production and Hostinger
  builds; 78 Laravel tests / 787 assertions with one MySQL-only concurrency
  skip; Pint; and all eight real-API Playwright workflows.
- Deployed with validated backups
  `arabi-pos-backend-20260801T083631Z.tar.gz`,
  `arabi-pos-public-20260801T083631Z.tar.gz`, and
  `arabi-pos-db-20260801T083631Z.sql.gz`. No migration was required. Frontend
  asset `assets/index-COXJxfzF.js` is live.
- Live health/database, JSON 404, Orders SPA, authentication, receipt settings,
  and reprint API checks passed. One non-financial `accounting_copy` acceptance
  audit was recorded for existing receipt `R-000001`; no print dialog, sale,
  stock, cash, debt, or store-credit write was performed.

C3 software is complete. Physical printer, scanner, tablet, label, print-margin,
and cash-drawer certification remains blocked until the intended models are
available. Do not mark hardware acceptance green from browser tests alone.
