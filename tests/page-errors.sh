#!/usr/bin/env bash
# Usage: tests/page-errors.sh <path-with-optional-hash>
# Loads one page in headless Chromium and prints uncaught JS errors (none = clean).
cd "$(dirname "$0")/.." || exit 1
PORT=${PORT:-8766}
python3 -m http.server "$PORT" >/dev/null 2>&1 & SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
sleep 0.6
HS=$(ls -d ~/.cache/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell | head -1)
"$HS" --headless --no-sandbox --enable-logging=stderr --v=0 --virtual-time-budget=8000 --dump-dom "http://localhost:$PORT/$1" 2>&1 >/dev/null | grep -iE 'Uncaught|SyntaxError|ReferenceError|TypeError' && exit 1
exit 0
