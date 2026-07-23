# Production Release Checklist

Updated: 2026-07-23.

Status meanings: `PASS` has reproducible evidence, `READY` is implemented but
requires the target environment, and `BLOCKED` requires external access or
physical hardware. Do not accept client data until every release gate is PASS.

| Gate | Status | Evidence / next action |
|---|---|---|
| Frontend strict typecheck, unit tests, lint, remote build | PASS | Strict compile and 63 tests; lint has warnings only |
| Laravel SQLite suite | PASS | 56 tests, 513 assertions; MySQL-only case skipped |
| Complete Laravel suite on MariaDB 10.4 | PASS | 47 tests, 409 assertions, including process race |
| Real-API browser critical paths | PASS | 8 tests: checkout, controlled discounts, held-ticket reload/resume, register/PIN switch, RTL/LTR, admin, and every merchant/admin route |
| Production npm dependency audit | PASS | 0 vulnerabilities after non-breaking repair |
| Composer dependency audit | PASS | No known advisories |
| Laravel API throttles | PASS | Live Hostinger health response exposes configured throttle headers |
| Hostinger shared upload package | PASS | `npm run build:hostinger-shared` verifies package structure |
| CI release artifact | READY | Workflow builds a commit-specific package; deployment stays guarded/manual |
| Hostinger DNS, TLS, LiteSpeed/PHP, MySQL | PASS | Live PHP 8.3 health reports database `ok` |
| Same-origin public routing | PASS | Live health JSON, API JSON 404, and SPA fallback verified |
| Authenticated Hostinger merchant E2E | BLOCKED | Create dedicated test tenant; do not mutate first client data |
| Backup creation and isolated restore drill | BLOCKED | Requires staging MySQL and off-host storage |
| Application rollback drill | BLOCKED | Requires previous package plus staging database restore |
| External monitoring and alert delivery | BLOCKED | Configure uptime/alert provider |
| Arabic/English tablet and mobile accessibility QA | BLOCKED | Requires target devices/browsers |
| Keyboard-wedge scanner validation | BLOCKED | Requires selected scanner models |
| 80mm receipt printer validation | BLOCKED | Requires selected printers/drivers |
| Controlled one-store pilot | BLOCKED | Starts only after all release gates pass |
| Seven consecutive reconciled pilot days | BLOCKED | Required before broader onboarding |

## Known Residual Risks

- Initial production secrets were exposed during setup and must be rotated
  before client onboarding. Plaintext values are intentionally absent from Git.

- The main frontend entry chunk is approximately 518 kB minified. Route chunks
  are split, but shared UI/vendor code still triggers Vite's 500 kB warning.
- ESLint reports 24 Fast Refresh export-structure warnings and no errors. These
  affect development hot reload, not production execution.
- Google-hosted fonts have system-font fallbacks but require internet access for
  exact typography. Self-host fonts before deployments that require full LAN or
  upstream-internet independence.
- Browser printing depends on OS/browser printer configuration. Raw ESC/POS and
  unattended printing are not implemented.
- Offline sales are intentionally blocked. There is no offline transaction
  queue because replaying financial writes would add reconciliation risk.
- Shared hosting cannot provide atomic symlink deployments, persistent workers,
  or Nginx controls. Use synchronous queues, a maintenance window, Laravel
  throttles, and external monitoring for the MVP.
- Laravel 13/PHP 8.3 framework validation is planned before broad launch. The
  current backend is Laravel 12 and is tested on PHP 8.2; production host assets
  require PHP 8.3 to prepare for that upgrade.
