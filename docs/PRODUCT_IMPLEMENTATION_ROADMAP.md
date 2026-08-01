# Product Implementation Roadmap

Last updated: 2026-07-23.

## Objective

Build a best-in-class small-business POS for kiosks, groceries, cafes,
bakeries, sandwich shops, and pizzerias without exposing enterprise complexity
to the cashier.

This roadmap turns `POS_GLOBAL_BENCHMARK_2026-07-23.md` into implementation
phases. Each phase must preserve tenant isolation, financial integrity,
Arabic/English behavior, Western digits, mock/demo mode, and the existing
same-origin Hostinger deployment.

## Product Shape

### Universal Core

Always available:

- Checkout and post-sale correction
- Cash sessions and drawer control
- Catalog and basic inventory
- Customers and debt
- Suppliers, expenses, and reports
- Users, settings, audit, and receipts

### Food Profile

Enabled only for food businesses:

- Order types and promised times
- Advanced modifiers and item instructions
- Recipes, ingredients, production, and waste
- Kitchen tickets/KDS and preparation state
- Combos and menu availability

### Retail Profile

Enabled only for retail businesses:

- Variants and units
- Exchanges and store credit
- Purchase orders and supplier returns
- Counts, transfers, labels, and bulk import
- Optional batch/expiry controls

## Engineering Rules

1. Backend state is authoritative for all shared and financial workflows.
2. Every business record is scoped from authenticated store context.
3. Client totals, prices, costs, permissions, and store identifiers are never
   trusted.
4. Money is calculated using integer minor units.
5. Financial and stock mutations are transactional and idempotent where retry
   can duplicate effects.
6. Sensitive actions capture actor, reason, timestamp, and approval context.
7. Historical snapshots are immutable; corrections append reversals.
8. Feature flags hide unavailable workflows rather than disabling visible
   controls.
9. The normal checkout path stays shorter than exception paths.
10. Every phase updates API contracts, deployment notes, and next-session
    handoff documentation.

## Phase A - Universal Workflow Foundation

### A1. Durable Held Orders

Status: complete locally; production migration and acceptance remain deployment
work.

Deliver:

- Store-scoped server records for held carts and item/modifier snapshots.
- List, create, resume/consume, and cancel endpoints.
- Atomic consume protection so two registers cannot resume the same ticket.
- Remote and mock service parity.
- POS query/mutation wiring; remove browser-only held-ticket authority.
- Cross-store, role, lifecycle, and payload tests.

Exit gate:

- A held ticket survives browser restart.
- Another terminal in the same store can resume it.
- Another store cannot read or consume it.
- A ticket can be consumed only once.

Evidence:

- Laravel feature tests cover snapshot persistence, tenant isolation, single
  consumption, cancellation, and audit history.
- Mock service tests cover lifecycle parity and retained history.
- Playwright holds a ticket through Laravel, reloads the browser, resumes it,
  and verifies that cash tender is intentionally reset.
- Verification baseline: 49 Laravel tests / 440 assertions, 60 Vitest tests,
  and 6 Playwright real-API paths.

### A2. Register And Approval Context

Status: complete locally; production migration, register enrollment, and staff
PIN setup remain deployment work.

Deliver:

- Store registers/devices with stable identity and active status.
- Short staff PIN unlock/switch flow without exposing admin credentials.
- Approval challenges for configured sensitive actions.
- Approval snapshot on discounts, refunds, voids, drawer corrections, and
  stock variance posting.
- Device/session activity audit.

Exit gate:

- Cashier switching does not leak permissions.
- Approval grants one action, expires quickly, and is fully audited.

Evidence:

- Sanctum tokens carry the selected register and clear it on branch changes.
- PIN switching rotates the token and rebinds role abilities without exposing
  passwords or PIN hashes.
- Approval grants are user/store/register/action-bound, expire after two
  minutes, and are consumed once under a row lock.
- Protected checkout discounts, refunds, voids, held-ticket discounts, and
  inventory adjustments accept approvals without bypassing domain validation.
- Verification baseline: 53 Laravel tests / 480 assertions, 60 Vitest tests,
  and 7 Playwright real-API paths.

### A3. Controlled Discounts

