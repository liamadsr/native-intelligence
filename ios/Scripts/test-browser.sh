#!/bin/bash
# The rules of the agent's browser on the phone (Core/Models/Browser), built and run on the Mac.
set -euo pipefail
cd "$(dirname "$0")/.."
TASK_TMP=$(mktemp -d /tmp/ni-browser.XXXXXX)
trap 'rm -rf "$TASK_TMP"' EXIT
swiftc -module-cache-path "$TASK_TMP/modules" Core/Models/Browser/*.swift Tests/Browser/BrowserTests.swift -o "$TASK_TMP/tests"
"$TASK_TMP/tests"
