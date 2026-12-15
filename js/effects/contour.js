/**
 * effects/contour.js
 * Topographic contour lines: treats brightness as terrain height and draws
 * the iso-lines between height bands, like a hiking map of your photo.
 * Fill modes: plain lines, tinted elevation bands, or posterized source
 * color inside each band. "Drift" slides the band boundaries over time so
 * the lines flow across the picture.
 *
 * PROBLEM: raw pixel brightness is noisy, so contour lines come out as
 * speckled fuzz instead of smooth curves.
 * SOLUTION: smooth the height field first by drawing the source down to a
 * small canvas and back up with image smoothing on (a box-ish blur that
 * works in every browser, unlike ctx.filter which Safari lacks), then
 * quantize. A pixel is on a contour where its band differs from the
 * neighbor to its right or below; a line-width > 1 checks a wider ring.
 */
(function () {
  const smallCache = {};
  const fieldCache = {};
  const srcCache = {};
  let band = null, bandLen = 0;

  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function apply(ctx, source, w, h, params, timeMs) {
    // 1. Smoothed height field.
    const s = Math.max(1, params.smoothness);
    const sw = Math.max(2, Math.round(w / (s * 2))), sh = Math.max(2, Math.round(h / (s * 2)));
    const small = PF.canvas.scratchCanvas(smallCache, sw, sh);
    const sctx = small.getContext('2d');
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(source, 0, 0, sw, sh);
    const field = PF.canvas.scratchCanvas(fieldCache, w, h);
    const fctx = field.getContext('2d', { willReadFrequently: true });
    fctx.imageSmoothingEnabled = true;
    fctx.imageSmoothingQuality = 'high';
    fctx.drawImage(small, 0, 0, w, h);
    const fd = fctx.getImageData(0, 0, w, h).data;

    // 2. Quantize into bands.
    const n = w * h;
    if (bandLen !== n) { band = new Uint8Array(n); bandLen = n; }
    const levels = params.levels;
    const drift = params.drift ? ((timeMs / 1000) * 0.25) % 1 : 0;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const lum = (fd[p] * 0.299 + fd[p + 1] * 0.587 + fd[p + 2] * 0.114) / 256;
      band[i] = Math.floor(lum * levels + drift) % 256;
    }

    // 3. Paint fill, then lines.
    const src = PF.canvas.scratchCanvas(srcCache, w, h);
    const srcCtx = src.getContext('2d', { willReadFrequently: true });
    srcCtx.clearRect(0, 0, w, h);
    srcCtx.drawImage(source, 0, 0, w, h);
    const out = srcCtx.getImageData(0, 0, w, h);
    const d = out.data;

    const [lr, lg, lb] = hexToRgb(params.lineColor);
    const [pr, pg, pb] = hexToRgb(params.paper);
    const r = params.lineWidth - 1;
    const mode = params.fill;
    const step = 255 / Math.max(1, levels - 1);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x, p = i * 4;
        const b = band[i];

        let fr = pr, fg = pg, fb = pb;
        if (mode === 'bands') {
          const t = Math.min(1, b / Math.max(1, levels)) * 0.45;
          fr = pr + (lr - pr) * t; fg = pg + (lg - pg) * t; fb = pb + (lb - pb) * t;
        } else if (mode === 'source') {
          // Posterize the original color to the same number of levels.
          fr = Math.round(Math.round(d[p] / step) * step);
          fg = Math.round(Math.round(d[p + 1] / step) * step);
          fb = Math.round(Math.round(d[p + 2] / step) * step);
        }

        let edge = (x < w - 1 && band[i + 1] !== b) || (y < h - 1 && band[i + w] !== b);
        if (!edge && r > 0) {
          for (let dy = -r; dy <= r && !edge; dy++) {
            const yy = y + dy;
            if (yy < 0 || yy >= h) continue;
            for (let dx = -r; dx <= r; dx++) {
              const xx = x + dx;
              if (xx < 0 || xx >= w) continue;
              if (band[yy * w + xx] !== b) { edge = true; break; }
            }
          }
        }

        if (edge) { d[p] = lr; d[p + 1] = lg; d[p + 2] = lb; }
        else { d[p] = fr; d[p + 1] = fg; d[p + 2] = fb; }
        d[p + 3] = 255;
      }
    }

    ctx.clearRect(0, 0, w, h);
    ctx.putImageData(out, 0, 0);
  }

  PF.Effects.register({
    id: 'contour',
    name: 'Contour',
    tagline: 'Topographic map lines that follow the light and shadow in your picture.',
    accepts: ['image', 'video'],
    animated: (p) => p.drift,
    params: [
      { key: 'levels', label: 'Number of lines', type: 'range', min: 3, max: 40, step: 1, default: 14 },
      { key: 'smoothness', label: 'Smoothness', type: 'range', min: 1, max: 16, step: 1, default: 4 },
      { key: 'lineWidth', label: 'Line width', type: 'range', min: 1, max: 4, step: 1, default: 1 },
      { key: 'fill', label: 'Fill', type: 'select', options: ['lines', 'bands', 'source'], default: 'lines' },
      { key: 'lineColor', label: 'Lines', type: 'color', default: '#2e2d33' },
      { key: 'paper', label: 'Paper', type: 'color', default: '#fcfcf7' },
      { key: 'drift', label: 'Drift', type: 'toggle', default: false },
    ],
    presets: {
      survey:    { levels: 14, smoothness: 4, lineWidth: 1, fill: 'lines', lineColor: '#2e2d33', paper: '#fcfcf7', drift: false },
      relief:    { levels: 10, smoothness: 6, lineWidth: 1, fill: 'bands', lineColor: '#7a3e14', paper: '#f6ecd2', drift: false },
      blueprint: { levels: 22, smoothness: 3, lineWidth: 1, fill: 'lines', lineColor: '#dfe9ff', paper: '#1f3f8f', drift: false },
      poster:    { levels: 6, smoothness: 5, lineWidth: 2, fill: 'source', lineColor: '#1b1a20', paper: '#fcfcf7', drift: false },
    },
    apply,
  });
})();
