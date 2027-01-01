#!/bin/bash
# The rules of connected apps (Core/Models/Connectors), built and run on the Mac.
set -euo pipefail
cd "$(dirname "$0")/.."
TASK_TMP=$(mktemp -d /tmp/ni-connectors.XXXXXX)
trap 'rm -rf "$TASK_TMP"' EXIT
swiftc -module-cache-path "$TASK_TMP/modules" Core/Models/Connectors/*.swift Tests/Connectors/ConnectorTests.swift -o "$TASK_TMP/tests"
"$TASK_TMP/tests"
