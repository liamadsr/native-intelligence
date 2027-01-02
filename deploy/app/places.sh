#!/usr/bin/env bash
#
# The two lists that turn a visitor's connection into a town, and say whether it is
# a computer in a data center (web/src/lib/site-visits/places.ts). DB-IP's Lite lists,
# free, CC BY 4.0: the Visitors page names and links DB-IP, which the license asks for.
# They come out once a month. Run it by hand once, then monthly (README.md, "Website
# visitors"). The app opens the new files by itself within ten minutes.
#
#   ./places.sh            # into VISITOR_PLACES from .env, or ./places
#   ./places.sh <folder>
#
# It asks db-ip.com for two files and sends it nothing. What is there stays until the
# new file is whole and readable.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

from_env() { [ -f .env ] && sed -n 's/^VISITOR_PLACES=//p' .env | tail -1 | tr -d '"'"'" || true; }
to="${1:-$(from_env)}"
to="${to:-./places}"
mkdir -p "$to"
work="$(mktemp -d "$to/.new.XXXXXX")"
trap 'rm -rf "$work"' EXIT

# This month's, or last month's in the first days of a month.
this="$(date -u +%Y-%m)"
last="$(date -u -d "$(date -u +%Y-%m-01) -1 day" +%Y-%m 2>/dev/null || date -u -v1d -v-1d +%Y-%m)"

fetch() { # <DB-IP's name> <ours> <the least it can weigh, in bytes>
  local name="$1" ours="$2" least="$3" month size
  for month in "$this" "$last"; do
    if curl -fsS --proto '=https' --max-time 600 --retry 3 -o "$work/$ours.gz" "https://download.db-ip.com/free/$name-$month.mmdb.gz"; then
      gzip -dc "$work/$ours.gz" > "$work/$ours"
      size="$(wc -c < "$work/$ours" | tr -d ' ')"
      # The mark every list of this kind ends with, and a size no half file has.
      if [ "$size" -lt "$least" ] || ! tail -c 131072 "$work/$ours" | LC_ALL=C grep -aq 'MaxMind.com'; then
        echo "places: $name-$month is not a whole list ($size bytes). The old one stays." >&2
        return 1
      fi
      chmod 644 "$work/$ours"
      mv -f "$work/$ours" "$to/$ours"
      echo "places: $ours is $name-$month ($size bytes)"
      return 0
    fi
  done
  echo "places: $name could not be fetched. The old one stays." >&2
  return 1
}

failed=0
fetch dbip-city-lite city.mmdb 20000000 || failed=1
fetch dbip-asn-lite networks.mmdb 2000000 || failed=1
exit "$failed"
