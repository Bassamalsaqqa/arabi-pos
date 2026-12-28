#!/usr/bin/env bash
# Shared by GitHub Actions and the isolated local fallback.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true || ( $PWD == "$HOME/src" && $HOME == */arabi-ci.???????? ) ]] ||
  { echo "Use npm run verify:ci from your trusted checkout." >&2; exit 1; }

case "$1" in
  frontend)
    npm run typecheck
    npm run lint
    npm test
    VITE_APP_ENV=demo VITE_API_MODE=mock VITE_API_BASE_URL=/api/v1 npm run build
    npm run build:hostinger-shared
    ;;
  backend)
    cd backend
    vendor/bin/pint --test
    touch database/database.sqlite
    DB_CONNECTION=sqlite DB_DATABASE=database/database.sqlite php artisan test
    ;;
  backend-mysql)
    cd backend
    export DB_CONNECTION=mysql DB_DATABASE=arabi_pos_test DB_USERNAME=root DB_URL=''
    if [[ ${GITHUB_ACTIONS:-} == true ]]; then
      export DB_HOST=127.0.0.1 DB_PORT=3306 DB_PASSWORD=root DB_SOCKET=''
    else
      [[ ${DB_SOCKET:-} == "$HOME/mysql.sock" && -S $DB_SOCKET ]] || exit 1
      export DB_HOST=invalid.invalid DB_PASSWORD=''
    fi
    for group in --exclude-group=mysql-concurrency --group=mysql-concurrency; do
      php ../scripts/ci-mysql.php
      php artisan test "$group"
    done
    ;;
  e2e)
    E2E_BUILD=1 E2E_WEBKIT=1 npm run test:e2e
    ;;
  *) exit 2 ;;
esac
