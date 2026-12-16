/**
 * effects/pixelsort.js
 * Pixel sorting as a finished glitch-art piece. Within each row (or
 * column), runs of pixels whose brightness falls inside a threshold band
 * are reordered by a sort key, so bright areas melt into long gradients
 * while edges stay intact. On top of the sort sits the finishing a glitch
 * artist would add by hand:
 *   - datamosh blocks: a few macroblocks copied from the wrong place or
 *     flattened to one color, like a corrupted video keyframe;
 *   - a red/blue channel split;
 *   - a palette: original, vaporwave (purple / pink / teal gradient map),
 *     datamosh (chroma drift toward green and magenta) or mono;
 *   - CRT scanlines and grain.
 *
 * PROBLEM: a generic comparison sort (Array.prototype.sort) on every run
 * of every row is far too slow for a live preview, let alone video.
 * SOLUTION: every sort key here is a byte (0-255), so each run is sorted
 * with a COUNTING SORT: O(n), no comparisons, no allocations (the buckets
 * and temp buffers are preallocated and reused). Counting sort is also
 * stable, so equal-key pixels keep their order and streaks don't shimmer.
 *
 * PROBLEM: the finishing (split, palette, scanlines, grain) could easily
 * cost four more full-image passes.
 * SOLUTION: all of it happens in ONE pass that reads the sorted buffer and
 * writes the output, with the palette as a 256-entry lookup table.
 *
 * PROBLEM: one uniform "longest streak" makes every streak end on the same
 * line, which looks mechanical.
 * SOLUTION: 'jitter' gives each line its own (deterministic) streak limit,
 * so streaks end raggedly, like real waterfall drips.
 *
 * PROBLEM: with only a brightness band to decide what gets sorted, a wide
 * band sorts nearly whole columns end to end -- every shape dissolves into
 * the same cone of gradient and the picture is gone.
 * SOLUTION: 'edge breaks' (the interval approach glitch artists use): a
 * run also stops wherever the softened picture has a real edge, so object
 * silhouettes hold and only the insides of shapes melt. The edge mask is
 * built from a lightly blurred luminance so grass and grain texture don't
 * count as edges, only actual outlines do.
 */
