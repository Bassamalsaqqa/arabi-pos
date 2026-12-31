#!/usr/bin/env bash
set -euo pipefail
WORK=$(mktemp -d /tmp/arabi-bench.XXXXXXXX)
SERVER=
cleanup() {
  if [[ -n "$SERVER" ]]; then
    kill "$SERVER" 2>/dev/null || true
    wait "$SERVER" 2>/dev/null || true
  fi
  rm -rf -- "$WORK"
}
trap cleanup EXIT

MYSQLD="${MYSQLD:-mysqld}"
SOCKET="$WORK/mysql.sock"
OPTS=(--no-defaults --datadir="$WORK/data" --socket="$SOCKET" --pid-file="$WORK/mysql.pid"
  --skip-networking --mysqlx=OFF --skip-log-bin --secure-file-priv=NULL
  --transaction-isolation=READ-COMMITTED)

"$MYSQLD" "${OPTS[@]}" --initialize-insecure >/dev/null 2>&1
"$MYSQLD" "${OPTS[@]}" >/dev/null 2>&1 &
SERVER=$!
for ((i=0; i<120; i++)); do
  kill -0 "$SERVER"
  if php -r 'try { new PDO("mysql:unix_socket=$argv[1]", "root", ""); } catch (Throwable) { exit(1); }' "$SOCKET"; then break; fi
  sleep 0.25
done

BENCH_DB_SOCKET="$SOCKET" php -d opcache.enable_cli=0 -d opcache.jit=0 scripts/bench-backend-scale.php "$@"
