# Production Monitoring

Updated: 2026-08-16.

## Automated Checks

GitHub workflow `.github/workflows/production-health.yml` is configured to run
every 15 minutes and on demand. It executes `npm run check:production-health`
with a 15-second request timeout and one bounded retry. Checks run in parallel
and fail closed.

Current operational status: **blocked**. GitHub is refusing repository jobs
before startup because the account has a billing or Actions spending-limit
problem. The script itself passes against production. Restore Actions billing,
manually dispatch this workflow, and prove alert delivery before treating the
schedule as active monitoring.

The monitor validates:

1. POS API and MySQL health contract at `/api/v1/health`.
2. POS root React application shell.
3. POS `/products` deep-link fallback.
4. JSON `not_found` behavior for unknown `/api/*` routes.
5. Published menu React application shell.
6. Published menu API slug, store identity, and non-empty visible catalog.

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

GitHub workflow failure is the initial alert channel. Before accepting client
data, the operator must:

1. Subscribe the named on-call owner to Actions failure notifications.
2. Resolve the GitHub account billing/spending-limit block and confirm a normal
   manual `Production Health` run starts and passes.
3. Trigger `Production Health` manually with an intentionally invalid URL on a
   temporary branch or fork and confirm delivery.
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

- GitHub scheduled workflows can be delayed and may be disabled after prolonged
  repository inactivity. Check the workflow monthly and after repository
  ownership or billing changes.
- This is availability and contract monitoring, not full observability. It does
  not replace Hostinger resource alerts, centralized logs, backup checks, or
  business reconciliation.
- A green anonymous monitor does not prove authenticated checkout or hardware;
  those remain covered by CI, acceptance tests, and the pilot checklist.
