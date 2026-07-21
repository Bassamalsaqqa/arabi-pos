# Hostinger VPS Deployment Runbook

## Production Topology

- Public origin: `https://pos.palsync.net`
- React SPA: `/`
- Laravel JSON API: `/api/v1`
- Database: private MySQL 8-compatible service
- Release root: `/var/www/arabi-pos`
- Active code symlink: `/var/www/arabi-pos/current`
- Persistent data: `/var/www/arabi-pos/shared`

Production requires a Hostinger VPS. Static/shared hosting can serve only the
explicit mock demo and must never hold client financial data. The local project
does not need to move to XAMPP `htdocs`; XAMPP Apache is not used.

## Account Prerequisites

Before provisioning, create:

1. A Hostinger VPS running a supported Ubuntu LTS release.
2. DNS `A` record `pos.palsync.net` pointing to the VPS public IPv4 address.
3. A non-root `deploy` user with SSH-key access and narrowly scoped sudo access
   for Nginx/PHP validation and the Arabi POS systemd services.
4. A private Git deploy key with read-only repository access.
5. Separate staging and production GitHub environments. Production must require
   a reviewer.

Do not reuse the development accounts or seed data in either environment.

## Server Packages

Install Nginx, Git, MySQL client/server as appropriate, Node.js 22, Composer,
and PHP 8.3 with `cli`, `fpm`, `mysql`, `mbstring`, `xml`, `curl`, `zip`, and
`bcmath`. Laravel 12 remains the current application framework; Laravel 13 is a
tracked broad-launch upgrade, not a prerequisite for the first controlled pilot.

Confirm versions and filesystem prerequisites with:

```bash
sudo install -d -o deploy -g www-data /var/www/arabi-pos/{releases,shared,deploy-tools}
sudo install -d -o www-data -g www-data /var/www/arabi-pos/shared/storage
sudo install -d -m 700 /etc/arabi-pos /var/backups/arabi-pos
sudo -u deploy ARABI_POS_ROOT=/var/www/arabi-pos /var/www/arabi-pos/deploy-tools/preflight.sh
```

Copy `deploy/hostinger/*.sh` to `/var/www/arabi-pos/deploy-tools`, owned by
`root:deploy` and mode `750`. Initialize Laravel's shared storage once:

```bash
sudo -u www-data mkdir -p /var/www/arabi-pos/shared/storage/{app/public,framework/cache/data,framework/sessions,framework/views,logs}
```

## Database And Secrets

Create an application database/user with only application-schema privileges.
Create a separate backup user with read/lock/view/trigger privileges. Do not
allow remote MySQL access from the public internet.

Copy `backend.env.production.example` to
`/var/www/arabi-pos/shared/backend.env`, fill every blank secret, run
`php artisan key:generate --show` in a temporary safe context, and install the
file as mode `640`, owner `deploy`, group `www-data`.

Copy `backup.env.example` to `/etc/arabi-pos/backup.env`, fill the backup-user
credentials, and set owner `root:root`, mode `600`. Backups contain customer and
financial data; store an encrypted off-host copy in addition to VPS retention.
Values in both protected environment files use shell syntax, so quote values
that contain whitespace or shell metacharacters.

Copy `deploy.env.example` to `/etc/arabi-pos/deploy.env`, set the repository and
public URL, and install it as owner `root`, group `deploy`, mode `640`.

Frontend production values are fixed by `deploy.sh`:

```dotenv
VITE_APP_ENV=production
VITE_API_MODE=remote
VITE_API_BASE_URL=/api/v1
```

Remote production mode fails closed and never falls back to mock data.

## Web And Process Services

1. Install `nginx-http-rate-limits.conf.example` inside Nginx's `http` context.
2. Install `nginx-pos.palsync.net.conf.example` as the enabled server block.
3. Adjust the PHP-FPM socket if the installed package path differs.
4. Issue a Let's Encrypt certificate, then run `nginx -t` and reload Nginx.
5. Install worker and scheduler examples into `/etc/systemd/system` without the
   `.example` suffix, then enable both services.
