# PixelForge: address, more variety, highlighted features

## Intent
Help first-time visitors to https://pixelforgeart.vercel.app get wowed fast and
want to share what they make: more niche art forms, rolls that land on whole
different looks, and a home page that shows off the standout features.

## Done already
- Vercel project renamed `art` → `pixelforge`; `pixelforgeart.vercel.app`
  added as the project's production domain (the bare `pixelforge` name is taken).

## Goals
1. **Smarter Randomize** (`randomize()` in `js/studio-engine.js`): when the tool
   has presets, first pick a random preset (sometimes keep the current one),
   then jitter the sliders around it (smaller spread than today), so a roll
   looks finished and can jump between styles in the family.
2. **Surprise me**: a home-page button that opens a random tool with
   `#surprise` in the URL; the engine runs Randomize once on mount when it
   sees that hash (on the sample image if no file is loaded).
3. **Four new niche tools**, each one effect module + one tool page, listed in
   `GROUPS`/`NAMES`, with 3–4 presets, image and video, home card thumbnail:
   - **Linocut**: carved relief print: posterized to 1–2 inks, gouge marks
     following the shapes, ink texture, paper (Print and paper).
   - **Embroidery Patch**: satin-stitch thread fill with direction, sheen,
     merrowed border on twill (Print and paper).
   - **Patent Drawing**: old patent figure: line art + stippling, "FIG. 1",
     leader lines with numbers, sheet border and title text (Print and paper).
   - **Mosaic Floor**: Roman tesserae: small irregular stones in a few
     earthy colors, grout, optional border band (Pixels and glitches).
4. **"Best of PixelForge" strip** on the home page between the hero and the
   tool grid: four cards with a live, looping canvas preview each:
   video + beat sync (PulseSync), live camera, share-your-exact-settings
   links, and "30 art forms, all on your device". Plus the Surprise me button.
5. README, home copy and counts (26 → 30) updated.

## Non-goals / anti-goals
- No backend, no build step, no new dependencies.
- New tools must not look like generic filters; each default is a finished,
  recognizable craft.
- Preview loops must respect `prefers-reduced-motion` and only run while
  visible.

## Approaches considered
- New tools vs. only richer presets in existing tools: user approved both
  (the design above), new tools for breadth and smarter Randomize for depth.
- Surprise me via a hash flag (chosen: reuses the existing hash-settings
  mechanism) vs. a separate random page (extra page, no benefit).

## Left to the builder
Exact algorithms, preset names and slider ranges for each new tool; card
copy wording; which effects drive the highlight previews.
