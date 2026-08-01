# Roadmap

Completed MVP capabilities are summarized in `PRODUCTION_READINESS.md`. This file contains only unfinished work, ordered by release impact.

## Pilot Gates

1. Rotate all exposed setup credentials before accepting client data.
2. Configure external uptime/TLS/API-health alerts and an owned log-review routine.
3. Automate encrypted off-host backups; run isolated restore and rollback drills.
4. Certify the intended tablet/browser, receipt printer, scanner, labels, and cash drawer in Arabic and English.
5. Confirm local receipt, tax, privacy, retention, and fiscal requirements with qualified advisers.
6. Operate one store for seven consecutive days with every shift reconciled and no unresolved money, stock, tenant, or receipt defects.

## Product Follow-Up

Build only from observed pilot demand:

1. Deliver the approved online-menu slice in `ONLINE_MENU_SPEC.md` without creating financial orders.
2. Expose bilingual catalog names/descriptions in owner edit dialogs.
3. For food-service pilots, design ingredient recipes, waste, and kitchen workflow as one transactional phase.
4. For retail pilots, evaluate variants/units, weighted sales, batches, and expiry.
5. Consider direct printer/card/scale integrations only after selecting supported hardware and providers.

## Engineering Follow-Up

- Upgrade React Router when a stable release fixes the accepted RSC-only advisory in `DEPENDENCY_SECURITY.md`.
- Reduce the main JavaScript chunk and remove existing Fast Refresh lint warnings when touching their owning modules.
- Keep Laravel, Composer, npm, browsers data, and CI images on supported patched versions.

Do not expand scope ahead of pilot evidence. New financial or inventory features require API contracts, transactional/idempotent backend behavior, tests, documentation, and deployment evidence.

Online Menu with WhatsApp Handoff is implemented as an optional plan capability. Future commercial extensions may add custom domains, analytics, or confirmed online ordering only as separate capabilities; do not blur WhatsApp requests into confirmed POS orders.
## Admin Readiness (Completed 2026-08-01)

- Plan commercial content is editable in Arabic and English, including descriptions and feature bullets.
- Tenant operations table exposes identity, owner contact, usage, plan, status, ILS recurring revenue, creation date, and account action.
- Platform overview prioritizes subscriptions, overdue invoice value, and trials requiring attention.
- Platform settings control minimum password length and default trial duration for future subscriptions.
