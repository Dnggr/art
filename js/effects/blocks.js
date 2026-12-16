/**
 * effects/blocks.js  ("Cross-Stitch")
 * Turns the picture into a needlework piece: the image is reduced to a
 * small set of thread colors and every grid cell is sewn as an X of two
 * floss strokes on cream aida cloth, with the woven holes showing between
 * stitches, a bare fabric margin, and optionally a wooden embroidery hoop.
 * Two sister crafts share the same grid: fuse beads (ironing beads on a
 * pegboard) and the original toy-brick mosaic with raised studs.
 *
 * PROBLEM: real cross-stitch uses a few skeins of floss, not millions of
 * colors. Stitching every cell in its exact average color reads as a
 * blurry pixel filter, not as embroidery.
 * SOLUTION: median-cut the cell colors into "Thread colors" boxes (a
 * classic palette reduction: keep splitting the box with the widest color
 * range at its median), then polish with a few k-means passes. On video
 * the k-means starts from the previous frame's palette, so the threads
 * don't jump between colors from frame to frame.
 *
 * PROBLEM: drawing two shaded strokes (plus shadow, sheen and ply ticks)
 * for ~9,000 cells, every frame, is tens of thousands of canvas path calls.
 * SOLUTION: once the palette is known, pre-draw one stitch (or bead, or
 * brick) sprite per thread color, then each cell is a single drawImage.
 * The aida cloth / pegboard / baseplate texture is built per pixel once
 * and cached on size + colors, so only the sprites are stamped per frame.
 */
