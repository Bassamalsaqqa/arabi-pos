# Production Readiness

Last reviewed: 2026-08-16.

## Decision

Arabi POS is **ready for a controlled one-store production pilot**. It is not
approved for unrestricted client onboarding until the external release gates in
`PRODUCTION_CHECKLIST.md` pass.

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
| Tenant security | DONE | Sanctum, tenant/store scope, RBAC, registers, staff PIN, manager approvals |
| Arabic/English | DONE | Provider-owned RTL/LTR, bilingual navigation and workflows, Western digits |
| Store controls | DONE | Identity, logo, theme, sidebar, language, currency, payment and receipt settings |
| Catalog | DONE | Categories, products, modifiers, SKU/barcode, archive, import and labels |
| Inventory | DONE | Ledger, adjustments, counts, purchasing, receiving, returns and transfers |
| POS | DONE | Cart, modifiers, discounts, holds, cash tender, split payment and checkout |
| Cash control | DONE | Sessions, drawer movements, close, variance and shift reporting |
| Orders | DONE | Snapshot contracts, receipts, void, refund, partial refund and exchange |
| Customers | DONE | Profiles, debt, aging, payments and store-credit ledger |
| Back office | DONE | Suppliers, bills, expenses, daily/range reports and CSV |
| Platform admin | DONE | Tenants, branches, plans, subscriptions, invoices, policy and audit |
| Deployment | DONE | Shared-host package, same-origin POS/menu routing and live health checks |
| Receipt software | DONE | 58/80 mm layout, browser print, audited reprints and scanner diagnostics |

## Not Complete

| Area | Status | Required action |
|---|---|---|
| Secret hygiene | BLOCKED | Rotate all setup credentials before client data is accepted |
| Synthetic monitoring | DONE | Six POS/API/menu checks scheduled every 15 minutes through GitHub Actions |
| Alert ownership | BLOCKED | Prove notification delivery and assign primary/backup escalation owners |
| Disaster recovery | BLOCKED | Encrypted off-host backup plus isolated restore and rollback drills |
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

- Frontend strict TypeScript passed.
- Vitest: 74 tests passed.
- ESLint: zero errors and 24 development-only Fast Refresh warnings.
- Production build passed; the latest Hostinger package is deployed.
- Laravel SQLite: 84 tests and 840 assertions with one MySQL-only skip.
- GitHub MySQL 8.4: transaction-isolated suite and process-concurrency checkout
  suite both passed.
- Ten real-API Playwright workflows passed, including persisted theme controls
  and Arabic/English phone/tablet overflow checks.
- Live health/database, JSON 404, SPA routing, authentication, settings and
  public-menu routing checks passed.
- GitHub Actions run `30739467844` passed frontend, SQLite backend, MySQL
  backend, and E2E jobs at checkpoint `24ddb89`.

Use `PRODUCTION_CHECKLIST.md` for current release gates and
`UI_BILINGUAL_ACCEPTANCE.md` for visual/device acceptance.
