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

[CI](../.github/workflows/ci.yml) checks pushes to `main` and `ci/**`, every pull request merge candidate and manual runs on standard GitHub-hosted Ubuntu runners. Use Node 24 and GitHub CLI signed in to github.com with read access to contents, Actions and Checks. Run these commands only in a clean, trusted checkout of this repository. Never run untrusted PR code locally.

| Situation | Command |
|---|---|
| Authorized to publish a reviewed `ci/**` branch and watch it | `npm run push:ci -- <reviewed-full-SHA>` |
| Already pushed `main` or `ci/**` | `npm run verify:ci` |
| Actions unavailable, trusted local checks only | `npm run verify:local -- <reviewed-full-SHA>` |

Use the 40-character commit ID from review. `verify:ci` is read-only on GitHub and accepts no arguments. Only `push:ci` writes to GitHub. It pushes that single branch without force. Leave the command running for automatic fallback. A plain push starts hosted tests only.

The watcher checks the exact push run. Automatic local fallback runs the same [gates](../scripts/ci-gate.sh) in a private temporary clone only when GitHub blocks every failed job before startup for billing or exhausted minutes on the first attempt. Reruns must pass on GitHub. Test failures, missing evidence, cancellation, changed revisions and unavailable prerequisites fail verification. A local result leaves GitHub’s verdict unchanged. Investigate genuine failures even when local checks pass.

Local checks need unprivileged Linux, Bash, Git, the tools above, PDO MySQL, MySQL 8.4 `mysqld` on PATH, Playwright system dependencies and dependency downloads. MySQL uses fresh socket-only storage. To reuse installed tools, a private `~/.config/arabi-pos/ci/` can contain an executable `mysqld` wrapper, a `browsers` directory or link to matching Playwright Chromium and WebKit builds, and an optional `fonts.conf`. Without a browser cache the runner downloads both engines. It does not copy ignored files or pass login credentials to the tests.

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

After `npm ci` and `(cd backend && composer install)`, E2E needs no `.env` or manual key generation. Keep Laravel configuration uncached and `APP_CONFIG_CACHE` unset. Each run gives PHP a temporary app key, migrates and seeds a private SQLite database in the OS temporary directory, then removes the database on shutdown. Laravel, the POS and the menu each bind a separate loopback port for that run.

- Local runs use installed Chrome and the Vite dev server. Run `E2E_BUILD=1 npm run test:e2e` to test the production POS build with Hostinger caching for fingerprinted assets.
- CI runs the production suite in Chromium and repeats keypad, till readability, measured quantities, public menu, field audit, shop scanning, stock counts, transfers and purchase cost tests in WebKit. Install both with `npx playwright install chromium webkit` and run `CI=1 E2E_WEBKIT=1 npm run test:e2e`. Append `-- keypad.spec.ts --retries=0` for the touch and keyboard checks alone. Use `CI=1 E2E_BUILD=0 npm run test:e2e` for Chromium with the dev server.
- Run `CI=1 E2E_WEBKIT=1 npm run test:field` for a production build, disposable database, temporary loopback ports, bilingual checkout, measured stock, adjustments, operator usage, public menu, camera decoding, shop scans, counts, receipts and transfers. This focused run disables retries. The stock adjustment, camera stream fixture and cashier specs run on Chromium only. Browser tests exercise synthetic camera frames and keyboard events. See the [device trial sheet](studio/field-trial.md) for physical checks. Set `POS_EVIDENCE_DIR` to a private directory to capture synthetic screenshots. The runner removes the temporary database on exit. Failed Playwright traces can include synthetic account data. Keep them private and remove them after diagnosis.
- Video is off by default. Install Playwright’s FFmpeg with `npx playwright install ffmpeg` and set `E2E_VIDEO=1` to retain failed runs only.
