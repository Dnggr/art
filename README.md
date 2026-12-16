# PixelForge

**Turn your photos and videos into niche art.**

Twenty-nine free, browser-based tools, each one a specific niche art form:
risograph zines, ballpoint notebook doodles, charcoal drawings,
pointillist paintings, sumi-e ink wash, cyanotype sun
prints, linocuts, embroidered patches, patent drawings, mosaic floors,
cross-stitch, stained glass, copperplate engravings, VHS tape, CCTV footage,
darkroom contact sheets, toy-camera film, acid posters, trail maps and more.
Each tool's default output is already the finished look; presets switch
between related looks in the same family. Drop in an image or a clip, tweak
it live, export. No sign-up, no server upload, no watermark.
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
| **Riso Print** | Risograph zine print: the picture is split into 1–3 spot inks (pink + blue, teal + orange, three-color zine), each on its own screen and angle (dots, stochastic, squares, diamonds or lines), overprinted multiply-style on off-white paper with misregistration, patchy ink, ragged dots and paper fibre. *Newsprint* keeps the classic single-ink dot. |
| **Ballpoint** | Blue biro doodle on ruled notebook paper (red margin, punched holes): hatching cut into tapered strokes with pressure variation, overlap darkening and ink blobs; highlights stay bare paper. Also fineliner on graph paper, pencil on plain paper, and chalk on a framed chalkboard. Paper and stroke pattern are cached, and the first build takes about half the time it used to. |
| **Charcoal** | A charcoal drawing on toothed paper: charcoal catches only on the raised fibres, so light pressure leaves broken grain and heavy pressure fills in; the side of the stick leaves streaks in one stroke direction; a smudge control blends the mid-tones like a stump; a drawn contour (XDoG) skips where the stick did. Presets: *vine charcoal*, *compressed*, *toned paper* and *blue paper* (paper carries the mid-tones, white chalk picks out the lights), *red chalk*. |
| **Ink Wash** | East-Asian ink wash (sumi-e): three ink dilutions with bleeding rims, dry-brush bristle strokes along the shapes, empty rice paper fading to the borders, fibres, and a red seal with original geometric cuts. *Splash ink* adds spatter; *impasto* and *watercolor* keep the old directional brush-stroke painting. |
| **Pointillism** | Neo-Impressionist divisionism: the picture painted only in small oval dabs of pure pigment, no black, two layers (a sparse ground, then a dense top layer). Each dab takes one of the three pigments nearest the local color, weighted by closeness, so neighbours alternate and mix in the eye; a few dabs become the complementary color so areas vibrate. Pigment boxes: *divisionist*, *harbour light*, *pastel*, or your own picture's colors; optional painted border of complementary dots. Dabs are hashed to their grid position, so they hold still on video. |
| **Trail Map** | Printed hiking map: your picture becomes terrain (a medium plus a wide blur, so hard edges turn into slopes instead of cliffs, plus a little fixed fractal relief so flat areas still get hills), drawn as smooth brown contours with every fifth line bolder and labelled with its elevation, hill shading lit from the north-west, a green-to-tan elevation tint, a dashed trail climbing to a summit marker, grid ticks, north arrow and scale bar. Where contours would crowd, the intermediate lines drop out and the index lines carry the slope, as on real maps. *Terrain* and *Hill shading* sliders. Also nautical chart (coastline, depth soundings, compass rose), neon night topo and blueprint survey. |
| **Pocket LCD** | Low-res dithered screens in their own housings: a 4-shade green handheld LCD with pixel gaps and ghosting, a 1-bit desktop window, a four-color monitor with scanlines, and e-ink. Bayer or Floyd–Steinberg, adjustable screen width, levels and contrast. |
| **Terminal** | ASCII art on a phosphor CRT: glow, scanlines, rounded tube, status line, editable prompt and a blinking cursor. Amber monitor, a 16-color BBS screen, and a typewriter page (Courier ink with jitter, uneven ink and overstrikes). Character sets: classic, dense (70 levels), blocks, braille (2 × 4 dots per cell, ordered-dithered, so eight times the detail), minimal, typed, binary, katakana, or your own characters. Edge characters draw outlines with - / | \ along the picture's edges. The export menu can copy the frame as text or save it as a .txt file. Characters are stamped from a cached glyph atlas, with a contrast stretch for dim shots. Presets add line art, braille and katakana neon. |
| **Cyanotype** | Antique photo processes: Prussian-blue sun print in a brushed patch of emulsion with streaky edges, cold-press paper texture and age stains; van dyke brown; albumen sepia in an oval card mount. *Toned duotone* keeps the old two-color gradient map with optional hue drift. |
| **Linocut** | Carved relief print: deep shadows stay solid ink, highlights are cut to bare paper, and mid-tones become gouge lines whose width follows the tone and whose direction follows the shapes. Mottled ink, paper fibre, and a pencil edition number, title and signature under the image. Also *two-color* (an off-register key block), *woodcut* (cuts along a wavy grain) and *gold on navy*. |
| **Engraving** | Intaglio print from a copper plate: burin lines that swell in the shadows and taper to hairlines in the lights, bent over the forms like an engraved banknote portrait, with a second and third set crossing in the darks. Plate mark pressed into cream paper, a thin wiped film of plate tone and an italic title. Also *banknote* (fine green lines in an oval vignette), *etching* (wandering needle lines), *mezzotint* (velvet burr burnished toward the light) and *red etching*. |
| **Embroidery Patch** | Sewn patch: the picture reduced to a few thread colors, each region filled with satin stitches at that thread's own angle, with gap shadows, sheen and dark outline stitching where colors meet. Round, shield or square with a merrowed border on twill, denim, linen or felt; also a *hoop sampler* in a wooden hoop and fuzzy *varsity chenille*. |
| **Patent Drawing** | An old patent figure: clean pen outlines found with an extended difference-of-Gaussians (one line per edge, even on soft photos), shading as stipple dots or ruled 45° lines (the patent-office convention), on an aged ruled sheet with a title, date, "FIG. 1" and numbered reference leader lines (10, 12, 14...) pointing at the busiest parts. Also *ruled shading*, *blueprint* and a crisp *technical manual* page. |

