/**
 * effects/embroidery.js
 * Embroidered patch. The picture is reduced to a few thread colors
 * (median cut), and every color region is filled with satin stitches
 * that all run at that thread's own angle, the way a machine fills a
 * shape. Each stitch gets a dark gap shadow and a sheen highlight. The
 * patch sits on fabric (twill, linen, denim or felt) with a sewn
 * (merrowed) border, or in a wooden embroidery hoop.
 *
 * Chenille swaps satin for fuzzy looped yarn, like a varsity letter.
 */
(function () {
  const cache = {}, patchCache = {};
  const palCache = {};

  const FABRIC = {
    twill: { base: '#2b3a2f', line: 'rgba(255,255,255,0.05)', angle: 1 },
    linen: { base: '#e9e1cf', line: 'rgba(120,100,70,0.10)', angle: 0 },
    denim: { base: '#3d5a86', line: 'rgba(230,240,255,0.10)', angle: 1 },
    felt:  { base: '#7a1f2b', line: 'rgba(0,0,0,0.05)', angle: 2 },
  };

  function drawFabric(ctx, w, h, kind, s) {
    const f = FABRIC[kind] || FABRIC.twill;
    ctx.fillStyle = f.base;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = f.line;
    ctx.lineWidth = Math.max(1, 1.2 * s);
    const step = Math.max(3, 4 * s);
    ctx.beginPath();
    if (f.angle === 1) {
      for (let x = -h; x < w; x += step) { ctx.moveTo(x, h); ctx.lineTo(x + h, 0); }
    } else if (f.angle === 0) {
      for (let x = 0; x < w; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
      for (let y = 0; y < h; y += step) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    } else {
      const rand = PF.noise.mulberry32(9);
      for (let i = 0; i < (w * h) / (step * step * 2); i++) {
        const x = rand() * w, y = rand() * h, a = rand() * 6.28;
        ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * step * 2, y + Math.sin(a) * step * 2);
      }
    }
    ctx.stroke();
  }

  /** Clip path for the patch outline. */
  function shapePath(ctx, shape, cx, cy, rx, ry) {
    ctx.beginPath();
    if (shape === 'shield') {
      ctx.moveTo(cx - rx, cy - ry);
      ctx.lineTo(cx + rx, cy - ry);
      ctx.lineTo(cx + rx, cy + ry * 0.2);
      ctx.quadraticCurveTo(cx + rx, cy + ry * 0.75, cx, cy + ry);
      ctx.quadraticCurveTo(cx - rx, cy + ry * 0.75, cx - rx, cy + ry * 0.2);
      ctx.closePath();
    } else if (shape === 'square') {
      const r = Math.min(rx, ry) * 0.18;
      ctx.moveTo(cx - rx + r, cy - ry);
      ctx.arcTo(cx + rx, cy - ry, cx + rx, cy + ry, r);
      ctx.arcTo(cx + rx, cy + ry, cx - rx, cy + ry, r);
      ctx.arcTo(cx - rx, cy + ry, cx - rx, cy - ry, r);
      ctx.arcTo(cx - rx, cy - ry, cx + rx, cy - ry, r);
      ctx.closePath();
    } else {
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    }
  }

  function coverCrop(sw, sh, tw, th) {
    const k = Math.max(tw / sw, th / sh);
    const cw = tw / k, ch = th / k;
    return [(sw - cw) / 2, (sh - ch) / 2, cw, ch];
  }

  /*
   * Threads are rendered per pixel rather than as canvas strokes:
   *   - each region's strands run at its thread's angle; across a strand
   *     the brightness follows a cylinder (dark at the edges, bright down
   *     the middle), which is what makes thread read as thread;
   *   - strands are broken into stitches with staggered ends (a brick
   *     pattern), each end a slight dip;
   *   - sheen depends on the strand angle against the light, so regions
   *     sewn in different directions catch the light differently, like a
   *     real patch tilted under a lamp;
   *   - outlines are a dark split stitch along the region borders.
   */
  // Bright-in-the-middle profile of a thread of width `p` at position `v`.
  const cyl0 = (v, p) => Math.sin(((v / p) % 1 + 1) % 1 * Math.PI);

  function stitchPatch(params, s, gw, gh, idx, threads, bw, bh, out) {
    const d = out.data;
    const g = bw / gw;
    const chenille = params.thread === 'chenille';
    const sheen = params.sheen / 100;
    const pitch = Math.max(2, params.stitch * s * 0.5);       // strand width
    const len = Math.max(8, params.stitch * s * 3.4);            // stitch length
    const angles = threads.map((_, k) => 0.35 + ((k * 0.618) % 1) * Math.PI * 0.9);
    const light = -0.9;
    const fuzz = PF.grid.noise(Math.max(8, Math.round(bw / 1.4)), Math.max(8, Math.round(bh / 1.4)), 5);
    const fw = Math.max(8, Math.round(bw / 1.4)), fh = Math.max(8, Math.round(bh / 1.4));
    const lw = Math.max(4, Math.round(bw / (3.5 * s))), lh = Math.max(4, Math.round(bh / (3.5 * s)));
    const lumps = PF.grid.noise(lw, lh, 6);
    const outline = params.outline;
    const ol = Math.max(1, Math.round(1.1 * s / g + 0.4));   // outline half-width in cells
    const lab = (x, y) => idx[Math.min(gh - 1, Math.max(0, y)) * gw + Math.min(gw - 1, Math.max(0, x))];

    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const o = (y * bw + x) * 4;
        let cx = x / g, cy = y / g;
        if (chenille) {
          // Fuzzy borders: look up the label a little off to the side.
          const n = PF.grid.sample(fuzz, fw, fh, x / bw * (fw - 1), y / bh * (fh - 1));
          cx += (n - 0.5) * 2.2; cy += (PF.grid.sample(fuzz, fw, fh, (1 - x / bw) * (fw - 1), y / bh * (fh - 1)) - 0.5) * 2.2;
        }
        const gx = Math.min(gw - 1, Math.max(0, cx | 0)), gy = Math.min(gh - 1, Math.max(0, cy | 0));
        const k = idx[gy * gw + gx];
        const col = threads[k];
        let r, gg, b;
        if (chenille) {
          const n1 = PF.grid.sample(fuzz, fw, fh, x / bw * (fw - 1), y / bh * (fh - 1));
          const n2 = PF.grid.sample(lumps, lw, lh, x / bw * (lw - 1), y / bh * (lh - 1));
          const hh = 0.7 + 0.18 * (n2 - 0.5) + 0.14 * (n1 - 0.5) + (PF.fx.hash(x, y, 3) - 0.5) * 0.18;
          const sp = Math.max(0, n2 - 0.7) * sheen * 0.6;
          r = col[0] * hh + (255 - col[0]) * sp; gg = col[1] * hh + (255 - col[1]) * sp; b = col[2] * hh + (255 - col[2]) * sp;
        } else {
          const a = angles[k], ca = Math.cos(a), sa = Math.sin(a);
          const across = (-sa * x + ca * y) / pitch;
          const strand = Math.floor(across);
          const f = across - strand;
          const cyl = Math.sin(f * Math.PI);                         // 0 at strand edges, 1 in the middle
          const along = (ca * x + sa * y) / len + PF.fx.hash(strand, k, 7) * 0.9 + (strand & 1) * 0.5;
          const fa = along - Math.floor(along);
          const end = fa < 0.08 ? fa / 0.08 : fa > 0.94 ? (1 - fa) / 0.06 : 1; // stitch ends dip in
          const tw = 0.95 + (PF.fx.hash(strand, k, 11) - 0.5) * 0.12;          // strand-to-strand tension
          let hh = (0.5 + 0.5 * Math.pow(cyl, 0.7)) * (0.72 + 0.28 * end) * tw;
          const face = Math.abs(Math.cos(a - light));
          const sp = Math.pow(cyl, 5) * sheen * (0.12 + 0.4 * face) * end;
          r = col[0] * hh + (255 - col[0] * hh) * sp; gg = col[1] * hh + (255 - col[1] * hh) * sp; b = col[2] * hh + (255 - col[2] * hh) * sp;
        }
        // Region borders: thread pulls in (shadow) and the outline stitch.
        if (!chenille) {
          let edge = 0;
          for (let r2 = 1; r2 <= ol + 1 && !edge; r2++) {
            if (lab(gx + r2, gy) !== k || lab(gx - r2, gy) !== k || lab(gx, gy + r2) !== k || lab(gx, gy - r2) !== k) edge = r2;
          }
          if (edge && outline && edge <= ol) {
            // Split stitch: short dark segments along the border.
            const seg = PF.fx.hash((x / (4 * s)) | 0, (y / (4 * s)) | 0, 2);
            const v = 24 + seg * 9 + cyl0(x + y, 2.2 * s) * 16;
            r = v; gg = v; b = v + 6;
          } else if (edge) {
            r *= 0.8; gg *= 0.8; b *= 0.8;
          }
        }
        d[o] = r; d[o + 1] = gg; d[o + 2] = b; d[o + 3] = 255;
      }
    }
  }

  function apply(ctx, source, w, h, params) {
    const s = PF.fx.frameScale(w, h);
    drawFabric(ctx, w, h, params.fabric, s);

    const shape = params.shape;
    const hoop = shape === 'hoop';
    const pad = Math.min(w, h) * (shape === 'none' ? 0 : hoop ? 0.09 : 0.07);
    const cx = w / 2, cy = h / 2;
    let rx = w / 2 - pad, ry = h / 2 - pad;
    if (shape === 'round patch' || hoop) { rx = ry = Math.min(rx, ry); }

    // The picture is fitted into the patch itself (not cropped by it).
    const bx = Math.floor(cx - rx), by = Math.floor(cy - ry);
    const bw = Math.max(8, Math.ceil(rx * 2)), bh = Math.max(8, Math.ceil(ry * 2));
    const g = Math.max(1.5, 2 * s);
    const gw = Math.max(4, Math.round(bw / g)), gh = Math.max(4, Math.round(bh / g));
    const c = PF.canvas.scratchCanvas(cache, gw, gh);
    const cc = c.getContext('2d', { willReadFrequently: true });
    const sw = source.videoWidth || source.width, sh = source.videoHeight || source.height;
    const [sx, sy, cw, ch] = coverCrop(sw || gw, sh || gh, gw, gh);
    cc.imageSmoothingEnabled = true; cc.imageSmoothingQuality = 'high';
    cc.clearRect(0, 0, gw, gh);
    // Thread colors from a slightly softened picture: detail smaller
    // than a stitch can't be sewn anyway.
    const soft = Math.max(1, params.stitch * s / 6);
    cc.filter = 'blur(' + soft.toFixed(1) + 'px)';
    cc.drawImage(source, sx, sy, cw, ch, 0, 0, gw, gh);
    cc.filter = 'none';
    const data = cc.getImageData(0, 0, gw, gh).data;
    const n = Math.round(params.colors);
    // Re-pick the palette only when the picture changes, so video doesn't flicker.
    const pal = PF.grid.stablePalette(palCache, data, n);
    let idx = new Uint8Array(gw * gh);
    for (let i = 0; i < idx.length; i++) idx[i] = PF.grid.nearest(pal, data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    const passes = Math.max(1, Math.round(params.stitch * s / 4));
    for (let p = 0; p < passes; p++) idx = PF.grid.modeFilter(idx, gw, gh, pal.length);
    // Threads are dyed brighter than photo colors: push saturation out.
    const threads = pal.map((col) => {
      const m = (col[0] + col[1] + col[2]) / 3;
      return col.map((v) => Math.max(0, Math.min(255, m + (v - m) * 1.4)));
    });

    const pc = PF.canvas.scratchCanvas(patchCache, bw, bh);
    const px = pc.getContext('2d', { willReadFrequently: true });
    const img = px.createImageData(bw, bh);
    stitchPatch(params, s, gw, gh, idx, threads, bw, bh, img);
    px.putImageData(img, 0, 0);

    // Raised patch: a soft shadow on the fabric first.
    if (shape !== 'none') {
      ctx.save();
      shapePath(ctx, shape === 'hoop' ? 'round patch' : shape, cx, cy, rx, ry);
      ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 14 * s; ctx.shadowOffsetY = 5 * s;
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fill();
      ctx.restore();
    }
    ctx.save();
    if (shape !== 'none') { shapePath(ctx, shape === 'hoop' ? 'round patch' : shape, cx, cy, rx, ry); ctx.clip(); }
    ctx.drawImage(pc, bx, by);
    ctx.restore();

    if (shape === 'none') return;
    if (hoop) {
      // Wooden hoop: two rings and a brass screw at the top.
      const r = rx + 2 * s;
      ctx.lineWidth = Math.max(4, 12 * s);
      ctx.strokeStyle = '#b5834c'; ctx.beginPath(); ctx.arc(cx, cy, r + ctx.lineWidth / 2, 0, Math.PI * 2); ctx.stroke();
      ctx.lineWidth = Math.max(1, 2 * s);
      ctx.strokeStyle = 'rgba(80,45,15,0.6)'; ctx.beginPath(); ctx.arc(cx, cy, r + 6 * s, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,230,190,0.5)'; ctx.beginPath(); ctx.arc(cx, cy, r + 10 * s, Math.PI * 1.1, Math.PI * 1.6); ctx.stroke();
      ctx.fillStyle = '#c9a54a';
      ctx.fillRect(cx - 10 * s, cy - r - 24 * s, 20 * s, 14 * s);
      return;
    }
    // Merrowed border: dense overcast stitches around the outline.
    const bdw = Math.max(4, params.border * s);
    ctx.save();
    shapePath(ctx, shape, cx, cy, rx, ry);
    ctx.lineWidth = bdw + 3 * s; ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.translate(1.5 * s, 2.5 * s); ctx.stroke(); ctx.translate(-1.5 * s, -2.5 * s);
    ctx.lineWidth = bdw; ctx.strokeStyle = params.borderColor; ctx.stroke();
    ctx.setLineDash([Math.max(1, 1.2 * s), Math.max(1.5, 2.2 * s)]);
    ctx.lineWidth = bdw * 0.9; ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  PF.Effects.register({
    id: 'embroidery',
    name: 'Embroidery Patch',
    tagline: 'Satin-stitch thread with sheen, sewn border, on twill, denim, linen or felt.',
    accepts: ['image', 'video'],
    params: [
      { key: 'shape', label: 'Shape', type: 'select', options: ['round patch', 'shield', 'square', 'hoop', 'none'], default: 'round patch' },
      { key: 'thread', label: 'Thread', type: 'select', options: ['satin', 'chenille'], default: 'satin' },
      { key: 'fabric', label: 'Fabric', type: 'select', options: ['twill', 'linen', 'denim', 'felt'], default: 'twill' },
      { key: 'colors', label: 'Thread colors', type: 'range', min: 3, max: 14, step: 1, default: 7 },
      { key: 'stitch', label: 'Stitch size', type: 'range', min: 3, max: 16, step: 0.5, default: 7 },
      { key: 'outline', label: 'Outline stitching', type: 'toggle', default: true },
      { key: 'sheen', label: 'Thread sheen', type: 'range', min: 0, max: 100, step: 1, default: 60 },
      { key: 'border', label: 'Border width', type: 'range', min: 4, max: 30, step: 1, default: 14, showIf: (p) => p.shape !== 'none' },
      { key: 'borderColor', label: 'Border thread', type: 'color', default: '#e8c547', showIf: (p) => p.shape !== 'none' },
    ],
    presets: {
      'round patch':      { shape: 'round patch', thread: 'satin', fabric: 'twill', borderColor: '#e8c547', colors: 7 },
      'hoop sampler':     { shape: 'hoop', thread: 'satin', fabric: 'linen', colors: 8, sheen: 45 },
      'varsity chenille': { shape: 'shield', thread: 'chenille', fabric: 'felt', borderColor: '#f4efe2', colors: 5, stitch: 9 },
      'denim jacket':     { shape: 'square', thread: 'satin', fabric: 'denim', borderColor: '#d94c3d', colors: 6 },
    },
    apply,
  });
})();
