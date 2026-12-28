# Roadmap

## Before the first shop

Use the [checklist](PRODUCTION_CHECKLIST.md) for status and evidence.

1. **Operator** — Rotate setup credentials. Assign primary and backup responders, schedule and test external alerts for all seven [monitoring checks](PRODUCTION_MONITORING.md) and review logs daily. Observe scheduled encrypted off-site backups, verify alerts and rehearse [restore and rollback](DISASTER_RECOVERY.md).
2. **Merchant** — Certify the actual browser, touchscreen, keyboard scanner, 58/80 mm printer and any label printer or drawer in [Arabic and English](UI_BILINGUAL_ACCEPTANCE.md). Test the menu QR on Android and iOS if offered. Agree how staff handle outages and interrupted payments.
3. **Owner and local advisers** — Confirm receipt, tax, fiscal, privacy and retention obligations. Approve the store currency, business timezone, opening balances, staff access, payment methods and subscription terms before trading.
4. **Pilot lead** — Run [one store for seven consecutive operating days](PILOT_RUNBOOK.md). Reconcile every shift and follow the stop and restart rules for discrepancies.

## Decide from pilot evidence

- Food service may need recipes, ingredient depletion, waste and kitchen tickets together. Table service, delivery and tips remain separate decisions.
- Retail may need separately stocked variants, batches, expiry, loyalty, gift cards or promotions. Select hardware and providers before integrating scales, printers or payment terminals.
- Assess offline sales, external providers, custom menu domains, analytics and confirmed online ordering separately. Keep WhatsApp requests distinct from booked sales.

Maintain [dependency reviews](DEPENDENCY_SECURITY.md) and use [GitHub-first verification](LOCAL_DEVELOPMENT.md#github-first-verification). Changes affecting money or stock require an API contract, transactional retry protection, tests, updated runbooks and release evidence.
