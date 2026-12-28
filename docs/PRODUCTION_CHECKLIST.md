# Release gates

A software release and permission to handle client money are separate decisions.

## Release evidence · 2026-12-28

- [Deployed revision](NEXT_SESSION.md#deployed-2026-12-28) passed 447 Vitest, 35 Node and 16 kit tests. The unchanged backend on MySQL and MariaDB passed 507 PHP tests and 70 concurrency tests. All 178 API paths recorded a successful response. See [browser coverage by revision](UI_BILINGUAL_ACCEPTANCE.md#automated-evidence-only).
- The POS-only update passed seven public probes over IPv4 and 21 route and asset checks.
- The preceding API release (`9ed1947` → `14c579d`) applied 25 migrations (31 → 56), from `2026_12_20_100000_preserve_receipt_and_return_sources` through `2026_12_26_061000_preserve_transfer_cost_certainty`. Isolated restores passed before and after cutover. The final off-host restore matched the frozen pre-migration snapshot across all 45 tables checked.

## Software and recovery

- Verify a clean pinned revision using [local checks](NEXT_SESSION.md), including real-API Arabic and English tests, both MySQL groups and remote production builds. Use [GitHub-first verification](LOCAL_DEVELOPMENT.md#github-first-verification) for the automated gates.
- Package both sites and Laravel from the verified commit. Rehearse the [56 → 57 cutover](HOSTINGER_DEPLOYMENT.md#coordinated-cutover) and reconcile the frozen snapshot, including historical costs and transfer flags. On disposable data, check missing, zero and nonzero dispatch costs through receipt and physical return.
- Test a fresh [encrypted off-host backup](DISASTER_RECOVERY.md) and isolated restore. Keep the pre-cutover archive separately. Rehearse [rollback](HOSTINGER_DEPLOYMENT.md#recovery) only with a compatible API and till that preserve exact costs, rejection records and the unique index. Verify a delayed original cannot post and an ordinary 422 cannot release a pending retry. If incompatible, keep writes paused and rehearse forward repair.
- Check [admin sessions](../backend/tests/Feature/PlatformAdminApiTest.php) on disposable data. Require `data.admin.canManageBilling=true` at `POST /api/v1/admin/auth/login` and `data.canManageBilling=true` on refresh via `GET /api/v1/admin/auth/me`. With an existing `admin.tenants.manage`-only session, require `false` on refresh, read-only plans and 403 for retirement impact and plan updates.
- Verify [seven public checks](PRODUCTION_MONITORING.md), assets, menu basket revalidation and crawler metadata. Use an authorized disposable branch for financial smoke tests. Never charge or refund a real card during verification.

## Before client data

| Requirement | Status |
| --- | --- |
| Rotate setup credentials and confirm branch, roles, prices, opening balances and subscription terms | Owner verification pending |
| Independent backup schedule and retention, external monitor and proved alerts to named primary and backup operators | Pending |
| [Arabic and English operator tasks](UI_BILINGUAL_ACCEPTANCE.md), real phone, Windows till, scanner, 58/80 mm printer and any optional hardware | Physical verification pending |
| Merchant and local advisers sign off receipt format, tax, privacy, retention and accepted payment methods | Pending |

Run [one supervised store](PILOT_RUNBOOK.md) only after these checks. Require seven consecutive reconciled operating days with a fallback till before wider onboarding.
