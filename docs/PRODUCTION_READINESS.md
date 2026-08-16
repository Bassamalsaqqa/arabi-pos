# Production Readiness

Last reviewed: 2026-08-16.

## Decision

Arabi POS software is **ready for controlled one-store acceptance**. Starting a
client-data pilot is not approved until the external release gates in
`PRODUCTION_CHECKLIST.md` pass. General onboarding additionally requires the
seven-day reconciled pilot.

## Production Topology

- React/Vite static application at `https://pos.palsync.net/`.
- Laravel JSON API at same-origin `/api/v1`.
- Hostinger MySQL is the durable source of truth.
- Laravel executes per request on Hostinger shared hosting; no daemon is needed.
- Mock mode is explicit demo/test behavior and production fails closed.
- Supabase is not used.

## Implemented

| Area | Status | Scope |
|---|---|---|
| Tenant security | DONE | Sanctum, tenant/store scope, server-driven fixed RBAC templates, registers, staff PIN, manager approvals |
| Arabic/English | DONE | Provider-owned RTL/LTR, bilingual navigation and workflows, Western digits |
| Store controls | DONE | Identity, logo, theme, sidebar, language, business timezone, currency, payment and receipt settings |
| Catalog | DONE | Categories, products, modifiers, SKU/barcode, archive, import and labels |
| Inventory | DONE | Ledger, adjustments, counts, purchasing, receiving, returns and transfers |
| POS | DONE | Cart, modifiers, discounts, holds, cash tender, split payment and checkout |
| Cash control | DONE | Sessions, drawer movements, close, variance and shift reporting |
| Orders | DONE | Snapshot contracts, receipts, void, refund, partial refund and exchange |
| Customers | DONE | Profiles, debt, aging, payments and store-credit ledger |
| Back office | DONE | Suppliers, bills, expenses, store-local daily/range reports and CSV |
| Platform admin | DONE | Tenants, branches, plans, subscriptions, invoices, policy and audit |
| Deployment | DONE | Shared-host package, same-origin POS/menu routing and live health checks |
| Receipt software | DONE | 58/80 mm layout, browser print, audited reprints and scanner diagnostics |
| Performance and compatibility | DONE | ES2020 target, route splitting, stable vendor chunks and legacy runtime fallbacks |
| Social sharing | DONE | Canonical Open Graph/Twitter preview plus per-store menu crawler metadata |
| Theme quality | DONE | Accessible defaults, bounded persisted colors, contrast correction and live preview |
| Browser security | DONE | Restrictive same-origin scripts/API CSP, HSTS, framing/plugin denial and package/live-monitor enforcement |
| Runtime fonts | DONE | OS Arabic/Latin stacks; no third-party font fetch; package rejects external font dependencies |

## Not Complete

| Area | Status | Required action |
|---|---|---|
| Secret hygiene | BLOCKED | Rotate all setup credentials before client data is accepted |
| Synthetic monitoring | BLOCKED | Six checks pass live on demand; use an external monitor because paid GitHub scheduling is intentionally paused |
| Hosted CI | PAUSED | Automatic triggers are disabled while Actions billing is unavailable; local gates are authoritative |
| Alert ownership | BLOCKED | Prove notification delivery and assign primary/backup escalation owners |
| Disaster recovery | BLOCKED | Backup and guarded restore tooling are tested; configure off-host scheduling and complete real isolated restore plus rollback drills |
| Physical acceptance | BLOCKED | Certify target tablet, scanner, printer, labels and cash drawer |
| Legal/accounting | BLOCKED | Confirm local receipt, tax and fiscal obligations with an accountant |
| Pilot evidence | BLOCKED | One store, every shift reconciled for seven consecutive operating days |

## Deliberate MVP Boundaries

- Card records bookkeeping tender only; it does not authorize a card terminal.
- Prices are tax-inclusive/tax-neutral; there is no tax engine or e-invoicing.
- Writes are blocked offline; there is no financial replay queue.
- Printing uses the browser and OS driver, not silent/raw ESC/POS.
- No recipes/ingredient depletion, KDS, tables, delivery, tips, scale integration,
  loyalty, gift cards, advanced promotions, or independent inventory variants.

Ingredient inventory and kitchen workflow are the highest-value next product
scope for pizza and sandwich businesses. They are not required for a packaged-
goods kiosk pilot.

## Verified Baseline

Latest complete checkpoint:

- Deployed source checkpoint: `9ed1947` (Hostinger, 2026-08-16; compatible
  dependency refresh plus self-contained POS/menu font rendering and tightened
  CSP). Backend `REVISION` matches the checkpoint.

- Frontend and menu strict TypeScript passed.
- Vitest: 80 tests passed; 8 recovery/production-monitor tests passed,
  including guarded empty-target import and production-target refusal.
- ESLint: zero errors and zero warnings; reviewed provider and UI primitive
  exports use narrow rule exceptions while feature code remains checked.
- Production build passed; the latest Hostinger package is deployed.
- Laravel SQLite: 86 passed tests and 878 assertions with one intentional MySQL-only skip.
- Local MariaDB 10.4: 86 passed tests/878 assertions plus the separately
  isolated process-concurrency checkout test/5 assertions.
- GitHub MySQL 8.4: transaction-isolated suite and process-concurrency checkout
  suite both passed.
- Eleven real-API Playwright workflows passed, including persisted
  theme/timezone controls, enforced role capability display, register lifecycle,
  and Arabic/English phone/tablet overflow checks.
- Live health/database, JSON 404, SPA routing, authentication, settings and
  public-menu routing checks passed. All six anonymous surfaces retain CSP,
  HSTS and `nosniff`; POS browser execution produced no CSP, page, or
  failed-resource errors. Deployed HTML, CSS, and CSP contain no font-CDN URL.
- The deployed transactional path passed a controlled Acceptance Branch sale:
  register selection, fresh cash session, receipt `R-000001`, server-priced
  1 ILS cash checkout, stock decrement from 10 to 9, session reporting, exact
  101 ILS close, zero variance, persisted receipt, and no dangling open session.
- npm and Composer audits report zero advisories. The production build has no
  oversized-chunk warning; its former monolithic entry is split into cacheable
  React, UI, query, route and feature chunks.
- Compatible August maintenance updates pass the full SQLite, MariaDB 10.4,
  browser and package matrix; major React/Vite/Tailwind/Zod migrations remain
  intentionally outside this production checkpoint.
- GitHub Actions run `30739467844` passed frontend, SQLite backend, MySQL
  backend, and E2E jobs at checkpoint `24ddb89`. Runs `31935320500` and
  `31935320530`, followed by `31935780130` and `31935780038`, were refused
  before job startup due to account billing/spending limits; they are not code
  failures.

Use `PRODUCTION_CHECKLIST.md` for current release gates and
`UI_BILINGUAL_ACCEPTANCE.md` for visual/device acceptance. Use
`PILOT_RUNBOOK.md` to collect the final seven-day operating evidence.
