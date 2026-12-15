# PixelForge

**A sketchbook of effects for your photos and videos.**

Twenty-six free, browser-based effect tools. Drop in an image or a clip, pick an
effect, tweak it live, export. No sign-up, no server upload, no watermark.
Every effect runs on your own device using the Canvas, `MediaRecorder` and
Web Audio APIs built into the browser. With no backend doing the work there
is no per-user cost, so it can stay free.

It's inspired by the idea behind [artkit.cc](https://artkit.cc): a kit of
small, single-purpose creative tools instead of one general-purpose editor.
This is an independent, from-scratch implementation with its own name,
design and code.

## What's in the kit

PixelForge is effect generators only. There's no generic crop/adjust/filter
editor. Every tool does one visual thing well.

**Print and paper**

| Tool | What it does |
|---|---|
| **Halftone** | Angled print-shop dot screen, with dots sized by darkness (circle, square or diamond). Covers the full frame at any angle. |
| **Sketch** | Pencil drawing: Sobel-traced outlines, up to four layers of hatched shading plus a graphite smudge in the deepest shadows, optional watercolor wash, paper grain |
| **Brushwork** | Repaints the picture in directional brush strokes that follow its edges, in three passes from broad to fine (oil, watercolor or felt marker), optionally on canvas texture. Brush size scales with the frame, so a phone clip and a big photo look alike. |
| **Contour** | Topographic iso-lines of brightness, as plain lines, elevation bands or posterized color. Can drift over time. |
| **Dither** | Ordered Bayer or Floyd–Steinberg error diffusion, with optional pixel-art chunking |
| **ASCII** | Live text art in one ink or the source's own colors, with three character sets and a contrast stretch so dim shots still use the full range of characters |
| **Spreadsheet** | Turns the picture into a filled-in spreadsheet: every cell is a pixel, with column letters, row numbers and a selection box. *Source colors* builds a palette of 2–24 colors from your own picture (median cut); the other palettes are office chart, heatmap, green screen and pastel. Size is set in rows, so detail doesn't depend on resolution. Cells can show their hex value or a number. |
| **Front Page** | Puts your picture on a newspaper front page with masthead, headline, columns and an issue price, in nine languages (including Japanese, Korean, Arabic right-to-left and Hindi). It can cut between languages on a beat for a match-cut loop. Type your own masthead and headline. |
| **Callouts** | Numbered markers on the parts of your picture. The default look is a cyberpunk HUD: the picture is graded through a dark-to-neon ramp (driven by the three color pickers) with a red/blue channel split, scanlines and a vignette; glowing lines run to clipped number tags (01 02 03), points get targeting brackets that pulse on video, and tags flicker now and then. Tap the picture to place up to 12 points (tap again to remove), or let it pick the most detailed spots and follow them on video. Presets: neon hud, acid signal (animated), blackout, plus the printed looks: museum plate, blueprint, hand notes and reel intro. Names are optional (beside the numbers or in a key). |
| **PointerFill** | Rebuilds the picture from a grid of tiny glyphs. *Shade* sizes each glyph by brightness and turns the pointers to follow the picture's edges. *Mask* is a hard black/white cut with an automatic (Otsu) threshold. |
| **ReColor** | Duotone gradient-map recoloring with an optional slow hue drift |

**Pixels and glitches**

| Tool | What it does |
|---|---|
| **Glitch** | Channel shift, film grain, scanlines and datamosh-style block corruption |
| **Pixel Sort** | Sorts runs of pixels inside a brightness band by brightness, hue or saturation, for melting, streaking color |
| **Grid Split** | Cuts the frame into a grid and gives each panel its own treatment (halftone, thermal, glitch, pixel, mono, invert), arranged randomly, as a checkerboard, diagonally or all the same. Panels can reshuffle on a tempo. |
| **Cells** | Breaks the picture into irregular Voronoi cells, flat, shaded or as stained glass with leading. *Detail* splits the busiest areas (eyes, mouth, hair) into smaller cells so faces stay recognizable. Cells can drift. |
| **Blocks** | Toy-brick mosaic with bevelled edges and raised studs |
| **BlobTrace** | Finds high-contrast points and joins them into a tracking-style network. Choose ring, box, crosshair or dot markers, straight, curved or dashed links, how many links per point, and coordinate labels. |

