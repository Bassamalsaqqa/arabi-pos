# Production Validation: C2 Store Credit

Date: 2026-08-01

## Scope

This checkpoint deploys customer store-credit issuance on refunds, redemption
at checkout, restoration on void, immutable movement history, archive guards,
payment settings, and outstanding-liability visibility.

## Local Verification

- `npx tsc --noEmit`: passed.
- `npm test -- --run`: 12 files, 68 tests passed.
- `npm run lint`: passed with zero errors and the existing 24 Fast Refresh
  warnings.
- `npm run build`: passed. The known entry-chunk warning remains.
- `vendor/bin/phpunit`: 77 tests, 776 assertions passed; one MySQL-only
  concurrency test was skipped in the local SQLite environment.
- `vendor/bin/pint --test`: passed.
- `npm run test:e2e`: all eight real-API Playwright workflows passed.
- `npm run build:hostinger-shared`: passed.

## Backup And Deployment

Validated backups were created before upload:

- `~/backups/arabi-pos-backend-20260801T081320Z.tar.gz`
- `~/backups/arabi-pos-public-20260801T081320Z.tar.gz`
- `~/backups/arabi-pos-db-20260801T081320Z.sql.gz`

The database dump passed `gzip -t` and an uncompressed-size sanity check. The
Laravel backend remained outside `public_html`; only the reviewed API bridge and
built React assets were deployed to the POS web root.

The first migration attempt stopped safely in maintenance mode because MySQL
rejected Laravel's generated index name as longer than 64 characters. No new
frontend was activated. The migration was corrected with the explicit index
name `store_credit_customer_created_idx` and made resumable for MySQL's
non-transactional DDL behavior. It then completed as production batch 8, caches
were rebuilt, the frontend was deployed, and maintenance mode was removed.

Live frontend entry asset: `assets/index-SHvSch7j.js`.

## Live Read-Only Acceptance

- `/api/v1/health`: HTTP 200 with `status=ok` and `database=ok`.
- `/api/unknown`: HTTP 404 with a JSON error contract.
- `/customers`: HTTP 200 SPA fallback with the current frontend asset.
- Merchant authentication: passed.
- Store enumeration and selection: passed for the two authorized stores.
- Store-scoped customer listing: passed.
- Customer payload exposes `storeCreditBalance`: passed.

No production sale, refund, void, or store-credit movement was created during
automated live acceptance.

## Remaining Acceptance And Risks

- A human should execute one disposable end-to-end refund-to-credit, split
  credit redemption, receipt print, and void restoration using a dedicated
  pilot customer and then reconcile the customer history and liability total.
- Receipt printers, cash drawers, barcode scanners, labels, and browser print
  margins still require physical hardware acceptance; this is C3.
- The main JavaScript entry remains above 500 kB and should be split after the
  operational C3 gate, without delaying pilot validation.
- Production uses shared-hosting synchronous jobs. Workflows requiring a
  persistent worker remain out of scope for this hosting architecture.
