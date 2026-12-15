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
  const cache = {};
  const palCache = { key: '', pal: null, n: 0 };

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

  function apply(ctx, source, w, h, params) {
    const s = PF.fx.frameScale(w, h);
    const st = Math.max(2, params.stitch * s);
    drawFabric(ctx, w, h, params.fabric, s);

    const shape = params.shape;
    const hoop = shape === 'hoop';
    const pad = Math.min(w, h) * (shape === 'none' ? 0 : 0.07);
    const cx = w / 2, cy = h / 2;
    let rx = w / 2 - pad, ry = h / 2 - pad;
    if (shape === 'round patch' || hoop) { rx = ry = Math.min(rx, ry); }

    // Thread colors from a grid of stitch-sized cells.
    const gw = Math.max(2, Math.round(w / st)), gh = Math.max(2, Math.round(h / st));
    const data = PF.grid.pixels(cache, source, gw, gh);
    const n = Math.round(params.colors);
    // Re-pick the palette only when the colors drift a lot, so video doesn't flicker.
    let mr = 0, mg = 0, mb = 0;
    for (let i = 0; i < data.length; i += 4) { mr += data[i]; mg += data[i + 1]; mb += data[i + 2]; }
    const cnt = data.length / 4, mean = [mr / cnt, mg / cnt, mb / cnt];
    const sig = gw + 'x' + gh + ':' + n;
    const drift = palCache.mean ? Math.abs(mean[0] - palCache.mean[0]) + Math.abs(mean[1] - palCache.mean[1]) + Math.abs(mean[2] - palCache.mean[2]) : Infinity;
    if (palCache.key !== sig || drift > 3 || (palCache.n++ % 45) === 0) {
      palCache.pal = PF.grid.palette(data, n); palCache.key = sig; palCache.mean = mean;
    }
    const pal = palCache.pal;
    const idx = new Uint8Array(gw * gh);
    for (let i = 0; i < idx.length; i++) idx[i] = PF.grid.nearest(pal, data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);

    ctx.save();
    if (shape !== 'none') { shapePath(ctx, shape === 'hoop' ? 'round patch' : shape, cx, cy, rx, ry); ctx.clip(); }

    // Gap color under the threads.
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(0, 0, w, h);

    const chenille = params.thread === 'chenille';
    const sheen = params.sheen / 100;
    const cw = w / gw, ch = h / gh;
    const rand = PF.noise.mulberry32(42);
    // Per-color stitch angle: each thread fills its regions in one direction.
    const angles = pal.map((_, k) => ((k * 0.618) % 1) * Math.PI);
    // Threads are dyed brighter than photo colors: push saturation out.
    const threads = pal.map((c) => {
      const m = (c[0] + c[1] + c[2]) / 3;
      return c.map((v) => Math.max(0, Math.min(255, m + (v - m) * 1.45)));
    });

    threads.forEach((col, k) => {
      const shadow = new Path2D(), body = new Path2D(), body2 = new Path2D(), shine = new Path2D();
      const a = angles[k], ca = Math.cos(a), sa = Math.sin(a);
      const half = (chenille ? 0.55 : 1.25) * Math.max(cw, ch);
      for (let gy = 0; gy < gh; gy++) {
        for (let gx = 0; gx < gw; gx++) {
          if (idx[gy * gw + gx] !== k) continue;
          const x0 = (gx + 0.5) * cw, y0 = (gy + 0.5) * ch;
          if (chenille) {
            // Fuzzy loops: short arcs in random directions.
            for (let j = 0; j < 3; j++) {
              const r = half * (0.5 + rand() * 0.6), px = x0 + (rand() - 0.5) * cw, py = y0 + (rand() - 0.5) * ch, b = rand() * 6.28;
              body.moveTo(px + Math.cos(b) * r, py + Math.sin(b) * r);
              body.arc(px, py, r, b, b + 3.6);
              shine.moveTo(px + Math.cos(b) * r * 0.5, py + Math.sin(b) * r * 0.5);
              shine.arc(px, py, r * 0.5, b, b + 1.4);
            }
          } else {
            // Satin: three parallel stitches across the cell.
            for (let j = -1; j <= 1; j++) {
              const ox = -sa * j * cw * 0.33, oy = ca * j * ch * 0.33;
              const jit = (rand() - 0.5) * 0.3 * half;
              const x1 = x0 + ox - ca * (half + jit), y1 = y0 + oy - sa * (half + jit);
              const x2 = x0 + ox + ca * (half - jit), y2 = y0 + oy + sa * (half - jit);
              shadow.moveTo(x1 + 0.8 * s, y1 + 1.2 * s); shadow.lineTo(x2 + 0.8 * s, y2 + 1.2 * s);
              const bp = rand() < 0.5 ? body : body2;
              bp.moveTo(x1, y1); bp.lineTo(x2, y2);
              shine.moveTo(x1 + ca * half * 0.3, y1 + sa * half * 0.3); shine.lineTo(x2 - ca * half * 0.5, y2 - sa * half * 0.5);
            }
          }
        }
      }
      ctx.lineCap = 'round';
      const lw = chenille ? Math.max(1.5, cw * 0.42) : Math.max(1, cw * 0.3);
      if (!chenille) { ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = lw; ctx.stroke(shadow); }
      ctx.strokeStyle = PF.grid.rgb(col, 0.95); ctx.lineWidth = lw; ctx.stroke(body);
      ctx.strokeStyle = PF.grid.rgb(col, 0.78); ctx.stroke(body2);
      if (sheen > 0) {
        ctx.strokeStyle = PF.grid.rgb(col.map((v) => v + (255 - v) * 0.55));
        ctx.globalAlpha = sheen * 0.8; ctx.lineWidth = lw * 0.4; ctx.stroke(shine); ctx.globalAlpha = 1;
      }
    });

    // Outline stitching where two thread colors meet.
    if (params.outline) {
      // Marching squares over cell centres: boundary midpoints joined
      // into diagonal runs instead of a pixel staircase.
      const run = new Path2D();
      for (let gy = 0; gy + 1 < gh; gy++) {
        for (let gx = 0; gx + 1 < gw; gx++) {
          const tl = idx[gy * gw + gx], tr = idx[gy * gw + gx + 1], bl = idx[(gy + 1) * gw + gx], br = idx[(gy + 1) * gw + gx + 1];
          if (tl === tr && tr === br && br === bl) continue;
          const x0 = (gx + 0.5) * cw, y0 = (gy + 0.5) * ch, x1 = x0 + cw, y1 = y0 + ch;
          const pts = [];
          if (tl !== tr) pts.push([(x0 + x1) / 2, y0]);
          if (tr !== br) pts.push([x1, (y0 + y1) / 2]);
          if (br !== bl) pts.push([(x0 + x1) / 2, y1]);
          if (bl !== tl) pts.push([x0, (y0 + y1) / 2]);
          if (pts.length === 2) { run.moveTo(pts[0][0], pts[0][1]); run.lineTo(pts[1][0], pts[1][1]); }
          else {
            const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
            pts.forEach((q) => { run.moveTo(q[0], q[1]); run.lineTo(mx, my); });
          }
        }
      }
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(18,18,24,0.85)'; ctx.lineWidth = Math.max(1, cw * 0.32); ctx.stroke(run);
    }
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
    const bw = Math.max(4, params.border * s);
    ctx.save();
    shapePath(ctx, shape, cx, cy, rx, ry);
    ctx.lineWidth = bw + 3 * s; ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.translate(1.5 * s, 2.5 * s); ctx.stroke(); ctx.translate(-1.5 * s, -2.5 * s);
    ctx.lineWidth = bw; ctx.strokeStyle = params.borderColor; ctx.stroke();
    ctx.setLineDash([Math.max(1, 1.2 * s), Math.max(1.5, 2.2 * s)]);
    ctx.lineWidth = bw * 0.9; ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.stroke();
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
      { key: 'border', label: 'Border width', type: 'range', min: 4, max: 30, step: 1, default: 14 },
      { key: 'borderColor', label: 'Border thread', type: 'color', default: '#e8c547' },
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
