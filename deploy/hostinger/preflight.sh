#!/usr/bin/env bash
set -euo pipefail

ROOT="${ARABI_POS_ROOT:-/var/www/arabi-pos}"
required=(git node npm php composer mysql mysqldump curl flock)

for command_name in "${required[@]}"; do
  command -v "$command_name" >/dev/null || { echo "Missing command: $command_name" >&2; exit 1; }
done

php -r 'exit(version_compare(PHP_VERSION, "8.3.0", ">=") ? 0 : 1);' || {
  echo "PHP 8.3 or newer is required on the production host." >&2
  exit 1
}

node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' || {
  echo "Node.js 20 or newer is required." >&2
  exit 1
}

test -d "$ROOT/releases" || { echo "Missing $ROOT/releases" >&2; exit 1; }
test -d "$ROOT/shared/storage" || { echo "Missing $ROOT/shared/storage" >&2; exit 1; }
test -f "$ROOT/shared/backend.env" || { echo "Missing $ROOT/shared/backend.env" >&2; exit 1; }
test -w "$ROOT/releases" || { echo "$ROOT/releases is not writable" >&2; exit 1; }

echo "Host preflight passed."
