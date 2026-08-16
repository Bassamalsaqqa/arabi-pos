# Production Release Gates

Updated: 2026-08-16.

`PASS` has reproducible evidence. `READY` requires the target environment.
`BLOCKED` requires external access, hardware, or an operating pilot.

## Software

| Gate | Status | Evidence / next action |
|---|---|---|
| Frontend typecheck, tests, lint and build | PASS | 80 Vitest + 8 recovery/monitor tests; zero lint errors/warnings; production/Hostinger builds passed |
| Laravel SQLite and MySQL tests | PASS | SQLite 86/878; MariaDB 10.4 ordinary suite 86/878 plus isolated concurrency 1/5; last hosted MySQL 8.4 suites passed |
| Real-API critical browser paths | PASS | Eleven merchant/admin, access-management, theme and responsive workflows |
| Tenant scope and financial integrity | PASS | Feature tests cover scope, locks, snapshots and idempotency |
| Arabic RTL, English LTR and Western digits | PASS | Provider, formatters, unit and browser geometry coverage |
| Theme/sidebar settings contract | PASS | Live on Hostinger; global variables, manual/native controls and persistence coverage |
| Store business timezone | PASS | Validated setting; reports and `today` queries use store-local day bounds with UTC persistence |
| Users, roles and registers | PASS | Laravel-authoritative fixed role templates, owner-only capability endpoint, register lifecycle and browser coverage |
| Hostinger build and same-origin routing | PASS | Live health JSON, API JSON 404 and SPA fallback |
| GitHub Actions | PAUSED | Automatic triggers are disabled while billing is unavailable; workflows remain manually dispatchable |
| Social metadata and crawler rendering | PASS | Main OG/Twitter metadata and per-store menu crawler wrapper are package-validated |
| Browser compatibility and bundle budget | PASS | ES2020 target, runtime fallbacks and production code splitting verified |
| Browser security policy | PASS | Package rejects weakened scripts; live 6/6 monitor enforces CSP, HSTS, framing/plugin denial and nosniff; POS browser execution is clean |

## Operations

| Gate | Status | Owner action |
|---|---|---|
| Rotate setup credentials and secrets | BLOCKED | Complete before accepting client data |
| Scheduled uptime/TLS/API monitoring | BLOCKED | Six checks pass locally/live; configure an independent external monitor before client data |
| Alert delivery and escalation owner | BLOCKED | Subscribe named primary/backup owners and prove failure notification delivery |
| Encrypted off-host backups | READY | Tested encryption/checksum/off-site tooling exists; configure independent destination and observe a successful scheduled run |
| Isolated restore drill | BLOCKED | Real archive integrity passed and exposed a MariaDB 11.8-to-10.4 sandbox-preamble issue before table import; fix `0631235` is tested but awaits deployment, fresh archive, guarded restore and smoke checks |
| Previous-release rollback drill | BLOCKED | Practice during a maintenance window |
| Production acceptance transaction | PASS | Isolated Acceptance Branch: cash receipt `R-000001`, 1 ILS sale, stock 10 to 9, expected/closing cash 101 ILS, zero variance, session closed; post-check found no open session and live monitor passed 6/6 (2026-08-16) |

## Physical And Business Acceptance

| Gate | Status | Owner action |
|---|---|---|
| Arabic/English target-device QA | BLOCKED | Complete `UI_BILINGUAL_ACCEPTANCE.md` |
| Keyboard-wedge scanner | BLOCKED | Certify selected model and barcode set |
| Receipt printer and margins | BLOCKED | Certify selected 58/80 mm printer and driver |
| Label printer and cash drawer | BLOCKED | Certify only if included in client package |
| Local tax/receipt review | BLOCKED | Accountant/legal sign-off |
| Controlled one-store pilot | BLOCKED | Start after all preceding gates pass |
| Seven reconciled operating days | BLOCKED | Complete `PILOT_RUNBOOK.md` before general onboarding |

## Release Decision

- Demo and internal acceptance: approved.
- Controlled pilot: approved after security, monitoring, restore, hardware and
  legal gates pass.
- General client rollout: not approved until the seven-day pilot passes.
