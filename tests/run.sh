#!/usr/bin/env bash
# Runs tests/smoke.html in headless Chromium against a local static server.
# Prints FAIL lines and the final "RESULT: PASS|FAIL x/y"; exits non-zero on failure.
cd "$(dirname "$0")/.." || exit 1
PORT=${PORT:-8765}
python3 -m http.server "$PORT" >/dev/null 2>&1 & SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
sleep 0.6
. tests/browser.sh
OUT=$("$HS" --headless --no-sandbox --virtual-time-budget=60000 --dump-dom "http://localhost:$PORT/tests/smoke.html" 2>/dev/null)
echo "$OUT" | grep -oE '(FAIL [^<]*|RESULT:[^<]*)' | sed 's/&lt;/</g;s/&gt;/>/g;s/&amp;/\&/g'
echo "$OUT" | grep -q 'RESULT: PASS'
