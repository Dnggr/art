#!/usr/bin/env bash
# Usage: tests/gallery.sh [out.png] [query]
# Screenshots tests/gallery.html (every tool and preset) to a PNG.
# Examples:
#   tests/gallery.sh /tmp/all.png
#   tests/gallery.sh /tmp/new.png 'fx=charcoal,pointillism&src=photo'
cd "$(dirname "$0")/.." || exit 1
. tests/browser.sh
PORT=${PORT:-8768}
OUT=${1:-gallery.png}
python3 -m http.server "$PORT" >/dev/null 2>&1 & SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
sleep 0.6
"$HS" --headless --no-sandbox --hide-scrollbars --window-size=1880,6000 --virtual-time-budget=60000 \
  --screenshot="$OUT" "http://localhost:$PORT/tests/gallery.html?${2:-}" >/dev/null 2>&1
echo "$OUT"
