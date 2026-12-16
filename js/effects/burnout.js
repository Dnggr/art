/**
 * effects/burnout.js
 * Blown-out gradient-map dither, the Y2K flyer / music-video look: the
 * picture is pushed until the highlights burn to paper white and the
 * shadows crush to black, then its brightness is mapped through a few
 * hot inks (black, blood red, orange, yellow, white) and the steps
 * between neighbouring inks are dithered with a coarse ordered pattern,
 * so every blend is a visible grid of dots.
 *
 * How: work at a reduced "pixel" resolution, map each pixel's tone to a
 * position along the ink ramp, and pick between the two inks it falls
 * between with a threshold from the pattern (Bayer matrix, clustered dot,
 * lines, or hashed noise). Ordered patterns are fixed in space, so video
 * doesn't crawl. Saturated source colors (lipstick, a pink necklace) can
 * bleed back through the map. The low-res result is scaled up with
 * nearest-neighbour, so the dots stay square and crisp.
 */
(function () {
  const cache = {}, outCache = {};

  // Classic recursive Bayer matrices, normalised to (0, 1).
  function bayer(n) {
    let m = [[0]];
    while (m.length < n) {
      const k = m.length, next = [];
      for (let y = 0; y < k * 2; y++) {
        next.push([]);
        for (let x = 0; x < k * 2; x++) {
          const q = (y < k ? 0 : 2) + (x < k ? 0 : 1);
          next[y].push(4 * m[y % k][x % k] + [0, 2, 3, 1][q]);
        }
      }
      m = next;
    }
    const nn = n * n;
    return m.map((row) => row.map((v) => (v + 0.5) / nn));
  }
  const B4 = bayer(4), B8 = bayer(8);
  // 8x8 clustered dot (a small halftone screen) built from distance to the cell centre.
  const DOT = (function () {
    const cells = [];
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const dx = x - 3.5, dy = y - 3.5;
      cells.push({ x, y, d: Math.sqrt(dx * dx + dy * dy) + (x * 7 + y * 3) % 5 * 0.001 });
    }
    cells.sort((a, b) => a.d - b.d);
    const m = [...Array(8)].map(() => Array(8).fill(0));
    cells.forEach((c, i) => { m[c.y][c.x] = (i + 0.5) / 64; });
    return m;
  })();

  function threshold(pattern, x, y) {
    switch (pattern) {
      case 'bayer 8x8': return B8[y & 7][x & 7];
      case 'dot screen': return DOT[y & 7][x & 7];
      case 'lines': return ((y % 4) + 0.5) / 4 * 0.85 + B4[y & 3][x & 3] * 0.15;
      case 'noise': return PF.fx.hash(x, y, 17);
      default: return B4[y & 3][x & 3];
    }
  }

  function apply(ctx, source, w, h, params) {
    const s = PF.fx.frameScale(w, h);
    const px = Math.max(1, params.pixel * s);
    const lw = Math.max(8, Math.round(w / px)), lh = Math.max(8, Math.round(h / px));
    const src = PF.fx.readSource(cache, source, lw, lh);
    const sd = src.data;

    const n = Math.round(params.inks);
    const all = [params.ink1, params.ink2, params.ink3, params.ink4, params.ink5].map(PF.fx.hexToRgb);
    // 3 inks: darkest, middle, lightest; 4: drop the second-lightest.
    const inks = n >= 5 ? all : n === 4 ? [all[0], all[1], all[2], all[4]] : [all[0], all[2], all[4]];
    const steps = inks.length - 1;

    const con = params.contrast / 50;
    const expo = params.exposure / 100;
    const bleed = params.bleed / 100;
    const pattern = params.pattern;
    const spread = params.dither / 100;

    const out = PF.canvas.scratchCanvas(outCache, lw, lh);
    const octx = out.getContext('2d');
    const img = octx.createImageData(lw, lh);
    const d = img.data;
    for (let y = 0; y < lh; y++) {
      for (let x = 0; x < lw; x++) {
        const o = (y * lw + x) * 4;
        const r = sd[o], g = sd[o + 1], b = sd[o + 2];
        const L = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        // Burn: contrast around mid grey, then exposure lifts toward white.
        let t = (L - 0.5) * con + 0.5 + expo;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        // Position on the ink ramp; the dither picks between two neighbours.
        const pos = t * steps;
        let k = Math.floor(pos);
        let f = pos - k;
        if (k >= steps) { k = steps - 1; f = 1; }
        // Dither amount < 1 keeps the middle of each step solid.
        const th = 0.5 + (threshold(pattern, x, y) - 0.5) * spread;
        const c = f > th ? inks[k + 1] : inks[k];
        let R = c[0], G = c[1], B = c[2];
        if (bleed > 0) {
          const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
          const sat = mx > 0 ? (mx - mn) / mx : 0;
          // Only strongly colored, not-too-dark pixels bleed through.
          const a = bleed * Math.max(0, sat - 0.5) / 0.5 * Math.max(0, Math.min(1, (mx - 140) / 60));
          if (a > 0) {
            const boost = 255 / Math.max(1, mx);
            R += (r * boost - R) * a; G += (g * boost - G) * a; B += (b * boost - B) * a;
          }
        }
        d[o] = R; d[o + 1] = G; d[o + 2] = B; d[o + 3] = 255;
      }
    }
    octx.putImageData(img, 0, 0);

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(out, 0, 0, w, h);
    // Optional soft glow: the burnt highlights bloom a little, like a
    // screen recording of an overexposed video.
    if (params.glow > 0) {
      ctx.imageSmoothingEnabled = true;
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = params.glow / 100 * 0.5;
      ctx.filter = 'blur(' + Math.max(2, px * 2.5).toFixed(1) + 'px)';
      ctx.drawImage(out, 0, 0, w, h);
    }
    ctx.restore();
  }

  PF.Effects.register({
    id: 'burnout',
    name: 'Burnout',
    tagline: 'Blown-out highlights, crushed blacks, a few hot inks and a coarse dither grid. Y2K flyer energy.',
    accepts: ['image', 'video'],
    params: [
      { key: 'pattern', label: 'Dither', type: 'select', options: ['bayer 4x4', 'bayer 8x8', 'dot screen', 'lines', 'noise'], default: 'bayer 4x4' },
      { key: 'pixel', label: 'Pixel size', type: 'range', min: 1, max: 8, step: 0.5, default: 3 },
      { key: 'contrast', label: 'Contrast', type: 'range', min: 40, max: 160, step: 1, default: 95 },
      { key: 'exposure', label: 'Burn (exposure)', type: 'range', min: -30, max: 40, step: 1, default: 14 },
      { key: 'dither', label: 'Dither spread', type: 'range', min: 0, max: 100, step: 1, default: 100 },
      { key: 'inks', label: 'Inks', type: 'range', min: 3, max: 5, step: 1, default: 5 },
      { key: 'ink1', label: 'Shadow ink', type: 'color', default: '#0a0000' },
      { key: 'ink2', label: 'Deep ink', type: 'color', default: '#c0120a', showIf: (p) => p.inks >= 4 },
      { key: 'ink3', label: 'Mid ink', type: 'color', default: '#ff3d0f' },
      { key: 'ink4', label: 'Light ink', type: 'color', default: '#ffd21a', showIf: (p) => p.inks >= 5 },
      { key: 'ink5', label: 'Paper', type: 'color', default: '#fffdf4' },
      { key: 'bleed', label: 'Color bleed', type: 'range', min: 0, max: 100, step: 1, default: 40 },
      { key: 'glow', label: 'Glow', type: 'range', min: 0, max: 100, step: 1, default: 15 },
    ],
    presets: {
      inferno:    { ink1: '#0a0000', ink2: '#c0120a', ink3: '#ff3d0f', ink4: '#ffd21a', ink5: '#fffdf4', inks: 5, pattern: 'bayer 4x4', contrast: 95, exposure: 14 },
      'acid':     { ink1: '#020a02', ink2: '#0f5c1a', ink3: '#38d42a', ink4: '#d8ff3a', ink5: '#f8fff0', inks: 5, pattern: 'bayer 4x4', contrast: 100, exposure: 10 },
      'cyber pink': { ink1: '#0b0626', ink2: '#5a1aa8', ink3: '#ff2fa0', ink4: '#ffb3e1', ink5: '#ffffff', inks: 5, pattern: 'bayer 8x8', contrast: 90, exposure: 12 },
      'ice':      { ink1: '#00030d', ink2: '#0b2d8a', ink3: '#1f8cff', ink4: '#8ff0ff', ink5: '#ffffff', inks: 5, pattern: 'dot screen', contrast: 90, exposure: 8 },
      'xerox':    { ink1: '#0d0d0d', ink2: '#0d0d0d', ink3: '#f2efe6', ink4: '#f2efe6', ink5: '#f2efe6', inks: 3, pattern: 'noise', contrast: 85, exposure: 6, bleed: 0, glow: 0, pixel: 2 },
      'sunset':   { ink1: '#14051f', ink2: '#6b1b6e', ink3: '#ff4a3d', ink4: '#ffb03a', ink5: '#fff4d6', inks: 5, pattern: 'bayer 8x8', contrast: 85, exposure: 10 },
    },
    apply,
  });
})();
