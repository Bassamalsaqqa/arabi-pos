# Roadmap

Completed MVP capabilities are summarized in `PRODUCTION_READINESS.md`. This file contains only unfinished work, ordered by release impact.

## Pilot Gates

1. Rotate all exposed setup credentials before accepting client data.
2. Configure an external uptime monitor for the six production health surfaces,
   prove failure notification, assign primary/backup owners, and establish the
   log-review routine. Restore hosted CI later if its cost is justified.
3. Configure the implemented encrypted backup tooling with an independent
   destination, observe scheduled/alerted execution, then run isolated restore
   and rollback drills.
4. Certify the intended tablet/browser, receipt printer, scanner, labels, and cash drawer in Arabic and English.
5. Confirm local receipt, tax, privacy, retention, and fiscal requirements with qualified advisers.
6. Complete `PILOT_RUNBOOK.md`: operate one store for seven consecutive days
   with every shift reconciled and no unresolved money, stock, tenant, or receipt defects.

## Product Follow-Up

Build only from observed pilot demand:

1. For food-service pilots, design ingredient recipes, waste, and kitchen workflow as one transactional phase.
2. For retail pilots, evaluate variants/units, weighted sales, batches, and expiry.
3. Consider direct printer/card/scale integrations only after selecting supported hardware and providers.
4. Consider menu custom domains, analytics, or confirmed online ordering only from demonstrated commercial demand and as separate capabilities.

## Engineering Follow-Up

- Keep npm and Composer audits clean; no advisory is currently accepted.
- Remove existing Fast Refresh lint warnings when touching their owning modules;
  they are development-only and are not release errors.
- Keep Laravel, Composer, npm, browsers data, and CI images on supported patched versions. Official checkout/setup-node actions are currently pinned to v7.

Do not expand scope ahead of pilot evidence. New financial or inventory features require API contracts, transactional/idempotent backend behavior, tests, documentation, and deployment evidence.

Online Menu with WhatsApp Handoff is implemented as an optional plan capability; do not blur WhatsApp requests into confirmed POS orders.
