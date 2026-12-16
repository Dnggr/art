#!/usr/bin/env bash
# Sourced by the test scripts: sets $HS to a headless Chromium binary.
# Looks in the Playwright cache, then a system-wide Playwright install,
# then for chromium/chrome on PATH. Override with HS=/path/to/chrome.
if [ -z "${HS:-}" ]; then
  for c in ~/.cache/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell \
           /opt/pw-browsers/chromium_headless_shell-*/*/chrome-headless-shell \
           "$(command -v chromium 2>/dev/null)" "$(command -v chromium-browser 2>/dev/null)" "$(command -v google-chrome 2>/dev/null)"; do
    if [ -n "$c" ] && [ -x "$c" ]; then HS=$c; break; fi
  done
fi
if [ -z "${HS:-}" ]; then echo "No headless Chromium found; set HS=/path/to/chrome" >&2; exit 2; fi
