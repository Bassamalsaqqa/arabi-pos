# Purchase Orders And Receiving

Updated: 2026-07-26.

## Workflow

1. An owner or manager creates a supplier-scoped draft.
2. Draft lines snapshot product identity, unit, ordered quantity, and expected
   cost. Marking the order sent freezes it.
3. Each delivery records accepted, damaged, rejected, and backordered
   quantities plus reviewed unit cost.
4. Accepted quantities alone increase stock. Reviewed accepted cost becomes
   the current product cost; historical snapshots remain unchanged.
5. Outstanding quantities keep the order `partial`; fully dispositioned lines
   move it to `received`.
6. A receipt may create a linked supplier bill without merging ordered,
   received, and billed quantities.
7. Supplier returns are bounded by accepted quantity less previous returns and
   post a negative inventory movement.

Statuses are `draft`, `sent`, `partial`, `received`, and `cancelled`. Orders
with accepted stock cannot be cancelled.

## Reliability

- Receipt and return requests require idempotency keys.
- Order, line, and product rows are locked during inventory writes.
- Inventory changes use append-only `stock_movements`.
- Receipt and supplier-return records are never edited or deleted.
- Lifecycle mutations write business audit records.
- Store scope comes only from authenticated context.

## Accounts Payable Boundary

A supplier invoice can create one payable for the accepted value of its
receipt. `purchaseOrderId` and `purchaseReceiptId` preserve traceability.
Payments continue through the existing supplier-bill workflow.

MVP supplier returns record physical stock leaving the business. Supplier
credit-note issuance and automatic payable reductions are not inferred because
a supplier may replace goods, issue a later credit, or reject the claim.

## Deployment

Run `php artisan migrate --force`. Migration
`2026_07_26_130000_create_purchase_order_tables.php` creates the order,
receipt, return, and bill-linkage schema.

## Verification

Verified locally on 2026-07-26: strict TypeScript, production build, 63 Vitest
tests, ESLint with 24 existing warnings and no errors, Pint, 64 Laravel tests /
619 assertions with one MySQL-only concurrency test skipped by SQLite, and all
8 real-API Playwright tests.
