# Production Readiness

Last reviewed: 2026-07-20.

## Decision

Arabi POS will be delivered as one product at `https://pos.palsync.net`.

- `/` serves the Vite/React application.
- `/api/v1/*` serves the Laravel JSON API.
- MySQL is the durable source of truth.
- Mock mode remains available for local demos only.
- Production must never use browser mock data as business persistence.
- Supabase is not part of the architecture.
- Backend scaffold: Laravel 12 on PHP 8.2 locally. Upgrade the Hostinger VPS
  and application to PHP 8.3 + Laravel 13 before broad production launch.

The recommended Hostinger target is a VPS. Static hosting is sufficient for
the demo frontend but is not sufficient for a multi-client POS because it
cannot enforce identity, tenant isolation, authorization, receipt sequencing,
or atomic financial transactions.

## Current Readiness

| Area | Assessment |
| --- | --- |
| Product demo | Strong |
| Frontend architecture | Good foundation |
| RTL/LTR and Western digits | Implemented |
| POS workflow surface | Broad mock coverage |
| Durable persistence | Not implemented |
| Authentication and authorization | Demo only |
| Tenant isolation | Mock-level and incomplete for writes |
| Transaction integrity | Not implemented |
| Operations and observability | Not implemented |
| Real-client production readiness | Not ready |

## Release Blockers

1. Real password authentication and revocable sessions.
2. Server-enforced tenant/store scope and RBAC on every endpoint.
3. Transactional order, payment, stock, debt, refund, void, and cash-session writes.
4. Durable MySQL persistence, migrations, backups, and restore drills.
5. Per-store receipt sequencing and idempotent checkout requests.
6. Production error handling, monitoring, audit logs, and deployment rollback.
7. End-to-end tests against the real API in Arabic and English.
8. A documented offline policy. MVP will block writes while offline rather
   than silently queueing financial transactions.

## MVP Decisions

- Currency: ILS is the operational MVP currency. The frontend may retain
  display configuration for other currencies, but the backend will not perform
  conversion.
- Tax: no tax calculation in MVP. Prices are tax-inclusive or tax-neutral.
- Card: card is a bookkeeping payment method in MVP, not a payment gateway.
- Cash sessions: one open session per cashier and store. Every completed POS
  order requires an explicit open `cashSessionId`.
- Receipt numbers: unique, sequential per store, allocated transactionally.
- Orders: completed orders are immutable. Refunds are separate linked orders;
  voiding requires permission, reason, actor, timestamp, and audit entry.
- Catalog deletion: archive/soft-delete only when historical references exist.
- Offline: product browsing may remain visible, but production writes are
  disabled when the API is unreachable until an offline transaction design is
  explicitly implemented.
- Admin/SaaS billing: manual administration only for MVP. No payment gateway.

## Quality Gates

A production release cannot proceed until all gates pass:

- Frontend build, lint, unit tests, and E2E tests pass in CI.
- Laravel unit/feature tests pass against an isolated MySQL test database.
- Cross-store access tests return `403` or `404` for every resource family.
- Duplicate checkout idempotency tests produce exactly one order.
- Cash reconciliation and refund tests match known fixtures to the cent.
- Database backup restoration is tested on staging.
- HTTPS, secure cookies/tokens, rate limits, security headers, logs, and uptime
  alerts are verified on staging.
- A pilot store reconciles every shift successfully before wider onboarding.

## Known Frontend Risks To Remove During Wiring

- Mock passwords and localStorage admin sessions are not security controls.
- Ability strings are informational and routes are not permission-gated.
- Some mock mutations find records by id without store scope.
- Held carts/favorites use global browser keys and must be namespaced by store/user.
- Several mock APIs still hard-remove categories, modifiers, or expenses.
- Cash-session seed fallbacks infer orders by time instead of explicit linkage.
- Estimated profit uses current product cost instead of a sale-time cost snapshot.
- TypeScript strict mode is disabled.
- There is no application error boundary, production telemetry, PWA strategy,
  or route-level bundle splitting in the current baseline.
