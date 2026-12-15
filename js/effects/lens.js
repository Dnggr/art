/**
 * effects/lens.js
 * A camera-lens kit: a circular or full-frame fisheye with adjustable
 * field of view, plus night-vision and thermal-camera looks with grain,
 * scanlines and vignette.
 *
 * PROBLEM: the fisheye math (a tan() per pixel) is too slow to redo for
 * every pixel of every video frame.
 * SOLUTION: the warp only depends on size, shape, field of view and zoom,
 * so it's computed ONCE into a lookup table of source-pixel indices and
 * reused until one of those changes. Each frame is then a plain gather:
 * out[i] = src[map[i]].
 *
 * Projection: equidistant fisheye. A rectilinear (normal) photo maps a
 * ray at angle theta to radius tan(theta); a fisheye maps it to theta.
 * So for output radius r we read the source at tan(r * thetaMax) /
 * tan(thetaMax), which bulges the middle and squeezes the edges.
 */
(function () {
  const srcCache = {};
  let map = null, mapKey = '';
  const NIGHT = PF.fx.ramp(['#000500', '#0b3b12', '#2fb54a', '#b6ffb0', '#f2fff0']);

  function buildMap(w, h, shape, fov, zoom) {
    const key = [w, h, shape, fov, zoom].join('|');
    if (key === mapKey) return map;
    map = new Int32Array(w * h);
    const cx = w / 2, cy = h / 2;
    const R = shape === 'circle' ? Math.min(w, h) / 2 : Math.hypot(w, h) / 2;
    const thetaMax = Math.min(89, fov / 2) * Math.PI / 180;
    const norm = Math.tan(thetaMax);
    const z = zoom / 100;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = (x - cx) / R, dy = (y - cy) / R;
        const r = Math.sqrt(dx * dx + dy * dy);
        if (shape === 'circle' && r > 1) { map[y * w + x] = -1; continue; }
        const rs = r === 0 ? 0 : Math.tan(r * thetaMax) / norm / z;
        const k = r === 0 ? 0 : rs / r;
        const sx = Math.round(cx + dx * k * R), sy = Math.round(cy + dy * k * R);
        map[y * w + x] = sx < 0 || sy < 0 || sx >= w || sy >= h ? -1 : sy * w + sx;
      }
    }
    mapKey = key;
    return map;
  }

  function apply(ctx, source, w, h, params, timeMs) {
    const src = PF.fx.readSource(srcCache, source, w, h);
    const s = src.data;
    const out = ctx.createImageData(w, h);
    const d = out.data;
    const m = params.fov > 0 ? buildMap(w, h, params.shape, params.fov, params.zoom) : null;
    const mode = params.mode;
    const grain = params.grain / 100;
    const scan = params.scanlines / 100;
    const vig = params.vignette / 100;
    const seed = Math.floor(timeMs / 40);
    const cx = w / 2, cy = h / 2, maxR = Math.hypot(cx, cy);
    const L = mode === 'thermal' ? PF.fx.THERMAL : NIGHT;

    for (let y = 0; y < h; y++) {
      const line = scan > 0 && y % 3 === 0 ? 1 - scan * 0.6 : 1;
      for (let x = 0; x < w; x++) {
        const i = y * w + x, o = i * 4;
        const si = m ? m[i] : i;
        if (si < 0) { d[o] = d[o + 1] = d[o + 2] = 0; d[o + 3] = 255; continue; }
        const p = si * 4;
        let r = s[p], g = s[p + 1], b = s[p + 2];
        if (mode !== 'normal') {
          let v = r * 0.299 + g * 0.587 + b * 0.114;
          if (mode === 'night vision') v = Math.min(255, v * 1.5 + 12);
          v = Math.max(0, Math.min(255, v | 0));
          r = L[v * 3]; g = L[v * 3 + 1]; b = L[v * 3 + 2];
        }
        let k = line;
        if (grain > 0) k *= 1 + (PF.fx.hash(x, y, seed) - 0.5) * grain * 0.9;
        if (vig > 0) {
          const t = Math.hypot(x - cx, y - cy) / maxR;
          k *= 1 - vig * t * t * 1.1;
        }
        d[o] = r * k; d[o + 1] = g * k; d[o + 2] = b * k; d[o + 3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0);

    // A thin reticle for the night-vision look.
    if (mode === 'night vision' && params.reticle) {
      ctx.save();
      ctx.strokeStyle = 'rgba(180,255,180,0.55)';
      ctx.lineWidth = Math.max(1, w / 600);
      const r = Math.min(w, h) * 0.06;
      ctx.beginPath();
      ctx.moveTo(cx - r * 2, cy); ctx.lineTo(cx - r * 0.5, cy);
      ctx.moveTo(cx + r * 0.5, cy); ctx.lineTo(cx + r * 2, cy);
      ctx.moveTo(cx, cy - r * 2); ctx.lineTo(cx, cy - r * 0.5);
      ctx.moveTo(cx, cy + r * 0.5); ctx.lineTo(cx, cy + r * 2);
      ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
  }

  PF.Effects.register({
    id: 'lens',
    name: 'Lens',
    tagline: 'Fisheye lenses, night vision and thermal camera looks.',
    accepts: ['image', 'video'],
    animated: (p) => p.grain > 0 && p.mode !== 'normal',
    params: [
      { key: 'shape', label: 'Lens', type: 'select', options: ['circle', 'full frame'], default: 'circle' },
      { key: 'fov', label: 'Field of view (0 = no fisheye)', type: 'range', min: 0, max: 178, step: 1, default: 150 },
      { key: 'zoom', label: 'Zoom', type: 'range', min: 50, max: 200, step: 1, default: 100 },
      { key: 'mode', label: 'Camera', type: 'select', options: ['normal', 'night vision', 'thermal'], default: 'normal' },
      { key: 'grain', label: 'Grain', type: 'range', min: 0, max: 100, step: 1, default: 0 },
      { key: 'scanlines', label: 'Scanlines', type: 'range', min: 0, max: 100, step: 1, default: 0 },
      { key: 'vignette', label: 'Vignette', type: 'range', min: 0, max: 100, step: 1, default: 30 },
      { key: 'reticle', label: 'Crosshair (night vision)', type: 'toggle', default: true },
    ],
    presets: {
      'peephole':     { shape: 'circle', fov: 170, zoom: 100, mode: 'normal', grain: 0, scanlines: 0, vignette: 45 },
      'skate video':  { shape: 'full frame', fov: 150, zoom: 115, mode: 'normal', grain: 15, scanlines: 0, vignette: 25 },
      'night vision': { shape: 'circle', fov: 110, zoom: 100, mode: 'night vision', grain: 55, scanlines: 40, vignette: 60, reticle: true },
      thermal:        { shape: 'full frame', fov: 0, zoom: 100, mode: 'thermal', grain: 20, scanlines: 15, vignette: 20 },
    },
    apply,
  });
})();
