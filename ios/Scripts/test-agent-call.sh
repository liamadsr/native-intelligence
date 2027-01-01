#!/bin/bash
# The rules of a call with the agent (Core/Models/AgentCall), built and run on the Mac.
set -euo pipefail
cd "$(dirname "$0")/.."
TASK_TMP=$(mktemp -d /tmp/ni-agent-call.XXXXXX)
trap 'rm -rf "$TASK_TMP"' EXIT
swiftc -module-cache-path "$TASK_TMP/modules" Core/Models/AgentCall/*.swift Tests/AgentCall/AgentCallTests.swift -o "$TASK_TMP/tests"
"$TASK_TMP/tests"
