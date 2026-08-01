# Next Session

Updated: 2026-08-01.

## Current State

- Product status: controlled-pilot software ready.
- Production: `https://pos.palsync.net/` on Hostinger shared hosting.
- Architecture: static React + same-origin Laravel `/api/v1` + MySQL.
- Latest deployed checkpoint: C3 receipt/hardware software.
- Hardware certification and operational release gates remain open.

## Read In Order

1. `docs/README.md`
2. `docs/PRODUCTION_READINESS.md`
3. `docs/PRODUCTION_CHECKLIST.md`
4. `docs/UI_BILINGUAL_ACCEPTANCE.md`
5. The domain document relevant to the next task.

## Next Work

1. Package and deploy the verified UI/theme audit release when approved.
2. Rotate exposed credentials before client data is accepted.
3. Configure monitoring and off-host backup automation.
4. Perform restore, rollback, physical hardware and bilingual device acceptance.
5. Start one-store pilot and reconcile every shift for seven days.

Current local verification is green: strict TypeScript; 70 Vitest tests; ESLint
with zero errors and 24 Fast Refresh warnings; production and Hostinger builds;
77 passing Laravel tests with 787 assertions plus one MySQL-only skip; Pint; and
all ten real-API Playwright workflows.

Do not begin a broad feature phase before these gates. If the first pilot is a
food-service business, plan ingredient recipes and kitchen workflow as a
separate contract-backed phase.

## Non-Negotiable Rules

- Production never falls back to mocks.
- All business access remains under `src/services/api`.
- Backend scope comes from authenticated tenant/store context.
- Financial and inventory retry points remain transactional and idempotent.
- Preserve Arabic RTL, English LTR and Western digits.
- Do not commit secrets or production customer data.
