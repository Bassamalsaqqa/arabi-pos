#!/usr/bin/env bash
set -euo pipefail
umask 077

artifact="${1:-}"
key_file="${2:-}"
[[ -f "$artifact" && -f "$artifact.sha256" && -r "$key_file" ]] || {
  echo "Usage: $0 /path/arabi-pos_TIMESTAMP.tar.gz.enc /path/backup.key" >&2
  exit 1
}

for command in openssl sha256sum tar gzip mktemp; do
  command -v "$command" >/dev/null || { echo "Required command is unavailable: $command" >&2; exit 1; }
done

work="$(mktemp -d)"
cleanup() { rm -rf "$work"; }
trap cleanup EXIT

(
  cd "$(dirname "$artifact")"
  sha256sum -c "$(basename "$artifact").sha256"
)
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 \
  -pass "file:$key_file" -in "$artifact" -out "$work/payload.tar.gz"
tar -xzf "$work/payload.tar.gz" -C "$work"
(
  cd "$work"
  sha256sum -c payload.sha256
  gzip -t database.sql.gz
  tar -tzf runtime.tar.gz >/dev/null
  [[ -s database.sql.gz && -s runtime.tar.gz && -s backup-info.txt ]]
)
echo "Backup integrity and decryption verified: $artifact"
