# Production Monitoring

Updated: 2026-08-16.

## Automated Checks

GitHub workflow `.github/workflows/production-health.yml` is available on
manual dispatch only while Actions billing is unavailable. It executes `npm run check:production-health`
with a 15-second request timeout and one bounded retry. Checks run in parallel
and fail closed.

Current operational status: **blocked** until an independent scheduled monitor
and alert owner are configured. The script itself passes against production.
Do not treat a manual GitHub run or an operator laptop as continuous monitoring.

The monitor validates:

1. POS API and MySQL health contract at `/api/v1/health`.
2. POS root React application shell.
3. POS `/products` deep-link fallback.
4. JSON `not_found` behavior for unknown `/api/*` routes.
5. Published menu React application shell.
6. Published menu API slug, store identity, and non-empty visible catalog.

Every response must also retain the reviewed Content Security Policy, HSTS,
`nosniff`, self-only scripts, disabled plugins, and framing protection. A
missing or weakened browser boundary fails the monitor after one bounded retry.
The public-menu request uses the same contract-version cache key as the menu
frontend so the monitor validates the representation clients actually consume.

HTTPS certificate validity, DNS, redirects, HTTP status, content type, and the
minimum response contract are exercised by the same requests. The workflow has
read-only repository permissions and contains no production credentials.

Run the identical monitor locally:

```bash
npm run check:production-health
```

Override `POS_BASE_URL`, `MENU_BASE_URL`, or `MENU_SMOKE_SLUG` only for an
intentional environment. The menu slug must remain a published, stable,
non-client acceptance fixture with at least one visible category.

## Alert Ownership

Before accepting client data, the operator must:

1. Configure an external HTTPS monitor to run the six checks or equivalent.
2. Subscribe named primary and backup owners to failure notifications.
3. Prove delivery with an intentionally failing test monitor.
4. Record the primary owner, backup owner, and escalation contact outside the
   public repository.
5. Review failed runs immediately and Laravel `storage/logs` at least daily
   during the pilot.

Do not commit personal phone numbers, email addresses, tokens, or Hostinger
credentials to encode ownership.

## Incident Runbook

1. Confirm the failure from another network and open the failed workflow step.
2. Check Hostinger service status, DNS/TLS, disk quota, and PHP error logs.
3. Run `/api/v1/health`; if database health fails, stop financial writes and
   place Laravel in maintenance mode.
4. For a release regression, follow `HOSTINGER_QUICK_UPDATE.md` and restore the
   previous known-good code package. Never reverse schema blindly.
5. For database loss or corruption, preserve evidence and follow the isolated
   restore procedure in `HOSTINGER_DEPLOYMENT.md`.
6. After recovery, rerun the workflow and one acceptance transaction before
   reopening the store.

## Limits

- GitHub Actions is not currently an automatic monitoring or CI dependency.
- This is availability and contract monitoring, not full observability. It does
  not replace Hostinger resource alerts, centralized logs, backup checks, or
  business reconciliation.
- A green anonymous monitor does not prove authenticated checkout, browser CSP
  rendering, or hardware;
  those remain covered by CI, acceptance tests, and the pilot checklist.
