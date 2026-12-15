# PixelForge Variety and Highlights Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Smarter preset-aware Randomize, a "Surprise me" entry point, four new niche tools, and a "Best of PixelForge" strip on the home page.

**Architecture:** Plain static site, no build. Effects register with `PF.Effects.register({...})` (see `js/effects/registry.js` for the module shape); each tool is a tiny page under `tools/<id>/index.html` that calls `PF.Studio.mount('<id>')`. Tests are a browser smoke page run in headless Chromium against a local static server.

**Tech Stack:** Vanilla JS (IIFE modules on `window.PF`), Canvas 2D, Python `http.server`, Playwright's cached `chrome-headless-shell`.

**Spec:** `docs/superpowers/specs/2026-12-15-pixelforge-variety-and-highlights-design.md`

## Global Constraints
- No backend, no build step, no new dependencies.
- Each new tool's default output is a finished, recognizable craft, not a generic filter.
- Every new tool accepts `['image', 'video']` and has 3–4 presets.
- Tool count copy goes 26 → 30 everywhere it appears (home page, README).
- Highlight previews respect `prefers-reduced-motion` and only animate while visible.

## Review Focus
- Very small or very wide/tall sources (e.g. 64×64, 2000×300): new tools must not throw or draw nothing. → smoke test renders each new tool at 64×64 and 1600×300.
- Tools without presets (Slit-Scan, Time Stack): Randomize must still work (slider-only roll). → `rollParams` test with a preset-less module.
- A preset that only sets some keys: the roll must keep every param key present and in range. → `rollParams` range test.
- `#surprise` arriving together with real share-hash params: share params win, no randomize. → engine check in Task 2.
- Video sources: new tools run per frame; must not allocate huge buffers every frame. → cache scratch canvases by size (review item, Task 3–6).

## How to run the tests (used by every task)
```bash
cd /home/smnn/programming/webdev/art
python3 -m http.server 8765 >/dev/null 2>&1 & SERVER=$!
HS=$(ls -d ~/.cache/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell | head -1)
"$HS" --headless --virtual-time-budget=20000 --dump-dom http://localhost:8765/tests/smoke.html | grep -oE 'RESULT:[^<]*'
kill $SERVER
```
Pass = `RESULT: PASS n/n`. Failures print `FAIL <name>: <reason>` lines above the result in the DOM (grep `FAIL` too).

---

### Task 1: Smoke test page + preset-aware roll

**Files:**
- Create: `tests/smoke.html`, `tests/smoke.js`, `js/utils/roll.js`
- Modify: `js/studio-engine.js` (`randomize()`, ~line 795), every `tools/*/index.html` (add `<script src="../../js/utils/roll.js"></script>` before `studio-engine.js`)

**Interfaces:**
- Produces: `PF.rollParams(mod, current, rand = Math.random) -> object`. Pure. Returns a full new params object.
- Produces: `tests/smoke.js` exposes `test(name, fn)` and a `renders(mod, params, w, h)` helper returning `true` if the output canvas is not one flat color; results written as `<pre id="out">` lines and a final `RESULT: PASS|FAIL x/y`.

- [ ] **Step 1: Write failing tests in `tests/smoke.js`** (loaded by `tests/smoke.html` after all `js/utils/*.js` and all `js/effects/*.js`)
  - `rollParams keeps every key in range`: for each registered mod, 50 rolls with seeded rand; every `range` param within `[min,max]`, every `select` value in `options`, every key present.
  - `rollParams lands on presets`: for `halftone` with a seeded rand over 40 rolls, at least 2 distinct preset names are "matched" (all preset keys of that preset equal, sliders excluded by jitter—compare select/toggle/color keys only).
  - `rollParams works without presets`: for `slitscan`, returns all keys, no throw.
  - `every tool renders`: for every mod in `PF.Effects.ORDER`, defaults on the 640×400 doodle (`PF.sketch.drawDoodle`), `renders()` true, no throw.
- [ ] **Step 2: Run tests — expect FAIL** (`PF.rollParams` undefined).
- [ ] **Step 3: Implement `PF.rollParams` in `js/utils/roll.js`.** If `mod.presets` exists: with p=0.75 pick a random preset and `Object.assign` it onto defaults, else keep `current`. Then: `range` params jitter ±15% of `(max-min)` around the base value, snapped to step, clamped; `select` params NOT set by the chosen preset re-roll with p=0.35; `toggle` flips with p=0.2; `color` params get a contrasting pair from the engine's `COLOR_PAIRS` only when no preset was chosen (move `COLOR_PAIRS` to `PF.COLOR_PAIRS` in roll.js and have the engine read it).
- [ ] **Step 4: Replace the body of `randomize()`** with `state.params = PF.rollParams(mod, state.params); syncControls(); markActivePreset(); requestPreview(); commit();` and add the script tag to all tool pages (`sed` over `tools/*/index.html`).
- [ ] **Step 5: Run tests — expect PASS.**
- [ ] **Step 6: Commit** `"Randomize lands on presets, plus smoke test page"`.

### Task 2: Surprise me

**Files:**
- Modify: `js/studio-engine.js` (mount, near `readHashParams` use at ~line 324), `index.html` (hero actions), `js/home.js`

**Interfaces:**
- Consumes: `PF.rollParams`.
- Produces: URL contract `tools/<id>/index.html#surprise`.

