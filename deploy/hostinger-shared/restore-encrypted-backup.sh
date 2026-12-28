#!/usr/bin/env bash
set -euo pipefail
umask 077
# shellcheck source=backup-checks.sh
source "$(dirname "$0")/backup-checks.sh"

artifact="${1:-}"
key_file="${2:-}"
config_file="${3:-}"
[[ -f "$artifact" && -f "$artifact.sha256" && -r "$key_file" && -r "$config_file" ]] || {
  echo "Usage: $0 /path/arabi-pos_TIMESTAMP.tar.gz.enc /path/backup.key /path/restore.env" >&2
  exit 1
}

for protected_file in "$key_file" "$config_file"; do
  permissions="$(stat -c '%a' "$protected_file")"
  (( (8#$permissions & 8#077) == 0 )) || {
    echo "Restore key and configuration must not be group/world accessible: $protected_file" >&2
    exit 1
  }
done
[[ -s "$key_file" ]] || { echo "Encryption key file is empty." >&2; exit 1; }
(( $(wc -c < "$key_file") >= 32 )) || { echo "Encryption key must contain at least 32 bytes." >&2; exit 1; }

set -a
# shellcheck disable=SC1090
source "$config_file"
set +a

: "${RESTORE_ROOT:?}" "${PRODUCTION_APP_ROOT:?}" "${PRODUCTION_DB_DATABASE:?}"
: "${RESTORE_DB_HOST:?}" "${RESTORE_DB_PORT:?}" "${RESTORE_DB_DATABASE:?}"
: "${RESTORE_DB_USERNAME:?}" "${RESTORE_DB_PASSWORD:?}" "${RESTORE_CONFIRMATION:?}"
MYSQL_BIN="${MYSQL_BIN:-mysql}"

[[ "$RESTORE_CONFIRMATION" == "REPLACE_EMPTY_DISPOSABLE_TARGET" ]] || {
  echo "RESTORE_CONFIRMATION must equal REPLACE_EMPTY_DISPOSABLE_TARGET." >&2
  exit 1
}
[[ "$RESTORE_DB_HOST" =~ ^[A-Za-z0-9._:-]+$ ]] || { echo "Invalid RESTORE_DB_HOST." >&2; exit 1; }
[[ "$RESTORE_DB_PORT" =~ ^[0-9]{1,5}$ ]] || { echo "Invalid RESTORE_DB_PORT." >&2; exit 1; }
[[ "$RESTORE_DB_DATABASE" =~ ^[A-Za-z0-9_][A-Za-z0-9_$.\-]*$ ]] || { echo "Invalid RESTORE_DB_DATABASE." >&2; exit 1; }
[[ "$RESTORE_DB_USERNAME" =~ ^[A-Za-z0-9_][A-Za-z0-9_$.\-]*$ ]] || { echo "Invalid RESTORE_DB_USERNAME." >&2; exit 1; }
[[ "$RESTORE_DB_PASSWORD" != *$'\n'* && "$RESTORE_DB_PASSWORD" != *$'\r'* ]] || {
  echo "RESTORE_DB_PASSWORD must be one line." >&2
  exit 1
}
[[ "$RESTORE_DB_DATABASE" != "$PRODUCTION_DB_DATABASE" ]] || {
  echo "Refusing to restore into the production database." >&2
  exit 1
}

for command in "$MYSQL_BIN" openssl sha256sum tar gzip mktemp readlink grep find wc sed sort tr; do
  command -v "$command" >/dev/null || { echo "Required command is unavailable: $command" >&2; exit 1; }
done

restore_root="$(readlink -m "$RESTORE_ROOT")"
production_root="$(readlink -m "$PRODUCTION_APP_ROOT")"
[[ "$restore_root" == /* && "$production_root" == /* ]] || { echo "Application paths must be absolute." >&2; exit 1; }
[[ "$restore_root" != "/" && "$restore_root" != "$HOME" && "$restore_root" != "$production_root" ]] || {
  echo "Refusing unsafe restore root: $restore_root" >&2
  exit 1
}
[[ "$restore_root/" != "$production_root/"* && "$production_root/" != "$restore_root/"* ]] || {
  echo "Restore and production roots must be separate directory trees." >&2
  exit 1
}
if [[ -e "$restore_root" ]]; then
  [[ -d "$restore_root" && -z "$(find "$restore_root" -mindepth 1 -maxdepth 1 -print -quit)" ]] || {
    echo "RESTORE_ROOT must be absent or empty." >&2
    exit 1
  }
else
  mkdir -p "$restore_root"
fi
chmod 700 "$restore_root"

work="$(mktemp -d)"
cleanup() { rm -rf "$work"; }
trap cleanup EXIT

(
  cd "$(dirname "$artifact")"
  sha256sum -c "$(basename "$artifact").sha256"
)
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 \
  -pass "file:$key_file" -in "$artifact" -out "$work/payload.tar.gz"
pos_check_payload "$work"
expected_tables="$(wc -l < "$work/tables.txt" | tr -d '[:space:]')"
grep -Fxq "database=$PRODUCTION_DB_DATABASE" "$work/backup-info.txt" || {
  echo "Archive is for a different database." >&2; exit 1;
}

revision="$(grep -E '^revision=[0-9a-f]{40}$' "$work/backup-info.txt" | cut -d= -f2)"
created_at="$(grep -E '^created_at=[0-9]{8}T[0-9]{6}Z$' "$work/backup-info.txt" | cut -d= -f2)"
[[ "$revision" =~ ^[0-9a-f]{40}$ && "$created_at" =~ ^[0-9]{8}T[0-9]{6}Z$ ]] || {
  echo "Backup metadata is invalid." >&2
  exit 1
}

mysql_options="$work/mysql-client.cnf"
escaped_password="${RESTORE_DB_PASSWORD//\\/\\\\}"
escaped_password="${escaped_password//\"/\\\"}"
cat > "$mysql_options" <<EOF
[client]
host=$RESTORE_DB_HOST
port=$RESTORE_DB_PORT
user=$RESTORE_DB_USERNAME
password="$escaped_password"
EOF

pos_restore_count() {
  "$MYSQL_BIN" --defaults-extra-file="$mysql_options" -Nse "$1" "$RESTORE_DB_DATABASE" | tr -d '[:space:]'
}
# The target must be empty, including views and objects independent of tables.
existing_objects="$(pos_restore_count "SELECT
  (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()) +
  (SELECT COUNT(*) FROM information_schema.routines WHERE routine_schema = DATABASE()) +
  (SELECT COUNT(*) FROM information_schema.events WHERE event_schema = DATABASE())")"
[[ "$existing_objects" == "0" ]] || {
  echo "Restore database must exist and be empty (no tables, views, routines or events)." >&2
  exit 1
}

tar -xzf "$work/runtime.tar.gz" -C "$restore_root"
if [[ -f "$restore_root/.env" ]]; then
  mv "$restore_root/.env" "$restore_root/.env.production-reference"
  chmod 600 "$restore_root/.env.production-reference"
fi
printf '%s\n' \
  'This is an isolated restore. Create a separate .env with disposable database and URL settings before running Laravel.' \
  > "$restore_root/RESTORE_README.txt"
gzip -dc "$work/database.sql.gz" | "$MYSQL_BIN" --defaults-extra-file="$mysql_options" "$RESTORE_DB_DATABASE"

restored_tables="$(pos_restore_count "SELECT COUNT(*) FROM information_schema.tables
  WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'")"
[[ "$restored_tables" == "$expected_tables" ]] || {
  echo "Restored table count does not match the dump." >&2; exit 1;
}
artifact_hash="$(sha256sum "$artifact" | cut -d' ' -f1)"
completed_at="$(date -u +%Y%m%dT%H%M%SZ)"
cat > "$restore_root/RESTORE_EVIDENCE.txt" <<EOF
archive=$(basename "$artifact")
archive_sha256=$artifact_hash
backup_created_at=$created_at
restore_completed_at=$completed_at
revision=$revision
database=$RESTORE_DB_DATABASE
production_database=$PRODUCTION_DB_DATABASE
production_env_quarantined=true
restored_tables=$restored_tables
EOF
chmod 600 "$restore_root/RESTORE_EVIDENCE.txt" "$restore_root/RESTORE_README.txt"
echo "Isolated restore completed at $restore_root (revision $revision)."
