/**
 * effects/cells.js
 * Rebuilds the picture as irregular cells (a Voronoi diagram): scatter
 * seed points, give every pixel the color of its nearest seed, and draw a
 * border where two cells meet. Flat, shaded, or stained-glass styles.
 *
 * PROBLEM: finding the nearest of thousands of seeds for every pixel is
 * O(pixels x seeds) -- far too slow.
 * SOLUTION: put exactly one seed in each square of a coarse grid (jittered
 * inside its square). Then a pixel's nearest seed must be in its own
 * square or one of the 8 around it, so each pixel checks just 9 seeds.
 * Tracking the nearest AND second-nearest distance also gives the borders
 * for free: a pixel is on a border where those two are almost equal.
 */
(function () {
  const srcCache = {}, tinyCache = {};

  function apply(ctx, source, w, h, params, timeMs) {
    const s = Math.max(4, params.cellSize * Math.max(1, Math.min(w, h) / 900));
    const gw = Math.ceil(w / s) + 1, gh = Math.ceil(h / s) + 1;
    const jit = params.jitter / 100;
    const t = params.animate ? timeMs / 1000 : 0;

    // Seed positions, one per grid square.
    const sx = new Float32Array(gw * gh), sy = new Float32Array(gw * gh);
    for (let j = 0; j < gh; j++) {
      for (let i = 0; i < gw; i++) {
        const k = j * gw + i;
        let ox = PF.fx.hash(i, j, 1), oy = PF.fx.hash(i, j, 2);
        if (t) { ox += Math.sin(t * 0.9 + k) * 0.15; oy += Math.cos(t * 0.8 + k * 1.3) * 0.15; }
        sx[k] = (i + 0.5 + (ox - 0.5) * jit) * s;
        sy[k] = (j + 0.5 + (oy - 0.5) * jit) * s;
      }
    }

    // Seed colors: sample a small blurred copy at each seed.
    const tw = gw, th = gh;
    const tiny = PF.canvas.scratchCanvas(tinyCache, tw, th);
    const tctx = tiny.getContext('2d', { willReadFrequently: true });
    tctx.imageSmoothingEnabled = true;
    tctx.drawImage(source, 0, 0, tw * s * ((source.videoWidth || source.width) / w), th * s * ((source.videoHeight || source.height) / h), 0, 0, tw, th);
    const td = tctx.getImageData(0, 0, tw, th).data;
    const src = PF.fx.readSource(srcCache, source, w, h).data;
    const col = new Uint8ClampedArray(gw * gh * 3);
    for (let k = 0; k < gw * gh; k++) {
      const px = Math.min(w - 1, Math.max(0, sx[k] | 0)), py = Math.min(h - 1, Math.max(0, sy[k] | 0));
      const p = (py * w + px) * 4;
      // Blend the exact pixel under the seed with the cell's average.
      col[k * 3] = (src[p] + td[k * 4]) / 2;
      col[k * 3 + 1] = (src[p + 1] + td[k * 4 + 1]) / 2;
      col[k * 3 + 2] = (src[p + 2] + td[k * 4 + 2]) / 2;
    }

    const out = ctx.createImageData(w, h);
    const d = out.data;
    const [br, bg, bb] = PF.fx.hexToRgb(params.borderColor);
    const bw = params.border;
    const style = params.style;
    const glass = style === 'stained glass';
    const lead = glass ? Math.max(bw, 2.5) : bw;

    for (let y = 0; y < h; y++) {
      const cj = Math.floor(y / s);
      for (let x = 0; x < w; x++) {
        const ci = Math.floor(x / s);
        let d1 = Infinity, d2 = Infinity, best = 0;
        for (let j = cj - 1; j <= cj + 1; j++) {
          if (j < 0 || j >= gh) continue;
          for (let i = ci - 1; i <= ci + 1; i++) {
            if (i < 0 || i >= gw) continue;
            const k = j * gw + i;
            const dx = sx[k] - x, dy = sy[k] - y;
            const dd = dx * dx + dy * dy;
            if (dd < d1) { d2 = d1; d1 = dd; best = k; } else if (dd < d2) d2 = dd;
          }
        }
        const o = (y * w + x) * 4;
        const e = Math.sqrt(d2) - Math.sqrt(d1); // distance to the border, roughly x2
        if (lead > 0 && e < lead) { d[o] = br; d[o + 1] = bg; d[o + 2] = bb; d[o + 3] = 255; continue; }
        let r = col[best * 3], g = col[best * 3 + 1], b = col[best * 3 + 2];
        if (style === 'shaded') {
          const k = 1.15 - Math.min(1, Math.sqrt(d1) / s) * 0.45;
          r *= k; g *= k; b *= k;
        } else if (glass) {
          // Saturate and brighten toward the middle, like light through glass.
          const m = (r + g + b) / 3;
          const glow = 1.25 - Math.min(1, Math.sqrt(d1) / s) * 0.4;
          r = (m + (r - m) * 1.6) * glow; g = (m + (g - m) * 1.6) * glow; b = (m + (b - m) * 1.6) * glow;
        }
        d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0);
  }

  PF.Effects.register({
    id: 'cells',
    name: 'Cells',
    tagline: 'Rebuild your picture from irregular colored cells, like a mosaic or stained glass.',
    accepts: ['image', 'video'],
    animated: (p) => p.animate,
    params: [
      { key: 'cellSize', label: 'Cell size', type: 'range', min: 6, max: 90, step: 1, default: 26 },
      { key: 'jitter', label: 'Irregularity', type: 'range', min: 0, max: 100, step: 1, default: 85 },
      { key: 'border', label: 'Border width', type: 'range', min: 0, max: 8, step: 0.5, default: 1 },
      { key: 'style', label: 'Style', type: 'select', options: ['flat', 'shaded', 'stained glass'], default: 'flat' },
      { key: 'borderColor', label: 'Border', type: 'color', default: '#2e2d33' },
      { key: 'animate', label: 'Let cells drift', type: 'toggle', default: false },
    ],
    presets: {
      mosaic:          { cellSize: 18, jitter: 70, border: 1, style: 'flat', borderColor: '#f2efe6', animate: false },
      'stained glass': { cellSize: 40, jitter: 95, border: 3, style: 'stained glass', borderColor: '#1b1a20', animate: false },
      'low poly-ish':  { cellSize: 30, jitter: 100, border: 0, style: 'shaded', borderColor: '#2e2d33', animate: false },
      'living cells':  { cellSize: 24, jitter: 90, border: 1.5, style: 'shaded', borderColor: '#0e3b2e', animate: true },
    },
    apply,
  });
})();
