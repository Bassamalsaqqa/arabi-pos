# Next Session

Updated: 2026-08-01.

## State

- Controlled one-store pilot software is deployed at `https://pos.palsync.net/`.
- Runtime is static React plus same-origin Laravel `/api/v1` and Hostinger MySQL.
- Latest runtime checkpoint: `891c137` (online-menu hardening and plan entitlement), deployed to both production web roots.
- Local baseline after online-menu hardening is green: strict TypeScript, dual production/Hostinger builds, 74 Vitest tests, lint with zero errors/24 existing warnings, and 83 PHPUnit tests/827 assertions with one skip.
- Online Menu with WhatsApp Handoff is live and verified at `https://menu.palsync.net/test-store`. Trial/Pro include it, Basic excludes it, and system admin can change this per plan. The showcase tenant is on Pro; acceptance-test catalog rows are retained internally but hidden from the public menu.
- Showcase catalog is installed only in tenant `test`, store `main`; see `SHOWCASE_CATALOG.md`.

## Next Actions

1. Rotate exposed setup credentials before client data.
2. Configure monitoring and encrypted off-host backups.
3. Configure/deploy `menu.palsync.net`, publish one store slug, and complete Android/iOS QR-to-WhatsApp acceptance.
4. Perform restore, rollback, hardware, and bilingual device acceptance.
5. Run the seven-day one-store reconciliation pilot.
6. Add bilingual fields to owner catalog editing before clients maintain translations.

## Rules

- Production never falls back to mocks.
- All frontend business data stays behind `src/services/api`.
- Backend tenant/store scope comes from authenticated context.
- Financial/inventory retries remain transactional and idempotent.
- Preserve Arabic RTL, English LTR, and Western digits.
- Never commit secrets or customer data.

Read `docs/README.md`, then the document relevant to the task. Record only current state and durable decisions here; deployment history belongs in Git.
