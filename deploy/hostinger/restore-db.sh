#!/usr/bin/env bash
set -euo pipefail

backup="${1:-}"
confirmation="${2:-}"
ENV_FILE="${ARABI_POS_BACKUP_ENV:-/etc/arabi-pos/backup.env}"

test -f "$backup" || { echo "Usage: $0 /path/backup.sql.gz RESTORE" >&2; exit 1; }
test "$confirmation" = "RESTORE" || { echo "Pass RESTORE as the second argument." >&2; exit 1; }
test -r "$ENV_FILE" || { echo "Cannot read $ENV_FILE" >&2; exit 1; }
test -f "$backup.sha256" && sha256sum -c "$backup.sha256"

set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a
: "${DB_HOST:?}" "${DB_PORT:?}" "${DB_DATABASE:?}" "${DB_USERNAME:?}" "${DB_PASSWORD:?}"

export MYSQL_PWD="$DB_PASSWORD"
gunzip -c "$backup" | mysql -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USERNAME" "$DB_DATABASE"
unset MYSQL_PWD
echo "Restore completed into $DB_DATABASE. Run application smoke tests before reopening traffic."
