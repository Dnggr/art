/**
 * effects/pixelsort.js
 * Pixel sorting: within each row (or column), find runs of pixels whose
 * brightness falls inside a threshold band, then reorder each run by a sort
 * key. The result is the familiar "melting / streaking" glitch-art look,
 * where bright areas smear into long gradients while edges stay intact.
 *
 * PROBLEM: a generic comparison sort (Array.prototype.sort) on every run
 * of every row is far too slow for a live preview, let alone video.
 * SOLUTION: every sort key here is a byte (0-255), so each run is sorted
 * with a COUNTING SORT: O(n), no comparisons, no allocations (the buckets
 * and temp buffers are preallocated and reused). Counting sort is also
 * stable, so equal-key pixels keep their order and streaks don't shimmer.
 */
(function () {
  const drawCache = {};
  let bufLen = 0;
  let keys = null;   // Uint8Array: sort key per pixel in the current run
  let vals = null;   // Uint32Array: packed RGBA per pixel in the current run
  const counts = new Uint32Array(257);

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

  function apply(ctx, source, w, h, params) {
    const draw = PF.canvas.scratchCanvas(drawCache, w, h);
    const dctx = draw.getContext('2d', { willReadFrequently: true });
    dctx.clearRect(0, 0, w, h);
    dctx.drawImage(source, 0, 0, w, h);
    const img = dctx.getImageData(0, 0, w, h);
    const px = new Uint32Array(img.data.buffer);

    const vertical = params.direction === 'vertical';
    const lines = vertical ? w : h;
    const lineLen = vertical ? h : w;
    const stride = vertical ? w : 1;
    const lo = Math.min(params.low, params.high), hi = Math.max(params.low, params.high);
    const maxRun = params.maxSpan > 0 ? params.maxSpan : Infinity;
    const desc = params.order === 'descending';
    ensureBuffers(lineLen);

    for (let line = 0; line < lines; line++) {
      const base = vertical ? line : line * w;
      let runStart = -1;
      for (let i = 0; i <= lineLen; i++) {
        let inBand = false;
        if (i < lineLen) {
          const v = px[base + i * stride];
          const lum = ((v & 255) * 77 + ((v >>> 8) & 255) * 150 + ((v >>> 16) & 255) * 29) >> 8;
          inBand = lum >= lo && lum <= hi;
        }
        if (inBand && runStart < 0) runStart = i;
        const runLen = runStart < 0 ? 0 : i - runStart;
        if (runStart >= 0 && (!inBand || runLen >= maxRun)) {
          if (runLen > 1) sortRun(px, base + runStart * stride, runLen, stride, params.sortBy, desc);
          runStart = inBand ? i : -1;
        }
      }
    }

    ctx.clearRect(0, 0, w, h);
    ctx.putImageData(img, 0, 0);
  }

  PF.Effects.register({
    id: 'pixelsort',
    name: 'Pixel Sort',
    tagline: 'Melt bright areas into long, sorted streaks of color.',
    accepts: ['image', 'video'],
    params: [
      { key: 'low', label: 'Sort from brightness', type: 'range', min: 0, max: 255, step: 1, default: 60 },
      { key: 'high', label: 'Sort to brightness', type: 'range', min: 0, max: 255, step: 1, default: 245 },
      { key: 'maxSpan', label: 'Longest streak (0 = no limit)', type: 'range', min: 0, max: 600, step: 10, default: 0 },
      { key: 'direction', label: 'Direction', type: 'select', options: ['horizontal', 'vertical'], default: 'vertical' },
      { key: 'sortBy', label: 'Sort by', type: 'select', options: ['brightness', 'hue', 'saturation'], default: 'brightness' },
      { key: 'order', label: 'Order', type: 'select', options: ['ascending', 'descending'], default: 'descending' },
    ],
    presets: {
      melt:     { low: 60, high: 245, maxSpan: 0, direction: 'vertical', sortBy: 'brightness', order: 'descending' },
      rainfall: { low: 30, high: 255, maxSpan: 160, direction: 'vertical', sortBy: 'hue', order: 'descending' },
      shear:    { low: 90, high: 255, maxSpan: 0, direction: 'horizontal', sortBy: 'brightness', order: 'descending' },
      prism:    { low: 0, high: 200, maxSpan: 80, direction: 'horizontal', sortBy: 'hue', order: 'ascending' },
    },
    apply,
  });
})();
