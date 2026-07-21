# Production Release Checklist

Updated: 2026-07-21.

Status meanings: `PASS` has reproducible evidence, `READY` is implemented but
requires the target environment, and `BLOCKED` requires external access or
physical hardware. Do not accept client data until every release gate is PASS.

| Gate | Status | Evidence / next action |
|---|---|---|
| Frontend typecheck, unit tests, lint, remote build | PASS | Local checks; lint has warnings only |
| Laravel SQLite suite | PASS | 44 tests, 389 assertions; MySQL-only case skipped |
| Concurrent checkout on MariaDB | PASS | Two-process idempotency test recorded in handoff |
| Real-API browser critical paths | PASS | 3 Playwright tests against isolated Laravel DB |
| Production npm dependency audit | PASS | 0 vulnerabilities after non-breaking repair |
| Hostinger release scripts and process configs | READY | Install using deployment runbook |
| CI staging deployment | READY | Configure protected GitHub environment secrets |
| Hostinger DNS, TLS, Nginx, PHP-FPM, MySQL | BLOCKED | Requires VPS and DNS access |
| Same-origin staging E2E | BLOCKED | Run after staging deployment |
| Backup creation and isolated restore drill | BLOCKED | Requires staging MySQL and off-host storage |
| Application rollback drill | BLOCKED | Requires at least two staging releases |
| External monitoring and alert delivery | BLOCKED | Configure uptime/alert provider |
| Arabic/English tablet and mobile accessibility QA | BLOCKED | Requires target devices/browsers |
| Keyboard-wedge scanner validation | BLOCKED | Requires selected scanner models |
| 80mm receipt printer validation | BLOCKED | Requires selected printers/drivers |
| Controlled one-store pilot | BLOCKED | Starts only after all staging gates pass |
| Seven consecutive reconciled pilot days | BLOCKED | Required before broader onboarding |

## Known Residual Risks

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
- Laravel 13/PHP 8.3 framework validation is planned before broad launch. The
  current backend is Laravel 12 and is tested on PHP 8.2; production host assets
  require PHP 8.3 to prepare for that upgrade.
