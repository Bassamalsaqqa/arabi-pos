#!/usr/bin/env bash
# Called only by verify-ci.mjs with a clean environment and a verified local revision.
set -euo pipefail
umask 077
revision=$1
branch=$2
config=$3
scratch=$4
mysql=mysqld
if [[ -x "$config/mysqld" ]]; then mysql="$config/mysqld"; fi
[[ $revision =~ ^[0-9a-f]{40}$ && ( $branch == main || $branch == ci/* ) ]]
[[ $(node -p 'process.versions.node.split(".")[0]') == 24 ]] || { echo "Node 24 required." >&2; exit 1; }
"$mysql" --no-defaults --version | grep -Eq 'Ver 8\.4\.' || { echo "MySQL 8.4 mysqld required on PATH." >&2; exit 1; }
php -r 'exit(PHP_VERSION_ID >= 80200 && extension_loaded("mbstring") && extension_loaded("pdo_sqlite") && extension_loaded("pdo_mysql") ? 0 : 1);' ||
  { echo "PHP 8.2+ with mbstring, pdo_sqlite and pdo_mysql required." >&2; exit 1; }
command -v composer >/dev/null || { echo "Composer required." >&2; exit 1; }

work=$(mktemp -d "$scratch/arabi-ci.XXXXXXXX")
server=
cleanup() {
  if [[ -n $server ]]; then
    kill "$server" 2>/dev/null || true
    wait "$server" || true
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP
export HOME="$work" TMPDIR="$work" GIT_CONFIG_NOSYSTEM=1
# Only this commit from the trusted local repository. No ignored files, user
# .env, cached Laravel configuration, build output or shared dependency trees.
git clone --quiet --no-local --no-checkout --depth=1 --single-branch --branch "$branch" . "$work/src"
cd "$work/src"
[[ $(git rev-parse HEAD) == "$revision" ]] || exit 1
git checkout --quiet --detach "$revision"

npm ci
(cd backend && composer install --no-interaction --prefer-dist && cp .env.example .env && php artisan key:generate)

bash scripts/ci-gate.sh frontend
bash scripts/ci-gate.sh backend

# Never connect to an existing server. Use a fresh socket in our private
# directory, no TCP or X protocol, no system config and no shared data.
socket="$work/mysql.sock"
options=(--no-defaults --datadir="$work/data" --socket="$socket" --pid-file="$work/mysql.pid"
  --skip-networking --mysqlx=OFF --skip-log-bin --secure-file-priv=NULL --transaction-isolation=READ-COMMITTED)
"$mysql" "${options[@]}" --initialize-insecure
"$mysql" "${options[@]}" &
server=$!
export DB_SOCKET="$socket"
for ((i=0; i<120; i++)); do
  kill -0 "$server"
  if php -r 'try { new PDO("mysql:unix_socket=".getenv("DB_SOCKET"), "root", ""); } catch (PDOException) { exit(1); }'; then break; fi
  sleep 0.5
done
php -r '(new PDO("mysql:unix_socket=".getenv("DB_SOCKET"), "root", ""))->exec("CREATE DATABASE arabi_pos_test");'
bash scripts/ci-gate.sh backend-mysql
unset DB_SOCKET
kill "$server"
wait "$server"
server=
# Reuse a compatible cache without installing into it or collecting its files.
if [[ -d "$config/browsers" ]]; then
  export PLAYWRIGHT_BROWSERS_PATH="$config/browsers"
else
  node_modules/.bin/playwright install chromium webkit
fi
if [[ -f "$config/fonts.conf" ]]; then export FONTCONFIG_FILE="$config/fonts.conf"; fi
bash scripts/ci-gate.sh e2e
