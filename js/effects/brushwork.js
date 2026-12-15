/**
 * effects/brushwork.js
 * Repaints the picture with brush strokes that follow its shapes: each
 * stroke is laid ALONG the edges it sits on (perpendicular to the
 * brightness gradient) and takes its paint from the photo underneath.
 * Two passes, like a painter: broad strokes to block in, then a finer
 * pass only where there's detail.
 *
 * PROBLEM: if stroke positions were random on every frame, video would
 * boil and flicker.
 * SOLUTION: positions and jitter come from a SEEDED generator, so the
 * same strokes land in the same places every frame; only their color and
 * direction follow the video. That reads as a painted film, not static.
 *
 * Flow comes from a blurred, downsampled brightness field, so strokes
 * curve smoothly instead of following pixel noise.
 */
(function () {
  const srcCache = {}, smallCache = {}, flowBig = {};
  let lumField = null, lfW = 0, lfH = 0;

  function apply(ctx, source, w, h, params) {
    const img = PF.fx.readSource(srcCache, source, w, h);
    const sd = img.data;

    // Flow field from a soft, small copy.
    const fs = 4;
    const fw = Math.max(4, Math.round(w / fs)), fh = Math.max(4, Math.round(h / fs));
    const soft = PF.fx.softRead(smallCache, flowBig, source, fw, fh, 2);
    if (lfW !== fw || lfH !== fh) { lumField = new Float32Array(fw * fh); lfW = fw; lfH = fh; }
    for (let i = 0, p = 0; i < fw * fh; i++, p += 4) lumField[i] = PF.fx.lum(soft.data, p);

    const flowAt = (x, y) => {
      const gx = Math.min(fw - 2, Math.max(1, Math.round(x / fs))), gy = Math.min(fh - 2, Math.max(1, Math.round(y / fs)));
      const i = gy * fw + gx;
      const dx = lumField[i + 1] - lumField[i - 1];
      const dy = lumField[i + fw] - lumField[i - fw];
      return [Math.atan2(dy, dx) + Math.PI / 2, Math.hypot(dx, dy)];
    };

    // Base: a soft underpainting so gaps never show bare canvas.
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(PF.canvas.scratchCanvas(flowBig, fw, fh), 0, 0, w, h);
    ctx.restore();

    const style = params.style;
    ctx.lineCap = style === 'marker' ? 'butt' : 'round';
    const jitter = params.colorJitter / 100;

    const pass = (size, density, onlyDetail, seed) => {
      const rnd = PF.fx.rng(seed);
      const count = Math.min(14000, Math.round((w * h) / (size * size) * (density / 100) * 0.8));
      for (let n = 0; n < count; n++) {
        const x = rnd() * w, y = rnd() * h;
        const [ang, mag] = flowAt(x, y);
        const r1 = rnd(), r2 = rnd(), r3 = rnd();
        if (onlyDetail && mag < 10 + (1 - params.detail / 100) * 40) continue;
        const p = ((y | 0) * w + (x | 0)) * 4;
        const j = (r3 - 0.5) * 60 * jitter;
        const r = sd[p] + j, g = sd[p + 1] + j, b = sd[p + 2] + j;
        const len = size * params.length * (0.6 + r1 * 0.8);
        const a = ang + (r2 - 0.5) * 0.35;
        const ca = Math.cos(a), sa = Math.sin(a);
        // A gentle curve: the stroke bends toward the flow at its far end.
        const [ang2] = flowAt(x + ca * len / 2, y + sa * len / 2);
        const ex = x + ca * len / 2 + Math.cos(ang2) * len / 2, ey = y + sa * len / 2 + Math.sin(ang2) * len / 2;
        ctx.strokeStyle = `rgb(${r | 0},${g | 0},${b | 0})`;
        ctx.globalAlpha = style === 'watercolor' ? 0.35 : style === 'marker' ? 0.8 : 0.95;
        ctx.lineWidth = size * (0.7 + r1 * 0.5);
        ctx.beginPath();
        ctx.moveTo(x - ca * len / 2, y - sa * len / 2);
        ctx.quadraticCurveTo(x + ca * len / 2, y + sa * len / 2, ex, ey);
        ctx.stroke();
        // Oil paint catches light on one side of the stroke.
        if (style === 'oil' && size > 3) {
          ctx.globalAlpha = 0.18;
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = Math.max(1, size * 0.18);
          ctx.beginPath();
          ctx.moveTo(x - ca * len / 2 - sa * size * 0.25, y - sa * len / 2 + ca * size * 0.25);
          ctx.lineTo(x + ca * len / 2 - sa * size * 0.25, y + sa * len / 2 + ca * size * 0.25);
          ctx.stroke();
        }
      }
    };

    const base = params.brushSize * Math.max(1, Math.min(w, h) / 900);
    pass(base * 1.8, params.density * 0.6, false, 11);
    pass(base, params.density, false, 23);
    if (params.detail > 0) pass(Math.max(1.5, base * 0.45), params.density * 1.2, true, 37);
    ctx.globalAlpha = 1;

    if (params.canvas) {
      // Canvas weave: a faint cross-hatch of light and dark threads.
      ctx.save();
      ctx.globalAlpha = 0.07;
      ctx.fillStyle = '#000';
      for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1);
      ctx.fillStyle = '#fff';
      for (let x = 0; x < w; x += 4) ctx.fillRect(x, 0, 1, h);
      ctx.restore();
    }
  }

  PF.Effects.register({
    id: 'brushwork',
    name: 'Brushwork',
    tagline: 'Repaint your picture with brush strokes that follow its shapes.',
    accepts: ['image', 'video'],
    params: [
      { key: 'brushSize', label: 'Brush size', type: 'range', min: 2, max: 30, step: 1, default: 8 },
      { key: 'length', label: 'Stroke length', type: 'range', min: 1, max: 8, step: 0.5, default: 3 },
      { key: 'density', label: 'Paint density', type: 'range', min: 20, max: 200, step: 5, default: 100 },
      { key: 'detail', label: 'Fine detail', type: 'range', min: 0, max: 100, step: 1, default: 60 },
      { key: 'colorJitter', label: 'Color variation', type: 'range', min: 0, max: 100, step: 1, default: 25 },
      { key: 'style', label: 'Paint', type: 'select', options: ['oil', 'watercolor', 'marker'], default: 'oil' },
      { key: 'canvas', label: 'Canvas texture', type: 'toggle', default: true },
    ],
    presets: {
      'oil sketch':  { brushSize: 8, length: 3, density: 100, detail: 60, colorJitter: 25, style: 'oil', canvas: true },
      impasto:       { brushSize: 16, length: 2, density: 140, detail: 30, colorJitter: 45, style: 'oil', canvas: true },
      watercolor:    { brushSize: 12, length: 4, density: 160, detail: 40, colorJitter: 15, style: 'watercolor', canvas: false },
      'felt marker': { brushSize: 5, length: 5, density: 90, detail: 80, colorJitter: 10, style: 'marker', canvas: false },
    },
    apply,
  });
})();
