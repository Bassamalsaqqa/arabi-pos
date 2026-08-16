# Hostinger Shared-Hosting Quick Update

Updated: 2026-08-16.

Production layout:

- POS root: `~/domains/palsync.net/public_html/pos`
- Menu root: `~/domains/palsync.net/public_html/menu`
- Private Laravel: `~/domains/palsync.net/arabi-pos/backend`

The private backend is intentional. Only static files and the reviewed API
front controller belong under `public_html`. Commands below prompt for SSH
authentication; never place credentials in scripts, chat-derived files, or Git.

## 1. Verify And Build

From Command Prompt in the repository:

```bat
npm ci
npm run typecheck
npm run lint
npm test
cd backend
php artisan test
composer audit --locked
cd ..
npm audit
npm run test:e2e
npm run build:hostinger-shared
```

Do not deploy if any command fails. The package is
`.build\hostinger-shared`. Create a database backup in hPanel before a backend
or migration release.

## 2. Create Transfer Archives

Do not pipe `tar` binary data through Windows PowerShell. Create files and
upload them so checksums can be verified:

```bat
tar -C .build\hostinger-shared\arabi-pos -czf backend-release.tar.gz backend
tar -C .build\hostinger-shared\public_html -czf pos-release.tar.gz .
tar -C .build\hostinger-shared\menu_public_html -czf menu-release.tar.gz .
certutil -hashfile backend-release.tar.gz SHA256
certutil -hashfile pos-release.tar.gz SHA256
certutil -hashfile menu-release.tar.gz SHA256
scp -P 65002 backend-release.tar.gz pos-release.tar.gz menu-release.tar.gz u556956644@89.116.192.222:~/
```

Record the three local hashes. On the host, run `sha256sum` and stop if any
hash differs.

## 3. Stage And Release

Connect with `ssh -p 65002 u556956644@89.116.192.222`, then:

```bash
set -e
cd ~
sha256sum backend-release.tar.gz pos-release.tar.gz menu-release.tar.gz
stamp=$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "backups/arabi-pos-$stamp" "pos.stage.$stamp" "menu.stage.$stamp"
tar -czf "backups/arabi-pos-$stamp/backend-before.tar.gz" -C domains/palsync.net/arabi-pos backend
tar -czf "backups/arabi-pos-$stamp/pos-before.tar.gz" -C domains/palsync.net/public_html/pos .
tar -czf "backups/arabi-pos-$stamp/menu-before.tar.gz" -C domains/palsync.net/public_html/menu .
tar -xzf backend-release.tar.gz -C domains/palsync.net/arabi-pos
tar -xzf pos-release.tar.gz -C "pos.stage.$stamp"
tar -xzf menu-release.tar.gz -C "menu.stage.$stamp"

cd domains/palsync.net/arabi-pos/backend
composer install --no-dev --prefer-dist --optimize-autoloader --no-interaction
php artisan down --retry=60
php artisan migrate --force
php artisan optimize:clear
php artisan config:cache
php artisan route:cache
php artisan view:cache
chmod -R u+rwX storage bootstrap/cache
php artisan migrate:status

cd ~/domains/palsync.net/public_html/pos
mv assets "$HOME/backups/arabi-pos-$stamp/pos-assets" 2>/dev/null || true
mv api "$HOME/backups/arabi-pos-$stamp/obsolete-pos-api" 2>/dev/null || true
mv old "$HOME/backups/arabi-pos-$stamp/obsolete-pos-old" 2>/dev/null || true
cp -a ~/pos.stage.$stamp/. .

cd ~/domains/palsync.net/public_html/menu
mv assets "$HOME/backups/arabi-pos-$stamp/menu-assets" 2>/dev/null || true
mv default.php "$HOME/backups/arabi-pos-$stamp/obsolete-menu-default.php" 2>/dev/null || true
mv default.php.old.php "$HOME/backups/arabi-pos-$stamp/obsolete-menu-default.old.php" 2>/dev/null || true
cp -a ~/menu.stage.$stamp/. .

cd ~/domains/palsync.net/arabi-pos/backend
php artisan up
rm -rf ~/"pos.stage.$stamp" ~/"menu.stage.$stamp"
rm -f ~/backend-release.tar.gz ~/pos-release.tar.gz ~/menu-release.tar.gz
```

Keep the timestamped backup until the release is accepted.

## 4. Verify

Locally:

```bat
npm run check:production-health
curl -I https://pos.palsync.net/assets/index.css
curl -A "facebookexternalhit/1.1" https://menu.palsync.net/test-store
```

The hashed asset name varies; copy one from the live `index.html`. Confirm:

- health says `status=ok` and `database=ok`;
- unknown API routes return JSON 404;
- POS and menu deep links return their applications;
- hashed assets have long-lived immutable caching;
- the crawler response contains the store name, canonical menu URL, and social image;
- merchant/admin login and one acceptance transaction still work.

For static-only releases, Laravel maintenance mode is unnecessary. Use the
backend steps only when backend code, Composer dependencies, or migrations
change.
