# Production Validation Record - 2026-07-23

## 2026-07-30 - C1 Customer Accounts

- Took timestamped private-code, public-root, and transactional MySQL backups.
- Deployed additive migration
  `2026_07_30_100000_expand_customer_accounts.php` in batch 5.
- Published frontend asset `assets/index-BryjE9fk.js`.
- Health returned `200` with `"database":"ok"`; SPA fallback returned `200`;
  protected customer API returned JSON `401`.
- Authenticated against the dedicated `test` tenant and main branch.
- Created `C1 Acceptance Customer`, using Persian/Arabic digits in phone,
  credit-limit, and terms fields. The UI normalized and persisted Western digits.
- Verified search, account details, credit/terms display, archive, archived
  filtering, restore, Arabic RTL, and desktop/mobile overflow.
- Browser acceptance finished with zero console errors and zero warnings after
  adding explicit accessible dialog descriptions.
- Full local gate: Pint; strict TypeScript; production and Hostinger builds; 66
  Vitest tests; ESLint with 24 existing warnings and no errors; and 74 Laravel
  tests / 742 assertions with one SQLite-inapplicable MySQL concurrency skip;
  all eight real-API Playwright workflows passed.
- Payment numbering, idempotency, aging, tenant isolation, archive protection,
  due-date snapshots, and credit-limit rollback are covered by backend tests.
  A live debt payment was not created because the acceptance customer has no
  opening debt; physical 80 mm output remains a hardware gate.
- Mock checkout now prevalidates aggregate customer credit before writing any
  order or ledger state; a focused regression test protects this parity.

## Scope And Credential Handling

Production origin: `https://pos.palsync.net`.

The initial platform administrator identity is `admin@palsync.net`, created and
reset through:

```bash
php artisan app:bootstrap-admin admin@palsync.net
```

The temporary password, database password, and `APP_KEY` were disclosed during
deployment troubleshooting. They are intentionally **not** copied into this
repository because Git history is permanent. Rotate all three before accepting
client data. The local-only development identities remain documented in
`docs/LOCAL_DEVELOPMENT.md` and must never be seeded in production.

## Deployment Recovery

Hostinger maps the subdomain to:

```text
~/domains/palsync.net/public_html/pos
```

Laravel is installed outside the document root at:

```text
~/domains/palsync.net/arabi-pos/backend
```

The first upload nested another `public_html` directory and returned Hostinger
403/404 pages. After flattening the React output, LiteSpeed still stripped the
`/api` prefix from a front controller at `api/index.php`. The final deployment
uses document-root `api.php` with `.htaccess` forwarding `/api/*` while
preserving the full Laravel request path.

## Live Evidence

Observed on 2026-07-23:

| Probe | Result |
|---|---|
| `GET /` | React shell returns `200` |
| `GET /products` | SPA fallback returns `200` |
| `GET /api/v1/health` | JSON `200`; database reports `ok` |
| `GET /api/unknown` | JSON `404`, not Hostinger/Laravel HTML |
| PHP runtime | Hostinger LiteSpeed, PHP 8.3 |
| API throttle | `X-RateLimit-Limit: 180` observed |
| Security headers | nosniff, frame deny, referrer and permissions policies present |
| Platform admin login | Manually confirmed by the owner |

Live checks above were read-only except for the explicitly confirmed admin
login. No production merchant tenant was created and no production financial
write was made during this validation pass.

## Follow-up Live Acceptance - 2026-07-30

The dedicated non-client `test` tenant was used for controlled production
acceptance. Temporary passwords remain intentionally excluded from Git.

- Platform-admin login and all seven admin routes rendered without an
  application error boundary.
- Merchant login and all fifteen then-deployed merchant routes rendered without
  an application error boundary.
- Real read APIs for identity, store settings, users, registers, catalog,
  modifiers, cash sessions, orders, held orders, customers, expenses,
  suppliers, stock counts, purchase orders, and reports returned successfully.
- Created category `Acceptance Test` and product `Acceptance Item`
  (`ACCEPT-001`) so production test data remains visibly identifiable.
- Completed cash receipt `R-000001` for `1.00 ILS`; the order preserved its cash
  session and the daily report reconciled gross/net sales `1.00`, order count
  `1`, and snapshot gross margin `0.75`.
- Verified sold-out enforcement in POS, a store-scoped bulk update, and an
  invalid CSV conflict preview, then restored the product's sold-out state.
- Health, SPA fallback, JSON API errors, MySQL connectivity, and same-origin
  routing remained green.

This acceptance does not cover physical barcode labels/scanners, receipt
printers, cash drawers, or the B4 transfer release added after the sweep.

## B4 Deployment Evidence - 2026-07-30

- Hostinger code, public-root, and transactional MySQL backups were created
  before migration.
- Migration `2026_07_30_090000_create_inventory_transfer_tables.php` ran in
  batch 4 after shortening indexes for MySQL's identifier limit.
- Health returned JSON `200` with database `ok`.
- `/inventory-transfers` returned the matching deployed SPA asset with `200`.
- Unauthenticated `/api/v1/inventory-transfers` returned JSON `401`; this check
  also found and fixed the API-only guest redirect defect.
- Authenticated transfer page requests for transfers, products, and accessible
  stores returned `200`, with no browser console errors.
- Provisioned clearly labeled `Acceptance Branch` and matching
  `TRANSFER-ACCEPT-001` products in the dedicated test tenant.
- Completed transfer `TR-000001`: source dispatched `4`, destination received
  `1` then `3`, and replaying the first receipt kept receipt history at one.
  Final status was `received`, source stock reconciled to `6`, destination stock
  reconciled to `4`, and two receipt records remained.
- Local transactional and tenant-scope behavior is additionally covered by 50
  focused assertions.

## Automated Evidence

Local checks against the same committed application code:

- Strict TypeScript: pass.
- ESLint: zero errors; 24 Fast Refresh development warnings.
- Vitest: 63 tests pass.
- Laravel SQLite: 56 tests / 513 assertions pass; MySQL-only race skipped.
- Laravel Pint: pass.
- Playwright real-API: 8 tests pass.
- Production npm dependency audit: zero vulnerabilities.
- Production Composer audit: no known advisories.

The Playwright suite proves:

1. Merchant cash-session opening and cash checkout against Laravel.
2. Arabic RTL and English LTR authenticated sidebar geometry.
3. Platform-admin authentication and persisted-plan access.
4. Every merchant route renders without uncaught page errors or API `5xx`.
5. Every platform-admin route renders without uncaught page errors or API `5xx`.
6. A held POS ticket persists in Laravel across a browser reload and resumes
   once with cash tender reset.
7. Register selection and PIN switching rotate the active merchant token and
   update the cashier identity in the authenticated shell.

## What This Does Not Prove

- Production merchant sale/refund/debt/expense/supplier workflows against
  Hostinger MySQL. Use a dedicated test tenant before client onboarding.
- Restore, rollback, external monitoring, or backup retention.
- Concurrent checkout on Hostinger's exact database plan.
- Receipt-printer output, cash drawer, barcode scanner, or tablet ergonomics.
- Seven-day real-store cash, stock, and report reconciliation.

These remain release gates in `docs/PRODUCTION_CHECKLIST.md`.
