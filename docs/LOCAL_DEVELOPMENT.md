# Local development

Use Node 24, PHP 8.2+ with mbstring and PDO SQLite, Composer and Bash. Start in a fresh checkout without database overrides.

```bash
set -e
test ! -e backend/.env
npm ci
cd backend
composer install
cp .env.example .env
php artisan key:generate
touch database/database.sqlite
php artisan migrate
php artisan app:seed-dev
php artisan serve --host=127.0.0.1 --port=8000
```

Migrations alone create no demo accounts. `app:seed-dev` resets both logins, revokes their tokens and adds a café catalog if the demo store has no categories. Never deploy these accounts or SQLite files.

## Start Vite

Run each command in a separate terminal at the repository root. Restart the API with the last command above from `backend/`. Both servers proxy `/api` to `http://127.0.0.1:8000`. Set `VITE_DEV_API_PROXY` in the shell to override it.

- `npm run dev` serves the POS at `http://localhost:8080`. Defaults are `VITE_APP_ENV=development`, `VITE_API_MODE=remote` and `VITE_API_BASE_URL=/api/v1`.
- `npm run dev -- --config menu/vite.config.ts` serves `http://localhost:8081/<published-slug>`. The menu always calls the same-origin Laravel API.
- For a browser-only POS demo, run `VITE_APP_ENV=demo VITE_API_MODE=mock npm run dev` instead. Copying the root `.env.example` to `.env.local` also selects this mode.

| Local login | Company | User | Password |
|---|---|---|---|
| [Merchant](http://localhost:8080/login) | `demo-shop` | `owner` | `owner123` |
| [Admin](http://localhost:8080/admin/login) | — | `admin@palsync.test` | `admin123` |

## Checks

```bash
npm run typecheck && npm run lint && npm test
VITE_APP_ENV=production VITE_API_MODE=remote VITE_API_BASE_URL=/api/v1 npm run build
npm run build:menu
(cd backend && vendor/bin/pint --test && php artisan test)
npm run test:e2e
```

`npm test` runs Vitest and Node script tests. From a clean commit, `npm run build:hostinger-shared` checks both production builds and packages them locally.

Laravel tests default to in-memory SQLite. Only on a disposable MySQL test database, run `php artisan test --exclude-group=mysql-concurrency` then `php artisan test --group=mysql-concurrency` from `backend/`. Include a run with the server defaulting to `READ-COMMITTED` as on Hostinger. Laravel sets `REPEATABLE READ` per connection so drawer totals and transfer lines share one snapshot.

E2E requires uncached Laravel config. Each run resets and seeds `backend/database/e2e.sqlite` and starts Laravel (8001), POS (4173) and the built menu (4174). Keep those ports free.

- Local runs use installed Chrome and the Vite dev server. Run `E2E_BUILD=1 npm run test:e2e` to preview the production POS build.
- Manual CI uses Playwright Chromium and the production build. Reproduce with `npx playwright install chromium` then `CI=1 npm run test:e2e`. Use `CI=1 E2E_BUILD=0 npm run test:e2e` for Chromium with the dev server.
- Video is off by default. Install Playwright’s FFmpeg with `npx playwright install ffmpeg` and set `E2E_VIDEO=1` to retain failed runs only.
