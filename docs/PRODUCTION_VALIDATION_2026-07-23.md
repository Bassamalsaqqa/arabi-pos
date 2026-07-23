# Production Validation Record - 2026-07-23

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
