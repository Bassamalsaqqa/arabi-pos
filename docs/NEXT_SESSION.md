# Next Session

Updated: 2026-08-01.

## State

- Controlled one-store pilot software is deployed at `https://pos.palsync.net/`.
- Runtime is static React plus same-origin Laravel `/api/v1` and Hostinger MySQL.
- Latest runtime checkpoint: `a2d3c43` (online menu and WhatsApp handoff). POS/backend are deployed; the menu web root is staged but its subdomain does not resolve yet.
- Local baseline is green: strict TypeScript, dual production/Hostinger builds, 73 Vitest tests, lint with zero errors/24 existing warnings, and 81 PHPUnit tests/811 assertions with one skip.
- Online Menu with WhatsApp Handoff is implemented per `ONLINE_MENU_SPEC.md`; migration/API smoke checks are green. `menu.palsync.net` DNS/SSL and physical-phone acceptance remain pending.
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
