# Release gates

A software release and permission to handle client money are separate decisions.

## Private practice release · 2026-12-29

- [PR #2](https://github.com/Bassamalsaqqa/arabi-pos/pull/2) merged as `51db763` with the same tree as [the reviewed build](https://github.com/Bassamalsaqqa/arabi-pos/actions/runs/52493199407). Frontend checks passed. SQLite passed 571 cases and skipped the 74 MySQL-only cases. MySQL passed 571 regular and 74 concurrency tests. All 764 browser tests passed.
- On the merged revision, 11 authenticated Chromium cases passed against disposable Laravel and MySQL 8.4.13 with retries disabled. Arabic and English setup, three touch sizes, desktop keyboard and shared-tablet recovery passed. Market and café drawers closed at ₪9.00 and ₪12.00 with zero variance. New real shops stayed empty. No platform invoices or invoice events appeared.
- Independent checks matched all 393 package files. The menu build matched the previous release byte for byte. An isolated interrupted migration rehearsal recovered on retry.
- Both APIs returned 503 during maintenance. The encrypted pre-release backup was verified off-host. Two isolated restores matched all 59 frozen business table hashes and verified the protected configuration and storage.
- Only the practice migration ran (57 → 58). No migrations remained pending. The default, unique index and source foreign key passed inspection. Existing tenant classifications, historical costs, drawer balances and access matched the frozen snapshot.
- Maintenance lasted 105 seconds. Both roots passed 21 checks before reopening. Afterward the POS, cashier, admin login and menu shells and their seven referenced assets matched the package. The showcase loader was never run.
- Live health passed 7/7 and static checks passed 21/21. Menu cache separation, API revalidation (304), availability and crawler metadata passed. The cashier redirected to login. Cashier, admin login and menu loaded all expected scripts.
- The live tenant list returned 200 through Sanctum and platform middleware in a transaction using a one-minute scoped token. Rollback removed the token. Password sign-in and provisioning were exercised on disposable data only.
- Both isolated post-release restores contained 69 tables. All 59 business data hashes matched and tenant classifications stayed unchanged.

## Release evidence · 2026-12-29

- [v2026.12.28.2](NEXT_SESSION.md#deployed-2026-12-29) passed [hosted CI](https://github.com/Bassamalsaqqa/arabi-pos/actions/runs/52411340140) on attempt one. Frontend passed 1,178 Vitest and 61 Node tests. SQLite passed 547 and skipped the 73 MySQL-only cases. MySQL passed 547 regular and 73 concurrency cases. [All 749 browser cases passed](UI_BILINGUAL_ACCEPTANCE.md#automated-evidence-only).
- The operator verified the encrypted 00:22:51 UTC backup off-host and restored it twice in isolation, 69 tables each time. All 59 business table hashes reconciled. The drawer and access checks matched before and after the switch.
- The 71-file update contained 68 new POS assets, POS `index.html` and the menu’s `.htaccess` and `social.php`. Both previous roots and rollback assets were verified and retained. Both API entry points, Laravel and all 57 migrations stayed unchanged. No maintenance or live transactions were needed.
- [Health](PRODUCTION_MONITORING.md) passed 7/7 before, after and at final recheck. All 21 static checks, all 12 menu assets and the menu manifest passed. In private browsing, `/pos` opened `/login`, and the admin login and menu rendered. All JavaScript requests returned 200 (POS 8/8, admin 7/7, menu 1/1). Console capture was unavailable.
- The [menu cache check](../scripts/check-menu-cache.mjs) caught shared caching on the old rules and passed on local Apache after the fix. It passed twice live, using the same URLs with the crawler first and the browser first. A conflicting slug left the path-selected store and canonical metadata intact. Both responses varied on `User-Agent` and were private. Browsers received `no-cache` and crawlers received `no-store`.
- **Conditional requests.** The menu API returned 304 on all three extra checks. The separate HTML 304 assertion failed once, then passed twice. In nine further samples, five returned 304 and four returned 200 with the identical 789-byte browser shell and matching ETag. Both kept the same private cache policy and varied on `User-Agent`. No crawler metadata appeared in browser responses. The cause of the extra transfers remains open.

## Release evidence · 2026-12-28

- The [deployed revision](NEXT_SESSION.md#deployed-2026-12-28) passed all four [CI jobs](https://github.com/Bassamalsaqqa/arabi-pos/actions/runs/52378088261), including SQLite, both MySQL groups and [749 browser cases](UI_BILINGUAL_ACCEPTANCE.md#automated-evidence-only).
- Only the [discounted cost migration](../backend/database/migrations/2026_12_28_090000_preserve_discounted_cost_basis.php) ran (56 → 57). With writes paused, all 59 tables checked matched the frozen snapshot. The eight new columns were `NULL` on existing rows. Prior costs, transfer certainty and the open shift were unchanged.
- The operator restored the encrypted off-host backups from before and after the release twice each in isolation. Each restore covered 69 tables. The post-release restores matched the frozen hashes.
- Both document roots matched their manifests. All 21 file, cache, MIME and routing checks passed, including Hostinger’s `application/x-javascript` responses. All seven [public probes](PRODUCTION_MONITORING.md) passed, as did ETag revalidation (304), the read-only basket check (`no-store`) and the crawler check. See the [menu cache follow-up](NEXT_SESSION.md#deployed-2026-12-29).
- An unauthenticated visit to `/pos` reached `/login`. Both apps rendered. All eight POS modules and the menu module returned HTTP 200. The checks submitted no live transactions.

## Software and recovery

- Verify a clean pinned revision using [local checks](NEXT_SESSION.md), including real-API Arabic and English tests, both MySQL groups and remote production builds. Use [GitHub-first verification](LOCAL_DEVELOPMENT.md#github-first-verification) for the automated gates.
- Package both sites and Laravel from the verified commit. Rehearse the [57 → 58 cutover](HOSTINGER_DEPLOYMENT.md#coordinated-cutover) and reconcile the frozen snapshot, including historical costs and transfer flags. On disposable data, check missing, zero and nonzero dispatch costs through receipt and physical return.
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
