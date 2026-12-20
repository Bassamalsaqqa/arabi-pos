#!/usr/bin/env bash
set -euo pipefail
umask 077
# shellcheck source=backup-checks.sh
source "$(dirname "$0")/backup-checks.sh"

artifact="${1:-}"
key_file="${2:-}"
[[ -f "$artifact" && -f "$artifact.sha256" && -r "$key_file" ]] || {
  echo "Usage: $0 /path/arabi-pos_TIMESTAMP.tar.gz.enc /path/backup.key" >&2
  exit 1
}

for command in openssl sha256sum tar gzip mktemp sed wc sort grep tr; do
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
pos_check_payload "$work"
echo "Backup integrity and decryption verified: $artifact"
