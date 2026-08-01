# Next Session

Updated: 2026-08-01.

## State

- Controlled one-store pilot software is deployed at `https://pos.palsync.net/`.
- Runtime is static React plus same-origin Laravel `/api/v1` and Hostinger MySQL.
- Latest deployed/pushed checkpoint: `499caca` (React Router security update).
- Local baseline is green: strict TypeScript, production/Hostinger builds, 70 Vitest tests, lint with zero errors/24 existing warnings, 78 PHPUnit tests with one skip, and 10 real-API Playwright workflows.
- Showcase catalog is installed only in tenant `test`, store `main`; see `SHOWCASE_CATALOG.md`.

## Next Actions

1. Rotate exposed setup credentials before client data.
2. Configure monitoring and encrypted off-host backups.
3. Perform restore, rollback, hardware, and bilingual device acceptance.
4. Run the seven-day one-store reconciliation pilot.
5. Add bilingual fields to owner catalog editing before clients maintain translations.

## Rules

- Production never falls back to mocks.
- All frontend business data stays behind `src/services/api`.
- Backend tenant/store scope comes from authenticated context.
- Financial/inventory retries remain transactional and idempotent.
- Preserve Arabic RTL, English LTR, and Western digits.
- Never commit secrets or customer data.

Read `docs/README.md`, then the document relevant to the task. Record only current state and durable decisions here; deployment history belongs in Git.