**Pixels and glitches**

| Tool | What it does |
|---|---|
| **VHS** | Worn home-video tape: picture re-recorded at tape resolution, color smeared and offset from brightness, wobbling lines, tracking bands that roll on video, head-switching noise, dropouts, and a blocky on-screen display (PLAY ▶, SP, date). Camcorder adds REC, battery and timecode. *Digital glitch* keeps the old channel-shift and block corruption. |
| **Burnout** | Blown-out gradient-map dither, the Y2K flyer / music-video look: contrast pushed until highlights burn to paper white and shadows crush to black, brightness mapped through 3–5 hot inks (black, blood red, orange, yellow, white by default), and every step between two inks dithered with a coarse grid (4×4 or 8×8 Bayer, clustered dot screen, lines or noise) at a chunky pixel size, scaled up nearest-neighbour so dots stay square. Strongly colored highlights (lipstick, jewellery) can bleed back through; optional glow blooms the burnt highlights. Presets: *inferno*, *acid*, *cyber pink*, *ice*, *sunset*, *xerox*. |
| **Blob Track** | A computer-vision tracker's view: targets found by detail (feature points), brightness, darkness or motion, marked with brackets, boxes, circles or crosshairs, with IDs and normalised coordinates, chain or web links, and a corner readout. Backdrop stays as it is or goes mono, dim, thermal or night vision with the targets left in color. On video each target keeps its ID between frames and leaves a trail. Detection runs on a small grid. |
| **Grid Fix** | The picture as a grid of tiles that come apart and snap back in a loop: tiles slide along rows or columns, trade places (shuffle), slide as whole rows like a sliding-block puzzle, or scatter outward turning and shrinking. They return with an overshoot ease, so each one lands with a snap and an optional flash on its edge. Stagger runs the tiles at random, from the middle out or as a sweep; gap, a faint ghost of the picture behind, shadows on moving tiles and outlines are adjustable. Plays live on photos too; turn Animate off to freeze one moment for a still export. |
| **Pixel Sort** | Glitch art: sorts runs of pixels in a brightness band (horizontal, vertical or both) into melting streaks with ragged ends. Runs also stop at the picture's real outlines (edge breaks), so shapes hold while their insides and the sky melt. Optional extras: datamosh macroblocks, vaporwave or datamosh palettes, channel split, scanlines and grain. |
| **Contact Sheet** | Darkroom contact sheet: the picture as frames on crooked film strips with sprocket holes and edge print (frame numbers, ▸12A), each cropped and exposed a little differently, on paper or a light table, with a red grease-pencil pick. *Proof marked up* adds crop brackets, X'd rejects and a note; medium format uses square frames. *Pop panels* keeps the old per-panel effects grid. |
| **Stained Glass** | Leaded stained glass: Voronoi pieces snapped to jewel colors, with glowing centres, dark rims, streaks and seed bubbles, rounded lead came, and painted detail so faces come back. Gothic arch window on a brick wall, rose window, or a glass lamp shade; *mosaic tiles* keeps the old look. *Detail* makes pieces smaller where the picture is busy. |
| **Cross-Stitch** | Cross-stitch on aida cloth: the picture reduced to a set number of floss colors (median cut + k-means, stable on video), each cell a shaded X of thread with sheen, optional oval wooden hoop. Also fuse beads on a pegboard and toy bricks with studs. |
| **Mosaic Floor** | Roman floor mosaic: irregular hand-cut tesserae turned to follow the shapes (andamento), colored from a box of stone, set in grout, framed by a braided border band. Also *byzantine gold* smalti, clean *subway tile* bricks and a *pebble beach* floor. |

