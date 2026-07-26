# Reporting And Exception Contract

Updated: 2026-07-26.

## Purpose

Phase A5 replaces client-assembled operational metrics with one store-scoped,
server-calculated report. It accepts an inclusive range of at most 366 days and
compares it with the immediately preceding period of equal length.

## Financial Invariants

- `netSales` equals persisted financial order totals.
- Payment totals equal `netSales`.
- Refunds contribute negative sales, quantities, payments, and margin.
- Voided orders are excluded from financial totals and reported separately.
- Margin uses order-item cost snapshots, never current product cost.
- Product, category, and cashier labels use sale snapshots.
- Expenses reduce estimated profit but not sales or gross margin.
- Backend dates use the configured application timezone until per-store
  timezone support is added.
- CSV cells beginning with formula characters are escaped.

Orders created before migration `2026_07_26_090000_add_reporting_snapshots.php`
may lack category or cashier snapshots. They appear as `Uncategorized` or
`Former user`; current names are not substituted into historical records.

## Endpoints

| Method | Path | Response |
| --- | --- | --- |
| `GET` | `/api/v1/reports/range?from=YYYY-MM-DD&to=YYYY-MM-DD` | `SalesRangeReport` |
| `GET` | `/api/v1/reports/range.csv?from=...&to=...` | UTF-8 CSV envelope |
| `GET` | `/api/v1/reports/daily?date=YYYY-MM-DD` | Compatible daily summary |
| `GET` | `/api/v1/reports/daily.csv?date=YYYY-MM-DD` | Compatible daily CSV |

The range response contains the summary and previous-period changes; payment,
product, category, hour, cashier, and discount breakdowns; refund, void,
expense, margin, and profit metrics; and the exception inbox.

## Exception Inbox

- `cash_variance`: non-zero closed-session variance in the selected period.
- `negative_stock`: currently negative tracked inventory.
- `high_discount`: period discount above the configured cashier limit.
- `refund`: each period refund.
- `customer_debt`: current outstanding customer balance.
- `overdue_bill`: unpaid supplier bill past its due date.
- `integration_failure`: unresolved persisted `integration_incidents`.

Customer debt is intentionally called **outstanding**, not overdue. The current
debt contract has no due date or credit terms. Due dates and aging buckets
remain a future accounting slice.

Integration adapters should record an incident after their retry policy is
exhausted and set `resolved_at` after recovery.

## Deployment

Run `php artisan migrate --force` before exposing the matching frontend. This
phase adds reporting snapshots and the integration incident table.

## Verification

Verified locally on 2026-07-26:

- TypeScript and production frontend build passed.
- ESLint passed with 24 existing Fast Refresh warnings and no errors.
- 63 Vitest tests passed.
- Pint passed.
- 59 Laravel tests / 569 assertions passed, with the existing MySQL-only
  concurrency test skipped under SQLite.
- Hostinger shared-hosting packaging passed.
- All 8 real-API Playwright paths passed.

The report fixtures assert that net sales reconcile with both payment totals
and product sales to the cent. Production still requires migration, a backup,
and acceptance checks against the dedicated non-client test tenant.
