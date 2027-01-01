#!/bin/bash
# The days and the search of the Chats page (App/Home/ChatRules.swift), built and run on the Mac.
set -euo pipefail
cd "$(dirname "$0")/.."
TASK_TMP=$(mktemp -d /tmp/ni-chats.XXXXXX)
trap 'rm -rf "$TASK_TMP"' EXIT
swiftc -module-cache-path "$TASK_TMP/modules" App/Home/ChatRules.swift Tests/Chats/ChatRulesTests.swift -o "$TASK_TMP/tests"
"$TASK_TMP/tests"
