# PixelForge

Free, browser-based photo and video editing tools. No sign-up, no upload to
a server, no watermark — every effect runs on-device with the Canvas,
`MediaRecorder`, and Web Audio APIs already built into the browser. Because
there's no backend doing the work, there's no per-user cost, which is what
makes it realistic to give away for free.

Inspired by the general idea behind [artkit.cc](https://artkit.cc) — a kit
of small, focused, browser-based creative tools rather than one giant
editor. This is an independent, from-scratch implementation: its own name,
design, and code, built to be easy to extend with more tools later.

**Live modules:**
| Module | What it does |
|---|---|
| **Photo Editor** | Crop, rotate/flip, brightness/contrast/saturation/hue/blur, filter presets, draggable text layers, undo/redo, PNG/JPG export |
| **Video Editor** | Trim, live color filters, captions, playback speed/volume, WebM export (video **+ audio**) |
| **Glitch FX** | Pixelate, RGB channel shift, scanlines, film grain |

## Quick start

There is **no build step**. Every page uses classic `<script>` tags (not ES
modules), specifically so this works by just double-clicking `index.html` —
no `npm install`, no bundler, no local server required.

1. Download/clone this folder.
2. Open `index.html` in a modern browser (Chrome, Edge, or Firefox recommended).
3. That's it.

If you'd rather serve it (closer to how it'll behave once deployed), any
static server works, e.g.:

```bash
npx serve .
# or
python3 -m http.server 8000
```

## Deploying it for free

Since this is a static site with zero server-side code, any of these free
tiers works with no configuration:

- **GitHub Pages** — push this repo, enable Pages on the `main` branch.
- **Netlify** / **Vercel** / **Cloudflare Pages** — drag-and-drop this
  folder onto their dashboard, or connect the GitHub repo for auto-deploys.

There's no environment variable or API key to configure — the whole app is
client-side.

## Project structure

```
pixelforge/
├── index.html                  # Landing page (tool gallery + live demo hero)
├── css/
│   ├── variables.css           # Design tokens: colors, type, spacing, motion
│   ├── base.css                # Resets + shared components (buttons, sliders, cards)
│   ├── home.css                # Landing page styles
│   └── editor.css              # Shared "workbench" shell used by all 3 tools
├── js/
│   ├── utils/
│   │   ├── dom-utils.js        # $ helpers, drag-and-drop wiring, rAF throttle
│   │   ├── canvas-utils.js     # Image loading, HiDPI sizing, filter-string builder
│   │   ├── history.js          # Capped undo/redo stack (used by the photo editor)
│   │   └── download.js         # Canvas/Blob → saved file helpers
│   ├── home.js                 # Hero canvas animation
│   ├── photo-editor.js
│   ├── video-editor.js
│   └── glitch-fx.js
└── tools/
    ├── photo-editor/index.html
    ├── video-editor/index.html
    └── glitch-fx/index.html
```

Every file has a header comment explaining its role, and inline
`PROBLEM:` / `SOLUTION:` comments at the genuinely tricky parts (canvas
tainting, HiDPI sizing, the video export audio graph, pixelation
performance, history-stack memory, etc.) — start there if you're getting
oriented in the code.

## Why no framework?

For a project meant to be forked and self-hosted for free by anyone, plain
HTML/CSS/JS keeps the barrier to "I changed a line of code and it works" as
low as possible. `js/utils/*.js` hangs everything off a single global
`window.PF` namespace instead of ES module `import`/`export`, specifically
so the app still works when opened directly from disk (`file://...`), which
is how a lot of people will first try it.

## Adding a new tool module

The three tools intentionally share one shell so a fourth one is mostly
copy-and-adjust:

1. Duplicate `tools/glitch-fx/` (the simplest tool) to `tools/your-tool/`.
2. Reuse `.dropzone`, `.stage-canvas-wrap`, and `.rail` markup from
   `editor.css` — you get the layout, responsiveness, and focus states for
   free.
3. Write `js/your-tool.js` using the same `PF.dom` / `PF.canvas` /
   `PF.download` helpers the existing tools use.
4. Add a `.module-card` to `index.html`'s module grid.

## Known limitations

- **No EXIF orientation parsing.** A photo taken in portrait mode on some
  phones may load sideways. Most phones already bake orientation into the
  pixels on export/share, so this mostly affects raw camera-roll originals.
- **Large images are downscaled for editing** (2400px longest side in the
  Photo Editor, 1600px in Glitch FX, 1280px in the Video Editor) to keep
  live filter previews smooth. Exports come from that working resolution,
  not the original file's full resolution.
- **Video export re-encodes to WebM (VP8/VP9 + Opus).** There's no
  server-side `ffmpeg` here, so trimming works by re-recording the trimmed
  playback range live via `MediaRecorder` rather than losslessly cutting
  the original file. Output won't be bit-identical to the source, and very
  old browsers (older Safari in particular) may not support in-browser
  video export at all — the Video Editor detects this and disables Export
  with an explanation rather than failing silently.
- **JPG export flattens transparency to black**, a standard behavior of the
  JPEG format itself (no alpha channel), not something this app can work
  around.

## License

MIT — see `LICENSE`. Use it, fork it, sell hosting for it, whatever's
useful to you.
