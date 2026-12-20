# Next Session

## Local owner review · 20 December 2026

Isolated branch `review/first-shop` starts at `ca5dc4c`. Keep this candidate local until owner review.
The first pass covers exact amounts, cumulative refund quotes, bilingual receipt snapshots, scoped checkout recovery, held tickets, register access and the responsive till.
Three local migrations link drawer documents, backfill attributable cash entries and snapshot collection receipts. Openings require an idempotency key. Existing debt payments without tender evidence stay unclassified. The mixed-day API test balances at ₪135.00 and verifies the next shift at zero.
The drawer, supplier bills, expenses and customer accounts now share scoped retry handling. Collection copies use the saved receipt and reversals retain their source.
Owner reports share the store day and signed entries with receipt search and the accountant CSV. Check frozen receipt details, separate matching amounts for split payments and prior-day voids. New posting snapshots require migrations before deploying the UI.
Switching branch replaces the access token and clears the old branch’s data. Test inactive staff, lost access and expired approval before opening another till.
A payment survives a closed tab. Resolving a pending checkout clears the original ticket across tabs. Confirm that a lost register response refreshes the device before accepting money.
Resume reserves the held ticket on one register. A supervisor can release a lost device after verifying no payment was taken.
The print audit records a request. The browser cannot confirm paper delivery. Check the 58 mm and 80 mm templates on the shop printers.
Catalog creation, copies, corrections and bulk edits require request keys. Adjust stock through a movement. CSV opening quantities are for new tracked items only.
Use `npm run test:e2e` with the private SQLite fixture, then the release checklist. Hardware, fiscal documents, offline sales and provider activation remain outside this local review.

## Last documented production state · 16 August 2026

- Source checkpoint `9ed1947` is deployed to Hostinger shared hosting. The
  backend `REVISION` marker matches this checkpoint.
- Local commit `0631235` is not deployed yet. It removes MariaDB 11.8's
  client-only sandbox preamble from encrypted backup SQL so supported older
  MariaDB restore clients can consume the dump. Recovery tests and full npm
  tests/lint pass. Deploy the private recovery script plus revision marker,
  generate a fresh archive, and resume the real restore drill documented in
  `DISASTER_RECOVERY.md`.
- React is served at `https://pos.palsync.net`, the public menu at
  `https://menu.palsync.net`, Laravel at same-origin `/api/v1`, and MySQL is the
  durable store. Production has no persistent Node/PHP process and never falls
  back to mocks.
- The private backend remains correctly located at
  `~/domains/palsync.net/arabi-pos/backend`, outside every public web root.
- The release is backed up at
  `~/backups/arabi-pos-20260816T084423Z`. Known obsolete POS `api`/`old`
  directories, menu fallback PHP files, and old hashed asset generations were
  archived there. Public POS size fell from 40 MB to 6.2 MB; menu from 588 KB
  to 384 KB. Formatter-only backend sync backup is
  `~/backups/arabi-pos-format-20260816T084659Z`.
- Production uses ES2020-compatible bundles, runtime fallbacks for modern ID
  and clone APIs, route/vendor splitting, immutable hashed assets, no-cache
  application shells, and zero npm/Composer advisories.
- Compatible dependency maintenance is current through 2026-08-16: Laravel
  12.66, Sanctum 4.3.3, Playwright 1.62, React Query 5.101, TypeScript 5.9,
  current Radix minors and Browserslist data. Major framework migrations remain
  deferred until separately planned and acceptance-tested.
- POS and menu font rendering now uses operating-system Arabic/Latin stacks.
  There is no runtime font-CDN dependency, CSP no longer permits Google Fonts,
  and the Hostinger package rejects external font references in HTML, CSS, or
  server-header templates.
- POS and menu now enforce a restrictive Content Security Policy, HSTS,
  framing/plugin denial and `nosniff`. Package guards reject unsafe script
  policy and the six-surface monitor validates the headers. The public-menu
  frontend and monitor share a versioned read cache key to avoid stale CDN
  representations after policy/contract changes.
- Main-app Open Graph/Twitter metadata and a 1200x630 preview are deployed.
  Menu social crawlers receive escaped per-store title, description, canonical
  URL, locale and image metadata while normal traffic remains a static SPA.
- Store themes use an accessible olive/coral/charcoal default, bounded HSL
  persistence, automatic readable text correction, presets, manual/native
  color controls, full sidebar controls and a live contrast preview.
- Store settings now include a validated business timezone. Daily/range reports,
  `today` order/expense views, cash exceptions, and overdue dates use store-local
  boundaries while database timestamps and the Laravel process remain UTC.
