# Stock Count Contract

Updated: 2026-07-26.

## Workflow

1. An inventory manager creates a full count or selects products for a cycle
   count.
2. Laravel freezes product identity, code, unit, and expected quantity.
3. Staff enter physical quantities manually or scan barcode/SKU; every item
   must be counted.
4. Submit moves the document to variance review.
5. An authorized manager approves. Each non-zero variance creates one
   append-only `stock_movements` correction referencing the count.
6. Approved and cancelled documents remain historical and cannot be edited.

Statuses are `counting`, `review`, `approved`, and `cancelled`. Approval is
idempotent and store scoped. Products are locked while posting. Variance is
`counted - expected`; this delta is applied to the current ledger balance so
valid sales or receipts recorded after the snapshot are preserved.
Item edits, submission, cancellation, and approval lock the count row so
concurrent state transitions cannot silently overwrite one another.

## Endpoints

- `GET /api/v1/stock-counts`
- `POST /api/v1/stock-counts`
- `PATCH /api/v1/stock-counts/{id}/items/{itemId}`
- `POST /api/v1/stock-counts/{id}/submit`
- `POST /api/v1/stock-counts/{id}/approve`
- `POST /api/v1/stock-counts/{id}/cancel`

Creation and approval require `inventory.adjust`; reading/count entry requires
`inventory.read`. Approval may consume an `inventory.adjust` manager grant.

## Deployment

Run `php artisan migrate --force`. Migration
`2026_07_26_120000_create_stock_counts.php` creates count headers and immutable
line snapshots.

## Verification

Verified locally on 2026-07-26: production build, TypeScript, Hostinger package,
63 Vitest tests, ESLint with 24 existing warnings/no errors, Pint, 62 Laravel
tests / 593 assertions with one MySQL-only skip, and all 8 real-API Playwright
paths.
