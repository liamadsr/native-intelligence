#!/usr/bin/env bash
# Puts every customer's website on a host, from our own database: README.md, "Moving".
#   ./fill.sh second     the host in SITES_SECOND_HOST_URL
#   ./fill.sh current    the host in SITES_HOST_URL (it lost its files)
# Run it on the app's server. It reads CRON_SECRET and the app's address from deploy/app/.env.
set -euo pipefail
to="${1:-}"
[[ "$to" == second || "$to" == current ]] || { echo "Usage: $0 second|current" >&2; exit 2; }
env_file="${SITES_APP_ENV:-$(cd "$(dirname "$0")/../app" && pwd)/.env}"
setting() { sed -n "s/^$1=//p" "$env_file" | tail -1 | sed -E "s/^[\"'](.*)[\"']\$/\1/"; }
app="$(setting NEXT_PUBLIC_APP_URL)"; secret="$(setting CRON_SECRET)"
[[ -n "$app" && -n "$secret" ]] || { echo "NEXT_PUBLIC_APP_URL or CRON_SECRET is missing in $env_file" >&2; exit 1; }

after=null; left=0
while :; do
  # The secret goes in through a file descriptor, so it never shows in the process list.
  answer="$(curl -sS --fail-with-body -m 280 -K <(printf 'header = "Authorization: Bearer %s"\n' "$secret") \
    -H 'content-type: application/json' -d "{\"to\":\"$to\",\"after\":$after}" "${app%/}/api/cron/customer-sites/fill")" \
    || { echo "Stopped: $answer" >&2; exit 1; }
  echo "$answer"
  [[ "$answer" == *'"again":[]'* ]] || left=1
  next="$(sed -nE 's/.*"next":("[0-9a-f-]+"|null).*/\1/p' <<<"$answer")"
  [[ -n "$next" && "$next" != null ]] || break
  after="$next"
done
if [[ $left == 1 ]]; then echo "Some sites were changing, or the host didn't take them. Run this again." >&2; exit 1; fi
echo "Every site is on the $to host."
