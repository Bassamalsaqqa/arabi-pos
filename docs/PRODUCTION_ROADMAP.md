# Production Roadmap

This is the executable roadmap from the current mock frontend to the first
real-client pilot. Each phase must leave the application runnable and must end
with its acceptance checks passing.

## Phase 0 - Foundation And Contracts

Status: complete (2026-07-21).

- Freeze MVP decisions in `PRODUCTION_READINESS.md`.
- Add environment validation and explicit mock/API mode.
- Add normalized HTTP/JSON error handling.
- Add route-level code splitting and an application error boundary.
- Add Hostinger deployment configuration and CI checks.
- Scaffold Laravel and expose `/api/v1/health`.

Exit gate: frontend checks pass; Laravel health test passes; demo mode still works.

Exit gate verified on 2026-07-21: frontend checks pass, Composer dependencies
are installed, both Laravel health tests pass, and `/api/v1/health` returns the
versioned JSON contract from the local server.

## Phase 1 - Identity, Tenant Scope, And RBAC

Status: complete (2026-07-21). Merchant and platform-admin identity,
selected-store context, role abilities, tenant provisioning, store
settings/users, remote frontend adapters, permission-aware navigation/routes,
and fail-closed unfinished domains are implemented.

- Implement tenants, stores, users, store membership, and admin users.
- Implement login/logout/current-session/store-selection endpoints.
- Use password hashing and secure revocable sessions.
- Apply a mandatory store scope and policies to every business endpoint.
- Map frontend route/action visibility to backend abilities.
- Remove default-store fallback in API mode.

Exit gate: automated cross-tenant tests cover reads and writes for every role.

Exit gate verified on 2026-07-21: persistent SQLite migrations and development
seeding are idempotent, merchant/admin login and selected-store reads work over
the real HTTP API, and 21 backend tests cover tenant boundaries, roles, token
revocation, platform administration, settings, and user management.

## Phase 2 - Catalog And Inventory

Status: complete (2026-07-21).

- Implement categories, products, modifier groups/options, and product links.
- Add archive/restore semantics and unique store-scoped SKU/barcode indexes.
- Implement append-only stock movements and atomic stock updates.
- Snapshot product cost for profit reporting.

Exit gate: catalog UI runs entirely against Laravel; stock cannot drift from its ledger.

Exit gate verified on 2026-07-21: categories, products, modifier groups/options,
product links, starter presets, and stock movements run through Laravel remote
adapters. Stock changes lock the product row and append a cost-snapshot movement
in the same transaction. Store isolation, permissions, archive behavior,
uniqueness, relations, negative-stock rejection, and ledger corrections are
covered by backend tests. Clean migrations and seeds pass on XAMPP MariaDB, and
the catalog/stock flow passed an HTTP smoke test.

## Phase 3 - Transaction Kernel

Status: complete (2026-07-21).

- Implement cash sessions, orders, item/modifier snapshots, and payments.
- Recalculate all totals server-side.
- Add checkout idempotency keys and per-store receipt sequences.
- Atomically write order, payments, debt movements, stock movements, and audit logs.
- Enforce cash tender/change, debt customer, open session, and payment-total rules.

Exit gate: concurrent and duplicate checkout tests produce correct money and stock.

Implemented on 2026-07-21: cash sessions, customers, orders, immutable item and
modifier snapshots, payments, customer debt charges, stock sale movements,
per-store receipt sequences, and checkout idempotency. Laravel recalculates
money using integer cents and ignores client price/name/cashier snapshots. The
full transaction locks store, session, receipt sequence, products, and debt
customer as applicable. SQLite and MariaDB tests and a real HTTP duplicate
retry pass. A two-process MariaDB test submits the same checkout concurrently
and verifies one order, one payment, one stock decrement, and one sale movement.

Exit gate verified on 2026-07-21.

## Phase 4 - Post-Sale And Cash Control

Status: complete (2026-07-21).

- Implement partial/full refunds by original order-item id.
- Implement void policy, permission checks, reasons, and financial/stock reversal.
- Implement expenses and supplier cash payments linked to sessions.
- Implement session close and immutable reconciliation records.

Implemented checkpoint: discounted partial/full refunds are calculated from
sale-time snapshots, keyed by original item, idempotent, and restore stock.
Completed-order voids restore stock and debt while the source session remains
open. Cash expenses require that open session. Session close snapshots expected
cash after sale/refund payments and cash expenses; closed-session expense and
void mutations are rejected. Reversal, expense, and close actions are audited.
Supplier bill payments are append-only, idempotent, and row locked. Cash bill
payments require the current open session and reduce its expected drawer cash.

