# Next Session

## 2026-08-01 Dependency Security Review

- Upgraded `react-router-dom` from 6.30.1 to 7.18.2, resolving the Router advisories applicable to this static SPA.
- Updated the lockfile; vulnerable `brace-expansion` was replaced by patched 1.1.18/5.0.8 versions.
- Composer audit remained clean.
- Residual npm finding `GHSA-qwww-vcr4-c8h2` is RSC/server-action-only and not reachable in the static Vite deployment. The stable-version conflict and review triggers are recorded in `docs/DEPENDENCY_SECURITY.md`.
- Verification: TypeScript passed, production build passed, lint passed with 24 existing warnings/no errors, 70 Vitest tests passed, and all 10 Playwright E2E tests passed.
- Deployed the frontend-only update to Hostinger after taking a timestamped public-file backup. Live `/`, `/login`, `/pos`, and `/api/v1/health` returned HTTP 200; active entry asset was `assets/index-kONT45xV.js`.

## 2026-08-01 Palestinian Showcase Catalog

- Added first-class bilingual catalog fields across TypeScript and Laravel: `nameAr` for categories/products/modifiers and bilingual product descriptions.
- Added locale-aware POS category, product, modifier rendering and Arabic-name product search.
- Added an idempotent, exact-target command: `php artisan app:seed-showcase-store test main --force`.
- Added seven Palestinian showcase products, four categories, two modifier groups, stable product media, favicon, app icon, and web manifest.
- Operational reference: `docs/SHOWCASE_CATALOG.md`.
- Verification before deployment: frontend build passed; lint passed with 24 existing warnings and no errors; 70 Vitest tests passed; 78 PHPUnit tests passed with 787 assertions and one existing skip.
- Remaining UX follow-up: owner catalog dialogs still edit the required canonical name only; expose optional Arabic names/descriptions in those dialogs before clients are expected to maintain translations themselves.
- Deployed to `https://pos.palsync.net/` on 2026-08-01 after taking timestamped remote application/database-directory/public-file backups. Migration batch 9 completed and the exact-target seed reported store id `01kyev6rvzh6s4063gs3hx4jjd`.
- Live verification: API health, `/pos`, favicon, manifest, and Musakhan image returned HTTP 200. Authenticated API checks found 4 Arabic-named categories, 7 showcase products with Arabic names and bilingual descriptions, and 2 Arabic-named modifier groups in `test/main`. `Acceptance Branch` contained 0 `PS-*` showcase SKUs.

Updated: 2026-08-01.

## Current State

- Product status: controlled-pilot software ready.
- Production: `https://pos.palsync.net/` on Hostinger shared hosting.
- Architecture: static React + same-origin Laravel `/api/v1` + MySQL.
- Latest deployed checkpoint: bilingual UI/theme audit (`2ecaa66`), live entry
  asset `assets/index-BO1MUreY.js`.
- Hardware certification and operational release gates remain open.

## Read In Order

1. `docs/README.md`
2. `docs/PRODUCTION_READINESS.md`
3. `docs/PRODUCTION_CHECKLIST.md`
4. `docs/UI_BILINGUAL_ACCEPTANCE.md`
5. The domain document relevant to the next task.

## Next Work

1. Rotate exposed credentials before client data is accepted.
2. Configure monitoring and off-host backup automation.
3. Perform restore, rollback, physical hardware and bilingual device acceptance.
4. Start one-store pilot and reconcile every shift for seven days.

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