**Lenses, time and rhythm**

| Tool | What it does |
|---|---|
| **Lens** | Fisheye camera: a circular or full-frame lens with adjustable field of view and zoom, plus night-vision and thermal modes with grain, scanlines, vignette and a reticle |
| **Kaleidoscope** | Mirrors one wedge of the picture into a 2–24 segment mandala, optionally spinning |
| **Droste** | Recursive picture-in-picture zoom tunnel |
| **Glass** | Pushes pixels through a stable, seeded noise field for a rippled-glass look |
| **Relief** | Carves the picture into stone, plaster, chrome, gold or your own two colors, lit from an angle you choose. The light can orbit. |
| **Blur Studio** | Linear, radial-zoom, spin and wave blur modes |
| **Slit-Scan** | Time displacement: each strip of the frame comes from a different moment, so motion stretches and bends |
| **Time Stack** | Stacks recent frames into a 3D block, so time becomes depth. Show it as solid layers, separate slices or motion trails. |
| **PulseSync** | Zoom punches, color splits, shake, flashes and inverts that hit on the beat of a video's soundtrack or a song you add |

All 26 accept **images and video**. Video re-renders every frame live and
exports with its audio, as **MP4** where the browser can record it (current
Chrome, Edge and Safari) and WebM otherwise. Animated effects (PulseSync,
Slit-Scan, Time Stack, Front Page cuts, reshuffling Grid Split, drifting
Cells or Contour, orbiting Relief, spinning Kaleidoscope or Droste, animated
ReColor or wave Blur) also run live on still images, and you can record those
as a 6-second clip.

**How PulseSync hears the beat:** the engine taps the sound through a Web
Audio `AnalyserNode` and hands each frame's bass, mid, treble and overall
level to the effect. PulseSync compares the bass against its own recent
average, so a beat is a sudden jump above the norm, not a fixed loudness.
That way it works on quiet and loud tracks alike. With no sound, a metronome
at the tempo you set stands in for the music.

**Add a song:** PulseSync's rail has a *Soundtrack* section. Add any audio
file and it plays on a loop with your picture or video, drives the beat
detection, and goes into the export: *Record N s with the song* saves a clip
(up to 60 s) with the song's audio in it. That turns a single photo into a
beat-synced music clip.

## The editor

Every tool page shares one editor, built from the effect's settings schema:

| Feature | How |
|---|---|
| **Live camera** | "Use camera" on any tool's start screen runs the effect on your webcam or phone camera live. The front camera is mirrored like a selfie view; **Flip** switches cameras. **Record** captures the effected feed (up to 60 s, with the song on PulseSync) until you press Stop. Switching tools keeps the camera on. The microphone is never opened. |
| **Open anything** | Drag and drop, click to browse, paste from the clipboard (<kbd>Ctrl/⌘ V</kbd>), or drop a new file on the canvas to replace the current one |
| **Sample doodle** | "Try the sample doodle" loads a built-in picture, so you can explore any tool without your own file |
| **Before / after** | **Compare** (<kbd>S</kbd>) splits the canvas with a draggable divider. Hold <kbd>B</kbd> to peek at the original. Works on video while it plays. |
| **Zoom and pan** | Scroll or pinch to zoom around the cursor, drag to pan, <kbd>F</kbd> to fit, <kbd>1</kbd> for actual pixels. Pixel-exact rendering kicks in at 200% and above. |
| **Undo / redo** | Every settings change is one undoable step (<kbd>Ctrl/⌘ Z</kbd>, <kbd>Ctrl/⌘ Shift Z</kbd>). A slider drag counts as one step, not hundreds. |
| **Randomize** | <kbd>R</kbd> rolls new settings. Values lean toward the defaults and colors come in readable ink/paper pairs, so a roll rarely looks broken. |
| **Presets** | One-click starting points. The active preset is highlighted, and stays highlighted until you change a setting. |
| **Precise values** | Click any slider's number to type an exact value. Double-click a control's label to reset just that control. |
| **Remembered settings** | Each tool remembers your last settings on this device (`localStorage`) |
| **Share a link** | The link button copies a URL holding your exact settings. Opening it loads them. |
| **Switch tools, keep your image** | The tool name in the top bar is a switcher, grouped like the home page. Your image comes along to the next tool. |
| **Export** | PNG, JPG or WebP, or copy straight to the clipboard. Animated effects on stills can be recorded as a 6-second clip. Video exports with audio and shows recording progress. Clips are MP4 where the browser can record it, WebM otherwise; the menu says which. You can also save or copy the current video frame as a PNG. |
| **GIF** | Video, animated stills and the live camera can also be saved as a looping GIF (10 fps, up to 400px, up to 10 s), encoded in the browser with one shared 256-color palette so colors don't shimmer between frames |
| **Phone layout** | On a phone the toolbar packs into two rows and the picture sticks to the top of the screen while the settings scroll underneath, so you always see what a slider does |
| **Soundtrack** | On tools that react to sound, add a song. It loops with the play button and is mixed into recorded clips. |
| **Text** | Tools with words (Front Page) get plain text boxes, and every edit is undoable like any other setting |
| **Auto light** | Runs before every effect. Dark or flat shots (night clips, dim-room selfies) are stretched to the full brightness range and their midtones lifted, so effects that work from brightness don't come out black or empty. Well-exposed photos pass through almost unchanged. Video re-measures every few frames and eases between values, so it never flickers. One slider at the top of the rail, remembered per device; 0 turns it off. |
| **Trim video** | Playhead plus trim in/out sliders. Only the trimmed range loops and exports. |
| **Shortcuts** | Press <kbd>?</kbd> for the full list |