**Lenses, time and rhythm**

| Tool | What it does |
|---|---|
| **CCTV** | Security-camera footage: wide fisheye, grey-green low-res picture, interlacing, noise, CAM label, blinking REC and a date and clock that tick on video, optional 4-up monitor. Night vision (crosshair), thermal (with a temperature bar) and door-viewer peephole are presets. |
| **Acid Poster** | 1960s psychedelic poster: the picture posterized to flat fluoro inks with echo bands that wrap around its shapes, a dripping melt, a wavy border and print grain; the melt can flow. The mandala (kaleidoscope) layout, op-art contour stripes, blacklight and the plain kaleidoscope are presets. |
| **Fluted Glass** | The picture behind reeded, frosted, glass-block or rain-wet glass (drops refract the scene), mounted as a minimal poster with a caption, glass type and an accent square. |
| **Toy Camera** | Plastic toy-camera photo: sharp middle, soft dark corners, red/blue color fringing toward the edges, a warm halation glow around bright areas, toy-film, cross-processed or faded colors, grain, warm light leaks, and a square print border, instant-film card or film edge. The old linear, radial (zoom burst), spin and wave blurs are still under Blur. |
| **Slit-Scan** | Time displacement: each strip of the frame comes from a different moment, so motion stretches and bends |
| **Time Stack** | Stacks recent frames into a 3D block, so time becomes depth. Show it as solid layers, separate slices or motion trails. |
| **PulseSync** | Zoom punches, color splits, shake, flashes and inverts that hit on the beat of a video's soundtrack or a song you add |

All 29 accept **images and video**. Video re-renders every frame live and
exports with its audio, as **MP4** where the browser can record it (current
Chrome, Edge and Safari) and WebM otherwise. Animated effects (Grid Fix, PulseSync,
Slit-Scan, Time Stack, the Terminal cursor,
pop panels on Contact Sheet, drifting Stained Glass or Trail Map, flowing Acid Poster, Cyanotype hue drift or the
Toy Camera wave blur) also run live on still images, and you can record those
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
| **Randomize** | <kbd>R</kbd> rolls new settings. Most rolls land on one of the tool's presets (a whole different style in the family) and then nudge the sliders around it, so every roll looks finished. The other rolls keep the current style and recolor it from readable ink/paper pairs, assigned by role so ink never matches its paper. |
| **Surprise me** | On the home page: opens a random tool with a fresh roll on the sample doodle (`tools/<id>/index.html#surprise`). |
| **Presets** | One-click starting points. The active preset is highlighted, and stays highlighted until you change a setting. |
| **Precise values** | Click any slider's number to type an exact value. Double-click a control's label to reset just that control. |
| **Remembered settings** | Each tool remembers your last settings on this device (`localStorage`) |
| **Share a link** | The link button copies a URL holding your exact settings. Opening it loads them. |
| **Switch tools, keep your image** | The tool name in the top bar is a switcher, grouped like the home page. Your image comes along to the next tool. |
| **Export** | PNG, JPG or WebP, or copy straight to the clipboard. Animated effects on stills can be recorded as a 6-second clip. Video exports with audio and shows recording progress. Clips are MP4 where the browser can record it, WebM otherwise; the menu says which. You can also save or copy the current video frame as a PNG. |
| **GIF** | Video, animated stills and the live camera can also be saved as a looping GIF (10 fps, up to 400px, up to 10 s), encoded in the browser with one shared 256-color palette so colors don't shimmer between frames |
| **Phone layout** | On a phone the toolbar packs into two rows and the picture sticks to the top of the screen while the settings scroll underneath, so you always see what a slider does |
| **Soundtrack** | On tools that react to sound, add a song. It loops with the play button and is mixed into recorded clips. |
| **Auto light** | Runs before every effect. Dark or flat shots (night clips, dim-room selfies) are stretched to the full brightness range and their midtones lifted, so effects that work from brightness don't come out black or empty. Well-exposed photos pass through almost unchanged. Video re-measures every few frames and eases between values, so it never flickers. One slider at the top of the rail, remembered per device; 0 turns it off. |
| **Layers** | Stack more on top of the main picture: **Picture** (another image from your device), **Sticker** (16 drawn stickers plus emoji), **Text** (five letterings, any color) or **Copy** (the main picture again, cut into a circle; on a video it follows the video, picture-in-picture). Each layer can take any other tool's effect, with that tool's presets, a Shuffle button, all its settings and an effect-strength slider, so a Riso print can carry a ballpoint-sketched inset and a halftoned sticker. Drag a layer on the canvas to move it; the yellow corner handle resizes and turns it (Shift: resize only); the × removes it. Size, rotation, opacity, blend mode, circle or rounded crop, a die-cut sticker edge in any color, shadow and mirror are in the rail, with show/hide, forward/backward, duplicate and center. Arrow keys nudge the selected layer, Delete removes it, Esc deselects. Exports (PNG, GIF, video) include the layers. A layer's effect runs once and is cached, so moving it never re-runs anything; tools that need motion (Slit-Scan, Time Stack, PulseSync, Blob Track) aren't offered on layers. Layers aren't part of undo, and stay on this page (switching tools starts without them). |
| **Video clips** | On narrow screens the video bar stays pinned to the bottom of the screen. Speed chips (0.25×, 0.5×, 1×, 2×) and clip-length chips (1–5 s, or Full) over a filmstrip of the video. A new video opens as a 5-second clip; drag the window along the filmstrip to pick the part, drag its edges to fine-tune, or use the arrow keys (Shift for whole seconds). Lengths are output seconds, so a 5 s clip at 2× uses 10 s of the video and at 0.25× uses 1.25 s. Only the clip loops and exports, at the chosen speed. |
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
| One export | 3 minutes | Video export plays the range in real time; new videos open as a 5-second clip, and the clip window can't span more than 3 minutes of output |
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