- Users & Roles now reads fixed owner/manager/cashier capability templates from
  Laravel's enforced definitions. Register name, code, and active status are
  editable; Store Settings links to this canonical workflow instead of showing
  a non-functional role toggle.
- GitHub Actions automatic triggers are intentionally paused while billing is
  unavailable. Manual workflows remain available; local release gates are the
  current authority.

## Verification Evidence

- TypeScript: pass for POS and menu.
- ESLint: pass with zero errors and zero warnings. Stable provider APIs are
  explicitly allowlisted and generated shadcn primitives have a scoped override;
  feature/application components remain protected by the Fast Refresh rule.
- Frontend: 80 Vitest tests plus 8 recovery/production-monitor tests passed.
- Laravel SQLite: 86 tests and 878 assertions passed; the one MySQL-only
  process-concurrency case was intentionally skipped. A fresh MariaDB 10.4
  compatibility run passed all 86 tests/878 assertions, then the isolated
  process-concurrency checkout passed 1 test/5 assertions. The last hosted
  MySQL 8.4 run also remains green.
- Playwright: all 11 real-API merchant/admin, access-management,
  theme/timezone, RTL/LTR and responsive workflows passed.
- Hostinger package: pass, including social metadata/assets and secret/vendor
  exclusion guards. The package now records its exact Git `REVISION` and ships
  private recovery tools.
- Encrypted backup tooling: tested local creation/decryption, outer/inner
  checksums, source-revision metadata, lock/retention behavior and fail-closed
  off-site configuration. Guarded restore tests prove empty-target import,
  production-target refusal, `.env` quarantine and revision evidence.
  Production destination, schedule and real-archive restore evidence remain
  operator gates; see `DISASTER_RECOVERY.md`.
- A real production archive was transferred off Hostinger and passed outer and
  inner integrity/decryption checks. Its first MariaDB 10.4 import discovered
  the MariaDB 11.8 sandbox-preamble incompatibility before importing tables;
  `0631235` fixes and regression-tests that producer behavior. The final fresh-
  archive restore remains pending because deployment/local cleanup commands
  were refused after the execution approval service exhausted its quota.
- Hostinger recovery tools are installed privately at
  `~/domains/palsync.net/arabi-pos/recovery-tools` with scripts mode 700 and
  example configuration mode 600. Backup, verification and guarded restore
  scripts pass Hostinger shell syntax checks; MariaDB client 11.8.8 is present.
  No production key, destination, archive or schedule was created automatically.
- Live: the `9ed1947` release passed 6/6 API/database/POS/menu checks with CSP,
  HSTS and `nosniff` enforced. POS executed under the deployed CSP without
  console/page or failed-resource errors after removing the external font
  dependency. Hostinger CDN blocks automated Chromium on the menu
  subdomain with HTTP 403; HTTP shell/API checks pass and prior manual menu
  acceptance remains the browser evidence. Current static rollback backups:
  `~/backups/pos-font-20260816T105600Z.tar.gz` and
  `~/backups/menu-font-20260816T105600Z.tar.gz`. The dependency/backend rollback
  backup is `~/backups/arabi-pos-deps-20260816T104746Z`.
- A controlled production transaction was completed on the isolated Acceptance
  Branch: cash receipt `R-000001`, 1 ILS total, stock 10 to 9, expected and
  counted cash 101 ILS, zero variance, and a closed session. Independent
  re-authentication found exactly one matching completed receipt and no open
  session; the six-surface monitor remained 6/6. This proves the deployed
  login/register/session/checkout/inventory/report/close path, but does not
  replace the seven-day pilot or target-hardware acceptance.
- Static sweep: no Arabic-Indic/Persian digit literals; direct Intl calls force
  Latin digits; mock data imports remain inside API services and tests.

## Remaining Release Gates

1. Rotate every credential exposed during setup before accepting client data.
2. Configure independent scheduled uptime checks, prove alert delivery, and
   assign primary/backup owners.
3. Automate encrypted off-host backups and complete isolated restore plus code
   rollback drills.
4. Certify target tablet, scanner, 58/80 mm receipt printer, labels and cash
   drawer in Arabic and English as applicable.
5. Obtain local tax, receipt, privacy, retention and fiscal review.
6. Complete `PILOT_RUNBOOK.md`: run the controlled one-store seven-day pilot
   and reconcile every shift, tender, refund, expense, debt and stock movement.

Use `PRODUCTION_READINESS.md` for the release decision,
`PRODUCTION_CHECKLIST.md` for gates, and `HOSTINGER_QUICK_UPDATE.md` for the
checksum/staged update procedure. Never record credentials or customer data in
documentation.