Exit gate verified on 2026-07-21: known sale/refund/expense/supplier fixtures
reconcile exactly, retry tests prevent duplicate writes, and all destructive or
financial correction actions emit business audit events.

Exit gate: known shift fixtures reconcile exactly and every destructive action is audited.

## Phase 5 - Suppliers, Debts, And Reports

Status: complete for the current MVP frontend contract (2026-07-21). The UI
currently requests a single business date; arbitrary range reporting remains a
post-MVP extension and is not exposed by the frontend.

- Implement suppliers, bills, bill payments, customers, and debt ledger.
- Derive balances transactionally from append-only movements.
- Implement daily/range reports using SQL aggregates and snapshots.
- Implement real CSV export; defer PDF until receipt/report requirements are signed off.

Exit gate: report fixtures match underlying transactions to the cent.

Exit gate verified on 2026-07-21: suppliers and bills are store scoped, bill
and debt payments are idempotent transactional ledger writes, and daily reports
derive net sales/refunds, payments, expenses, discounts, top products, and
snapshot-cost profit. CSV export is generated from the persisted report and
guards spreadsheet formula injection.

## Phase 6 - Frontend Production UX

Status: implementation complete; staging and physical-device acceptance remain
(2026-07-21). Every frontend service domain has a Laravel remote adapter,
including platform plans, subscriptions, invoices, and audit.

- Replace mock service bodies one vertical slice at a time.
- Namespace local preferences by tenant/store/user.
- Add API reachability state and block financial writes while offline.
- Add permission-aware navigation/actions and robust loading/error/empty states.
- Verify keyboard-wedge scanners and supported 80mm receipt printers.
- Complete accessibility and AR/EN tablet/mobile QA.

Exit gate: Playwright critical-path suite passes against staging.

Local gate verified on 2026-07-21: remote mode reports API reachability in both
merchant and platform shells, blocks writes while offline, and never falls back
to mock data. Browser preferences are namespaced by tenant/store/user. The
Playwright suite rebuilds an isolated SQLite database and passes merchant cash
checkout, authenticated Arabic/English sidebar direction, and persisted platform-plan flows
against Laravel. Unit tests cover network write blocking and preference keys.

Remaining exit-gate work is environmental: rerun the same suite against the
Hostinger staging URL, complete AR/EN tablet/mobile accessibility QA, and test
the selected keyboard-wedge scanners and 80mm receipt printers physically.

## Phase 7 - Hostinger Staging And Operations

Status: repository implementation complete; external staging gate blocked on
Hostinger/DNS/GitHub-environment access (2026-07-21).

- Provision Hostinger VPS, DNS, HTTPS, PHP, MySQL, queue worker, and scheduler.
- Upgrade the backend to Laravel 13 on PHP 8.3 before broad production launch;
  Laravel 12 is the PHP 8.2-compatible development scaffold.
- Deploy same-origin React `/` and Laravel `/api/v1` routing.
- Configure secrets, CORS/cookies, rate limits, security headers, logs, monitoring,
  backups, restore procedure, and zero/low-downtime deployment.
- Add CI deployment to staging and manual approval for production.

Exit gate: staging smoke tests, backup restore, and rollback drill pass.

Implemented locally on 2026-07-21: immutable release deployment by commit SHA,
atomic `current` symlink switching, pre-migration database backups, guarded
code rollback, retained releases, production environment templates, Nginx
same-origin routing/security/rate limits, PHP-FPM, worker/scheduler services,
nightly backup timer, checksum-verified restore tooling, database-aware health,
and external smoke checks. CI includes a real-API E2E job and opt-in protected
staging/manual-production SSH deployments with pinned host keys.

The phase exit gate cannot be closed locally. VPS provisioning, DNS/TLS,
off-host backup storage, monitoring delivery, staging restore/rollback drills,
and staging E2E require the user's Hostinger and GitHub environment access.

## Phase 8 - Pilot And Launch

- Pilot one store with one or two terminals.
- Reconcile every cash shift and inspect audit/error logs daily.
- Fix operational issues before onboarding another merchant.
- Keep platform billing/manual tenant administration behind admin-only access.

Exit gate: at least seven consecutive reconciled pilot days with no unresolved
money, stock, tenant-isolation, or receipt-number defects.

## Next Session

Continue from `docs/NEXT_SESSION.md` and record staging evidence in
`docs/PRODUCTION_CHECKLIST.md`. Do not skip a phase exit gate because a screen
appears complete.
