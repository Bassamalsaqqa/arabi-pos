#!/usr/bin/env bash
set -euo pipefail

DEPLOY_ENV="${ARABI_POS_DEPLOY_ENV:-/etc/arabi-pos/deploy.env}"
test -r "$DEPLOY_ENV" || { echo "Cannot read $DEPLOY_ENV" >&2; exit 1; }
set -a
# shellcheck disable=SC1090
source "$DEPLOY_ENV"
set +a

ROOT="${ARABI_POS_ROOT:-/var/www/arabi-pos}"
target="${1:-}"
test -d "$ROOT/releases/$target" || { echo "Usage: $0 <release-directory-name>" >&2; exit 1; }

ln -sfn "$ROOT/releases/$target" "$ROOT/current.next"
mv -Tf "$ROOT/current.next" "$ROOT/current"
sudo systemctl restart arabi-pos-worker.service arabi-pos-scheduler.service
sudo systemctl reload php8.3-fpm
"$(dirname "$0")/smoke-test.sh" "${ARABI_POS_URL:-https://pos.palsync.net}"
echo "Rolled application code back to $target. No database migration was reversed."