(function () {
  const tinyCache = {};
  const texCache = { key: '', canvas: null };
  const spriteCache = { key: '', map: new Map() };
  let lastPalette = null;

  // --- Palette: median cut + k-means polish ------------------------------------------------
  function medianCut(R, G, B, n, k) {
    const idx = new Int32Array(n);
    for (let i = 0; i < n; i++) idx[i] = i;
    let boxes = [{ a: 0, b: n }];
    const chans = [R, G, B];
    const rangeOf = (box) => {
      let best = -1, ch = 0;
      for (let c = 0; c < 3; c++) {
        let lo = 255, hi = 0; const A = chans[c];
        for (let i = box.a; i < box.b; i++) { const v = A[idx[i]]; if (v < lo) lo = v; if (v > hi) hi = v; }
        if (hi - lo > best) { best = hi - lo; ch = c; }
      }
      box.range = best; box.ch = ch;
    };
    rangeOf(boxes[0]);
    while (boxes.length < k) {
      let bi = -1, score = 0;
      boxes.forEach((bx, i) => { const s = bx.range * Math.sqrt(bx.b - bx.a); if (bx.b - bx.a > 1 && s > score) { score = s; bi = i; } });
      if (bi < 0) break;
      const bx = boxes[bi], A = chans[bx.ch];
      const part = Array.from(idx.subarray(bx.a, bx.b)).sort((p, q) => A[p] - A[q]);
      idx.set(part, bx.a);
      const mid = (bx.a + bx.b) >> 1;
      const b1 = { a: bx.a, b: mid }, b2 = { a: mid, b: bx.b };
      rangeOf(b1); rangeOf(b2);
      boxes.splice(bi, 1, b1, b2);
    }
    return boxes.map((bx) => {
      let r = 0, g = 0, b = 0; const m = bx.b - bx.a;
      for (let i = bx.a; i < bx.b; i++) { const q = idx[i]; r += R[q]; g += G[q]; b += B[q]; }
      return [r / m, g / m, b / m];
    });
  }

  function assign(R, G, B, n, pal, out) {
    const k = pal.length;
    for (let i = 0; i < n; i++) {
      let best = 0, bd = Infinity;
      for (let j = 0; j < k; j++) {
        const p = pal[j], dr = R[i] - p[0], dg = G[i] - p[1], db = B[i] - p[2];
        // Weighted RGB distance (eyes care most about green, least about blue).
        const dd = dr * dr * 3 + dg * dg * 4 + db * db * 2;
        if (dd < bd) { bd = dd; best = j; }
      }
      out[i] = best;
    }
  }

  function kmeans(R, G, B, n, pal, out, iters) {
    for (let it = 0; it < iters; it++) {
      assign(R, G, B, n, pal, out);
      const acc = pal.map(() => [0, 0, 0, 0]);
      for (let i = 0; i < n; i++) { const a = acc[out[i]]; a[0] += R[i]; a[1] += G[i]; a[2] += B[i]; a[3]++; }
      pal = acc.map((a, j) => (a[3] ? [a[0] / a[3], a[1] / a[3], a[2] / a[3]] : pal[j]));
    }
    assign(R, G, B, n, pal, out);
    return pal;
  }

  // --- Background textures (cached) ----------------------------------------------------------
  function buildTexture(w, h, mode, cell, ox, oy, fabricHex) {
    const key = [w, h, mode, cell, ox, oy, fabricHex].join('|');
    if (texCache.key === key) return texCache.canvas;
    const c = texCache.canvas && texCache.canvas.width === w && texCache.canvas.height === h ? texCache.canvas : document.createElement('canvas');
    c.width = w; c.height = h;
    const cx = c.getContext('2d');
    const img = cx.createImageData(w, h), d = img.data;
    const [fr, fg, fb] = PF.fx.hexToRgb(fabricHex);
    const hash = PF.fx.hash;
    const hole = Math.max(0.6, cell * 0.12);
    for (let y = 0; y < h; y++) {
      const vy = ((y - oy) % cell + cell) % cell;
      const gy = Math.floor((y - oy) / cell);
      for (let x = 0; x < w; x++) {
        const vx = ((x - ox) % cell + cell) % cell;
        const gx = Math.floor((x - ox) / cell);
        let k = 1;
        if (mode === 'cross-stitch') {
          // Aida: square woven blocks, holes at every block corner.
          const du = Math.min(vx, cell - vx), dv = Math.min(vy, cell - vy);
          if (du < hole && dv < hole) k = 0.58 + 0.1 * Math.min(du, dv) / hole;
          else if (du < hole * 0.8 || dv < hole * 0.8) k = 0.9;               // channels between blocks
          else {
            // Over-under weave inside a block: 3 threads each way.
            const tx = Math.sin((vx / cell) * Math.PI * 6), ty = Math.sin((vy / cell) * Math.PI * 6);
            k = 0.985 + ((gx + gy) & 1 ? tx : ty) * 0.035;
          }
          k += (hash(x, y, 7) - 0.5) * 0.05 + (hash(gx, gy, 8) - 0.5) * 0.03;
        } else if (mode === 'fuse beads') {
          // Plastic pegboard: a peg in the middle of every cell, faint sheen.
          const dx = vx - cell / 2, dy = vy - cell / 2, rr = Math.sqrt(dx * dx + dy * dy);
          const pr = cell * 0.16;
          if (rr < pr) k = 0.86 + 0.18 * (1 - rr / pr) * (dx + dy < 0 ? 1 : 0.4);
          else if (rr < pr * 1.35) k = 0.8;
          else k = 1;
          k += (hash(x, y, 9) - 0.5) * 0.02;
        } else {
          // Dark baseplate with a faint grain.
          k = 1 + (hash(x, y, 5) - 0.5) * 0.08;
        }
        const o = (y * w + x) * 4;
        d[o] = fr * k; d[o + 1] = fg * k; d[o + 2] = fb * k; d[o + 3] = 255;
      }
    }
    cx.putImageData(img, 0, 0);
    texCache.key = key; texCache.canvas = c;
    return c;
  }

  // --- Sprites: one per thread / bead / brick color ---------------------------------------
  const rgb = (c, k, a) => `rgba(${Math.max(0, Math.min(255, c[0] * k)) | 0},${Math.max(0, Math.min(255, c[1] * k)) | 0},${Math.max(0, Math.min(255, c[2] * k)) | 0},${a == null ? 1 : a})`;
  const lift = (c, amt) => [c[0] + (255 - c[0]) * amt, c[1] + (255 - c[1]) * amt, c[2] + (255 - c[2]) * amt];

  function stitchSprite(col, cell, shine) {
    const pad = 2, S = cell + pad * 2;
    const c = document.createElement('canvas'); c.width = S; c.height = S;
    const g = c.getContext('2d');
    g.lineCap = 'round';
    const inset = Math.max(0.5, cell * 0.1);
    const lw = Math.max(1.2, cell * 0.34);
    const leg = (x0, y0, x1, y1) => {
      // Shadow, dark edge, body, sheen.
      g.strokeStyle = 'rgba(30,20,10,0.38)'; g.lineWidth = lw + Math.max(1, cell * 0.08);
      g.beginPath(); g.moveTo(x0 + cell * 0.05, y0 + cell * 0.07); g.lineTo(x1 + cell * 0.05, y1 + cell * 0.07); g.stroke();
      g.strokeStyle = rgb(col, 0.72); g.lineWidth = lw;
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
      g.strokeStyle = rgb(col, 1); g.lineWidth = lw * 0.66;
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
      if (cell >= 7) {
        // Twisted floss: short ticks across the stroke.
        const L = Math.hypot(x1 - x0, y1 - y0), ux = (x1 - x0) / L, uy = (y1 - y0) / L;
        const ticks = Math.max(2, Math.round(L / Math.max(2.2, lw * 0.75)));
        g.strokeStyle = rgb(col, 0.6, 0.45); g.lineWidth = Math.max(0.6, cell * 0.05); g.lineCap = 'butt';
        g.beginPath();
        for (let i = 1; i < ticks; i++) {
          const t = i / ticks, px = x0 + (x1 - x0) * t, py = y0 + (y1 - y0) * t;
          const a = lw * 0.36;
          g.moveTo(px - uy * a - ux * a * 0.5, py + ux * a - uy * a * 0.5);
          g.lineTo(px + uy * a + ux * a * 0.5, py - ux * a + uy * a * 0.5);
        }
        g.stroke(); g.lineCap = 'round';
      }
      if (shine > 0) {
        g.strokeStyle = rgb(lift(col, 0.55), 1, shine * 0.6); g.lineWidth = Math.max(0.6, lw * 0.18);
        const ox = -lw * 0.14, oy = -lw * 0.14;
        g.beginPath(); g.moveTo(x0 + (x1 - x0) * 0.2 + ox, y0 + (y1 - y0) * 0.2 + oy); g.lineTo(x0 + (x1 - x0) * 0.75 + ox, y0 + (y1 - y0) * 0.75 + oy); g.stroke();
      }
    };
    const a = pad + inset, b = pad + cell - inset;
    leg(a, b, b, a);   // bottom-left to top-right first...
    leg(a, a, b, b);   // ...then the top leg crosses over it
    return c;
  }

  function beadSprite(col, cell, shine) {
    const pad = 2, S = cell + pad * 2;
    const c = document.createElement('canvas'); c.width = S; c.height = S;
    const g = c.getContext('2d');
    const cx = S / 2, cy = S / 2, R = cell * 0.47, r = cell * 0.17;
    g.fillStyle = 'rgba(0,0,0,0.22)';
    g.beginPath(); g.arc(cx + cell * 0.05, cy + cell * 0.07, R, 0, Math.PI * 2); g.fill();
    // Body, shaded like a short glossy tube seen from above.
    const gr = g.createRadialGradient(cx - R * 0.35, cy - R * 0.4, r * 0.5, cx, cy, R);
    gr.addColorStop(0, rgb(lift(col, 0.25 * shine), 1));
    gr.addColorStop(0.6, rgb(col, 1));
    gr.addColorStop(1, rgb(col, 0.68));
    g.fillStyle = gr;
    g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.fill();
    // The hole: show what is beneath (punch it out), with a dark inner rim.
    g.globalCompositeOperation = 'destination-out';
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
    g.globalCompositeOperation = 'source-over';
    g.strokeStyle = rgb(col, 0.45, 0.9); g.lineWidth = Math.max(0.7, cell * 0.06);
    g.beginPath(); g.arc(cx, cy, r + g.lineWidth / 2, 0, Math.PI * 2); g.stroke();
    if (shine > 0 && cell >= 6) {
      g.strokeStyle = `rgba(255,255,255,${0.55 * shine})`; g.lineWidth = Math.max(0.8, cell * 0.07); g.lineCap = 'round';
      g.beginPath(); g.arc(cx, cy, (R + r) / 2 + cell * 0.02, Math.PI * 1.08, Math.PI * 1.45); g.stroke();
    }
    return c;
  }

  function brickSprite(col, cell, shine) {
    const c = document.createElement('canvas'); c.width = cell; c.height = cell;
    const g = c.getContext('2d');
    const gap = Math.max(1, Math.round(cell * 0.07)), size = cell - gap;
    const x = gap / 2, y = gap / 2;
    const bevelAlpha = shine * 0.55;
    g.fillStyle = rgb(col, 1); g.fillRect(x, y, size, size);
    const edge = Math.max(1, size * 0.12);
    g.fillStyle = `rgba(255,255,255,${bevelAlpha * 0.6})`;
    g.fillRect(x, y, size, edge); g.fillRect(x, y, edge, size);
    g.fillStyle = `rgba(0,0,0,${bevelAlpha})`;
    g.fillRect(x, y + size - edge, size, edge); g.fillRect(x + size - edge, y, edge, size);
    const studR = size * 0.28;
    if (studR > 0.8) {
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.beginPath(); g.arc(cell / 2 + studR * 0.18, cell / 2 + studR * 0.22, studR, 0, Math.PI * 2); g.fill();
      g.fillStyle = rgb(lift(col, 0.08), 1);
      g.beginPath(); g.arc(cell / 2, cell / 2, studR, 0, Math.PI * 2); g.fill();
      g.fillStyle = `rgba(255,255,255,${0.4 * shine + 0.1})`;
      g.beginPath(); g.arc(cell / 2 - studR * 0.3, cell / 2 - studR * 0.3, studR * 0.35, 0, Math.PI * 2); g.fill();
    }
    return c;
  }

  // Sprites are cached per color, so on video a palette that drifts a
  // little only redraws the one or two threads that actually changed.
  function getSprites(pal, mode, cell, shine) {
    const base = mode + '|' + cell + '|' + shine;
    if (spriteCache.key !== base || spriteCache.map.size > 256) { spriteCache.key = base; spriteCache.map = new Map(); }
    const make = mode === 'fuse beads' ? beadSprite : mode === 'toy bricks' ? brickSprite : stitchSprite;
    return pal.map((p) => {
      const ck = p.join(',');
      let sp = spriteCache.map.get(ck);
      if (!sp) { sp = make(p, cell, shine); spriteCache.map.set(ck, sp); }
      return sp;
    });
  }

  // --- Embroidery hoop ---------------------------------------------------------------------------
  function hoopGeometry(w, h) {
    const t = Math.max(6, Math.min(w, h) * 0.034);
    return { cx: w / 2, cy: h / 2 + t * 0.6, ax: w * 0.43, ay: h * 0.43 - t * 0.4, t };
  }

  function drawHoop(ctx, H) {
    const { cx, cy, ax, ay, t } = H;
    ctx.save();
    // Outer ring (the one with the screw) over the inner ring.
    const wood = ctx.createLinearGradient(cx - ax, cy - ay, cx + ax, cy + ay);
    wood.addColorStop(0, '#ecd2a4'); wood.addColorStop(0.5, '#d4ad76'); wood.addColorStop(1, '#a87c49');
    ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = t * 1.4; ctx.shadowOffsetY = t * 0.35;
    ctx.strokeStyle = wood; ctx.lineWidth = t;
    ctx.beginPath(); ctx.ellipse(cx, cy, ax + t * 0.5, ay + t * 0.5, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.shadowColor = 'transparent';
    // Seam between the two rings, edge lines and a little grain.
    ctx.strokeStyle = 'rgba(90,58,25,0.55)'; ctx.lineWidth = Math.max(1, t * 0.07);
    ctx.beginPath(); ctx.ellipse(cx, cy, ax + t * 0.02, ay + t * 0.02, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(cx, cy, ax + t * 1.0, ay + t * 1.0, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,245,220,0.45)'; ctx.lineWidth = Math.max(1, t * 0.08);
    ctx.beginPath(); ctx.ellipse(cx, cy, ax + t * 0.3, ay + t * 0.3, 0, Math.PI * 0.95, Math.PI * 1.75); ctx.stroke();
    ctx.strokeStyle = 'rgba(120,80,40,0.18)'; ctx.lineWidth = Math.max(0.8, t * 0.05);
    for (let i = 0; i < 5; i++) {
      const k = 0.15 + i * 0.17, a0 = PF.fx.hash(i, 1, 3) * Math.PI * 2;
      ctx.beginPath(); ctx.ellipse(cx, cy, ax + t * k, ay + t * k, 0, a0, a0 + 1.2 + PF.fx.hash(i, 2, 3) * 2); ctx.stroke();
    }
    // Screw clamp at the top: two wooden lugs over the outer ring, a brass screw through them.
    const ringTop = cy - ay - t * 1.0, bw = t * 1.5, lugH = t * 1.35;
    ctx.fillStyle = '#c49a62'; ctx.strokeStyle = 'rgba(80,50,20,0.7)'; ctx.lineWidth = Math.max(1, t * 0.06);
    [cx - bw * 0.65, cx + bw * 0.3].forEach((x) => {
      ctx.fillRect(x, ringTop - lugH * 0.55, bw * 0.35, lugH); ctx.strokeRect(x, ringTop - lugH * 0.55, bw * 0.35, lugH);
    });
    const sy = ringTop - lugH * 0.3;
    const brass = ctx.createLinearGradient(0, sy - t * 0.25, 0, sy + t * 0.25);
    brass.addColorStop(0, '#fff1b8'); brass.addColorStop(0.45, '#c9a040'); brass.addColorStop(1, '#6e5418');
    ctx.fillStyle = brass;
    ctx.fillRect(cx - bw * 1.05, sy - t * 0.25, bw * 2.1, t * 0.5);
    ctx.beginPath(); ctx.arc(cx + bw * 1.15, sy, t * 0.42, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(70,50,10,0.8)';
    for (let i = -6; i <= 6; i++) { const x = cx + i * bw * 0.15; ctx.beginPath(); ctx.moveTo(x, sy - t * 0.25); ctx.lineTo(x + t * 0.08, sy + t * 0.25); ctx.stroke(); }
    ctx.restore();
  }

  function coverCrop(sw, sh, tw, th) {
    const s = Math.max(tw / sw, th / sh);
    const cw = tw / s, ch = th / s;
    return [(sw - cw) / 2, (sh - ch) / 2, cw, ch];
  }

  // --- Main ----------------------------------------------------------------------------------
  function apply(ctx, source, w, h, params, timeMs, info) {
    const mode = params.mode;
    const fs = PF.fx.frameScale(w, h);
    const cell = Math.max(3, Math.round(params.cellSize * fs));
    const hoop = params.border === 'hoop';
    const margin = params.border === 'margin' ? Math.round(Math.min(w, h) * 0.05) : 0;
    let gx0 = margin, gy0 = margin, gW = w - margin * 2, gH = h - margin * 2;
    let H = null;
    if (hoop) {
      H = hoopGeometry(w, h);
      gx0 = H.cx - H.ax; gy0 = H.cy - H.ay; gW = H.ax * 2; gH = H.ay * 2;
    }
    const cols = Math.max(1, Math.floor(gW / cell)), rows = Math.max(1, Math.floor(gH / cell));
    const ox = Math.round(gx0 + (gW - cols * cell) / 2), oy = Math.round(gy0 + (gH - rows * cell) / 2);

    // One averaged sample per cell (the picture cover-cropped to the grid).
    const tiny = PF.canvas.scratchCanvas(tinyCache, cols, rows);
    const tctx = tiny.getContext('2d', { willReadFrequently: true });
    tctx.imageSmoothingEnabled = true; tctx.imageSmoothingQuality = 'high';
    const sw = source.videoWidth || source.width, sh = source.videoHeight || source.height;
    const [sx, sy, sW, sH] = coverCrop(sw, sh, cols * cell, rows * cell);
    tctx.clearRect(0, 0, cols, rows);
    tctx.drawImage(source, sx, sy, sW, sH, 0, 0, cols, rows);
    const data = tctx.getImageData(0, 0, cols, rows).data;

    // Thread colors are richer than camera colors: a little extra
    // saturation and contrast before the palette is chosen.
    const n = cols * rows;
    const R = new Float32Array(n), G = new Float32Array(n), B = new Float32Array(n);
    const sat = 1 + params.vivid / 100;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const m = (data[p] + data[p + 1] + data[p + 2]) / 3;
      const f = (v) => Math.max(0, Math.min(255, ((m + (v - m) * sat) - 128) * 1.08 + 128));
      R[i] = f(data[p]); G[i] = f(data[p + 1]); B[i] = f(data[p + 2]);
    }
    const k = Math.max(2, Math.round(params.colors));
    const idx = new Uint8Array(n);
    let pal;
    if (info && !info.isStatic && lastPalette && lastPalette.length === k) pal = kmeans(R, G, B, n, lastPalette, idx, 2);
    else pal = kmeans(R, G, B, n, medianCut(R, G, B, n, k), idx, 4);
    lastPalette = pal;
    const kk = pal.length;   // a flat frame can yield fewer boxes than asked

    // Snap palette slightly so sprite cache keys survive tiny drifts on video.
    const q = info && !info.isStatic ? 8 : 2;
    const snap = pal.map((p) => p.map((v) => Math.min(255, Math.round(v / q) * q)));
    const shine = params.shine / 100;
    const sprites = getSprites(snap, mode, cell, shine);

    // Background: fabric / pegboard / baseplate.
    const tex = buildTexture(w, h, mode, cell, ox, oy, params.fabric);
    ctx.save();
    if (hoop) {
      ctx.fillStyle = params.backdrop; ctx.fillRect(0, 0, w, h);
      // A soft lamp-light falloff on the table/wall behind the hoop.
      const vg = ctx.createRadialGradient(w / 2, h * 0.4, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.75);
      vg.addColorStop(0, 'rgba(255,240,220,0.10)'); vg.addColorStop(1, 'rgba(0,0,0,0.45)');
      ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h);
      ctx.beginPath(); ctx.ellipse(H.cx, H.cy, H.ax + H.t * 0.1, H.ay + H.t * 0.1, 0, 0, Math.PI * 2); ctx.clip();
    }
    ctx.drawImage(tex, 0, 0);

    // Stitches.
    const [fr, fg, fb] = PF.fx.hexToRgb(params.fabric);
    const bareCut = params.bare * params.bare * 9;
    const skip = new Uint8Array(kk);
    if (bareCut > 0 && mode !== 'toy bricks') {
      for (let j = 0; j < kk; j++) {
        const p = pal[j], dr = p[0] - fr, dg = p[1] - fg, db = p[2] - fb;
        skip[j] = dr * dr + dg * dg + db * db < bareCut ? 1 : 0;
      }
    }
    const pad = mode === 'toy bricks' ? 0 : 2;
    let ex2 = 0, ey2 = 0, inv = 0;
    if (hoop) { ex2 = H.ax - H.t * 0.7; ey2 = H.ay - H.t * 0.7; inv = 1; }
    for (let gy = 0; gy < rows; gy++) {
      const y = oy + gy * cell;
      for (let gx = 0; gx < cols; gx++) {
        const i = gy * cols + gx, c = idx[i];
        if (skip[c]) continue;
        const x = ox + gx * cell;
        if (inv) {
          const ux = (x + cell / 2 - H.cx) / ex2, uy = (y + cell / 2 - H.cy) / ey2;
          if (ux * ux + uy * uy > 1) continue;
        }
        ctx.drawImage(sprites[c], x - pad, y - pad);
      }
    }
    if (hoop) {
      // Fabric pulls toward the hoop: a soft shade just inside the ring.
      ctx.strokeStyle = 'rgba(60,40,20,0.22)'; ctx.lineWidth = H.t * 1.2; ctx.filter = 'none';
      ctx.beginPath(); ctx.ellipse(H.cx, H.cy, H.ax, H.ay, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
      drawHoop(ctx, H);
    } else {
      ctx.restore();
    }
  }

  PF.Effects.register({
    id: 'blocks',
    name: 'Cross-Stitch',
    tagline: 'Sew your picture in a few floss colors on aida cloth, or build it from fuse beads or toy bricks.',
    accepts: ['image', 'video'],
    params: [
      { key: 'mode', label: 'Craft', type: 'select', options: ['cross-stitch', 'fuse beads', 'toy bricks'], default: 'cross-stitch' },
      { key: 'cellSize', label: 'Stitch size', type: 'range', min: 5, max: 40, step: 1, default: 10 },
      { key: 'colors', label: 'Thread colors', type: 'range', min: 3, max: 32, step: 1, default: 18 },
      { key: 'vivid', label: 'Color boost', type: 'range', min: 0, max: 80, step: 5, default: 25 },
      { key: 'shine', label: 'Sheen', type: 'range', min: 0, max: 100, step: 5, default: 60 },
      { key: 'bare', label: 'Leave pale areas bare', type: 'range', min: 0, max: 40, step: 1, default: 6 },
      { key: 'border', label: 'Border', type: 'select', options: ['margin', 'hoop', 'none'], default: 'margin' },
      { key: 'fabric', label: 'Fabric / board', type: 'color', default: '#efe8d6' },
      { key: 'backdrop', label: 'Behind the hoop', type: 'color', default: '#5a4a3c', showIf: (p) => p.border === 'hoop' },
    ],
    presets: {
      'cross-stitch': { mode: 'cross-stitch', cellSize: 10, colors: 18, vivid: 25, shine: 60, bare: 6, border: 'margin', fabric: '#efe8d6', backdrop: '#5a4a3c' },
      'hoop sampler': { mode: 'cross-stitch', cellSize: 12, colors: 10, vivid: 40, shine: 50, bare: 12, border: 'hoop', fabric: '#f4efe2', backdrop: '#5a4a3c' },
      'fuse beads':   { mode: 'fuse beads', cellSize: 14, colors: 14, vivid: 45, shine: 70, bare: 8, border: 'margin', fabric: '#e9ecef', backdrop: '#5a4a3c' },
      'toy bricks':   { mode: 'toy bricks', cellSize: 22, colors: 24, vivid: 30, shine: 60, bare: 0, border: 'none', fabric: '#1d1d20', backdrop: '#5a4a3c' },
    },
    apply,
  });
})();