## Design: a sketchbook, not a dashboard

These are image-making tools, so the UI borrows from where images start: an
artist's sketchbook.

- **Paper:** bright graph paper for the desk, a ruled notebook page with a red margin rule for the settings rail.
- **Ink:** every outline is drawn in graphite with a hand-cut, asymmetric radius, then roughened by an SVG turbulence filter (`#pf-rough`). The filter is applied to a `::before` layer behind each control, so outlines wobble while text stays crisp.
- **Stationery as meaning:** the highlighter marks the one primary action (Export) and slider fills. Ballpoint blue marks focus, selection and values. Marker red is for warnings. Masking tape holds your picture to the page. Toasts are sticky notes.
- **Type:** [Kalam](https://fonts.google.com/specimen/Kalam) for headings and notes, [Patrick Hand](https://fonts.google.com/specimen/Patrick+Hand) for every control, two handwriting faces chosen for legibility first.
- **Live proof:** every thumbnail on the home page, and the hero demo, is the real effect module rendering a doodle in your browser, not a static screenshot.
- **Quality floor:** visible keyboard focus everywhere (a dashed ballpoint loop), `prefers-reduced-motion` respected, sliders and checkboxes fully keyboard operable, and a responsive layout down to phone width.

All design tokens live in `css/variables.css`, so you can re-theme the whole app by editing that one file.

## Limits

Everything runs on the visitor's device, so the limits protect their
browser (memory, crashed tabs, exports that run for ages in real time),
not a server. They live in one `LIMITS` object at the top of
`js/studio-engine.js`, are listed in small print on every tool's start
screen, and each one says what to do instead when you hit it.

| Limit | Value | Why |
|---|---|---|
| Image file | 50 MB | Bigger files are almost always uncompressed scans or RAW exports |
| Image size | 100 megapixels | A decoded 100 MP image is ~400 MB of pixels; working size is capped at 1800px anyway |
| Video file | 500 MB | Browsers hold the whole file in memory to seek it |
| Video length | 10 minutes | Longer clips are refused with a message to trim them first |
| One export | 3 minutes | Video export plays the range in real time; longer clips open with the trim set to the first 3 minutes, and the trim handles can't span more |
| Camera recording, song clips | 60 seconds | Recording runs in real time and holds the clip in memory |
| GIF | 10 seconds | 10 fps at up to 400px; longer GIFs get too big for chat apps |
| Song | 50 MB | |

Size settings (dot spacing, character and tile size, brick size) are tuned
for a ~900px frame. On smaller frames, such as a 540px phone clip, they
scale down (to no less than half), so a clip looks like the photo it came
from instead of twice as coarse.

## Quick start

There's no build step. Open `index.html` directly, or serve the folder:

```bash
npx serve .
# or
python3 -m http.server 8000
```

To deploy for free, use GitHub Pages, Netlify, Vercel or Cloudflare Pages.
It's a static site, so either drag and drop the folder or connect the repo.

## Architecture: one engine, many effect modules

Every tool page is a ~35-line shell that loads a shared engine plus one
effect module:

```
pixelforge/
├── index.html                    # Home: live hero demo + tool cards with live thumbnails
├── css/
│   ├── variables.css             # Design tokens (paper, ink, stationery accents, type scale)
│   ├── base.css                  # Resets + sketchbook primitives (inked buttons, sliders, tick boxes, tape, toasts)
│   ├── home.css                  # Home page
│   └── studio.css                # Editor shell (top bar, stage, split view, HUD, rail, timeline)
├── js/
│   ├── utils/
│   │   ├── dom-utils.js          # $ helpers, drag-and-drop wiring, rAF throttle
│   │   ├── canvas-utils.js       # Image loading, scratch-canvas caching, clampInt
│   │   ├── noise.js              # Seeded PRNG + smooth value-noise field (used by Glass)
│   │   ├── download.js           # Canvas/Blob → saved file helpers
│   │   ├── history.js            # Generic undo/redo stack
│   │   ├── sketch.js             # Roughen filter, sticky-note toasts, sample doodle, hand-drawn icons
│   │   ├── gif.js                # Animated GIF encoder: global median-cut palette + LZW
│   │   └── fx.js                 # Shared effect helpers: seeded RNG and hash, color ramps, cached pixel reads, frame history, AutoLight, tone stretch
│   ├── effects/
│   │   ├── registry.js           # PF.Effects.register()/.get(), tool groups, tool names
│   │   └── <effect>.js           # One file per effect (26 total)
│   ├── studio-engine.js          # THE shared editor: upload, rail, zoom/pan, compare, history, audio, export
│   └── home.js                   # Hero demo + lazy card thumbnails, using the real effect modules
└── tools/
    └── <effect-id>/index.html    # Loads the engine + one effect module, calls mount()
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
  apply(ctx, source, w, h, params, timeMs, info) {
    // Draw the effect onto ctx, reading from `source` (a <canvas> for
    // images, the live <video> element for video) at size w×h.
  },
});
```

Optional schema fields:

| Field | Effect |
|---|---|
| `animated` | `true` or `(params) => boolean`. While true, still images are redrawn every frame, and the export menu offers a recorded clip. |
| `wantsAudio` | The engine attaches an `AnalyserNode` to the video's sound, adds the *Soundtrack* section for a song, and fills `info.audio` (`active`, `level`, `bass`, `mid`, `treble`, each 0–1) every frame |
| `note` | A short how-to shown as a sticky note at the top of the settings rail |
| `pins` | `{ key, max, map(nx, ny, w, h, params) }`. Taps on the picture add or remove points, stored in the hidden text param `key` as `"x,y;x,y"`, so undo, share links and remembered settings cover them. `map` turns a tap's position on the canvas (0–1) into a position on the picture, or `null` if the tap missed it. The rail gets a "points placed / Remove last / Clear points" row. Used by Callouts. |
| `demo` | Settings used only for the home-page preview (Callouts uses it to place points on the doodle) |

A param with `hidden: true` is kept in settings, undo and share links but
gets no control in the rail.

`info.isStatic` is `true` for still images, which lets time-based effects
like Slit-Scan and Time Stack supply their own motion.

Param types are `range`, `select`, `toggle`, `color` and `text` (with an
optional `maxLength`).

`studio-engine.js` reads that schema and builds the whole editor. Range
params become sliders with a typeable value. Selects with four or fewer
options become one-click chips, and longer ones become dropdowns. Toggles
become tick boxes. Two consecutive colors sit side by side as a swatch pair.
Undo, randomize, share links, remembered settings and the tool switcher all
work off the same schema, so a new effect gets every feature for free.

Rendering is event-driven for images (one coalesced redraw per animation
frame when a setting changes) and one continuous `requestAnimationFrame`
loop for video, so settings never need to trigger a redraw explicitly.

Files carry header comments on their role, plus inline `PROBLEM:` /
`SOLUTION:` notes at the tricky parts. Those cover the video-export audio
graph, carrying an image between tool pages through `sessionStorage`, why
the roughen filter sits on a pseudo-element, why Halftone walks its lattice
in rotated space, why Glass pre-expands its noise field, and why BlobTrace's
point selection is a deliberately simplified stand-in for real blob
detection.

## Adding a new effect

1. Create `js/effects/your-effect.js`. Write one `apply(ctx, source, w, h, params, timeMs, info)` function and call `PF.Effects.register({...})` with your param schema.
2. Create `tools/your-effect/index.html`: copy any existing tool page and change the effect script and the `mount()` id.
3. In `js/effects/registry.js`, add the id to a group in `GROUPS` and its display name to `NAMES`.
4. On the home page, add a `.tool-card` with `data-effect="your-effect"` to that group's grid in `index.html`, plus a `<script>` tag for the module. Its thumbnail renders itself.

A typical slider/select/color/toggle effect needs no changes to `studio-engine.js`.

## Known limitations

- **Video export re-encodes**, not a lossless cut of the original. With no server-side `ffmpeg`, trimming works by re-recording the trimmed range live via `MediaRecorder`, so export takes as long as the clip plays. The format is whatever the browser can record: MP4 (H.264) where supported, WebM (VP8/VP9 + Opus) otherwise. Browsers without in-browser recording get clip export disabled with an explanation, and can still save frames as PNG.
- **Working resolution is capped** at 1800px on the longest side for images and 720px for video, to keep the live preview smooth. Exports come from that working resolution.
- **Brushwork, Sketch, Relief, Time Stack, Cells, ASCII and Floyd–Steinberg Dither are the heaviest effects on video.** On a 1200 × 900 image, Brushwork takes about 170 ms per frame (thousands of seeded strokes, batched by color into a few hundred draw calls), Sketch and Relief about 100 ms (per-pixel edges and lighting), Time Stack about 90 ms and Cells about 70 ms. ASCII costs one `fillText()` per character cell, and Floyd–Steinberg is inherently sequential. All of them run, but may not hold a smooth frame rate on large clips.
- **PulseSync's beat detection is an energy-based heuristic** on the bass band, not tempo tracking. It catches kicks and strong bass hits well, but can miss beats in music without a clear low end. Raise *Beat sensitivity* for those.
- **Slit-Scan keeps up to 90 recent frames in memory, and Time Stack up to 120**, so at the 720px video cap they use roughly 100–150 MB while open.
- **The camera needs HTTPS** (or `localhost`). Browsers refuse camera access on plain `http://` pages and on `file://`, so serve the site over HTTPS (GitHub Pages, Netlify and the others do this for you) to use it.
- **GIFs are big and limited to 256 colors.** Grainy or noisy effects (Glitch, film grain, Brushwork) compress poorly: a 10-second clip can reach 5–8 MB. MP4 is far smaller if the destination accepts it.
- **Auto light adds one pixel read per frame** (a few milliseconds at the 720px video cap). Set it to 0 if you want the raw source, or if an effect is already struggling for frame rate.
- **MP4 audio is whatever the browser records.** Chrome may put Opus audio inside the MP4, which some phone galleries and older players won't play. If a clip plays silent somewhere, open it in a browser or VLC, or re-export from Safari, which records AAC.
- **Front Page uses your system's fonts for non-Latin scripts.** Japanese, Korean, Russian, Arabic and Hindi copy render in whatever serif font your device has for that script, so the look varies between machines.
- **Recording with a song plays the song in real time**, so a 30-second clip takes 30 seconds to record. The browser tab needs to stay visible while it records.
- **The tool switcher carries images, not videos.** A video's object URL dies with the page, so after switching you'll need to reopen the clip. Very large images that exceed the browser's `sessionStorage` quota fall back to a high-quality JPEG handoff, or aren't carried over at all.
- **BlobTrace is not real computer-vision blob detection** (no SIFT, optical flow or similar). It's a lightweight approximation (coarse-grid local-contrast scoring plus greedy point selection), chosen because it's cheap enough to rerun on every video frame. See `effects/blobtrace.js`.
- **The hand-drawn outlines rely on SVG filters on CSS pseudo-elements.** Where a browser doesn't apply them, you still get the asymmetric hand-cut corners, just without the wobble.

## License

MIT. See `LICENSE`. Use it, fork it, sell hosting for it, whatever's useful to you.