Live at https://pixelforgeart.vercel.app (Vercel, deployed on every push to `main`).
To deploy your own copy for free, use GitHub Pages, Netlify, Vercel or Cloudflare Pages.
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
│   │   ├── fx.js                 # Shared effect helpers: seeded RNG and hash, color ramps, cached pixel reads, frame history, AutoLight, tone stretch
│   │   ├── roll.js               # PF.rollParams: preset-aware Randomize (pure, tested)
│   │   ├── layers.js             # PF.Layers: pictures, stickers and text on top, each with any tool's effect (loaded on demand)
│   │   └── grid.js               # Grid sampling, Sobel, value noise, median cut (Linocut, Embroidery, Patent, Mosaic)
│   ├── effects/
│   │   ├── registry.js           # PF.Effects.register()/.get(), tool groups, tool names
│   │   └── <effect>.js           # One file per effect (29 total)
│   ├── studio-engine.js          # THE shared editor: upload, rail, layers, zoom/pan, compare, history, audio, export
│   └── home.js                   # Hero demo + lazy card thumbnails, using the real effect modules
└── tools/
    └── <effect-id>/index.html    # Loads the engine + one effect module, calls mount()
tests/
├── smoke.html / smoke.js         # Browser smoke tests: every tool renders, Randomize, Surprise me, home highlights
├── run.sh                        # Runs the smoke page in headless Chromium
├── page-errors.sh                # Loads one page and fails on uncaught JS errors
├── pages.sh                      # Loads home + every tool page (and #surprise) and fails on any error
├── gallery.html / gallery.sh     # Every tool x every preset on one page (with render times) -> PNG
├── preview.html / shot.sh        # Render one effect + preset to a PNG for eyeballing
├── load-effects.js               # Test pages load every tool listed in the registry (no hand-kept list)
├── scene.js                      # Photo-like test picture (?src=photo / SRC=photo): soft gradients, grain
└── browser.sh                    # Finds headless Chromium (Playwright cache, /opt/pw-browsers, PATH, or HS=...)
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
| `pins` | `{ key, max, map(nx, ny, w, h, params) }`. Taps on the picture add or remove points, stored in the hidden text param `key` as `"x,y;x,y"`, so undo, share links and remembered settings cover them. `map` turns a tap's position on the canvas (0–1) into a position on the picture, or `null` if the tap missed it. The rail gets a "points placed / Remove last / Clear points" row. |
| `demo` | Settings used only for the home-page preview (for example, to place pins on the doodle) |
| `textExport` | `() => string`. The current frame as plain text; the export menu adds *Copy as text* and *Save as .txt* (Terminal uses it) |

