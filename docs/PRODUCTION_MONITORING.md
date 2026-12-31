# Production monitoring

`npm run check:production-health` runs seven anonymous GET checks in parallel.
Each request has a 15-second timeout and one retry after two seconds. Each
response must match its status, content type, CSP, HSTS and `nosniff` checks.

1. POS `/api/v1/health` returns API and database status `ok` and version 1.
2. POS `/` serves the React shell.
3. POS `/products` serves the shell on a direct visit.
4. POS `/api/monitoring-not-found` returns JSON 404 with code `not_found`.
5. Menu `/{slug}` serves the React shell.
6. **Published menu API contract** checks the legacy cache key
   `/api/v1/public/menu/{slug}?contract=2026-08` for the expected slug,
   store name and a nonempty categories array.
7. **Browser menu API contract** checks `/api/v1/public/menu/{slug}` without
   a query. It also requires currency, a primary theme color, a nonempty
   service mode list, the expected simulation flag, boolean `availability.isOpen`
   and a products array per category with at least one visible priced item overall.

Both menu APIs must return JSON 200 independently. Closed hours are valid. Use a populated smoke fixture even though
the merchant can publish an empty catalog. The checks never submit a basket or contact WhatsApp.
Set `POS_BASE_URL`, `MENU_BASE_URL` and `MENU_SMOKE_SLUG` for the target.
Use a stable, published, non-client fixture on an eligible plan. A disabled
or suspended fixture returns 404 and fails. For POS-only deployments,
monitor checks 1–4 separately and record menu coverage as unavailable.

## Operations

The GitHub workflow is manual. Continuous monitoring remains **blocked**
until an external schedule and tested alerts reach primary and backup owners.
Keep escalation contacts private. Review failures immediately and Laravel
logs daily during the pilot.

Confirm failures from another network. Check Hostinger status, DNS/TLS,
disk and PHP logs. If database health fails, stop financial writes and put
Laravel in maintenance mode. Follow [rollback](HOSTINGER_DEPLOYMENT.md#recovery)
for release regressions or [isolated restore](DISASTER_RECOVERY.md) for
data loss. Preserve evidence and avoid blind schema reversals. Before
reopening, rerun checks and verify an acceptance transaction.

Anonymous probes cannot verify browser rendering, checkout, hardware,
backup recovery or reconciliation.

For the [designated showcase](ONLINE_MENU_SPEC.md#public-training-display) also
set `MENU_SMOKE_MODE=showcase` as in the manual workflow. Before activation only,
select `legacy` for the previous release which lacks the flag and requires a number.
The monitor remains GET-only. Test POST revalidation separately on disposable
fixtures at cutover. Require both warnings,
a null destination and no phone. All other targets default to merchant mode and
require a WhatsApp number. A mismatch fails the check. Activate only with the
coordinated API and menu update. Keep the independent schedule, delivery tests
and escalation record in the [release gates](PRODUCTION_CHECKLIST.md#evidence-still-required-before-a-pilot).
