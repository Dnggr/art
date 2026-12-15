/**
 * effects/sketch.js
 * Turns a photo into a pencil drawing on paper: outlines traced from the
 * image's edges, shadows built up from layers of hatching, an optional
 * watercolor wash of the original colors, and a faint paper grain.
 *
 * Pipeline, all in one pass over a grayscale copy:
 *   1. Sobel edge magnitude -> outline strength (with a detail threshold)
 *   2. darkness -> up to three hatching layers (diagonal, cross, horizontal),
 *      each kicking in at a darker tone, like a real shading build-up
 *   3. ink = max(outline, hatching), laid over paper (+ optional wash)
 *
 * PROBLEM: perfectly straight, perfectly even hatch lines look mechanical,
 * not drawn. SOLUTION: bend every hatch line with a cheap low-frequency
 * sine wobble and vary its weight with a per-pixel hash. Both are
 * deterministic (no Math.random), so video frames don't flicker.
 */
(function () {
  const drawCache = {};
  const washCache = {};
  let gray = null, grayLen = 0;

  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  // Cheap deterministic per-pixel hash in [0, 1).
  function hash(x, y) {
    let n = (x * 374761393 + y * 668265263) | 0;
    n = (n ^ (n >>> 13)) * 1274126177;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }

  function apply(ctx, source, w, h, params) {
    const draw = PF.canvas.scratchCanvas(drawCache, w, h);
    const dctx = draw.getContext('2d', { willReadFrequently: true });
    dctx.clearRect(0, 0, w, h);
    dctx.drawImage(source, 0, 0, w, h);
    const img = dctx.getImageData(0, 0, w, h);
    const d = img.data;

    // Watercolor wash: a blurred, desaturated-toward-paper copy of the
    // source. Downscale-then-upscale is a blur that works in every browser.
    let wash = null;
    const washAmt = params.wash / 100;
    if (washAmt > 0) {
      const sw = Math.max(1, Math.round(w / 12)), sh = Math.max(1, Math.round(h / 12));
      const small = PF.canvas.scratchCanvas(washCache, sw, sh);
      const sctx = small.getContext('2d', { willReadFrequently: true });
      sctx.imageSmoothingEnabled = true;
      sctx.drawImage(source, 0, 0, sw, sh);
      dctx.imageSmoothingEnabled = true;
      dctx.drawImage(small, 0, 0, w, h);
      wash = dctx.getImageData(0, 0, w, h).data;
    }

    const n = w * h;
    if (grayLen !== n) { gray = new Float32Array(n); grayLen = n; }
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      gray[i] = (d[p] * 0.299 + d[p + 1] * 0.587 + d[p + 2] * 0.114) / 255;
    }

    const [ir, ig, ib] = hexToRgb(params.ink);
    const [pr, pg, pb] = hexToRgb(params.paper);
    const lineK = params.lineStrength / 100;
    const thresh = 0.04 + (1 - params.detail / 100) * 0.5;
    const shade = params.hatching / 100;
    const sp = params.spacing;
    const grain = params.grain;

    for (let y = 0; y < h; y++) {
      const ym = y > 0 ? y - 1 : 0, yp = y < h - 1 ? y + 1 : y;
      const wobble = Math.sin(y * 0.045) * 1.6;
      for (let x = 0; x < w; x++) {
        const xm = x > 0 ? x - 1 : 0, xp = x < w - 1 ? x + 1 : x;
        const a = gray[ym * w + xm], b = gray[ym * w + x], c = gray[ym * w + xp];
        const dd = gray[y * w + xm], f = gray[y * w + xp];
        const g = gray[yp * w + xm], hh = gray[yp * w + x], k = gray[yp * w + xp];
        const gx = (c + 2 * f + k) - (a + 2 * dd + g);
        const gy = (g + 2 * hh + k) - (a + 2 * b + c);
        const mag = Math.sqrt(gx * gx + gy * gy);

        let ink = mag > thresh ? Math.min(1, (mag - thresh) * 3.2) * lineK : 0;

        // Hatching: darker tones get more layers.
        const dark = 1 - gray[y * w + x];
        if (shade > 0) {
          const jitter = hash(x, y);
          const wx = Math.floor(x + wobble);
          let hatch = 0;
          if (dark > 0.25 && (((wx + y) % sp) + sp) % sp === 0) hatch = 0.75;
          if (dark > 0.45 && (((wx - y) % sp) + sp) % sp === 0) hatch = Math.max(hatch, 0.85);
          if (dark > 0.65 && (y % Math.max(2, Math.round(sp * 0.7))) === 0) hatch = Math.max(hatch, 0.95);
          if (dark > 0.78 && (wx % Math.max(2, Math.round(sp * 0.7))) === 0) hatch = Math.max(hatch, 0.95);
          ink = Math.max(ink, hatch * shade * (0.75 + jitter * 0.25) * Math.min(1, 0.4 + dark));
          // Deepest shadows (hair, night backgrounds) also get a graphite
          // smudge between the lines, so they read as truly dark instead of
          // as the same mid-grey texture as a plain wall.
          if (dark > 0.72) ink = Math.max(ink, Math.min(1, (dark - 0.72) / 0.28) * 0.55 * shade * (0.85 + jitter * 0.15));
        }

        const p = (y * w + x) * 4;
        // Paper (+ wash), then ink on top.
        let r = pr, gg = pg, bb = pb;
        if (wash) {
          r = r + (wash[p] - r) * washAmt * 0.75;
          gg = gg + (wash[p + 1] - gg) * washAmt * 0.75;
          bb = bb + (wash[p + 2] - bb) * washAmt * 0.75;
        }
        if (grain) {
          const gr = (hash(x * 3, y * 7) - 0.5) * 14;
          r += gr; gg += gr; bb += gr;
        }
        d[p] = r + (ir - r) * ink;
        d[p + 1] = gg + (ig - gg) * ink;
        d[p + 2] = bb + (ib - bb) * ink;
        d[p + 3] = 255;
      }
    }

    ctx.clearRect(0, 0, w, h);
    ctx.putImageData(img, 0, 0);
  }

  PF.Effects.register({
    id: 'sketch',
    name: 'Sketch',
    tagline: 'A pencil drawing of your picture: outlines, hatched shadows, paper grain.',
    accepts: ['image', 'video'],
    params: [
      { key: 'lineStrength', label: 'Outline strength', type: 'range', min: 0, max: 100, step: 1, default: 70 },
      { key: 'detail', label: 'Detail', type: 'range', min: 0, max: 100, step: 1, default: 60 },
      { key: 'hatching', label: 'Shading', type: 'range', min: 0, max: 100, step: 1, default: 60 },
      { key: 'spacing', label: 'Hatch spacing', type: 'range', min: 3, max: 14, step: 1, default: 6 },
      { key: 'wash', label: 'Watercolor wash', type: 'range', min: 0, max: 100, step: 1, default: 0 },
      { key: 'ink', label: 'Pencil', type: 'color', default: '#2e2d33' },
      { key: 'paper', label: 'Paper', type: 'color', default: '#fcfcf7' },
      { key: 'grain', label: 'Paper grain', type: 'toggle', default: true },
    ],
    presets: {
      graphite:   { lineStrength: 70, detail: 60, hatching: 60, spacing: 6, wash: 0, ink: '#2e2d33', paper: '#fcfcf7', grain: true },
      ballpoint:  { lineStrength: 85, detail: 70, hatching: 75, spacing: 5, wash: 0, ink: '#2f55d4', paper: '#fcfcf7', grain: false },
      watercolor: { lineStrength: 55, detail: 50, hatching: 20, spacing: 7, wash: 85, ink: '#3a3340', paper: '#fdfbf3', grain: true },
      chalkboard: { lineStrength: 90, detail: 65, hatching: 55, spacing: 5, wash: 0, ink: '#f2f2ec', paper: '#263a33', grain: true },
    },
    apply,
  });
})();
