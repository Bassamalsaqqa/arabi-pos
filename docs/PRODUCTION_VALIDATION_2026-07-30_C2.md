# Production Validation - C2 Return Checkpoint

Date: 2026-07-30

## Release

- Environment: Hostinger shared hosting
- Application: `https://pos.palsync.net`
- Frontend asset: `assets/index-CRp85WY9.js`
- Database migration batches: 6 and 7
- Migration:
  `2026_07_30_090000_add_return_workflow_snapshots`
- Concurrency guard:
  `2026_07_30_110000_enforce_unique_exchange_links`

## Backups

The following server-side backups were created before publishing:

- `~/backups/arabi-pos-backend-20260730T100329Z.tar.gz`
- `~/backups/arabi-pos-public-20260730T100329Z.tar.gz`
- `~/backups/arabi-pos-db-20260730T100329Z.sql.gz`

The MySQL backup was created over the local Unix socket, gzip-tested, and
checked for non-empty SQL content. Shell-sourcing Laravel `.env` is prohibited:
special characters in credentials can be interpreted by the shell.

## Local Evidence

- Laravel: 75 passed, 754 assertions, one SQLite MySQL-concurrency skip
- Vitest: 66 passed
- Playwright real API: 8 passed
- TypeScript: passed
- Pint: passed
- ESLint: no errors, 24 pre-existing Fast Refresh warnings
- Production build: passed
- Hostinger shared package: passed

## Live Evidence

- `GET /api/v1/health`: HTTP 200, database `ok`
- `GET /orders`: HTTP 200 SPA fallback
- `GET /api/unknown`: HTTP 404 JSON error
- Merchant login: passed
- Store selection: passed
- Authenticated store-scoped order list: passed
- No live orders, refunds, exchanges, stock movements, or customer balances
  were created or changed during deployment validation.

## Remaining Acceptance

- Exercise a refund and exchange against disposable pilot receipts in a
  dedicated acceptance store.
- Confirm damaged/waste/no-restock lines leave sellable stock unchanged.
- Confirm restock lines create one positive stock movement on an idempotent
  retry.
- Physically validate receipt printing and cash-drawer behavior.
- Complete the store-credit ledger checkpoint before offering store credit.
