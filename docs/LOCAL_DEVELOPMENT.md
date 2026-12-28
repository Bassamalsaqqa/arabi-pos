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

## GitHub-first verification

Push a reviewed commit to `ci/**` or `main` through the normal authorized workflow. [CI](../.github/workflows/ci.yml) runs automatically on standard GitHub-hosted Ubuntu runners. Other pull requests, including forks, use the read-only pull request workflow. Manual runs remain available.

From that clean, trusted branch, run `npm run verify:ci` and leave it running. Use Node 24 and GitHub CLI signed in to github.com with read access to repository contents, Actions and Checks. The command watches the push run for this exact commit. It never pushes, dispatches or deploys. A push alone cannot start work on your computer.

If GitHub explicitly denies every failed job before startup for billing or exhausted minutes, the command runs the same [gates](../scripts/ci-gate.sh) in a private temporary clone. Test failures, missing evidence, cancellations, timeouts, changed commits and unavailable prerequisites fail verification. A local pass does not update GitHub checks.

For fallback, use an unprivileged Linux account with Bash, Git, the tools above, PDO MySQL, MySQL 8.4 `mysqld` on PATH, and Playwright system dependencies for Chromium and WebKit. Allow dependency and browser downloads. Keep ports 8001, 4173 and 4174 free. MySQL uses a new socket-only data directory. Application settings, database credentials and ignored files stay out of the clone. Never run the controller in an untrusted checkout.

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

After `npm ci` and `(cd backend && composer install)`, E2E needs no `.env` or manual key generation. Keep Laravel configuration uncached and `APP_CONFIG_CACHE` unset. Each run gives PHP a temporary app key, migrates and seeds a private SQLite database in the OS temporary directory, then removes the database on shutdown. Keep ports 8001 (Laravel), 4173 (POS) and 4174 (built menu) free.

- Local runs use installed Chrome and the Vite dev server. Run `E2E_BUILD=1 npm run test:e2e` to test the production POS build with Hostinger caching for fingerprinted assets.
- CI runs the production suite in Chromium and repeats the keypad tests in WebKit. Install both with `npx playwright install chromium webkit` and run `CI=1 E2E_WEBKIT=1 npm run test:e2e`. Append `-- keypad.spec.ts --retries=0` for the touch and keyboard checks alone. Use `CI=1 E2E_BUILD=0 npm run test:e2e` for Chromium with the dev server.
- Video is off by default. Install Playwright’s FFmpeg with `npx playwright install ffmpeg` and set `E2E_VIDEO=1` to retain failed runs only.
