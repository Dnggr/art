/**
 * effects/glass.js
 * Simulates looking at the image through textured glass by displacing each
 * pixel according to a smooth noise field, plus a cheap "specular"
 * brightening where the field's slope is steepest (where light would catch
 * a ridge in real glass).
 *
 * PROBLEM: sampling PF.noise.sampleField() directly inside the per-pixel
 * render loop would call a function AND allocate a small [dx,dy] array for
 * every single pixel -- at 720x405 that's ~290,000 allocations every video
 * frame, which is exactly the kind of hot-loop garbage that causes visible
 * stutter.
 * SOLUTION: pre-expand the coarse noise field into full-resolution
 * Float32Array displacement maps ONCE (cached, keyed by size/scale/seed),
 * so the actual per-frame loop is just array reads and arithmetic -- no
 * function calls, no allocation, in the hot path.
 */
(function () {
  const workCache = {};
  let mapCache = { key: null, dxMap: null, dyMap: null };

  function ensureDisplacementMap(w, h, scale, seed) {
    const gridW = Math.max(2, Math.round(w / scale));
    const gridH = Math.max(2, Math.round(h / scale));
    const key = `${w}x${h}|${gridW}x${gridH}|${seed}`;
    if (mapCache.key === key) return mapCache;

    const field = PF.noise.buildField(gridW, gridH, seed);
    const dxMap = new Float32Array(w * h);
    const dyMap = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const v = y / h;
      for (let x = 0; x < w; x++) {
        const [nx, ny] = PF.noise.sampleField(field, x / w, v);
        const p = y * w + x;
        dxMap[p] = nx;
        dyMap[p] = ny;
      }
    }
    mapCache = { key, dxMap, dyMap };
    return mapCache;
  }

  function apply(ctx, source, w, h, params) {
    const work = PF.canvas.scratchCanvas(workCache, w, h);
    const wctx = work.getContext('2d', { willReadFrequently: true });
    wctx.clearRect(0, 0, w, h);
    wctx.drawImage(source, 0, 0, w, h);
    const src = wctx.getImageData(0, 0, w, h).data;

    const outImageData = ctx.createImageData(w, h);
    const dst = outImageData.data;

    // NOTE: 'scale' changes what the map looks like, so dragging it forces
    // a fresh (comparatively expensive) rebuild -- see the PROBLEM/SOLUTION
    // above. Dragging 'intensity' or 'highlights' below stays cheap since
    // neither one touches the cached map, only how it's applied per frame.
    const { dxMap, dyMap } = ensureDisplacementMap(w, h, params.scale, params.seed);
    const amount = (params.intensity / 100) * (params.scale * 0.9);
    const highlightAmt = params.highlights / 100;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        const nx = dxMap[p], ny = dyMap[p];
        const sx = PF.canvas.clampInt(Math.round(x + nx * amount), 0, w - 1);
        const sy = PF.canvas.clampInt(Math.round(y + ny * amount), 0, h - 1);
        const si = (sy * w + sx) * 4;
        const di = p * 4;

        let r = src[si], g = src[si + 1], b = src[si + 2];
        if (highlightAmt > 0) {
          // Brighten/darken based on the field's own value at this point --
          // a cheap stand-in for "light catching the ridge of the glass".
          const shade = (nx + ny) * 0.5 * highlightAmt * 60;
          r += shade; g += shade; b += shade;
        }
        dst[di] = r; dst[di + 1] = g; dst[di + 2] = b; dst[di + 3] = src[si + 3];
      }
    }

    ctx.clearRect(0, 0, w, h);
    ctx.putImageData(outImageData, 0, 0);
  }

  PF.Effects.register({
    id: 'glass',
    name: 'Glass',
    tagline: 'View the image through a textured pane of glass.',
    accepts: ['image', 'video'],
    params: [
      { key: 'intensity', label: 'Distortion', type: 'range', min: 0, max: 100, step: 1, default: 40 },
      { key: 'scale', label: 'Pane size', type: 'range', min: 4, max: 40, step: 1, default: 14 },
      { key: 'seed', label: 'Pattern', type: 'range', min: 1, max: 999, step: 1, default: 7 },
      { key: 'highlights', label: 'Highlights', type: 'range', min: 0, max: 100, step: 1, default: 25 },
    ],
    presets: {
      frosted: { intensity: 30, scale: 8, seed: 7, highlights: 10 },
      bubbled: { intensity: 55, scale: 20, seed: 42, highlights: 35 },
      shattered: { intensity: 80, scale: 6, seed: 101, highlights: 45 },
    },
    apply,
  });
})();
