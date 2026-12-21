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

# Only grep status 1 means no match. A read error must fail validation.
pos_grep_no_match() {
  if grep "$@"; then
    return 1
  else
    [[ $? -eq 1 ]]
  fi
}

# Bash ignores errexit when callers test this function in an if condition.
pos_check_payload() (
  set -o pipefail
  local entries
  CDPATH='' cd -- "$1" || return 1
  tar -tzf payload.tar.gz | LC_ALL=C sort > files.txt || return 1
  entries="$(cat files.txt)" || return 1
  [[ "$entries" == $'backup-info.txt\ndatabase.sql.gz\npayload.sha256\nruntime.tar.gz' ]] || {
    echo "Unexpected backup contents." >&2; return 1;
  }
  tar -tvzf payload.tar.gz > attributes.txt || return 1
  pos_grep_no_match -Evq '^-' attributes.txt || {
    echo "Backup manifest requires regular files." >&2; return 1
  }
  tar -xzf payload.tar.gz || return 1
  sha256sum -c payload.sha256 || return 1
  tar -tzf runtime.tar.gz > runtime-files.txt || return 1
  tar -tvzf runtime.tar.gz > runtime-attributes.txt || return 1
  pos_grep_no_match -Evq '^[-d]' runtime-attributes.txt || {
    echo "Runtime archive requires regular files and directories." >&2; return 1
  }
  if ! grep -Fxq '.env' runtime-files.txt || ! grep -Fxq 'storage/app/' runtime-files.txt; then
    echo "Missing runtime configuration or storage." >&2; return 1
  fi
  if ! pos_grep_no_match -Evq '^(\.env|storage/app/.*)$' runtime-files.txt ||
     ! pos_grep_no_match -Eq '(^|/)\.\.(/|$)' runtime-files.txt; then
    echo "Unexpected runtime archive path." >&2; return 1
  fi
  pos_dump_tables . >/dev/null
)
