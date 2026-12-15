/**
 * fx.js
 * Small pixel helpers shared by several effect modules (Grid Split, Lens,
 * Cells, Relief, Brushwork...). Loaded on every tool page and the home page.
 */
window.PF = window.PF || {};

PF.fx = (function () {
  function hexToRgb(hex) {
    const n = parseInt(String(hex).slice(1), 16) || 0;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  /** Deterministic integer hash -> [0, 1). Same inputs, same output, every frame. */
  function hash(x, y, seed) {
    let n = (x * 374761393 + y * 668265263 + (seed || 0) * 2246822519) | 0;
    n = (n ^ (n >>> 13)) * 1274126177;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }

  /** Seeded PRNG (mulberry32) for effects that scatter things. */
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Builds a 256-entry RGB lookup (Uint8Array, length 768) through color stops. */
  function ramp(stops) {
    const lut = new Uint8Array(768);
    const cols = stops.map(hexToRgb);
    for (let i = 0; i < 256; i++) {
      const t = (i / 255) * (cols.length - 1);
      const k = Math.min(cols.length - 2, Math.floor(t));
      const f = t - k;
      for (let c = 0; c < 3; c++) lut[i * 3 + c] = Math.round(cols[k][c] + (cols[k + 1][c] - cols[k][c]) * f);
    }
    return lut;
  }

  // Shared "thermal camera" palette: cold black-blue up through magenta,
  // orange and yellow to white-hot.
  const THERMAL = ramp(['#000010', '#1a0a6b', '#7b12a1', '#d1325b', '#f7801c', '#ffd23a', '#ffffff']);

  /** Luminance of an RGBA buffer at byte offset i, 0..255. */
  function lum(d, i) {
    return d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
  }

  /**
   * Draws `source` into a reusable w×h scratch canvas and returns its
   * ImageData. Most per-pixel effects start this way.
   */
  function readSource(cache, source, w, h) {
    const c = PF.canvas.scratchCanvas(cache, w, h);
    const cx = c.getContext('2d', { willReadFrequently: true });
    cx.clearRect(0, 0, w, h);
    cx.drawImage(source, 0, 0, w, h);
    return cx.getImageData(0, 0, w, h);
  }

  /**
   * A cheap blur that works in every browser: draw down to a small canvas
   * and back up with smoothing on. Returns the blurred ImageData at w×h.
   */
  function softRead(cacheSmall, cacheBig, source, w, h, factor) {
    const sw = Math.max(2, Math.round(w / factor)), sh = Math.max(2, Math.round(h / factor));
    const small = PF.canvas.scratchCanvas(cacheSmall, sw, sh);
    const sctx = small.getContext('2d');
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(source, 0, 0, sw, sh);
    const big = PF.canvas.scratchCanvas(cacheBig, w, h);
    const bctx = big.getContext('2d', { willReadFrequently: true });
    bctx.imageSmoothingEnabled = true;
    bctx.imageSmoothingQuality = 'high';
    bctx.clearRect(0, 0, w, h);
    bctx.drawImage(small, 0, 0, w, h);
    return bctx.getImageData(0, 0, w, h);
  }

  /**
   * Keeps a ring buffer of recent frames for time-based effects. When the
   * source is a still image, it can apply a gentle synthetic drift so
   * stills have "motion" to work with.
   */
  function FrameHistory(max) {
    this.max = max; this.ring = []; this.head = -1; this.filled = 0; this.w = 0; this.h = 0;
  }
  FrameHistory.prototype.push = function (source, w, h, synthetic, timeMs, amount) {
    if (w !== this.w || h !== this.h) { this.ring = []; this.head = -1; this.filled = 0; this.w = w; this.h = h; }
    this.head = (this.head + 1) % this.max;
    if (!this.ring[this.head]) {
      const c = document.createElement('canvas'); c.width = w; c.height = h; this.ring[this.head] = c;
    }
    const f = this.ring[this.head].getContext('2d');
    f.clearRect(0, 0, w, h);
    if (synthetic) {
      const t = timeMs / 1000, a = amount / 100;
      f.save();
      f.translate(w / 2 + Math.sin(t * 2.6) * w * 0.12 * a, h / 2 + Math.cos(t * 1.9) * h * 0.07 * a);
      f.rotate(Math.sin(t * 1.4) * 0.2 * a);
      const s = 1.25 + Math.sin(t * 1.7) * 0.1 * a;
      f.scale(s, s);
      f.drawImage(source, -w / 2, -h / 2, w, h);
      f.restore();
    } else {
      f.drawImage(source, 0, 0, w, h);
    }
    this.filled = Math.min(this.max, this.filled + 1);
  };
  FrameHistory.prototype.ago = function (k) {
    if (!this.filled) return null;
    k = Math.min(Math.max(0, k), this.filled - 1);
    return this.ring[(this.head - k + this.max * 2) % this.max];
  };

  return { hexToRgb, hash, rng, ramp, THERMAL, lum, readSource, softRead, FrameHistory };
})();