Status: complete locally on 2026-07-23.

Deliver:

- Fixed and percentage discounts at order and line level.
- Reason codes, role limits, optional manager approval, and reporting.
- Automatic promotion rules deferred to a later optional slice.

Exit gate:

- Server recalculation and allocated discount snapshots reconcile exactly.

Evidence:

- Fixed and percentage discounts work at line and order scope with mandatory
  reason codes.
- Laravel calculates in cents, applies line discounts first, and allocates the
  order discount with deterministic remainder handling.
- Cashier direct limits are configurable; over-limit discounts consume a
  one-use manager grant and snapshot the approver.
- Held tickets preserve discount inputs and daily JSON/CSV reporting groups
  discounts by reason. Automatic promotions remain deferred.

### A4. Drawer Operations And Close

Status: complete locally on 2026-07-24.

Deliver:

- Pay-in, pay-out, safe-drop, and correction events with reasons.
- Optional denomination count and blind close.
- Variance thresholds and manager approval.
- Configurable close blockers and complete shift report.

Exit gate:

- Expected cash equals the immutable drawer ledger for all tested workflows.

Evidence:

- All cash sources append signed, source-unique events in their business
  transaction; manual movements also require an idempotency key.
- Close supports direct totals or denomination counts, blind close, held-ticket
  blockers, variance reasons, and manager approval thresholds.
- The shift report returns the close snapshot, reconciled totals, and ordered
  movement journal. See `docs/CASH_DRAWER_CONTROL.md`.

### A5. Reporting And Exception Inbox

Status: complete locally on 2026-07-26.

Deliver:

- Date ranges and previous-period comparison.
- Sales/payment/product/category/hour/cashier/margin/discount/refund reports.
- Exception inbox for cash variance, negative stock, high discount, refund,
  overdue debt/bills, and integration failure.
- CSV export with the existing injection protections.

Exit gate:

- Every report fixture reconciles to source transactions to the cent.

Evidence:

- Inclusive ranges up to 366 days compare with the preceding equal period.
- All breakdowns and exceptions are server-derived and store scoped.
- Product, category, cashier, and margin reports use transaction snapshots.
- CSV export retains spreadsheet-injection protection.
- See `docs/REPORTING_AND_EXCEPTIONS.md`.

## Phase B - Inventory Operations

### B1. Stock Counts

Status: complete locally on 2026-07-26.

- Full and cycle counts, count snapshots, scanned/manual entries, variance
  review, approval, and ledger posting.

Evidence:

- Full counts snapshot all active tracked products; cycle counts require an
  explicit store-scoped selection.
- Barcode/SKU scanning and manual decimal entry share the same count-line API.
- Approval is transactional, row-locked, idempotent, and posts one immutable
  correction movement per non-zero variance.
- See `docs/STOCK_COUNTS.md`.

### B2. Purchase Orders And Receiving

Status: complete locally on 2026-07-26.

- Draft/sent/partial/received/cancelled purchase orders.
- Partial receiving, damaged/rejected/backordered quantities, cost review, and
  supplier returns.
- Supplier invoice linkage without conflating ordered and billed quantities.

Evidence:

- Sent lines freeze product, unit, ordered quantity, and estimated cost.
- Idempotent receipts record accepted, damaged, rejected, backordered, and
  reviewed-cost values; only accepted quantity increases stock.
- Optional supplier bills link to the exact order and receipt while remaining
  independent accounts-payable records.
- Supplier returns are bounded, idempotent, audited inventory reversals.
- See `docs/PURCHASE_ORDERS.md`.

### B3. Catalog Productivity

Status: complete locally and live software acceptance passed on 2026-07-30.

- CSV import/export, conflict preview, barcode labels, bulk price/cost changes,
  favorites, recently used items, and sold-out controls.

### B4. Transfers

Status: complete locally and in production acceptance on 2026-07-30.

- Draft/sent/partially received/received/cancelled inter-store transfers with
  in-transit stock and audit.

Evidence:

- Source dispatch and destination receipt are separate store-authorized,
  transactional actions.
- Dispatch freezes cost and removes source stock; partial idempotent receipts
  add destination stock without exceeding the in-transit balance.
