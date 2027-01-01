#!/bin/bash
# The widget’s rules (Shared/Widget/WidgetDay.swift), built and run on the Mac.
set -euo pipefail
cd "$(dirname "$0")/.."
TASK_TMP=$(mktemp -d /tmp/ni-widget.XXXXXX)
trap 'rm -rf "$TASK_TMP"' EXIT
swiftc -module-cache-path "$TASK_TMP/modules" Shared/Widget/WidgetDay.swift Tests/Widget/WidgetDayTests.swift -o "$TASK_TMP/tests"
"$TASK_TMP/tests"