(function () {
  const drawCache = {};
  let bufLen = 0;
  let keys = null;   // Uint8Array: sort key per pixel in the current run
  let vals = null;   // Uint32Array: packed RGBA per pixel in the current run
  const counts = new Uint32Array(257);
  let frameN = 0;

  const PALETTES = {
    vaporwave: PF.fx.ramp(['#12002b', '#3a1474', '#b0279f', '#ff5fb0', '#ffb3d9', '#7ff6ee']),
    datamosh: null,
    mono: PF.fx.ramp(['#060606', '#5a5a5a', '#f2f2f2']),
  };

  // Grain tile (256x256, -0.5..0.5), built once from the deterministic hash
  // so the per-pixel finishing pass is a table read, not a hash.
  const GRAIN = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) GRAIN[i] = PF.fx.hash(i & 255, i >> 8, 77) - 0.5;

  function ensureBuffers(n) {
    if (n <= bufLen) return;
    bufLen = n;
    keys = new Uint8Array(n);
    vals = new Uint32Array(n);
  }

  // Sort key for one packed pixel (little-endian RGBA in a Uint32).
  function keyOf(px, mode) {
    const r = px & 255, g = (px >>> 8) & 255, b = (px >>> 16) & 255;
    if (mode === 'brightness') return (r * 77 + g * 150 + b * 29) >> 8;
    const max = r > g ? (r > b ? r : b) : (g > b ? g : b);
    const min = r < g ? (r < b ? r : b) : (g < b ? g : b);
    if (mode === 'saturation') return max === 0 ? 0 : Math.round(((max - min) / max) * 255);
    // hue
    const d = max - min;
    if (d === 0) return 0;
    let h;
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = h / 6;
    if (h < 0) h += 1;
    return Math.round(h * 255);
  }

  /** Counting-sort pixels [start, start+len) along a line with the given stride. */
  function sortRun(px, start, len, stride, mode, descending) {
    for (let i = 0, p = start; i < len; i++, p += stride) {
      const v = px[p];
      vals[i] = v;
      keys[i] = keyOf(v, mode);
    }
    counts.fill(0);
    for (let i = 0; i < len; i++) counts[keys[i] + 1]++;
    for (let k = 1; k < 257; k++) counts[k] += counts[k - 1];
    // Write directly back into the image along the line, in sorted order.
    for (let i = 0; i < len; i++) {
      const slot = counts[keys[i]]++;
      const pos = descending ? len - 1 - slot : slot;
      px[start + pos * stride] = vals[i];
    }
  }

  /** 1 where the softened picture has an edge strong enough to stop a run. */
  function edgeMask(px, w, h, level, scale) {
    if (level <= 0) return null;
    const n = w * h;
    const L = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const v = px[i];
      L[i] = ((v & 255) * 0.299 + ((v >>> 8) & 255) * 0.587 + ((v >>> 16) & 255) * 0.114) / 255;
    }
    const B = PF.grid.blur(L, w, h, Math.max(1, Math.round(2 * scale)));
    const T = 0.012 + (1 - level / 100) * 0.09;
    const m = new Uint8Array(n);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
        const gx = B[i + 1] - B[i - 1], gy = B[i + w] - B[i - w];
        if (gx * gx + gy * gy > T * T) m[i] = 1;
      }
    }
    return m;
  }

  /** Sorts every line in one direction. `lineFilter(line)` can skip lines. */
  function sortLines(px, w, h, vertical, params, lineFilter, edges) {
    const lines = vertical ? w : h;
    const lineLen = vertical ? h : w;
    const stride = vertical ? w : 1;
    const lo = Math.min(params.low, params.high), hi = Math.max(params.low, params.high);
    const scale = PF.fx.frameScale(w, h);
    const baseMax = params.maxSpan > 0 ? params.maxSpan * scale : Infinity;
    const jit = params.jitter / 100;
    const desc = params.order === 'descending';
    ensureBuffers(lineLen);

    for (let line = 0; line < lines; line++) {
      if (lineFilter && !lineFilter(line)) continue;
      const base = vertical ? line : line * w;
      let maxRun = baseMax;
      if (jit > 0) {
        // Neighbouring lines share a limit in small clumps so drips read as strands.
        const r = PF.fx.hash(Math.floor(line / 3), 0, params.seed);
        const lim = baseMax === Infinity ? lineLen : baseMax;
        maxRun = Math.max(4, lim * (1 - jit + jit * r * 1.6));
      }
      let runStart = -1;
      for (let i = 0; i <= lineLen; i++) {
        let inBand = false;
        if (i < lineLen) {
          const v = px[base + i * stride];
          const lum = ((v & 255) * 77 + ((v >>> 8) & 255) * 150 + ((v >>> 16) & 255) * 29) >> 8;
          inBand = lum >= lo && lum <= hi && !(edges && edges[base + i * stride]);
        }
        if (inBand && runStart < 0) runStart = i;
        const runLen = runStart < 0 ? 0 : i - runStart;
        if (runStart >= 0 && (!inBand || runLen >= maxRun)) {
          if (runLen > 1) sortRun(px, base + runStart * stride, runLen, stride, params.sortBy, desc);
          runStart = inBand ? i : -1;
        }
      }
    }
  }

  // --- Datamosh macroblocks -----------------------------------------------------------
  function corruptBlocks(px, w, h, amount, seed, scale) {
    if (amount <= 0) return;
    const B = Math.max(8, Math.round(24 * scale));
    const bw = Math.ceil(w / B), bh = Math.ceil(h / B);
    const chance = amount * 0.12;
    for (let by = 0; by < bh; by++) {
      // Corruption clusters in horizontal bands, like a damaged slice.
      const band = PF.fx.hash(0, Math.floor(by / 2), seed + 3);
      if (band > 0.35 + amount * 0.4) continue;
      for (let bx = 0; bx < bw; bx++) {
        const r = PF.fx.hash(bx, by, seed);
        if (r > chance * 3) continue;
        const x0 = bx * B, y0 = by * B;
        const x1 = Math.min(w, x0 + B), y1 = Math.min(h, y0 + B);
        const kind = PF.fx.hash(bx, by, seed + 1);
        if (kind < 0.45) {
          // Copy from a block shifted sideways (motion vectors gone wrong).
          const off = Math.round((PF.fx.hash(bx, by, seed + 2) - 0.5) * B * 8);
          for (let y = y0; y < y1; y++) {
            const row = y * w;
            for (let x = x0; x < x1; x++) {
              const sx = Math.min(w - 1, Math.max(0, x + off));
              px[row + x] = px[row + sx];
            }
          }
        } else if (kind < 0.75) {
          // Smear: the block's top row repeated downward.
          for (let y = y0 + 1; y < y1; y++) {
            for (let x = x0; x < x1; x++) px[y * w + x] = px[y0 * w + x];
          }
        } else {
          // Flattened: one average color, the classic blocky dropout.
          let rs = 0, gs = 0, bs = 0, n = 0;
          for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
            const v = px[y * w + x]; rs += v & 255; gs += (v >>> 8) & 255; bs += (v >>> 16) & 255; n++;
          }
          const v = (255 << 24) | ((bs / n) << 16) | ((gs / n) << 8) | (rs / n);
          for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px[y * w + x] = v;
        }
      }
    }
  }

  // --- Finishing: split + palette + scanlines + grain, in one pass ---------------------
  function finish(src, dst, w, h, params, grainSeed, scale) {
    const split = Math.round(params.rgbSplit * scale);
    const pal = params.palette;
    const lut = PALETTES[pal] || null;
    const mixAmt = pal === 'vaporwave' ? 0.82 : pal === 'mono' ? 1 : 0;
    const scan = params.scanlines / 100;
    const grain = params.grain / 100 * 40;
    const period = Math.max(2, Math.round(3 * scale));
    const gx = (grainSeed * 97) & 255, gy = (grainSeed * 53) & 255;
    let cOff = null;
    if (pal === 'datamosh') {
      cOff = new Int32Array(h);
      const band = Math.max(4, Math.round(16 * scale));
      for (let y = 0; y < h; y++) {
        const r = PF.fx.hash(0, Math.floor(y / band), params.seed + 21);
        cOff[y] = r < 0.5 ? 0 : Math.round((r - 0.75) * 160 * scale);
      }
    }
    for (let y = 0; y < h; y++) {
      const row = y * w;
      const sl = (y % period === 0) ? 1 - scan * 0.55 : 1;
      for (let x = 0; x < w; x++) {
        const p = (row + x) * 4;
        const xr = x + split < w ? x + split : w - 1, xb = x - split >= 0 ? x - split : 0;
        let r = src[(row + xr) * 4], g = src[p + 1], b = src[(row + xb) * 4 + 2];
        if (lut) {
          const L = (r * 77 + g * 150 + b * 29) >> 8;
          const li = L * 3;
          r = lut[li] * mixAmt + r * (1 - mixAmt);
          g = lut[li + 1] * mixAmt + g * (1 - mixAmt);
          b = lut[li + 2] * mixAmt + b * (1 - mixAmt);
        } else if (pal === 'datamosh') {
          // Chroma drift: the color plane is read from a sideways-shifted
          // spot (per band of rows) and over-saturated, like a decoder
          // pairing the right brightness with the wrong color data.
          const q = (row + Math.min(w - 1, Math.max(0, x + cOff[y]))) * 4;
          const L = (r * 77 + g * 150 + b * 29) >> 8;
          const Lq = (src[q] * 77 + src[q + 1] * 150 + src[q + 2] * 29) >> 8;
          const tilt = (L - 128) * 0.18;
          r = L + (src[q] - Lq) * 1.7 + tilt; g = L + (src[q + 1] - Lq) * 1.7 - tilt; b = L + (src[q + 2] - Lq) * 1.7 + tilt * 0.6;
        }
        if (grain > 0) {
          const n = GRAIN[(((y + gy) & 255) << 8) | ((x + gx) & 255)] * grain;
          r += n; g += n; b += n;
        }
        dst[p] = r * sl; dst[p + 1] = g * sl; dst[p + 2] = b * sl; dst[p + 3] = 255;
      }
    }
  }

  function apply(ctx, source, w, h, params, timeMs, info) {
    const isStatic = !info || info.isStatic;
    const draw = PF.canvas.scratchCanvas(drawCache, w, h);
    const dctx = draw.getContext('2d', { willReadFrequently: true });
    dctx.clearRect(0, 0, w, h);
    dctx.drawImage(source, 0, 0, w, h);
    const img = dctx.getImageData(0, 0, w, h);
    const px = new Uint32Array(img.data.buffer);
    const scale = PF.fx.frameScale(w, h);
    if (!isStatic) frameN++;

    const dir = params.direction;
    // Edges are read from the untouched picture, before any sorting moves it.
    const edges = edgeMask(px, w, h, params.edgeBreak == null ? 0 : params.edgeBreak, scale);
    if (dir === 'cross') {
      // Shatter: everything sorts vertically, then random horizontal bands
      // are re-sorted sideways, so the picture breaks into slabs.
      sortLines(px, w, h, true, params, null, edges);
      const bandH = Math.max(6, Math.round(38 * scale));
      sortLines(px, w, h, false, params, (y) => PF.fx.hash(0, Math.floor(y / bandH), params.seed + 9) < 0.45, edges);
    } else {
      sortLines(px, w, h, dir === 'vertical', params, null, edges);
    }

    // On video the corruption re-rolls a few times a second, like a stream
    // losing packets; on stills it is fixed by the seed.
    const blockSeed = params.seed + (isStatic ? 0 : Math.floor(frameN / 6) * 13);
    corruptBlocks(px, w, h, params.blocks / 100, blockSeed, scale);

    const out = ctx.createImageData(w, h);
    finish(img.data, out.data, w, h, params, isStatic ? 77 : 77 + (frameN % 8), scale);
    ctx.clearRect(0, 0, w, h);
    ctx.putImageData(out, 0, 0);
  }

  PF.Effects.register({
    id: 'pixelsort',
    name: 'Pixel Sort',
    tagline: 'Glitch art: melted sorted streaks, datamosh blocks, channel split and CRT scanlines.',
    accepts: ['image', 'video'],
    params: [
      { key: 'low', label: 'Sort from brightness', type: 'range', min: 0, max: 255, step: 1, default: 70 },
      { key: 'high', label: 'Sort to brightness', type: 'range', min: 0, max: 255, step: 1, default: 245 },
      { key: 'maxSpan', label: 'Longest streak (0 = no limit)', type: 'range', min: 0, max: 600, step: 10, default: 0 },
      { key: 'jitter', label: 'Ragged streak ends', type: 'range', min: 0, max: 100, step: 1, default: 40 },
      { key: 'edgeBreak', label: 'Keep outlines (edge breaks)', type: 'range', min: 0, max: 100, step: 1, default: 42 },
      { key: 'direction', label: 'Direction', type: 'select', options: ['vertical', 'horizontal', 'cross'], default: 'vertical' },
      { key: 'sortBy', label: 'Sort by', type: 'select', options: ['brightness', 'hue', 'saturation'], default: 'brightness' },
      { key: 'order', label: 'Order', type: 'select', options: ['ascending', 'descending'], default: 'descending' },
      { key: 'palette', label: 'Palette', type: 'select', options: ['original', 'vaporwave', 'datamosh', 'mono'], default: 'original' },
      { key: 'blocks', label: 'Datamosh blocks', type: 'range', min: 0, max: 100, step: 1, default: 0 },
      { key: 'rgbSplit', label: 'Channel split', type: 'range', min: 0, max: 30, step: 1, default: 3 },
      { key: 'scanlines', label: 'Scanlines', type: 'range', min: 0, max: 100, step: 1, default: 15 },
      { key: 'grain', label: 'Grain', type: 'range', min: 0, max: 100, step: 1, default: 18 },
      { key: 'seed', label: 'Glitch seed', type: 'range', min: 1, max: 999, step: 1, default: 13 },
    ],
    presets: {
      melt:           { low: 70, high: 255, maxSpan: 0, jitter: 40, edgeBreak: 42, direction: 'vertical', sortBy: 'brightness', order: 'descending', palette: 'original', blocks: 0, rgbSplit: 3, scanlines: 15, grain: 18, seed: 13 },
      'sunset smear': { low: 80, high: 255, maxSpan: 0, jitter: 25, edgeBreak: 40, direction: 'horizontal', sortBy: 'brightness', order: 'ascending', palette: 'original', blocks: 0, rgbSplit: 2, scanlines: 0, grain: 12, seed: 5 },
      waterfall:      { low: 25, high: 255, maxSpan: 380, jitter: 85, edgeBreak: 35, direction: 'vertical', sortBy: 'hue', order: 'ascending', palette: 'original', blocks: 10, rgbSplit: 3, scanlines: 20, grain: 18, seed: 51 },
      vaporwave:      { low: 50, high: 250, maxSpan: 0, jitter: 30, edgeBreak: 50, direction: 'horizontal', sortBy: 'brightness', order: 'ascending', palette: 'vaporwave', blocks: 18, rgbSplit: 8, scanlines: 55, grain: 30, seed: 7 },
      shatter:        { low: 40, high: 230, maxSpan: 260, jitter: 60, edgeBreak: 25, direction: 'cross', sortBy: 'brightness', order: 'descending', palette: 'datamosh', blocks: 50, rgbSplit: 12, scanlines: 40, grain: 35, seed: 99 },
    },
    apply,
  });
})();
