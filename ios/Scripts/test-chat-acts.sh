#!/bin/bash
# The rules of reacting, replying and taking back in the agent chat (Core/Models/ChatActs), built and run on the Mac.
# The bubbles are compared with what the website's own code draws: Tests/ChatActs/make-bubbles.mjs.
set -euo pipefail
cd "$(dirname "$0")/.."
TASK_TMP=$(mktemp -d /tmp/ni-chat-acts.XXXXXX)
trap 'rm -rf "$TASK_TMP"' EXIT
swiftc -module-cache-path "$TASK_TMP/modules" Core/Models/ChatActs/*.swift Core/Models/ChatReplyText.swift Core/Models/LongAnswer.swift Core/Models/AgentCall/SpokenWords.swift Tests/ChatActs/ChatActsTests.swift -o "$TASK_TMP/tests"
"$TASK_TMP/tests" Tests/ChatActs/bubbles.json
