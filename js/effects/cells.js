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
 *
 * PROBLEM: one cell size for the whole frame either shreds a flat wall
 * into confetti or melts eyes and lips into one blob.
 * SOLUTION: score every grid square by how much its brightness varies,
 * and split the busiest ones (the "Detail" share) into four smaller seeds.
 * The neighbor search still looks at only the 3x3 squares around a pixel;
 * those just hold 1 or 4 seeds each, so detail costs a few more checks
 * per pixel, not a slower algorithm.
 */
(function () {
  const srcCache = {}, tinyCache = {};

  function apply(ctx, source, w, h, params, timeMs) {
    // Scale with the frame both ways, so a phone clip and a big photo get the same look.
    const s = Math.max(4, params.cellSize * Math.max(0.45, Math.min(w, h) / 900));
    const gw = Math.ceil(w / s) + 1, gh = Math.ceil(h / s) + 1;
    const n = gw * gh;
    const jit = params.jitter / 100;
    const t = params.animate ? timeMs / 1000 : 0;

    // A 2x-resolution thumbnail of the grid area: four samples per square,
    // used both for detail scores and for seed colors.
    const fw = gw * 2, fh = gh * 2;
    const tiny = PF.canvas.scratchCanvas(tinyCache, fw, fh);
    const tctx = tiny.getContext('2d', { willReadFrequently: true });
    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = 'high';
    tctx.clearRect(0, 0, fw, fh);
    tctx.drawImage(source, 0, 0, gw * s * ((source.videoWidth || source.width) / w), gh * s * ((source.videoHeight || source.height) / h), 0, 0, fw, fh);
    const td = tctx.getImageData(0, 0, fw, fh).data;
    const lumAt = (x, y) => { const q = (Math.min(fh - 1, y) * fw + Math.min(fw - 1, x)) * 4; return td[q] * 0.299 + td[q + 1] * 0.587 + td[q + 2] * 0.114; };

    // Detail score per square: brightness spread across its four samples
    // and against its right/lower neighbors.
    const score = new Float32Array(n);
    for (let j = 0; j < gh; j++) {
      for (let i = 0; i < gw; i++) {
        let lo = 255, hi = 0;
        for (let b = 0; b < 3; b++) for (let a = 0; a < 3; a++) { const v = lumAt(i * 2 + a, j * 2 + b); if (v < lo) lo = v; if (v > hi) hi = v; }
        score[j * gw + i] = hi - lo;
      }
    }
    let cut = Infinity;
    if (params.detail > 0) {
      const sorted = Float32Array.from(score).sort();
      cut = sorted[Math.min(n - 1, Math.floor(n * (1 - params.detail / 100)))];
      cut = Math.max(cut, 12); // a nearly flat square never splits
    }

    // Seeds: 1 per square, or 4 per busy square.
    const start = new Uint32Array(n + 1);
    const SX = [], SY = [], SZ = [], CR = [], CG = [], CB = [];
    const src = PF.fx.readSource(srcCache, source, w, h).data;
    const addSeed = (x, y, size, fx, fy, fwid) => {
      // Color: the pixel under the seed blended with the area's average.
      let r = 0, g = 0, b = 0, m = 0;
      for (let v = fy; v < fy + fwid; v++) for (let u = fx; u < fx + fwid; u++) { const q = (Math.min(fh - 1, v) * fw + Math.min(fw - 1, u)) * 4; r += td[q]; g += td[q + 1]; b += td[q + 2]; m++; }
      const px = Math.min(w - 1, Math.max(0, x | 0)), py = Math.min(h - 1, Math.max(0, y | 0));
      const p = (py * w + px) * 4;
      SX.push(x); SY.push(y); SZ.push(size);
      CR.push((src[p] + r / m) / 2); CG.push((src[p + 1] + g / m) / 2); CB.push((src[p + 2] + b / m) / 2);
    };
    for (let j = 0; j < gh; j++) {
      for (let i = 0; i < gw; i++) {
        const k = j * gw + i;
        start[k] = SX.length;
        if (score[k] >= cut) {
          const hs = s / 2;
          for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) {
            const fi = i * 2 + a, fj = j * 2 + b;
            let ox = PF.fx.hash(fi, fj, 3), oy = PF.fx.hash(fi, fj, 4);
            if (t) { ox += Math.sin(t * 1.1 + fi * 1.7 + fj) * 0.15; oy += Math.cos(t * 0.9 + fj * 1.3 + fi) * 0.15; }
            addSeed((fi + 0.5 + (ox - 0.5) * jit) * hs, (fj + 0.5 + (oy - 0.5) * jit) * hs, hs, fi, fj, 1);
          }
        } else {
          let ox = PF.fx.hash(i, j, 1), oy = PF.fx.hash(i, j, 2);
          if (t) { ox += Math.sin(t * 0.9 + k) * 0.15; oy += Math.cos(t * 0.8 + k * 1.3) * 0.15; }
          addSeed((i + 0.5 + (ox - 0.5) * jit) * s, (j + 0.5 + (oy - 0.5) * jit) * s, s, i * 2, j * 2, 2);
        }
      }
    }
    start[n] = SX.length;
    const sx = Float32Array.from(SX), sy = Float32Array.from(SY), sz = Float32Array.from(SZ);

    const out = ctx.createImageData(w, h);
    const d = out.data;
    const [br, bg, bb] = PF.fx.hexToRgb(params.borderColor);
    const style = params.style;
    const glass = style === 'stained glass';
    const lead = glass ? Math.max(params.border, 2.5) : params.border;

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
            for (let q = start[k], e = start[k + 1]; q < e; q++) {
              const dx = sx[q] - x, dy = sy[q] - y;
              const dd = dx * dx + dy * dy;
              if (dd < d1) { d2 = d1; d1 = dd; best = q; } else if (dd < d2) d2 = dd;
            }
          }
        }
        const o = (y * w + x) * 4;
        const size = sz[best];
        const e = Math.sqrt(d2) - Math.sqrt(d1); // distance to the border, roughly x2
        // Small cells get proportionally thinner borders so detail stays readable.
        const lw = lead * (size < s ? 0.7 : 1);
        if (lw > 0 && e < lw) { d[o] = br; d[o + 1] = bg; d[o + 2] = bb; d[o + 3] = 255; continue; }
        let r = CR[best], g = CG[best], b = CB[best];
        if (style === 'shaded') {
          const k = 1.15 - Math.min(1, Math.sqrt(d1) / size) * 0.45;
          r *= k; g *= k; b *= k;
        } else if (glass) {
          // Saturate and brighten toward the middle, like light through glass.
          const m = (r + g + b) / 3;
          const glow = 1.25 - Math.min(1, Math.sqrt(d1) / size) * 0.4;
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
      { key: 'cellSize', label: 'Cell size', type: 'range', min: 6, max: 90, step: 1, default: 28 },
      { key: 'detail', label: 'Detail', type: 'range', min: 0, max: 80, step: 5, default: 50 },
      { key: 'jitter', label: 'Irregularity', type: 'range', min: 0, max: 100, step: 1, default: 85 },
      { key: 'border', label: 'Border width', type: 'range', min: 0, max: 8, step: 0.5, default: 1 },
      { key: 'style', label: 'Style', type: 'select', options: ['flat', 'shaded', 'stained glass'], default: 'flat' },
      { key: 'borderColor', label: 'Border', type: 'color', default: '#2e2d33' },
      { key: 'animate', label: 'Let cells drift', type: 'toggle', default: false },
    ],
    presets: {
      mosaic:          { cellSize: 20, detail: 40, jitter: 70, border: 1, style: 'flat', borderColor: '#f2efe6', animate: false },
      'stained glass': { cellSize: 44, detail: 50, jitter: 95, border: 3, style: 'stained glass', borderColor: '#1b1a20', animate: false },
      'low poly-ish':  { cellSize: 34, detail: 45, jitter: 100, border: 0, style: 'shaded', borderColor: '#2e2d33', animate: false },
      'living cells':  { cellSize: 26, detail: 30, jitter: 90, border: 1.5, style: 'shaded', borderColor: '#0e3b2e', animate: true },
    },
    apply,
  });
})();
