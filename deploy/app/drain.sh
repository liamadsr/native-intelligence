#!/usr/bin/env bash
# Stops one old container of a roll-out and says what it waits for: deploy.sh runs it
# for each old worker container once the new one is healthy.
#
#   drain.sh <container id> <grace seconds>
#
# The worker runs the app's live calls: the person's own phone calls and the meeting
# agent's meetings (web/src/app/api/calls/live/route.ts, routed to the worker by
# proxy/Caddyfile). Liam, 11-30: "go with the quick fix for meetings during deploys"
# (docs/plans/agent-joins-meetings.md §9, option B). On SIGTERM the server stops taking
# requests, finishes the ones in flight and the work they left running (each call's
# bridge), then exits. So the stop takes as long as the longest call it still holds,
# and no longer: a worker holding no call stops as soon as its last request is answered,
# as before.
#
# Each running call leaves one file in /tmp/ni-live-calls in its container
# (web/src/lib/calls/in-flight.ts). This counts them before the stop and every
# DRAIN_REPORT_SECONDS while it waits, so the person rolling out knows why it is slow
# and that `deploy.sh --now` cuts them instead. The grace is the most it waits:
# Docker kills what is still running then.
set -euo pipefail

id="${1:?container id}"
grace="${2:?grace seconds}"
every="${DRAIN_REPORT_SECONDS:-60}"

ts() { date -u +%H:%M:%S; }

# How many calls the container still holds; 0 when it can't be asked (stopped already).
live_calls() {
	docker exec "$id" sh -c 'ls -1 /tmp/ni-live-calls 2>/dev/null | wc -l' 2>/dev/null | tr -d ' \n' || true
}

calls() {
	if [ "$1" = 1 ]; then echo "1 live call"; else echo "$1 live calls"; fi
}

n="$(live_calls)"
n="${n:-0}"
if [ "$n" -gt 0 ] 2>/dev/null; then
	echo "$(ts) waiting for $(calls "$n") (meetings, phone calls) to end in the old container, for up to $((grace / 60)) min. Run deploy.sh with --now to cut them instead."
fi

docker stop -t "$grace" "$id" >/dev/null &
stopping=$!
waited=0
while kill -0 "$stopping" 2>/dev/null; do
	sleep 1
	waited=$((waited + 1))
	if [ $((waited % every)) -eq 0 ]; then
		n="$(live_calls)"
		n="${n:-0}"
		[ "$n" -gt 0 ] 2>/dev/null && echo "$(ts) still waiting for $(calls "$n") to end ($((waited / 60)) min so far)"
	fi
done
wait "$stopping"
docker rm "$id" >/dev/null
