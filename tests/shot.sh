#!/usr/bin/env bash
# Usage: [SRC=photo] tests/shot.sh <fx> [preset] [out.png] — screenshot one effect via tests/preview.html.
cd "$(dirname "$0")/.." || exit 1
PORT=${PORT:-8767}
python3 -m http.server "$PORT" >/dev/null 2>&1 & SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
sleep 0.6
. tests/browser.sh
PRE=$(python3 -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1]))' "${2:-}")
OUT=${3:-$1.png}
"$HS" --headless --no-sandbox --hide-scrollbars --window-size=900,600 --virtual-time-budget=5000 --screenshot="$OUT" "http://localhost:$PORT/tests/preview.html?fx=$1&preset=$PRE&src=${SRC:-}" >/dev/null 2>&1
echo "$OUT"
