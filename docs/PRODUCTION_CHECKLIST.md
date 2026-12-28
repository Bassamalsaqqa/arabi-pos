# Release gates

A software release and permission to handle client money are separate decisions.

## Release evidence · 2026-12-28

- [Deployed revision](NEXT_SESSION.md#deployed-2026-12-28) passed 447 Vitest, 35 Node and 16 kit tests. The unchanged backend on MySQL and MariaDB passed 507 PHP tests and 70 concurrency tests. All 178 API paths recorded a successful response. See [browser coverage by revision](UI_BILINGUAL_ACCEPTANCE.md#automated-evidence-only).
- The POS-only update passed seven public probes over IPv4 and 21 route and asset checks. The preceding API release applied 25 migrations (31 → 56). Isolated restores passed before and after cutover. The final off-host restore matched the frozen pre-migration snapshot across all 45 tables checked.

## Software and recovery

- Verify a clean pinned revision using [local checks](NEXT_SESSION.md), including real-API Arabic and English tests, both MySQL groups and remote production builds. Hosted Actions remain manual.
- Package [both sites and Laravel](HOSTINGER_DEPLOYMENT.md) from the verified commit. Compare the revision, pending migration names, branch access, open sessions, receipt sequences, stock, account balances and cash totals against the pre-update snapshot.
- Test a fresh [encrypted off-host backup](DISASTER_RECOVERY.md), isolated restore and previous-release rollback. Keep the pre-cutover archive separately.
- Verify [seven public checks](PRODUCTION_MONITORING.md), assets, menu basket revalidation and crawler metadata. Use an authorized disposable branch for financial smoke tests. Never charge or refund a real card during verification.

## Before client data

| Requirement | Status |
| --- | --- |
| Rotate setup credentials and confirm branch, roles, prices, opening balances and subscription terms | Owner verification pending |
| Independent backup schedule and retention, external monitor and proved alerts to named primary and backup operators | Pending |
| [Arabic and English operator tasks](UI_BILINGUAL_ACCEPTANCE.md), real phone, Windows till, scanner, 58/80 mm printer and any optional hardware | Physical verification pending |
| Merchant and local advisers sign off receipt format, tax, privacy, retention and accepted payment methods | Pending |

Run [one supervised store](PILOT_RUNBOOK.md) only after these checks. Require seven consecutive reconciled operating days with a fallback till before wider onboarding.
