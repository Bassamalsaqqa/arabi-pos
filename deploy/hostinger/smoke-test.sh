#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${1:-https://pos.palsync.net}"
health="$(curl --fail --silent --show-error --max-time 15 "$BASE_URL/api/v1/health")"
echo "$health" | grep -q '"status":"ok"' || { echo "Health payload is invalid." >&2; exit 1; }
curl --fail --silent --show-error --max-time 15 "$BASE_URL/login" | grep -qi '<div id="root"></div>'
not_found="$(curl --silent --show-error --max-time 15 --write-out $'\n%{http_code}' "$BASE_URL/api/v1/does-not-exist")"
test "${not_found##*$'\n'}" = "404"
echo "${not_found%$'\n'*}" | grep -q '"error"'
echo "Smoke test passed for $BASE_URL"
