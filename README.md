# PixelForge

Eleven free, browser-based effect generators for photos and video. Upload an
image or a clip, pick an effect, adjust a few sliders, export. No sign-up,
no upload to a server, no watermark — every effect runs on-device with the
Canvas, `MediaRecorder`, and Web Audio APIs already built into the browser.
Because there's no backend doing the work, there's no per-user cost, which
is what makes it realistic to give away for free.

Inspired by the general idea behind [artkit.cc](https://artkit.cc) — a kit
of small, purpose-built creative tools (halftone, glitch, ASCII, blob
tracking...) rather than one general-purpose editor. This is an
independent, from-scratch implementation: its own name, design, and code.
An earlier version of this project shipped a generic crop/adjust/trim
editor instead — that's gone now, in favor of the effect generators below,
which is what this kind of tool is actually supposed to be.

## The 11 modules

| # | Module | What it does |
|---|---|---|
| 01 | **Halftone** | Angled dot-matrix print reproduction — circle/square/diamond dots sized by darkness |
| 02 | **ASCII** | Live text-art rendering, mono ink or full source color, three character sets |
| 03 | **Dither** | Ordered Bayer or Floyd–Steinberg error-diffusion dithering, optional pixel-art chunking |
| 04 | **ReColor** | Duotone gradient-map recoloring with an optional slow hue drift |
| 05 | **Blocks** | Lego-style mosaic with beveled edges and raised studs |
| 06 | **PointerFill** | Binarizes the image, fills the bright side with a tiled glyph pattern |
| 07 | **Blur Studio** | Linear, radial-zoom, and wave blur modes |
| 08 | **Glitch** | Channel-shift, film grain, scanlines, and datamosh-style block corruption |
| 09 | **Glass** | Displaces pixels through a stable, seeded noise field for a glass-refraction look |
| 10 | **Droste** | Recursive picture-in-picture zoom tunnel |
| 11 | **BlobTrace** | Finds high-contrast points and connects them into a tracking-style network |

All 11 accept **both images and video**. Video effects re-render every
frame live, and export to WebM (with audio) via `MediaRecorder` — see
"Known limitations" below for what that trade-off costs you.

**Not included yet: PulseSync** (audio beat-reactive pulse/flash effects,
artkit's TriggerWave). It's marked "Soon" on the homepage rather than left
out silently. The other 11 effects only need an image or video frame as
input; PulseSync additionally needs a real-time audio-analysis pipeline
(FFT-based beat detection) feeding a modulation value into a render loop,
which is a genuinely separate subsystem rather than another drop-in effect
module. It's a natural next module to add using the same architecture (see
"Adding a new effect" below) — it just isn't rushed into this pass.

## Quick start

No build step. Open `index.html` directly, or serve the folder:

```bash
npx serve .
# or
python3 -m http.server 8000
```

Deploy for free on GitHub Pages, Netlify, Vercel, or Cloudflare Pages —
it's a static site, drag-and-drop or connect-the-repo is all any of them need.

## Architecture: one engine, many effect modules

Instead of one hand-written HTML+JS page per tool (11 nearly-identical
copies of "upload zone, sliders, canvas, export"), every tool page is a
~15-line shell that loads a shared engine plus one effect module:

```
pixelforge/
├── index.html                    # Gallery — 11 module cards + a live Glitch demo in the hero
├── css/
│   ├── variables.css             # Design tokens
│   ├── base.css                  # Resets + shared components (buttons, toggles, sliders)
│   ├── home.css                  # Landing page
│   └── studio.css                # Shared tool-page shell (transport bar, stage, rail, timeline)
├── js/
│   ├── utils/
│   │   ├── dom-utils.js          # $ helpers, drag-and-drop wiring, rAF throttle
│   │   ├── canvas-utils.js       # Image loading, scratch-canvas caching, clampInt
│   │   ├── noise.js              # Seeded PRNG + smooth value-noise field (used by Glass)
│   │   └── download.js           # Canvas/Blob → saved file helpers
│   ├── effects/
│   │   ├── registry.js           # PF.Effects.register()/.get() + the MOD.XX display order
│   │   ├── halftone.js
│   │   ├── ascii.js
│   │   ├── dither.js
│   │   ├── recolor.js
│   │   ├── blocks.js
│   │   ├── pointerfill.js
│   │   ├── blur-studio.js
│   │   ├── glitch.js
│   │   ├── glass.js
│   │   ├── droste.js
│   │   └── blobtrace.js
│   ├── studio-engine.js          # THE shared engine — upload, param rail, render loop, export
│   └── home.js                   # Hero canvas (calls the real glitch.js apply(), not a copy)
└── tools/
    └── <effect-id>/index.html    # ~15 lines: load engine + one effect module, call mount()
```

Every effect module registers itself with a small schema:

```js
PF.Effects.register({
  id: 'halftone',
  name: 'Halftone',
  tagline: 'Retro angled dot-matrix printing patterns.',
  accepts: ['image', 'video'],
  params: [
    { key: 'cellSize', label: 'Dot spacing', type: 'range', min: 4, max: 32, default: 10 },
    { key: 'shape', label: 'Dot shape', type: 'select', options: ['circle', 'square', 'diamond'], default: 'circle' },
    { key: 'ink', label: 'Ink', type: 'color', default: '#0b0c10' },
    { key: 'invert', label: 'Invert', type: 'toggle', default: false },
    // ...
  ],
  presets: { newsprint: { cellSize: 8, shape: 'circle', /* ... */ } },
  apply(ctx, source, w, h, params, timeMs) {
    // draw the effect onto ctx, reading from `source` (a <canvas> for
    // images, the live <video> element for video) at size w×h.
  },
});
```

`studio-engine.js` reads that schema and builds everything: the upload
zone, one rail control per param (range/select/toggle/color), the preset
row, the live preview loop (event-driven for images, a continuous
`requestAnimationFrame` loop for video so param changes never need to
explicitly trigger a redraw), the trim timeline, and WebM export.

Every file still has header comments on its role and inline
`PROBLEM:`/`SOLUTION:` notes at the genuinely tricky parts — the video
export audio graph, why pixelation/halftone downscale-then-upscale instead
of looping pixels, why Glass pre-expands its noise field instead of
sampling it per-pixel, why BlobTrace's point-selection is a deliberately
simplified stand-in for real blob detection, and so on.

## Adding a new effect

This is now the entire process:

1. Create `js/effects/your-effect.js`. Write one `apply(ctx, source, w, h, params, timeMs)` function and call `PF.Effects.register({...})` with your param schema.
2. Create `tools/your-effect/index.html` — copy any existing tool page and change the effect id and `<title>` (two lines).
3. Add `'your-effect'` to the `ORDER` array in `js/effects/registry.js`.
4. Add a `.module-card` to `index.html`'s gallery grid.

No changes to `studio-engine.js` required for a typical slider/select/color/toggle effect.

## Known limitations

- **Video export re-encodes to WebM (VP8/VP9 + Opus)**, not a lossless cut
  of the original file — there's no server-side `ffmpeg` here, so trimming
  works by re-recording the trimmed playback range live via
  `MediaRecorder`. Very old browsers (older Safari especially) may not
  support in-browser video export at all; affected tools detect this and
  disable Export with an explanation instead of failing silently.
- **Working resolution is capped** (1800px longest side for images, 720px
  for video) to keep live preview smooth, especially for the per-pixel
  effects (Glitch, Glass, ReColor, Dither) and the effects that redraw
  every grid cell individually (Halftone, ASCII, Blocks). Exports come
  from that working resolution.
- **ASCII and Floyd–Steinberg Dither are the two heaviest effects on
  video** — ASCII because each character cell costs one `fillText()` call,
  Floyd–Steinberg because error diffusion is inherently sequential
  (each pixel depends on the one before it, so it can't be parallelized
  the way the rest of these effects can). Both still run, but may not
  hold a smooth live framerate on longer or larger clips.
- **BlobTrace is not real computer-vision blob detection** (no SIFT,
  optical flow, or similar) — it's a lightweight, honest approximation
  (coarse-grid local-contrast scoring + greedy point selection), chosen
  specifically because it's cheap enough to rerun on every video frame.
  See the comments in `effects/blobtrace.js` for the actual algorithm.
- **No EXIF orientation parsing** for photo uploads — most phones already
  bake orientation into the pixels on export/share, so this mostly affects
  raw camera-roll originals viewed sideways.

## License

MIT — see `LICENSE`. Use it, fork it, sell hosting for it, whatever's
useful to you.