6. Install the backup service/timer and enable the timer.
7. Grant the deploy user passwordless sudo only for starting the backup unit,
   restarting the two Arabi POS units, and reloading the selected PHP-FPM unit.
   Do not grant unrestricted passwordless sudo.

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now arabi-pos-worker arabi-pos-scheduler arabi-pos-backup.timer
sudo systemctl status arabi-pos-worker arabi-pos-scheduler arabi-pos-backup.timer
sudo nginx -t && sudo systemctl reload nginx
```

The API location never serves files directly. Keep its forced front-controller
routing intact; the smoke test probes `/api/index.php` and fails if PHP source
could be exposed.

The cron example is only a scheduler fallback when systemd is unavailable. Do
not run cron and the scheduler service simultaneously.

## First Deployment

The deployment script creates an immutable release, installs locked frontend
and backend dependencies, builds in remote production mode, backs up the
database, runs migrations, atomically switches `current`, restarts long-running
processes, and executes smoke tests. It retains the latest five releases.

The protected deployment environment contains:

```bash
ARABI_POS_REPOSITORY='git@github.com:OWNER/REPOSITORY.git'
ARABI_POS_URL='https://pos.palsync.net'
```

Run the first release by immutable commit SHA:

```bash
/var/www/arabi-pos/deploy-tools/deploy.sh COMMIT_SHA
```

Then create the first real platform administrator interactively:

```bash
cd /var/www/arabi-pos/current/backend
php artisan app:bootstrap-admin owner@example.com
```

Use a unique password manager-generated password. Never run `app:seed-dev` in
production; the command refuses production as an additional guard.

## GitHub Deployment

`.github/workflows/deploy.yml` deploys `main` to the protected `staging`
environment and permits production only through a manual workflow dispatch to
the protected `production` environment. Set environment variable
`DEPLOY_ENABLED=true` only after provisioning that environment, then configure
these environment secrets:

- `SSH_HOST`
- `SSH_PORT`
- `SSH_USER`
- `SSH_PRIVATE_KEY`
- `SSH_KNOWN_HOSTS` (the VPS host key captured through a trusted channel)

The VPS deploy key, repository URL, database credentials, application key, and
backup credentials stay on the VPS, not in GitHub Actions.

## Backup And Restore Drill

Create and verify a backup:

```bash
sudo /var/www/arabi-pos/deploy-tools/backup-db.sh
sudo systemctl start arabi-pos-backup.service
sudo journalctl -u arabi-pos-backup.service --since today
```

At least monthly, copy a backup to an isolated staging database and restore it:

```bash
sudo ARABI_POS_BACKUP_ENV=/etc/arabi-pos/staging-restore.env \
  /var/www/arabi-pos/deploy-tools/restore-db.sh /var/backups/arabi-pos/FILE.sql.gz RESTORE
```

Record backup timestamp, checksum, restore duration, migration status, and a
successful staging smoke test. A backup is not accepted until this drill passes.

## Application Rollback

List releases and switch code back explicitly:

```bash
ls -1 /var/www/arabi-pos/releases
ARABI_POS_URL=https://pos.palsync.net \
  /var/www/arabi-pos/deploy-tools/rollback.sh RELEASE_DIRECTORY
```

Code rollback does not reverse database migrations. Migrations must remain
backward compatible across one release. For a destructive schema emergency,
enter maintenance mode, restore the verified pre-deploy backup, switch code,
run smoke tests, and only then reopen traffic.

## Monitoring And Incident Checks

Monitor `GET /api/v1/health` from outside the VPS at least once per minute. It
returns `503` if Laravel cannot reach the database. Alert on consecutive
failures, TLS expiry, disk usage, failed systemd units, MySQL availability, and
backup timer failures.

Useful checks:

```bash
curl -fsS https://pos.palsync.net/api/v1/health
sudo systemctl --failed
sudo journalctl -u arabi-pos-worker -n 200 --no-pager
sudo journalctl -u arabi-pos-scheduler -n 200 --no-pager
sudo tail -n 200 /var/www/arabi-pos/shared/storage/logs/laravel.log
```

For an incident, stop financial writes by placing Laravel in maintenance mode,
preserve logs and a database backup, identify the active release, and avoid
manual database edits. Restore service only after smoke and reconciliation
checks pass.

## Release Gate

Before onboarding a client, all of these must be recorded as passed:

- CI frontend, SQLite backend, MySQL backend, and real-API E2E jobs.
- Hostinger migration and same-origin smoke tests.
- HTTPS, headers, rate limiting, and JSON-only API errors.
- Platform admin and merchant authentication with production credentials.
- Sale, cash change, receipt number, refund, debt, expense, supplier payment,
  shift close, and daily report reconciliation.
- Backup creation plus isolated restore drill.
- Application rollback drill.
- Arabic/English tablet QA and selected scanner/80mm printer tests.
- Seven-day controlled pilot before broader onboarding.

## Static Demo Only

A static Hostinger plan may serve `dist` built with explicit demo/mock values.
It cannot provide authentication, durable storage, tenant isolation, audit,
transactional checkout, or backups and must not be sold as the production POS.
