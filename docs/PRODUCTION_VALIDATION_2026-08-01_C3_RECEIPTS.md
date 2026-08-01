# Production Validation: C3 Receipts And Hardware

Date: 2026-08-01

## Verification

- Strict TypeScript passed.
- Vitest: 12 files and 70 tests passed.
- ESLint: zero errors; 24 existing Fast Refresh warnings.
- Production and Hostinger package builds passed.
- Laravel: 78 tests and 787 assertions passed; one local MySQL-only concurrency
  test was skipped.
- Pint passed.
- All eight real-API Playwright workflows passed.
- No Arabic-Indic/Persian digit literals or new physical-direction utilities
  were found in the touched POS files.

## Deployment

Validated pre-deployment backups:

- `~/backups/arabi-pos-backend-20260801T083631Z.tar.gz`
- `~/backups/arabi-pos-public-20260801T083631Z.tar.gz`
- `~/backups/arabi-pos-db-20260801T083631Z.sql.gz`

The database dump passed gzip integrity and uncompressed-size checks. C3 did not
require a migration. Composer autoload/package discovery, Laravel maintenance
mode, cache rebuilds, route cache, view cache, permissions, and application
restore all completed successfully.

Live frontend asset: `assets/index-COXJxfzF.js`.

## Live Acceptance

- Health/database JSON: HTTP 200 and both `ok`.
- Unknown API route: JSON HTTP 404.
- Orders SPA fallback: HTTP 200 with the current asset.
- Merchant authentication and store selection: passed.
- Receipt settings include `paperWidth`, `autoPrint`, and `includeCashier`.
- `POST /api/v1/orders/{orderId}/reprints` is registered and operational.
- A controlled `accounting_copy` reprint audit was recorded for existing
  receipt `R-000001`. This changed only the append-only audit log.

## Remaining Gate

No physical hardware was available during this pass. Printer output, Arabic and
English wrapping, paper cut, logo density, browser margins, 100-label scanner
accuracy, tablet ergonomics, and printer-driven cash-drawer opening remain
unverified. Follow `docs/RECEIPT_HARDWARE_RELIABILITY.md` for each intended
hardware combination before onboarding a client.
