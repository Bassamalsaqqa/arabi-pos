#!/usr/bin/env bash
set -euo pipefail
umask 077
# shellcheck source=backup-checks.sh
source "$(dirname "$0")/backup-checks.sh"

ENV_FILE="${ARABI_POS_BACKUP_ENV:-$HOME/.config/arabi-pos/backup.env}"
[[ -r "$ENV_FILE" ]] || { echo "Cannot read backup configuration: $ENV_FILE" >&2; exit 1; }
permissions="$(stat -c '%a' "$ENV_FILE")"
(( (8#$permissions & 8#077) == 0 )) || { echo "Backup configuration must not be group/world accessible." >&2; exit 1; }

set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

: "${DB_HOST:?}" "${DB_PORT:?}" "${DB_DATABASE:?}" "${DB_USERNAME:?}" "${DB_PASSWORD:?}"
: "${APP_ROOT:?}" "${LOCAL_BACKUP_DIR:?}" "${BACKUP_ENCRYPTION_KEY_FILE:?}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
BACKUP_ALLOW_LOCAL_ONLY="${BACKUP_ALLOW_LOCAL_ONLY:-false}"
MYSQLDUMP_BIN="${MYSQLDUMP_BIN:-mysqldump}"

[[ "$DB_HOST" =~ ^[A-Za-z0-9._:-]+$ ]] || { echo "Invalid DB_HOST." >&2; exit 1; }
[[ "$DB_PORT" =~ ^[0-9]{1,5}$ ]] || { echo "Invalid DB_PORT." >&2; exit 1; }
[[ "$DB_DATABASE" =~ ^[A-Za-z0-9_][A-Za-z0-9_$.\-]*$ ]] || { echo "Invalid DB_DATABASE." >&2; exit 1; }
[[ "$DB_USERNAME" =~ ^[A-Za-z0-9_][A-Za-z0-9_$.\-]*$ ]] || { echo "Invalid DB_USERNAME." >&2; exit 1; }
[[ "$DB_PASSWORD" != *$'\n'* && "$DB_PASSWORD" != *$'\r'* ]] || { echo "DB_PASSWORD must be one line." >&2; exit 1; }
[[ "$BACKUP_RETENTION_DAYS" =~ ^[1-9][0-9]{0,3}$ ]] || { echo "Invalid BACKUP_RETENTION_DAYS." >&2; exit 1; }
[[ -d "$APP_ROOT/storage/app" && -f "$APP_ROOT/.env" && -f "$APP_ROOT/REVISION" ]] || { echo "APP_ROOT is missing .env, REVISION, or storage/app." >&2; exit 1; }
revision="$(tr -d '[:space:]' < "$APP_ROOT/REVISION")"
[[ "$revision" =~ ^[0-9a-f]{40}$ ]] || { echo "APP_ROOT has an invalid REVISION marker." >&2; exit 1; }
[[ -r "$BACKUP_ENCRYPTION_KEY_FILE" ]] || { echo "Encryption key file is not readable." >&2; exit 1; }
key_permissions="$(stat -c '%a' "$BACKUP_ENCRYPTION_KEY_FILE")"
(( (8#$key_permissions & 8#077) == 0 )) || { echo "Encryption key must not be group/world accessible." >&2; exit 1; }
[[ -s "$BACKUP_ENCRYPTION_KEY_FILE" ]] || { echo "Encryption key file is empty." >&2; exit 1; }
(( $(wc -c < "$BACKUP_ENCRYPTION_KEY_FILE") >= 32 )) || { echo "Encryption key must contain at least 32 bytes." >&2; exit 1; }

for command in "$MYSQLDUMP_BIN" gzip tar openssl sha256sum find mktemp sed wc sort grep tr; do
  command -v "$command" >/dev/null || { echo "Required command is unavailable: $command" >&2; exit 1; }
done

offsite_enabled=false
if [[ -n "${OFFSITE_SSH_HOST:-}" || -n "${OFFSITE_SSH_USER:-}" || -n "${OFFSITE_PATH:-}" ]]; then
  : "${OFFSITE_SSH_HOST:?}" "${OFFSITE_SSH_USER:?}" "${OFFSITE_PATH:?}" "${OFFSITE_SSH_KEY:?}"
  OFFSITE_SSH_PORT="${OFFSITE_SSH_PORT:-22}"
  [[ "$OFFSITE_SSH_HOST" =~ ^[A-Za-z0-9.-]+$ ]] || { echo "Invalid OFFSITE_SSH_HOST." >&2; exit 1; }
  [[ "$OFFSITE_SSH_USER" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "Invalid OFFSITE_SSH_USER." >&2; exit 1; }
  [[ "$OFFSITE_SSH_PORT" =~ ^[0-9]{1,5}$ ]] || { echo "Invalid OFFSITE_SSH_PORT." >&2; exit 1; }
  [[ "$OFFSITE_PATH" =~ ^/[A-Za-z0-9._/-]+$ ]] || { echo "OFFSITE_PATH must be an absolute safe path." >&2; exit 1; }
  [[ -r "$OFFSITE_SSH_KEY" ]] || { echo "Off-site SSH key is not readable." >&2; exit 1; }
  command -v scp >/dev/null && command -v ssh >/dev/null || { echo "scp and ssh are required for off-site upload." >&2; exit 1; }
  offsite_enabled=true
elif [[ "$BACKUP_ALLOW_LOCAL_ONLY" != "true" ]]; then
  echo "Off-site destination is required unless BACKUP_ALLOW_LOCAL_ONLY=true." >&2
  exit 1
fi

mkdir -p "$LOCAL_BACKUP_DIR"
chmod 700 "$LOCAL_BACKUP_DIR"
lock="$LOCAL_BACKUP_DIR/.backup.lock"
mkdir "$lock" 2>/dev/null || { echo "Another backup is already running." >&2; exit 1; }
work="$(mktemp -d "$LOCAL_BACKUP_DIR/.work.XXXXXX")"
cleanup() { rm -rf "$work" "$lock"; }
trap cleanup EXIT

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
base="arabi-pos_${timestamp}"
artifact="$LOCAL_BACKUP_DIR/$base.tar.gz.enc"
checksum="$artifact.sha256"
mysql_options="$work/mysql-client.cnf"
escaped_password="${DB_PASSWORD//\\/\\\\}"
escaped_password="${escaped_password//\"/\\\"}"
cat > "$mysql_options" <<EOF
[client]
host=$DB_HOST
port=$DB_PORT
user=$DB_USERNAME
password="$escaped_password"
EOF

"$MYSQLDUMP_BIN" --defaults-extra-file="$mysql_options" --single-transaction --quick --routines --triggers --hex-blob "$DB_DATABASE" \
  | sed '/^\/\*M!999999\\- enable the sandbox mode \*\/[[:space:]]*$/d' \
  | gzip -9 > "$work/database.sql.gz"
pos_dump_tables "$work" >/dev/null
tar -czf "$work/runtime.tar.gz" -C "$APP_ROOT" .env storage/app
tar -tzf "$work/runtime.tar.gz" >/dev/null
(
  cd "$work"
  sha256sum database.sql.gz runtime.tar.gz > payload.sha256
  printf 'created_at=%s\ndatabase=%s\nrevision=%s\nformat=1\n' "$timestamp" "$DB_DATABASE" "$revision" > backup-info.txt
  tar -czf payload.tar.gz database.sql.gz runtime.tar.gz payload.sha256 backup-info.txt
)
[[ ! -e "$artifact" && ! -e "$checksum" ]] || { echo "This backup timestamp already exists." >&2; exit 1; }
openssl enc -aes-256-cbc -salt -pbkdf2 -iter 200000 -md sha256 \
  -pass "file:$BACKUP_ENCRYPTION_KEY_FILE" -in "$work/payload.tar.gz" -out "$artifact"
(
  cd "$LOCAL_BACKUP_DIR"
  sha256sum "$(basename "$artifact")" > "$(basename "$checksum")"
)

if [[ "$offsite_enabled" == true ]]; then
  remote="$OFFSITE_SSH_USER@$OFFSITE_SSH_HOST"
  ssh_options=(-i "$OFFSITE_SSH_KEY" -p "$OFFSITE_SSH_PORT" -o BatchMode=yes -o StrictHostKeyChecking=yes)
  scp_options=(-i "$OFFSITE_SSH_KEY" -P "$OFFSITE_SSH_PORT" -o BatchMode=yes -o StrictHostKeyChecking=yes)
  ssh "${ssh_options[@]}" "$remote" "mkdir -p '$OFFSITE_PATH'"
  scp "${scp_options[@]}" "$artifact" "$checksum" "$remote:$OFFSITE_PATH/"
  ssh "${ssh_options[@]}" "$remote" "cd '$OFFSITE_PATH' && sha256sum -c '$(basename "$checksum")'"
  ssh "${ssh_options[@]}" "$remote" "find '$OFFSITE_PATH' -maxdepth 1 -type f \\( -name 'arabi-pos_*.tar.gz.enc' -o -name 'arabi-pos_*.tar.gz.enc.sha256' \\) -mtime '+$BACKUP_RETENTION_DAYS' -delete"
fi

find "$LOCAL_BACKUP_DIR" -maxdepth 1 -type f \( -name 'arabi-pos_*.tar.gz.enc' -o -name 'arabi-pos_*.tar.gz.enc.sha256' \) \
  -mtime "+$BACKUP_RETENTION_DAYS" -delete
echo "$artifact"
