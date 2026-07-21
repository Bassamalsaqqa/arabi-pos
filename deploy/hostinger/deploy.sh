#!/usr/bin/env bash
set -euo pipefail

DEPLOY_ENV="${ARABI_POS_DEPLOY_ENV:-/etc/arabi-pos/deploy.env}"
test -r "$DEPLOY_ENV" || { echo "Cannot read $DEPLOY_ENV" >&2; exit 1; }
set -a
# shellcheck disable=SC1090
source "$DEPLOY_ENV"
set +a

ROOT="${ARABI_POS_ROOT:-/var/www/arabi-pos}"
REPOSITORY="${ARABI_POS_REPOSITORY:?Set ARABI_POS_REPOSITORY to the Git repository URL}"
REF="${1:?Usage: deploy.sh <git-ref>}"
RELEASE="$(date -u +%Y%m%dT%H%M%SZ)-${REF:0:8}"
TARGET="$ROOT/releases/$RELEASE"
LOCK="$ROOT/deploy.lock"

exec 9>"$LOCK"
flock -n 9 || { echo "Another deployment is running." >&2; exit 1; }
"$(dirname "$0")/preflight.sh"

git clone --quiet --no-checkout "$REPOSITORY" "$TARGET"
git -C "$TARGET" checkout --quiet "$REF"
ln -s "$ROOT/shared/backend.env" "$TARGET/backend/.env"
case "$TARGET/backend/storage" in "$ROOT"/releases/*/backend/storage) ;; *) exit 1 ;; esac
rm -rf "$TARGET/backend/storage"
ln -s "$ROOT/shared/storage" "$TARGET/backend/storage"

(
  cd "$TARGET"
  npm ci
  VITE_APP_ENV=production VITE_API_MODE=remote VITE_API_BASE_URL=/api/v1 npm run build
  cd backend
  composer install --no-dev --no-interaction --prefer-dist --optimize-autoloader
  php artisan config:cache
  php artisan route:cache
  php artisan view:cache
)

sudo systemctl start arabi-pos-backup.service
cd "$TARGET/backend"
php artisan migrate --force

previous="$(readlink -f "$ROOT/current" 2>/dev/null || true)"
ln -sfn "$TARGET" "$ROOT/current.next"
mv -Tf "$ROOT/current.next" "$ROOT/current"
sudo systemctl restart arabi-pos-worker.service arabi-pos-scheduler.service
sudo systemctl reload php8.3-fpm

if ! "$(dirname "$0")/smoke-test.sh" "${ARABI_POS_URL:-https://pos.palsync.net}"; then
  if test -n "$previous"; then
    ln -sfn "$previous" "$ROOT/current.next"
    mv -Tf "$ROOT/current.next" "$ROOT/current"
    sudo systemctl restart arabi-pos-worker.service arabi-pos-scheduler.service
    sudo systemctl reload php8.3-fpm
  fi
  echo "Smoke test failed; application symlink was restored. Database migrations were not reversed." >&2
  exit 1
fi

while IFS= read -r old_release; do
  case "$old_release" in "$ROOT"/releases/*) rm -rf -- "$old_release" ;; esac
done < <(find "$ROOT/releases" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' \
  | sort -nr | tail -n +6 | cut -d' ' -f2-)
echo "Deployed $RELEASE"
