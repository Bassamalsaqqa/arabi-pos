# Production Readiness Assessment

Last reviewed: 2026-07-23.

## Decision And Topology

Arabi POS is one same-origin product at `https://pos.palsync.net`:

- React/Vite serves `/`.
- Laravel serves JSON under `/api/v1`.
- MySQL is the durable source of truth.
- Mock mode is explicit demo/test behavior only.
- Production remote mode fails closed and never falls back to mock data.
- Supabase is not used.

Production targets Hostinger shared Web hosting. React is static, while Laravel
runs per request under `/api/v1` and provides tenant isolation, authorization,
receipt sequencing, and transactional financial writes against Hostinger
MySQL. A frontend-only static deployment remains demo-only.

## Current Assessment

| Area | Assessment | Evidence |
|---|---|---|
| Frontend architecture | Implemented | API boundary, feature modules, providers, strict TypeScript |
| Arabic RTL / English LTR | Implemented | Provider-owned direction and browser direction test |
| Western digits | Implemented | Shared formatters, normalized inputs, unit coverage |
| Authentication / RBAC | Implemented | Sanctum tokens, revocation, roles, route guards |
| Register / staff control | Implemented | Token-bound registers, hashed PIN switch, single-use approvals |
| Tenant/store isolation | Implemented | Auth-derived scope and cross-tenant feature tests |
| Catalog / inventory | Implemented | Archive semantics and append-only stock ledger |
| POS transaction integrity | Implemented | Server totals, snapshots, locks, idempotency, receipt sequence |
| Durable held tickets | Implemented | Server snapshots, tenant scope, atomic consume/cancel, reload E2E |
| Cash / refunds / debts | Implemented | Transactional reversal and reconciliation tests |
| Suppliers / reports | Implemented | Idempotent ledgers, snapshot reporting, CSV export |
| Platform administration | Implemented | Persisted plans, subscriptions, invoices, audit |
| Offline policy | Implemented | Visible status and financial writes blocked offline |
| Local browser E2E | Implemented | Merchant sale, direction, platform admin, and all-route smoke against Laravel |
| Deployment operations | Repository-ready | Shared-host package, Apache routing, environment template, CI artifact |
| Hostinger public evidence | Partially complete | Live routing, PHP 8.3, MySQL health, headers, and admin login verified |
| Hardware acceptance | Software ready; physical gate blocked | Receipt settings, audited reprints, shortcuts, and wedge diagnostics are live; selected scanner/printer/tablet models still require sign-off |
| Real-client readiness | Not approved | Staging and pilot gates remain mandatory |

## Backend Guarantees

- Every business query and mutation is scoped from authenticated tenant/store
  context; client-supplied store identity is not trusted.
- Checkout recalculates prices and totals server-side using persisted catalog
  values and commits order, payments, debt, stock, and receipt number together.
- Financial retry points use idempotency keys and reject key reuse with a
  different request body.
- Completed order items retain product, name, unit price, modifier, cost, and
  line-total snapshots.
- Completed orders require an explicit open cash session. Cash tender/change
  and debt-customer requirements are server enforced.
- Refunds and voids are linked, audited reversal transactions; historical
  catalog and order records are not hard deleted.
- Login has a strict Laravel throttle and all API routes have a user/IP keyed
  application throttle. Hostinger LiteSpeed is the production web edge for the
  shared-hosting deployment.
- The health endpoint checks database connectivity and returns JSON `503` when
  persistence is unavailable.

## MVP Product Decisions

- Currency: ILS operationally; no currency conversion.
- Tax: no separate tax calculation. Prices are tax-inclusive/tax-neutral.
- Card: bookkeeping payment method, not a payment gateway.
- Receipt sequence: transactional and per store.
- Offline: reads already in memory may remain visible; writes are blocked.
- Platform billing: manual administration; no payment gateway.
- PDF export and unattended/raw ESC/POS printing are deferred. Daily CSV and
  browser receipt printing are the implemented MVP paths.

## Local Verification Evidence

- Laravel SQLite: 56 tests, 513 assertions; MySQL-only race skipped.
- XAMPP MariaDB 10.4: 47 tests, 409 assertions, including two-process checkout.
- Frontend: strict TypeScript compile and 63 unit tests.
- Browser: 8 Playwright real-API paths, including controlled-discount checkout, durable held-ticket
  reload/resume, register/PIN switching, authenticated Arabic/English geometry,
  platform admin, and every merchant/admin route.
- Build: fail-closed remote production bundle passes.
- Security advisories: npm and Composer report none.
- Static quality: Pint passes; ESLint has no errors and 24 development-only
  Fast Refresh structure warnings.

## Required External Gates

Repository readiness is not deployment approval. Before client data is accepted:

1. Create a dedicated Hostinger test tenant and run authenticated financial
   acceptance without using client data.
2. Verify logs, external monitoring, and alert delivery.
3. Create an encrypted off-host backup and complete an isolated restore drill.
4. Deploy two releases and complete an application rollback drill.
5. Test Arabic and English on the supported tablet/mobile browser matrix.
6. Test the selected keyboard-wedge scanners and 80mm printer/driver models.
7. Pilot one store and reconcile every shift for seven consecutive days.

Product-scope gaps and their priority are tracked separately in
`docs/SMALL_BUSINESS_POS_GAP_ANALYSIS.md`.

Track evidence and status in `docs/PRODUCTION_CHECKLIST.md`. Operational commands
and file placement are in `docs/HOSTINGER_DEPLOYMENT.md`.

## Residual Engineering Risks

- The shared frontend entry chunk remains about 518 kB minified.
- Exact typography currently depends on Google Fonts, with system fallbacks.
- Browser printing depends on OS/browser driver configuration.
- There is intentionally no offline financial-write queue.
- Shared hosting has no atomic releases or persistent queue worker; MVP queues
  run synchronously and releases require a maintenance window.
- The held-ticket migration and endpoint code are locally verified but are not
  live until the next Hostinger release runs `php artisan migrate --force`.
- Register/PIN/approval tables are also pending that migration. Existing stores
  remain compatible until an active register is configured.
- Laravel 13 validation remains planned before broad launch; the current Laravel
  12 backend is verified locally on PHP 8.2 and production assets target PHP 8.3.
