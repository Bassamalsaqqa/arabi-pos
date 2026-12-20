#!/usr/bin/env bash

# A successful dump command and a valid gzip stream can still contain no tables.
pos_dump_tables() {
  local work="$1" name
  gzip -dc "$work/database.sql.gz" | LC_ALL=C sed -nE 's/^CREATE TABLE (IF NOT EXISTS )?`?([A-Za-z0-9_]+)`?[[:space:]]*\(.*/\2/p' \
    | LC_ALL=C sort -u > "$work/tables.txt" || return 1
  for name in migrations users stores products orders payments cash_drawer_events; do
    grep -Fxq "$name" "$work/tables.txt" || { echo "Missing table in database dump: $name" >&2; return 1; }
  done
  wc -l < "$work/tables.txt" | tr -d '[:space:]'
}

pos_check_payload() {
  local work="$1" entries
  tar -tzf "$work/payload.tar.gz" | LC_ALL=C sort > "$work/files.txt"
  entries="$(cat "$work/files.txt")"
  [[ "$entries" == $'backup-info.txt\ndatabase.sql.gz\npayload.sha256\nruntime.tar.gz' ]] || {
    echo "Unexpected backup contents." >&2; return 1;
  }
  tar -tvzf "$work/payload.tar.gz" > "$work/attributes.txt"
  if grep -Evq '^-' "$work/attributes.txt"; then
    echo "Backup manifest requires regular files." >&2; return 1
  fi
  tar -xzf "$work/payload.tar.gz" -C "$work"
  (
    cd "$work"
    sha256sum -c payload.sha256
    tar -tzf runtime.tar.gz > runtime-files.txt
    tar -tvzf runtime.tar.gz > runtime-attributes.txt
    if grep -Evq '^[-d]' runtime-attributes.txt; then
      echo "Runtime archive requires regular files and directories." >&2; exit 1
    fi
    grep -Fxq '.env' runtime-files.txt && grep -Fxq 'storage/app/' runtime-files.txt || {
      echo "Missing runtime configuration or storage." >&2; exit 1;
    }
    if grep -Evq '^(\.env|storage/app/.*)$' runtime-files.txt || grep -Eq '(^|/)\.\.(/|$)' runtime-files.txt; then
      echo "Unexpected runtime archive path." >&2; exit 1
    fi
  )
  pos_dump_tables "$work" >/dev/null
}
