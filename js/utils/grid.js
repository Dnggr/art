/**
 * utils/grid.js
 * Small shared helpers for effects that work on a coarse grid of the
 * picture (Linocut, Embroidery Patch, Patent Drawing, Mosaic Floor):
 * read the source at grid size, luminance + blur, bilinear sampling,
 * smooth value noise, and a median-cut palette.
 */
window.PF = window.PF || {};

PF.grid = (function () {
  /** RGBA pixels of the source scaled to gw x gh (cached canvas). */
  function pixels(cache, source, gw, gh) {
    const c = PF.canvas.scratchCanvas(cache, gw, gh);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.clearRect(0, 0, gw, gh);
    ctx.drawImage(source, 0, 0, gw, gh);
    return ctx.getImageData(0, 0, gw, gh).data;
  }

  /** Luminance 0..1 for each grid cell. */
  function luminance(data, gw, gh) {
    const L = new Float32Array(gw * gh);
    for (let i = 0; i < L.length; i++) {
      const j = i * 4;
      L[i] = (0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2]) / 255;
    }
    return L;
  }

  /**
   * Separable box blur, radius r (returns a new array). Edges average only
   * the cells that exist, so borders don't darken. Running sums make it
   * O(cells) whatever the radius (a naive window was O(cells x r), which
   * made wide blurs, e.g. Trail Map's terrain, ~8x slower).
   */
  function blur(src, gw, gh, r) {
    if (r < 1) return src;
    r = Math.floor(r);
    const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
    for (let y = 0; y < gh; y++) {
      const row = y * gw;
      let s = 0;
      const hi0 = Math.min(gw - 1, r);
      for (let k = 0; k <= hi0; k++) s += src[row + k];
      for (let x = 0; x < gw; x++) {
        const lo = x - r, hi = x + r;
        tmp[row + x] = s / ((hi < gw ? hi : gw - 1) - (lo > 0 ? lo : 0) + 1);
        if (hi + 1 < gw) s += src[row + hi + 1];
        if (lo >= 0) s -= src[row + lo];
      }
    }
    for (let x = 0; x < gw; x++) {
      let s = 0;
      const hi0 = Math.min(gh - 1, r);
      for (let k = 0; k <= hi0; k++) s += tmp[k * gw + x];
      for (let y = 0; y < gh; y++) {
        const lo = y - r, hi = y + r;
        out[y * gw + x] = s / ((hi < gh ? hi : gh - 1) - (lo > 0 ? lo : 0) + 1);
        if (hi + 1 < gh) s += tmp[(hi + 1) * gw + x];
        if (lo >= 0) s -= tmp[lo * gw + x];
      }
    }
    return out;
  }

  /** Bilinear sample of a gw x gh field at fractional grid coords. */
  function sample(f, gw, gh, gx, gy) {
    if (gx < 0) gx = 0; else if (gx > gw - 1) gx = gw - 1;
    if (gy < 0) gy = 0; else if (gy > gh - 1) gy = gh - 1;
    const x0 = gx | 0, y0 = gy | 0;
    const x1 = x0 + 1 < gw ? x0 + 1 : x0, y1 = y0 + 1 < gh ? y0 + 1 : y0;
    const tx = gx - x0, ty = gy - y0;
    const a = f[y0 * gw + x0], b = f[y0 * gw + x1], c = f[y1 * gw + x0], d = f[y1 * gw + x1];
    return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
  }

  /** Sobel gradient: { gx, gy, mag } arrays. */
  function sobel(L, gw, gh) {
    const gx = new Float32Array(L.length), gy = new Float32Array(L.length), mag = new Float32Array(L.length);
    const at = (x, y) => L[Math.min(gh - 1, Math.max(0, y)) * gw + Math.min(gw - 1, Math.max(0, x))];
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const sx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
        const sy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
        const i = y * gw + x;
        gx[i] = sx; gy[i] = sy; mag[i] = Math.sqrt(sx * sx + sy * sy);
      }
    }
    return { gx, gy, mag };
  }

  /** Smooth value noise in 0..1, a nw x nh grid to sample() from. Cached per seed+size. */
  const noiseCache = {};
  function noise(nw, nh, seed) {
    const key = nw + 'x' + nh + ':' + seed;
    if (!noiseCache[key]) {
      const rand = PF.noise.mulberry32(seed);
      const f = new Float32Array(nw * nh);
      for (let i = 0; i < f.length; i++) f[i] = rand();
      noiseCache[key] = f;
    }
    return noiseCache[key];
  }

  /**
   * Median cut: k representative [r,g,b] colors of an RGBA pixel array,
   * splitting the box with the widest channel spread until there are k.
   */
  function palette(data, k) {
    const n = data.length >> 2;
    const idx = new Uint32Array(n);
    for (let i = 0; i < n; i++) idx[i] = i * 4;
    const span = (box) => {
      let best = -1, ch = 0;
      for (let c = 0; c < 3; c++) {
        let lo = 255, hi = 0;
        for (let i = box.a; i < box.b; i++) { const v = data[idx[i] + c]; if (v < lo) lo = v; if (v > hi) hi = v; }
        if (hi - lo > best) { best = hi - lo; ch = c; }
      }
      box.range = best; box.ch = ch;
      return box;
    };
    const boxes = [span({ a: 0, b: n })];
    while (boxes.length < k) {
      let bi = -1, br = 0;
      boxes.forEach((bx, i) => { const s = bx.range * Math.sqrt(bx.b - bx.a); if (bx.b - bx.a > 1 && s > br) { br = s; bi = i; } });
      if (bi < 0) break;
      const box = boxes[bi], c = box.ch;
      const part = Array.from(idx.subarray(box.a, box.b)).sort((p, q) => data[p + c] - data[q + c]);
      idx.set(part, box.a);
      const mid = box.a + (part.length >> 1);
      boxes.splice(bi, 1, span({ a: box.a, b: mid }), span({ a: mid, b: box.b }));
    }
    return boxes.map((bx) => {
      let r = 0, g = 0, b = 0;
      for (let i = bx.a; i < bx.b; i++) { r += data[idx[i]]; g += data[idx[i] + 1]; b += data[idx[i] + 2]; }
      const m = Math.max(1, bx.b - bx.a);
      return [Math.round(r / m), Math.round(g / m), Math.round(b / m)];
    });
  }

  /**
   * palette(), but kept between video frames: only re-picked when the
   * picture's mean color drifts, the size changes, or every 45 calls, so
   * a moving clip doesn't flicker between palettes. `cache` is caller-owned.
   */
  function stablePalette(cache, data, k) {
    let mr = 0, mg = 0, mb = 0;
    for (let i = 0; i < data.length; i += 4) { mr += data[i]; mg += data[i + 1]; mb += data[i + 2]; }
    const n = Math.max(1, data.length / 4), mean = [mr / n, mg / n, mb / n];
    const sig = data.length + ':' + k;
    const drift = cache.mean ? Math.abs(mean[0] - cache.mean[0]) + Math.abs(mean[1] - cache.mean[1]) + Math.abs(mean[2] - cache.mean[2]) : Infinity;
    cache.calls = (cache.calls || 0) + 1;
    if (cache.sig !== sig || drift > 3 || cache.calls % 45 === 0) {
      cache.pal = palette(data, k); cache.sig = sig; cache.mean = mean;
    }
    return cache.pal;
  }

  /** Index of the palette color nearest to r,g,b. */
  function nearest(pal, r, g, b) {
    let best = 0, bd = Infinity;
    for (let k = 0; k < pal.length; k++) {
      const p = pal[k];
      const d = (r - p[0]) * (r - p[0]) + (g - p[1]) * (g - p[1]) + (b - p[2]) * (b - p[2]);
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  }

  /**
   * Most common label in each 3x3 neighbourhood (labels 0..n-1): removes
   * single-cell specks so every region is a shape, not noise.
   */
  function modeFilter(idx, gw, gh, n) {
    const out = new Uint8Array(idx.length), cnt = new Uint16Array(n);
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        cnt.fill(0);
        for (let dy = -1; dy <= 1; dy++) {
          const yy = Math.min(gh - 1, Math.max(0, y + dy));
          for (let dx = -1; dx <= 1; dx++) cnt[idx[yy * gw + Math.min(gw - 1, Math.max(0, x + dx))]]++;
        }
        let best = idx[y * gw + x], bc = cnt[best];
        for (let k = 0; k < n; k++) if (cnt[k] > bc) { bc = cnt[k]; best = k; }
        out[y * gw + x] = best;
      }
    }
    return out;
  }

  /**
   * Pen/charcoal outlines by XDoG (eXtended Difference of Gaussians).
   * Two blurs of the tone field at different widths; where the narrow one
   * is darker than the wide one there is an edge or a thin dark feature,
   * which is where an artist draws a line. One clean line per edge, and it
   * finds outlines in soft photos that a gradient threshold misses. The
   * threshold is relative to the picture's own spread, so flat and
   * contrasty pictures both get lines. Returns { line (0..1), narrow }.
   * r: narrow blur radius in cells; detail: 0..1 (more lines).
   */
  function xdog(L, gw, gh, r, detail) {
    const g1 = blur(blur(L, gw, gh, r), gw, gh, r);
    const g2 = blur(blur(L, gw, gh, r * 2), gw, gh, r * 2);
    const D = new Float32Array(L.length);
    let sum2 = 0;
    for (let i = 0; i < L.length; i++) { D[i] = g1[i] - g2[i]; sum2 += D[i] * D[i]; }
    const sd = Math.sqrt(sum2 / L.length) || 0.01;
    const eps = sd * (1.6 - detail * 1.35);
    const line = new Float32Array(L.length);
    for (let i = 0; i < L.length; i++) {
      const v = (-D[i] - eps) / (sd * 0.5);
      line[i] = v <= 0 ? 0 : v >= 1 ? 1 : v;
    }
    return { line, narrow: g1 };
  }

  /** Source -> gw x gh RGBA, cover-cropped (never squashed). Caller-owned cache. */
  function coverPixels(cache, source, gw, gh) {
    const c = PF.canvas.scratchCanvas(cache, gw, gh);
    const x = c.getContext('2d', { willReadFrequently: true });
    const sw = source.videoWidth || source.width || gw, sh = source.videoHeight || source.height || gh;
    const k = Math.max(gw / sw, gh / sh), cw = gw / k, ch = gh / k;
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.clearRect(0, 0, gw, gh);
    x.drawImage(source, (sw - cw) / 2, (sh - ch) / 2, cw, ch, 0, 0, gw, gh);
    return x.getImageData(0, 0, gw, gh).data;
  }

  const rgb = (c, f) => {
    f = f == null ? 1 : f;
    return 'rgb(' + Math.min(255, Math.round(c[0] * f)) + ',' + Math.min(255, Math.round(c[1] * f)) + ',' + Math.min(255, Math.round(c[2] * f)) + ')';
  };

  return { pixels, luminance, blur, sample, sobel, noise, palette, stablePalette, nearest, modeFilter, xdog, coverPixels, rgb };
})();
