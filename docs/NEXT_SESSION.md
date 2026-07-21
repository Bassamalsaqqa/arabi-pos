# Next Session Handoff

Updated: 2026-07-21.

## Objective

Convert Arabi POS from a frontend mock into a Hostinger-deployed, same-origin
React + Laravel + MySQL product at `pos.palsync.net`.

## Read First

1. `AGENTS.md`
2. `docs/PRODUCTION_READINESS.md`
3. `docs/PRODUCTION_ROADMAP.md`
4. `docs/HOSTINGER_DEPLOYMENT.md`
5. `docs/API_CONTRACT_BACKEND_DRAFT.md`
6. `docs/DATABASE_MODEL_DRAFT.md`

## Current Phase

Phase 1 - Identity, Tenant Scope, And RBAC.

## Rules

- Production mode must never silently fall back to mock data.
- Keep mock mode available for explicit demos and tests.
- Keep all UI data access behind `src/services/api`.
- All production business writes must be server-authorized, store-scoped,
  validated, idempotent where relevant, and transactional.
- Do not add Supabase.
- Preserve Arabic RTL, English LTR, and Western digits.
- Do not commit secrets or production `.env` files.

## Resume Procedure

1. Run `git status -sb` and preserve unrelated changes.
2. Read the latest section below.
3. Run frontend checks and backend checks before editing.
4. Work only on the next incomplete roadmap item.
5. Update this file with work completed, verification, blockers, and exact next step.

## Work Log

### 2026-07-20

- Completed a full production-readiness audit.
- Chose Hostinger VPS, same-origin SPA/API, Laravel, and MySQL.
- Recorded MVP decisions and release gates.
- Added explicit demo/remote runtime configuration and blocked mock mode when
  `VITE_APP_ENV=production`.
- Added a same-origin JSON HTTP client, application error boundary, and lazy
  route loading.
- Added Hostinger Nginx, worker, scheduler, and Apache static-demo examples.
- Added frontend/backend GitHub Actions checks.
- Added a Laravel 12 scaffold with `/api/v1/health` and JSON-only API errors.
- Frontend verification passed after a clean `npm ci`: typecheck, build, 52
  tests, and lint with 24 warnings and no errors. The main bundle dropped to
  about 501 kB after route splitting, but still triggers Vite's 500 kB warning.
- Reconciled the forced Vite 8 lockfile change back to the Vite 7 requirement
  in `package.json`, then applied a non-breaking `npm audit fix`. The successful
  audit reported zero vulnerabilities and installed Vite 7.3.6 and Vitest
  3.2.7. A later sandboxed audit retry could not reach the npm audit endpoint.
- ESLint now ignores generated Laravel dependency/runtime directories. Of the
  remaining warnings, 23 are Fast Refresh structure warnings and one is a
  potentially meaningful missing `bill` dependency in
  `features/supplier-bills/SupplierBillsPage.tsx`.
- PHP syntax checks and `composer validate --no-check-publish` passed.
- Laravel tests are blocked because `backend/vendor/autoload.php` is absent.
  Two `composer install` attempts stalled, including one with unrestricted
  network access. No Composer/PHP process was intentionally left running.

### 2026-07-21

- User completed `composer install` under XAMPP PHP and generated the local
  application key.
- Re-ran `php artisan test`: 2 tests passed with 14 assertions.
- Verified `GET http://127.0.0.1:8000/api/v1/health` returns the expected
  versioned JSON contract.
- Closed the Phase 0 exit gate. There are no remaining foundation blockers.

Next exact step: start Phase 1 with tenant, store, user, and store-membership
migrations plus authentication and cross-tenant feature tests. Keep the React
app in explicit mock mode until the identity API vertical slice passes E2E.