- [ ] **Step 1: Engine.** On mount, if `location.hash === '#surprise'`: clear the hash with `history.replaceState`, `state.params = PF.rollParams(mod, defaults)`, and call `loadSample()` so something is on screen. Any other hash keeps today's behavior (share params win).
- [ ] **Step 2: Home.** Add `<button class="btn" id="btn-surprise">Surprise me</button>` to `.hero-actions`; `home.js` picks a random id from `PF.Effects.ORDER` and navigates to `tools/<id>/index.html#surprise`.
- [ ] **Step 3: Verify in headless Chromium:** `--dump-dom http://localhost:8765/tools/halftone/index.html#surprise` contains `Sample doodle` and the URL hash is cleared (check via a smoke test that opens it in an iframe and reads `contentWindow.location.hash === ''`). Add that as test `surprise opens sample and clears hash`.
- [ ] **Step 4: Run tests — PASS. Commit** `"Surprise me: random tool, random roll"`.

### Tasks 3–6: New tools (one task each)

Same shape for each; per-tool specifics below.

**Files (per tool `<id>`):**
- Create: `js/effects/<id>.js`, `tools/<id>/index.html` (copy `tools/halftone/index.html`, swap title, effect script and mount id)
- Modify: `js/effects/registry.js` (`GROUPS`, `NAMES`), `index.html` (card in the right group + `<script>` tag), `tests/smoke.html` (script tag)

**Interfaces:** module object per `registry.js` JSDoc; `apply(ctx, source, w, h, params, timeMs, info)`.

- [ ] **Step 1: Add tests** `<id> renders defaults`, `<id> renders every preset`, `<id> survives 64x64 and 1600x300` (no throw, `renders()` true).
- [ ] **Step 2: Run — FAIL** (module not registered).
- [ ] **Step 3: Implement the module + page + registry/home entries.**
- [ ] **Step 4: Run — PASS.** Also open the tool page in headless Chromium with `#surprise` and confirm no console errors (`--enable-logging=stderr --v=0` and grep for `Uncaught`).
- [ ] **Step 5: Commit** `"New tool: <Name>"`.

| Task | id | Name | Group | Default look | Presets |
|---|---|---|---|---|---|
| 3 | `linocut` | Linocut | Print and paper | Posterize to 2 levels with a smoothed threshold; white areas carry gouge strokes that follow the image's gradient direction (flow field from Sobel), black ink with mottled texture (`PF.noise`), off-white laid paper, small signature/edition number "3/20" in pencil | `black ink`, `two-color` (red + black, offset), `woodcut` (coarse grain lines), `gold on navy` |
| 4 | `embroidery` | Embroidery Patch | Print and paper | Reduce to 6 colors (median-cut, reuse pattern from `spreadsheet.js`); fill each region cell-by-cell with short satin stitches angled per region, thread sheen gradient per stitch, slight shadow; round patch with merrowed (overcast) border on twill background | `round patch`, `hoop sampler` (cream linen, no border), `varsity chenille` (fuzzy loops), `denim jacket` |
| 5 | `patent` | Patent Drawing | Print and paper | Edges (Sobel) as thin black lines + stipple dots for shading on aged paper; sheet border, "FIG. 1", 4–6 numbered leader lines to detailed spots, header "Patent No." line and title text param | `patent sheet`, `blueprint` (white on blue), `technical manual` (crisp, no aging), `da vinci notebook` (sepia, mirrored caption) |
| 6 | `mosaic` | Mosaic Floor | Pixels and glitches | Jittered grid of small irregular tesserae (4–6 sided polygons), colors snapped to an earthy stone palette, per-tile shading and chips, grey grout, decorative guilloche border band | `roman floor`, `byzantine gold` (gold + deep blues), `subway tile` (white/black clean), `pebble beach` (rounded stones) |

Each tool exposes params for at least: detail/size (range), palette or ink (select or colors), one texture amount (range), plus any text param named in the table. Cache scratch canvases and noise by `w×h` across frames.

### Task 7: Best of PixelForge strip + copy

**Files:**
- Modify: `index.html` (new `<section class="highlights container" aria-label="Best of PixelForge">` between hero and `#tools`; counts 26→30), `css/home.css`, `js/home.js`, `README.md`

- [ ] **Step 1: Add test** `highlight previews draw`: smoke page loads `index.html` in an iframe and checks four `.highlight canvas` elements exist and are non-flat after 2 s.
- [ ] **Step 2: Run — FAIL.**
- [ ] **Step 3: Build the strip.** Four cards, each a canvas + heading + one line + link:
  1. **Moves to the beat**: PulseSync on the doodle with a synthetic beat (`info.audio` with a 120 BPM bass pulse) → `tools/pulsesync/`.
  2. **Point your camera**: CCTV with live clock → `tools/lens/`.
  3. **Share your exact look**: Stained Glass thumbnail cycling presets every 2 s, caption "Every look has its own link" → `tools/cells/`.
  4. **30 art forms, all on your device**: cycles through the 4 new tools every 2 s → `#tools`.
  Animate with one rAF loop that only runs cards visible via `IntersectionObserver`; static single frame under `prefers-reduced-motion`. Add `Surprise me` button at the strip's end too.
- [ ] **Step 4: Update copy:** "Twenty-six" → "Thirty" in `index.html`, README tool tables gain the 4 new rows, README mentions Surprise me and preset-aware Randomize.
- [ ] **Step 5: Run — PASS. Commit** `"Home: Best of PixelForge strip, 30 tools"`.

### Task 8: Ship

- [ ] **Step 1:** Full smoke run PASS.
- [ ] **Step 2:** `git push` (deploys via Vercel Git integration). `vercel ls` shows Ready; `curl -s -o /dev/null -w "%{http_code}" https://pixelforgeart.vercel.app/tools/linocut/index.html` → `200`.
