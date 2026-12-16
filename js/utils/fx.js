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

  /**
   * AutoLight: balances dark or flat footage before an effect sees it.
   *
   * PROBLEM: most effects threshold or map brightness (ASCII, Engraving,
   * Sketch, Contour, Halftone...). A phone clip shot in a dim room only
   * uses the bottom third of the range, so those effects come out black
   * or empty even though the picture is fine to the eye.
   * SOLUTION: measure a 64x64 thumbnail, stretch the 1st..99.5th
   * percentile of brightness to full range, then lift the midtones with a
   * gamma curve until the median sits near 46%. The same curve is applied
   * to R, G and B so hues don't shift. Video re-measures every few frames
   * and eases toward the new curve, so the light never flickers.
   * A well-exposed photo measures as already full-range and passes through
   * nearly unchanged.
   */
  function AutoLight() {
    this.out = document.createElement('canvas');
    this.small = document.createElement('canvas');
    this.small.width = this.small.height = 64;
    this.lut = new Uint8ClampedArray(256);
    this.cur = null;        // eased {lo, hi, g}
    this.frame = 0;
    this.lastSource = null; this.lastKey = '';
  }
  AutoLight.prototype.measure = function (source) {
    const c = this.small.getContext('2d', { willReadFrequently: true });
    c.drawImage(source, 0, 0, 64, 64);
    const d = c.getImageData(0, 0, 64, 64).data;
    const hist = new Uint32Array(256);
    for (let i = 0; i < d.length; i += 4) hist[(d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8]++;
    const n = 64 * 64;
    const at = (q) => { let acc = 0; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= q * n) return v / 255; } return 1; };
    let lo = at(0.01), hi = at(0.995);
    const med = at(0.5);
    lo = Math.min(lo, 0.3); hi = Math.max(hi, 0.55);
    if (hi - lo < 0.1) return { lo: 0, hi: 1, g: 1 };          // near-flat frame: leave it
    const m = Math.min(0.99, Math.max(0.01, (med - lo) / (hi - lo)));
    const g = m < 0.46 ? Math.max(0.5, Math.log(0.46) / Math.log(m)) : 1;  // only ever lift
    return { lo, hi, g };
  };
  AutoLight.prototype.buildLut = function (strength) {
    const { lo, hi, g } = this.cur, k = strength;
    for (let v = 0; v < 256; v++) {
      const x = v / 255;
      const y = Math.pow(Math.min(1, Math.max(0, (x - lo) / (hi - lo))), g);
      this.lut[v] = Math.round((x + (y - x) * k) * 255);
    }
  };
  /** Returns a canvas (w x h) holding the balanced frame, or the source itself at strength 0. */
  AutoLight.prototype.apply = function (source, w, h, strength, isVideo, key) {
    if (strength <= 0) return source;
    const cacheKey = w + 'x' + h + ':' + strength + ':' + key;
    if (!isVideo && source === this.lastSource && cacheKey === this.lastKey) return this.out;
    if (!isVideo || !this.cur || this.frame++ % 6 === 0) {
      const m = this.measure(source);
      if (!isVideo || !this.cur) this.cur = m;
      else { const e = 0.35; this.cur = { lo: this.cur.lo + (m.lo - this.cur.lo) * e, hi: this.cur.hi + (m.hi - this.cur.hi) * e, g: this.cur.g + (m.g - this.cur.g) * e }; }
    }
    if (this.out.width !== w || this.out.height !== h) { this.out.width = w; this.out.height = h; }
    const c = this.out.getContext('2d', { willReadFrequently: true });
    c.drawImage(source, 0, 0, w, h);
    this.buildLut(strength);
    const img = c.getImageData(0, 0, w, h), d = img.data, lut = this.lut;
    for (let i = 0; i < d.length; i += 4) { d[i] = lut[d[i]]; d[i + 1] = lut[d[i + 1]]; d[i + 2] = lut[d[i + 2]]; }
    c.putImageData(img, 0, 0);
    this.lastSource = source; this.lastKey = cacheKey;
    return this.out;
  };

  /**
   * Stretches an array of 0..1 tones in place so its 2nd..98th percentile
   * fills the range. For effects that turn tone into size or density
   * (ASCII, Patent Drawing): without it a dim frame uses only the smallest
   * glyphs and reads as noise on a dark background. `amount` 0..1 blends
   * with the untouched tones.
   */
  function stretchTones(L, amount) {
    if (!amount || L.length < 4) return L;
    const step = Math.max(1, Math.floor(L.length / 4096));
    const sample = [];
    for (let i = 0; i < L.length; i += step) sample.push(L[i]);
    sample.sort((a, b) => a - b);
    const lo = sample[Math.floor(sample.length * 0.02)], hi = sample[Math.floor(sample.length * 0.98)];
    if (hi - lo < 0.05) return L;
    const k = 1 / (hi - lo);
    for (let i = 0; i < L.length; i++) {
      const v = Math.min(1, Math.max(0, (L[i] - lo) * k));
      L[i] = L[i] + (v - L[i]) * amount;
    }
    return L;
  }

  /**
   * Size params (dot spacing, character size...) are tuned for a ~900px
   * frame. A 540px phone clip would otherwise get the same pixel sizes and
   * look twice as coarse, so small frames scale them down (never below
   * half, never up).
   */
  function frameScale(w, h) {
    return Math.min(1, Math.max(0.5, Math.min(w, h) / 900));
  }

  /** "0.412,0.300;0.550,0.610" <-> [[0.412, 0.3], [0.55, 0.61]] (pin positions, 0..1). */
  function parsePins(str) {
    if (!str) return [];
    return String(str).split(';').map((pair) => pair.split(',').map(Number))
      .filter((p) => p.length === 2 && p.every((v) => Number.isFinite(v) && v >= 0 && v <= 1));
  }
  function formatPins(list) {
    return list.map((p) => p[0].toFixed(3) + ',' + p[1].toFixed(3)).join(';');
  }

  return { hexToRgb, hash, rng, ramp, THERMAL, lum, readSource, softRead, FrameHistory, AutoLight, stretchTones, frameScale, parsePins, formatPins };
})();
