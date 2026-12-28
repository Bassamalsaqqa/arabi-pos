# Release gates

A software release and permission to handle client money are separate decisions.

## Release evidence · 2026-12-28

- The [deployed revision](NEXT_SESSION.md#deployed-2026-12-28) passed all four [CI jobs](https://github.com/Bassamalsaqqa/arabi-pos/actions/runs/52378088261), including SQLite, both MySQL groups and [749 browser cases](UI_BILINGUAL_ACCEPTANCE.md#automated-evidence-only).
- Only the [discounted cost migration](../backend/database/migrations/2026_12_28_090000_preserve_discounted_cost_basis.php) ran (56 → 57). With writes paused, all 59 tables checked matched the frozen snapshot. The eight new columns were `NULL` on existing rows. Prior costs, transfer certainty and the open shift were unchanged.
- The operator restored the encrypted off-host backups from before and after the release twice each in isolation. Each restore covered 69 tables. The post-release restores matched the frozen hashes.
- Both document roots matched their manifests. All 21 file, cache, MIME and routing checks passed, including Hostinger’s `application/x-javascript` responses. All seven [public probes](PRODUCTION_MONITORING.md) passed, as did ETag revalidation (304), the read-only basket check (`no-store`) and the crawler check. See the [menu cache follow-up](NEXT_SESSION.md#deployed-2026-12-28).
- An unauthenticated visit to `/pos` reached `/login`. Both apps rendered. All eight POS modules and the menu module returned HTTP 200. The checks submitted no live transactions.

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
