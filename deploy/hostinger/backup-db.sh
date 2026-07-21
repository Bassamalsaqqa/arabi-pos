#!/usr/bin/env bash
set -euo pipefail

ENV_FILE="${ARABI_POS_BACKUP_ENV:-/etc/arabi-pos/backup.env}"
test -r "$ENV_FILE" || { echo "Cannot read $ENV_FILE" >&2; exit 1; }
set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

: "${DB_HOST:?}" "${DB_PORT:?}" "${DB_DATABASE:?}" "${DB_USERNAME:?}" "${DB_PASSWORD:?}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/arabi-pos}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
target="$BACKUP_DIR/${DB_DATABASE}_${timestamp}.sql.gz"

install -d -m 700 "$BACKUP_DIR"
export MYSQL_PWD="$DB_PASSWORD"
mysqldump --single-transaction --quick --routines --triggers \
  -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USERNAME" "$DB_DATABASE" | gzip -9 > "$target"
gzip -t "$target"
sha256sum "$target" > "$target.sha256"
find "$BACKUP_DIR" -type f \( -name '*.sql.gz' -o -name '*.sql.gz.sha256' \) \
  -mtime "+$BACKUP_RETENTION_DAYS" -delete
unset MYSQL_PWD

echo "$target"
