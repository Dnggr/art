#!/usr/bin/env bash
# Loads the home page and every tool page (plain, and with #surprise so a
# random preset renders on the sample) and fails on any uncaught error or
# an effect that throws. Catches tool pages missing a shared script.
cd "$(dirname "$0")/.." || exit 1
. tests/browser.sh
PORT=${PORT:-8769}
python3 -m http.server "$PORT" >/dev/null 2>&1 & SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
sleep 0.6
fail=0
check() {
  out=$("$HS" --headless --no-sandbox --enable-logging=stderr --v=0 --virtual-time-budget=8000 --dump-dom "http://localhost:$PORT/$1" 2>&1 >/dev/null | grep -iE 'Uncaught|SyntaxError|ReferenceError|TypeError|threw during')
  if [ -n "$out" ]; then echo "FAIL $1"; echo "$out" | head -3; fail=1; fi
}
check index.html
for f in tools/*/index.html; do
  grep -q "PF.Studio.mount" "$f" || continue   # retired tools are redirects
  check "$f"; check "$f#surprise"
done
[ $fail = 0 ] && echo "PAGES: PASS" || { echo "PAGES: FAIL"; exit 1; }
