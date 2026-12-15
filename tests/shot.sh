#!/usr/bin/env bash
# Usage: tests/shot.sh <fx> [preset] [out.png] — screenshot one effect via tests/preview.html.
cd "$(dirname "$0")/.." || exit 1
PORT=${PORT:-8767}
python3 -m http.server "$PORT" >/dev/null 2>&1 & SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
sleep 0.6
HS=$(ls -d ~/.cache/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell | head -1)
PRE=$(python3 -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1]))' "${2:-}")
OUT=${3:-/tmp/claude-1000/s/693604393706/scratchpad/$1.png}
"$HS" --headless --no-sandbox --hide-scrollbars --window-size=900,600 --virtual-time-budget=5000 --screenshot="$OUT" "http://localhost:$PORT/tests/preview.html?fx=$1&preset=$PRE" >/dev/null 2>&1
echo "$OUT"