- Active stock-tracked SKU/barcode matching is revalidated at dispatch.
- Cross-tenant reads and writes are rejected.
- Live `TR-000001` passed dispatch, idempotent partial receipt, final receipt,
  status, receipt-count, and source/destination balance reconciliation.
- See `docs/INVENTORY_TRANSFERS.md`.

## Phase C - Customer And Receipt Operations

### C1. Customer Accounts

- Edit/archive/search, order history, statements, debt aging, credit limits,
  payment receipts, and overdue status.
- Status: implemented locally on 2026-07-30. Customer lifecycle, active-only POS
  selection, server-enforced credit limits, due-date snapshots, FIFO aging,
  linked orders, and numbered printable payment receipts are covered in
  `docs/CUSTOMER_ACCOUNTS.md`.

### C2. Return And Exchange Workflow

- Receipt search, reason codes, restock condition, exchange, and store credit.
- Clear void-before-settlement versus refund-after-completion behavior.
- Status: complete locally on 2026-08-01. The first production checkpoint on
  2026-07-30 added controlled return disposition and exchange linkage.
  Returns now require structured reasons and per-line disposition, only
  explicitly restocked lines increase sellable inventory, and exchanges link
  one completed replacement sale to the refund receipt. See
  `docs/RETURN_EXCHANGE_WORKFLOW.md`.
- The final checkpoint adds an immutable per-customer store-credit liability
  ledger, atomic issuance/redemption, overdraw protection, void restoration,
  settings control, customer history, and outstanding-liability visibility.

### C3. Receipt And Hardware Reliability

- Store-configured receipt fields and auto-print behavior.
- Reprint reason/audit, printer status, keyboard shortcuts, scanner diagnostics,
  and supported-hardware matrix.

Status: software checkpoint implemented locally on 2026-08-01. Receipt content,
58/80 mm width, auto-print policy, server-audited reprints, guarded cashier
shortcuts, keyboard-wedge diagnostics, and the acceptance matrix are covered in
`docs/RECEIPT_HARDWARE_RELIABILITY.md`. Physical device combinations remain a
release gate until tested and signed off on the intended hardware.

## Phase D - Food Profile

### D1. Food Order Contract

- Order type, customer/order label, promised time, item/line notes, kitchen
  name, and preparation status.

### D2. Advanced Modifiers

- Required groups, defaults, min/max selection, quantities, ordering, and
  preparation instructions.

### D3. Kitchen Workflow

- Prep stations, ticket routing, browser KDS, ticket age, new/preparing/ready/
  completed states, re-fire, and handoff.

### D4. Recipes And Waste

- Ingredients, units/conversions, recipes, sale consumption, production,
  spoilage/waste/staff-meal reasons, and recipe-cost snapshots.

### D5. Food Merchandising

- Combos/meals, scheduled menus, availability counts, and sold-out state.

## Phase E - Retail Profile

### E1. Variants And Units

- Variant-specific SKU, barcode, cost, price, stock, and unit conversions.

### E2. Weighted And Open-Price Sales

- Weight/quantity input contracts, scale/barcode compatibility, price
  authorization, and receipt snapshots.

### E3. Batch And Expiry

- Optional lots, expiry dates, FEFO suggestions, and expiring-stock reports.

## Phase F - Optional Growth Modules

Implement only after pilot demand:

- Loyalty/punch cards and gift cards
- Customer display and order-ready notifications
- Online/QR ordering and delivery integration
- Time clock and labor reporting
- Payment terminal integration
- Accounting export/integration
- Table service, split checks, tips, and coursing

## Explicitly Deferred From Core

- Full payroll
- General-ledger accounting
- Enterprise warehouse planning
- Marketing automation suite
- AI recommendations before reporting data is complete and trustworthy
- Offline card authorization without a certified provider

## Verification Per Slice

Required:

- `npm run typecheck`
- `npm run build`
- `npm run lint`
- `npm test`
- `php artisan test`
- `vendor/bin/pint --test`
- Relevant Playwright real-API path
- Migration test from a clean database
- Tenant-boundary and permission tests
- Manual Arabic/English tablet workflow check for changed UI

Production rollout additionally requires the gates in
`PRODUCTION_CHECKLIST.md`.
