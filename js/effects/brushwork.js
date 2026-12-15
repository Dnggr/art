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

    /*
     * PROBLEM: thousands of separate stroke() calls, each with its own
     * color, are GPU-bound (about 10 fps on a phone clip).
     * SOLUTION: strokes inside a pass land in random order anyway, so
     * group them by color (5 bits per channel) and width, and stroke each
     * group as one path. Same picture, a few hundred draw calls instead of
     * tens of thousands. Watercolor stays per-stroke: its translucent
     * strokes must overlap and build up, which one merged path can't do.
     */
    const batched = style !== 'watercolor';
    const pass = (size, density, onlyDetail, seed) => {
      const rnd = PF.fx.rng(seed);
      const count = Math.min(14000, Math.round((w * h) / (size * size) * (density / 100) * 0.8));
      const groups = new Map();
      const shine = new Map();
      const alpha = style === 'watercolor' ? 0.35 : style === 'marker' ? 0.8 : 0.95;
      for (let n = 0; n < count; n++) {
        const x = rnd() * w, y = rnd() * h;
        const [ang, mag] = flowAt(x, y);
        const r1 = rnd(), r2 = rnd(), r3 = rnd();
        if (onlyDetail && mag < 10 + (1 - params.detail / 100) * 40) continue;
        const p = ((y | 0) * w + (x | 0)) * 4;
        const j = (r3 - 0.5) * 60 * jitter;
        const r = Math.min(255, Math.max(0, sd[p] + j)), g = Math.min(255, Math.max(0, sd[p + 1] + j)), b = Math.min(255, Math.max(0, sd[p + 2] + j));
        const len = size * params.length * (0.6 + r1 * 0.8);
        const a = ang + (r2 - 0.5) * 0.35;
        const ca = Math.cos(a), sa = Math.sin(a);
        // A gentle curve: the stroke bends toward the flow at its far end.
        const [ang2] = flowAt(x + ca * len / 2, y + sa * len / 2);
        const ex = x + ca * len / 2 + Math.cos(ang2) * len / 2, ey = y + sa * len / 2 + Math.sin(ang2) * len / 2;
        const lw = size * (0.7 + r1 * 0.5);
        const seg = [x - ca * len / 2, y - sa * len / 2, x + ca * len / 2, y + sa * len / 2, ex, ey];
        if (!batched) {
          ctx.strokeStyle = `rgb(${r | 0},${g | 0},${b | 0})`;
          ctx.globalAlpha = alpha;
          ctx.lineWidth = lw;
          ctx.beginPath(); ctx.moveTo(seg[0], seg[1]); ctx.quadraticCurveTo(seg[2], seg[3], seg[4], seg[5]); ctx.stroke();
          continue;
        }
        const wq = Math.max(1, Math.round(lw * 2) / 2);
        const key = ((r >> 3) << 10 | (g >> 3) << 5 | (b >> 3)) * 256 + wq * 2;
        let list = groups.get(key);
        if (!list) { list = []; groups.set(key, list); }
        list.push(seg);
        // Oil paint catches light on one side of the stroke.
        if (style === 'oil' && size > 3) {
          const sw = Math.max(1, Math.round(size * 0.18));
          let sl = shine.get(sw);
          if (!sl) { sl = []; shine.set(sw, sl); }
          sl.push([seg[0] - sa * size * 0.25, seg[1] + ca * size * 0.25, seg[2] - sa * size * 0.25, seg[3] + ca * size * 0.25]);
        }
      }
      if (!batched) return;
      ctx.globalAlpha = alpha;
      groups.forEach((list, key) => {
        const c = Math.floor(key / 256), wq = (key % 256) / 2;
        const r = ((c >> 10) & 31) * 8 + 4, g = ((c >> 5) & 31) * 8 + 4, b = (c & 31) * 8 + 4;
        ctx.strokeStyle = `rgb(${r},${g},${b})`;
        ctx.lineWidth = wq;
        ctx.beginPath();
        for (const sg of list) { ctx.moveTo(sg[0], sg[1]); ctx.quadraticCurveTo(sg[2], sg[3], sg[4], sg[5]); }
        ctx.stroke();
      });
      ctx.globalAlpha = 0.18;
      ctx.strokeStyle = '#ffffff';
      shine.forEach((list, sw) => {
        ctx.lineWidth = sw;
        ctx.beginPath();
        for (const sg of list) { ctx.moveTo(sg[0], sg[1]); ctx.lineTo(sg[2], sg[3]); }
        ctx.stroke();
      });
    };

    // Scale with the frame both ways, so a phone clip and a big photo get the same look.
    const base = params.brushSize * Math.max(0.45, Math.min(w, h) / 900);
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
