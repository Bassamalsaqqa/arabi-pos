# Local Development

The repository stays at `C:\Users\bassa\Documents\arabi-pos`. Do not move it
to XAMPP `htdocs`. XAMPP Apache is not used. Laravel runs on port 8000 and Vite
runs on port 8080 with `/api` proxied to Laravel.

## Development Accounts

These credentials are local development fixtures only. The seeding command
refuses to run when `APP_ENV=production`.

| Area | Login | Password |
|---|---|---|
| Platform admin | `admin@palsync.test` | `admin123` |
| Merchant | company `demo-shop`, user `owner` | `owner123` |

Recreate or reset them safely with:

```cmd
cd C:\Users\bassa\Documents\arabi-pos\backend
php artisan migrate
php artisan app:seed-dev
```

## Start Services

Backend:

```cmd
cd C:\Users\bassa\Documents\arabi-pos\backend
php artisan serve --host=127.0.0.1 --port=8000
```

Frontend in remote mode:

```cmd
cd C:\Users\bassa\Documents\arabi-pos
set "VITE_APP_ENV=development"
set "VITE_API_MODE=remote"
set "VITE_API_BASE_URL=/api/v1"
npm run dev
```

Open `http://localhost:8080/login` or `http://localhost:8080/admin/login`.

## Database

The default local integration uses ignored SQLite file
`backend/database/database.sqlite`. The full identity migration and development
seed have also been verified against the isolated XAMPP database
`arabi_pos_dev`. This XAMPP installation reports MariaDB 10.4.32; it is useful
for local compatibility checks, but staging must still run the migrations and
tests against Hostinger's actual MySQL version. The `app:seed-dev` command now
adds a small cafe catalog when the development store is empty. Apache remains
unnecessary.

An additional local MariaDB test database, `arabi_pos_test`, is used for
MySQL-family transaction checks. CI also runs the Laravel suite against MySQL
8.4 in addition to SQLite. The MySQL job intentionally runs ordinary feature
tests and the process-concurrency checkout test separately because they require
different database isolation:

```bash
php artisan test --exclude-group=mysql-concurrency
php artisan test --group=mysql-concurrency
```

Never deploy these development credentials or copy the local SQLite database to
Hostinger. Production credentials are created interactively and require at
least 6 characters by default. The platform administrator can change this
policy under Admin Security settings.

## Verification

Run all current checks from Command Prompt:

```cmd
cd C:\Users\bassa\Documents\arabi-pos
npm run typecheck
npm run lint
npm test
npm run test:e2e
npm run build
cd backend
vendor\bin\pint --test
php artisan test
```

The default local `php artisan test` uses SQLite and skips the MySQL-only
concurrency case. Use the split commands above with a dedicated MySQL test
database when validating process concurrency.

The development seed is idempotent and revokes existing tokens for its fixture
accounts. Run it again whenever those local accounts need to be reset.

`npm run test:e2e` owns disposable services on ports `8001` and `4173`, rebuilds
`backend/database/e2e.sqlite`, seeds development fixtures, runs the critical
merchant/admin browser paths against Laravel, and then terminates both process
trees. It uses the installed Google Chrome channel, so Chrome must be available
on the development workstation. It does not use XAMPP Apache or the normal
development database.