A param with `hidden: true` is kept in settings, undo and share links but
gets no control in the rail.
A param with `showIf: (params) => boolean` gets a control that is only shown
while that returns true, for settings that only apply in one mode (custom
characters only for the custom set, wave frequency only for the wave blur).
Its value is kept either way.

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
the roughen filter sits on a pseudo-element, why Riso Print walks each ink's
lattice in rotated space, and why Mosaic Floor lays its stones in
distance-field rows.

## Adding a new effect

1. Create `js/effects/your-effect.js`. Write one `apply(ctx, source, w, h, params, timeMs, info)` function and call `PF.Effects.register({...})` with your param schema.
2. Create `tools/your-effect/index.html`: copy any existing tool page and change the effect script and the `mount()` id.
3. In `js/effects/registry.js`, add the id to a group in `GROUPS` and its display name to `NAMES`.
4. On the home page, add a `.tool-card` with `data-effect="your-effect"` to that group's grid in `index.html`, plus a `<script>` tag for the module. Its thumbnail renders itself.
5. Run `tests/run.sh` and `tests/pages.sh` (test pages pick the new tool up from the registry; list its id in `PF_NEW_TOOLS` in `tests/smoke.html` for the stricter per-tool checks), then look at it: `tests/gallery.sh out.png 'fx=your-effect'` and again with `&src=photo`. The doodle is flat and hard-edged; the photo scene shows how the effect handles soft gradients, low contrast and grain, which is where most looks fall apart.

Performance note: in Chromium, `Path2D.ellipse()` is about 100x slower than `arc()` (15k ellipses ~900 ms vs ~9 ms). For thousands of oval marks, build them from Bezier curves (see `oval()` in `pointillism.js`).

A typical slider/select/color/toggle effect needs no changes to `studio-engine.js`.

## Known limitations

- **Video export re-encodes**, not a lossless cut of the original. With no server-side `ffmpeg`, trimming works by re-recording the trimmed range live via `MediaRecorder`, so export takes as long as the clip plays. The format is whatever the browser can record: MP4 (H.264) where supported, WebM (VP8/VP9 + Opus) otherwise. Browsers without in-browser recording get clip export disabled with an explanation, and can still save frames as PNG.
- **Working resolution is capped** at 1800px on the longest side for images and 720px for video, to keep the live preview smooth. Exports come from that working resolution.
- **Some looks are heavy on video.** Measured in headless Chromium on an 896 × 1195 photo: Ink Wash's *impasto* and *watercolor* presets take about 130–180 ms per frame (the brush-stroke painter), Time Stack about 90 ms, and Riso Print with three inks, Ballpoint, Pixel Sort's *shatter* and Stained Glass about 55–80 ms. Every default look stays under about 80 ms on stills and runs near real time on 720p-capped video, but large clips on slow machines may drop frames. Typewriter (Terminal) is the slowest screen look on video, about 40 ms a frame.
- **PulseSync's beat detection is an energy-based heuristic** on the bass band, not tempo tracking. It catches kicks and strong bass hits well, but can miss beats in music without a clear low end. Raise *Beat sensitivity* for those.
- **Slit-Scan keeps up to 90 recent frames in memory, and Time Stack up to 120**, so at the 720px video cap they use roughly 100–150 MB while open.
- **The camera needs HTTPS** (or `localhost`). Browsers refuse camera access on plain `http://` pages and on `file://`, so serve the site over HTTPS (GitHub Pages, Netlify and the others do this for you) to use it.
- **GIFs are big and limited to 256 colors.** Grainy or noisy looks (VHS, Toy Camera, Riso Print, Ink Wash) compress poorly: a 10-second clip can reach 5–8 MB. MP4 is far smaller if the destination accepts it.
- **Auto light adds one pixel read per frame** (a few milliseconds at the 720px video cap). Set it to 0 if you want the raw source, or if an effect is already struggling for frame rate.
- **MP4 audio is whatever the browser records.** Chrome may put Opus audio inside the MP4, which some phone galleries and older players won't play. If a clip plays silent somewhere, open it in a browser or VLC, or re-export from Safari, which records AAC.
- **Recording with a song plays the song in real time**, so a 30-second clip takes 30 seconds to record. The browser tab needs to stay visible while it records.
- **The tool switcher carries images, not videos.** A video's object URL dies with the page, so after switching you'll need to reopen the clip. Very large images that exceed the browser's `sessionStorage` quota fall back to a high-quality JPEG handoff, or aren't carried over at all.
- **The hand-drawn outlines rely on SVG filters on CSS pseudo-elements.** Where a browser doesn't apply them, you still get the asymmetric hand-cut corners, just without the wobble.

## License

MIT. See `LICENSE`. Use it, fork it, sell hosting for it, whatever's useful to you.
