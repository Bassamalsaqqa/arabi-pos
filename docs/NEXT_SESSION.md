# Next Session

Updated: 2026-08-16.

## State

- Controlled one-store pilot software is deployed at `https://pos.palsync.net/`.
- Runtime is static React plus same-origin Laravel `/api/v1` and Hostinger MySQL.
- Latest deployed application checkpoint: `38eccd0` (patched npm/Composer
  transitive dependencies and corrected production status), deployed to
  Hostinger on 2026-08-16. The latest runtime feature checkpoint remains
  `cae9783` (per-store online-menu theming and shared app icons).
- Local baseline is green: strict TypeScript, production build, 74 Vitest plus
  3 production-monitor tests, lint with zero errors/24 existing warnings, and
  83 passed PHPUnit tests/840 assertions with one MySQL-only skip. The latest
  executed browser baseline remains 10 passing Playwright workflows.
- Online Menu with WhatsApp Handoff is live and verified at `https://menu.palsync.net/test-store`. Trial/Pro include it, Basic excludes it, and system admin can change this per plan. The showcase tenant is on Pro; acceptance-test catalog rows are retained internally but hidden from the public menu.
- Showcase catalog is installed only in tenant `test`, store `main`; see `SHOWCASE_CATALOG.md`.
- Admin-readiness pass is deployed: subscription plans carry editable Arabic/English names, descriptions, and feature lists; tenant operations use a fixed, bilingual table with ILS recurring revenue; the platform dashboard surfaces overdue/suspended/trial exceptions; platform settings control password minimum and the default duration for future trials.
- Deployment verification: health/API routing and both SPA roots return the expected content types; authenticated admin reads confirm 3/3 bilingual plans, one intact tenant, minimum password length 6, and default trial duration 14. Local browser E2E passed with no failed tests.
- Per-store public-menu color customization and canonical app favicon/manifest inheritance are deployed. Production confirms independent settings for both test-tenant stores, a complete five-color public payload for `test-store`, shared favicon assets, healthy API/database state, and intact menu routing. The pass also repairs CI-only tenant typing and PHPUnit empty-suite configuration.
- CI database isolation runs transaction-based MySQL feature tests and the table-truncated process-concurrency checkout test in separate PHPUnit invocations. Keep that boundary: child processes require committed fixtures, while mixing them into the transaction suite leaks rows; whole-schema rollback can also corrupt later MySQL tests.
- Save-point decision: software is green for controlled one-store acceptance,
  but client data and broad onboarding remain blocked by the operational gates
  below. Latest fully green hosted checkpoint is `24ddb89` / GitHub Actions run
  `30739467844`.
- Production synthetic monitoring now checks six POS/API/menu surfaces every
  15 minutes with bounded retry and can be run locally with
  `npm run check:production-health`. The monitor is implemented and live checks
  pass. GitHub currently refuses all jobs before startup due to an account
  billing/spending-limit problem, so scheduled execution, notification
  ownership, and delivery proof remain operator gates. Runs `31935780130` and
  `31935780038` are the latest billing refusals, not test failures.
- The 2026-08-16 dependency refresh resolves all 16 reported transitive npm and
  Composer advisories. Local audits, the production Composer audit, and
  Dependabot all report zero open vulnerabilities. The Hostinger package was
  checksum-verified before extraction; all migrations remain current and the
  six live production checks pass after release.

## Next Actions

1. Rotate exposed setup credentials before client data.
2. Fix the GitHub account billing/Actions spending limit, dispatch the
   production monitor successfully, then subscribe named primary/backup owners,
   prove failure-notification delivery, and establish the log-review routine.
3. Automate encrypted off-host database/application backups and complete an
   isolated restore plus previous-release rollback drill.
4. Complete Android/iOS QR-to-WhatsApp, Arabic/English target-device, receipt
   printer, barcode scanner, label, and cash-drawer acceptance as applicable.
5. Obtain local receipt, tax, privacy, retention, and fiscal review.
6. Run the seven-day one-store pilot and reconcile every shift, tender, cash
   session, refund, expense, debt, stock movement, and report.
7. Continue routine npm, Composer, and GitHub Actions dependency review; no
   advisory is currently accepted.
8. Decide whether bilingual catalog fields become mandatory after existing client records have been audited; the editor and API fields already exist.

## Rules

- Production never falls back to mocks.
- All frontend business data stays behind `src/services/api`.
- Backend tenant/store scope comes from authenticated context.
- Financial/inventory retries remain transactional and idempotent.
- Preserve Arabic RTL, English LTR, and Western digits.
- Never commit secrets or customer data.

Read `docs/README.md`, then the document relevant to the task. Record only current state and durable decisions here; deployment history belongs in Git.
