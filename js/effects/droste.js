/**
 * effects/droste.js
 * The "picture within a picture within a picture" effect, done as a framed
 * art piece: the photo hangs in a gallery frame, and inside the photo hangs
 * the same framed photo again, smaller, forever. With twist on, the levels
 * are wound into one continuous spiral (the conformal "Droste spiral" that
 * graphic artists made famous), so the frames curl inward like a print
 * gallery folding into itself.
 *
 * How it works:
 *   1. A TILE is drawn once per frame: wall + shadow + frame (+ mat) +
 *      the photo + a small wall label.
 *   2. The tile is self-similar around a fixed point p: the inner copy is
 *      the whole tile scaled by `s` (and turned by `rot`) about p. So for
 *      any point we can step outward (z -> s*R*z) or inward (z -> R^-1*z/s)
 *      until it lands in the ring between the tile edge and the inner copy,
 *      and read the tile there. No recursion buffers, no repeated draws.
 *   3. Twist: before stepping, each output point goes through
 *      z' = exp(c * log z), with c chosen so that one full turn around p
 *      equals exactly one level (scale s, turn rot). Because of that choice
 *      the spiral is seamless across the log's branch cut.
 *
 * PROBLEM: log/exp/atan2/sin/cos per pixel per frame is too slow.
 * SOLUTION: the whole mapping depends only on size + params, not on the
 * picture, so it's computed once into an Int32 lookup (tile pixel index)
 * plus a depth value per pixel, and cached. Each frame is then one gather
 * pass. Only the animated zoom needs per-frame stepping, and even then the
 * twisted (pre-step) coordinates are cached; the step loop is cheap math.
 *
 * PROBLEM: "where is the hole" -- a centered inner copy would always hide
 * the middle of the photo (usually the face) at every level.
 * SOLUTION: the fixed point is movable and defaults low and to the right,
 * so the subject stays visible in each level's ring.
 */
(function () {
  const tileCache = {};
  const wallCache = {};
  let mapCache = { key: null };

  const FRAMES = {
    gilded: { stops: ['#5a3a0c', '#c99a3c', '#f6dc8e', '#a8741c', '#4a2f08'], liner: '#e9dfc6', mat: 0, beads: '#f7e3a1' },
    'gallery black': { stops: ['#050505', '#2a2a2a', '#111111'], liner: null, mat: 1.6, matColor: '#f4f1ea', beads: null },
    mirror: { stops: ['#3d4349', '#c9d0d6', '#ffffff', '#9aa3ab', '#4a5157'], liner: '#7d868f', mat: 0, beads: null },
    none: null,
  };

  // --- Tile: wall, frame, photo ----------------------------------------------------------
  function wallTexture(w, h, color) {
    const c = PF.canvas.scratchCanvas(wallCache, w, h);
    if (wallCache.color === color) return c;
    wallCache.color = color;
    const cx = c.getContext('2d');
    const img = cx.createImageData(w, h);
    const d = img.data;
    const base = PF.fx.hexToRgb(color);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const n = (PF.fx.hash(x, y, 3) - 0.5) * 9 + (PF.fx.hash(x >> 2, y >> 2, 4) - 0.5) * 6;
        d[i] = base[0] + n; d[i + 1] = base[1] + n; d[i + 2] = base[2] + n; d[i + 3] = 255;
      }
    }
    cx.putImageData(img, 0, 0);
    return c;
  }

  function bevelBand(ctx, x, y, w, h, t, stops) {
    // Four trapezoids, each with a gradient across the band, lit from top-left.
    const sides = [
      [[x, y], [x + w, y], [x + w - t, y + t], [x + t, y + t], [x, y, x, y + t], 1.0],
      [[x + w, y], [x + w, y + h], [x + w - t, y + h - t], [x + w - t, y + t], [x + w, y, x + w - t, y], 0.72],
      [[x, y + h], [x + w, y + h], [x + w - t, y + h - t], [x + t, y + h - t], [x, y + h, x, y + h - t], 0.55],
      [[x, y], [x, y + h], [x + t, y + h - t], [x + t, y + t], [x, y, x + t, y], 0.9],
    ];
    for (const s of sides) {
      const g = ctx.createLinearGradient(s[4][0], s[4][1], s[4][2], s[4][3]);
      stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(s[0][0], s[0][1]); ctx.lineTo(s[1][0], s[1][1]); ctx.lineTo(s[2][0], s[2][1]); ctx.lineTo(s[3][0], s[3][1]);
      ctx.closePath();
      ctx.fill();
      if (s[5] < 1) { ctx.fillStyle = `rgba(0,0,0,${(1 - s[5]) * 0.9})`; ctx.fill(); }
    }
  }

  function drawTile(source, w, h, params) {
    const c = PF.canvas.scratchCanvas(tileCache, w, h);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    const U = Math.min(w, h);
    const wm = Math.round(U * params.wall / 100);
    ctx.save();
    if (wm > 0) ctx.drawImage(wallTexture(w, h, params.wallColor), 0, 0);
    const spec = FRAMES[params.frame];
    const ft = spec ? Math.max(3, Math.round(U * params.frameWidth / 100)) : 0;
    const fx = wm, fy = wm, fw = w - wm * 2, fh = h - wm * 2;
    // Picture area inside frame + liner/mat.
    let px = fx + ft, py = fy + ft, pw = fw - ft * 2, ph = fh - ft * 2;
    if (spec && wm > 0) {
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = ft * 1.2;
      ctx.shadowOffsetY = ft * 0.4;
      ctx.fillStyle = '#000';
      ctx.fillRect(fx, fy, fw, fh);
      ctx.shadowColor = 'transparent';
    }
    if (spec) {
      bevelBand(ctx, fx, fy, fw, fh, ft, spec.stops);
      if (spec.beads) {
        // A row of small beads along the middle of the gilded band.
        ctx.fillStyle = spec.beads;
        const r = Math.max(1, ft * 0.09), step = r * 3.2, m = ft * 0.5;
        ctx.beginPath();
        for (let x = fx + m; x < fx + fw - m; x += step) { ctx.moveTo(x + r, fy + m); ctx.arc(x, fy + m, r, 0, 6.283); ctx.moveTo(x + r, fy + fh - m); ctx.arc(x, fy + fh - m, r, 0, 6.283); }
        for (let y = fy + m; y < fy + fh - m; y += step) { ctx.moveTo(fx + m + r, y); ctx.arc(fx + m, y, r, 0, 6.283); ctx.moveTo(fx + fw - m + r, y); ctx.arc(fx + fw - m, y, r, 0, 6.283); }
        ctx.globalAlpha = 0.8;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      if (spec.mat) {
        const mt = Math.round(ft * spec.mat);
        ctx.fillStyle = spec.matColor;
        ctx.fillRect(px, py, pw, ph);
        // Bevelled mat cut: a thin bright edge around the opening.
        px += mt; py += mt; pw -= mt * 2; ph -= mt * 2;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(px - 2, py - 2, pw + 4, ph + 4);
      } else if (spec.liner) {
        const lt = Math.max(2, Math.round(ft * 0.28));
        ctx.fillStyle = spec.liner;
        ctx.fillRect(px, py, pw, ph);
        px += lt; py += lt; pw -= lt * 2; ph -= lt * 2;
      }
    }
    // The photo, cover-cropped into the opening.
    pw = Math.max(4, pw); ph = Math.max(4, ph);
    const sw = source.width, sh = source.height;
    const k = Math.max(pw / sw, ph / sh);
    ctx.drawImage(source, (sw - pw / k) / 2, (sh - ph / k) / 2, pw / k, ph / k, px, py, pw, ph);
    if (spec) {
      // Inner shadow from the frame onto the picture.
      const g = ctx.createLinearGradient(0, py, 0, py + ft * 0.6);
      g.addColorStop(0, 'rgba(0,0,0,0.35)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(px, py, pw, ft * 0.6);
    }
    // Small museum label on the wall, bottom right.
    if (wm > U * 0.04) {
      const lw = Math.round(wm * 2.4), lh = Math.round(wm * 0.5);
      const lx = fx + fw - lw, ly = fy + fh + (wm - lh) / 2;
      ctx.fillStyle = '#f7f5f0';
      ctx.fillRect(lx, ly, lw, lh);
      ctx.fillStyle = 'rgba(30,30,30,0.85)';
      ctx.font = `600 ${Math.max(5, Math.round(lh * 0.32))}px Georgia, 'Times New Roman', serif`;
      ctx.textBaseline = 'top';
      ctx.fillText(params.title || '', lx + lh * 0.18, ly + lh * 0.14);
      ctx.font = `italic ${Math.max(4, Math.round(lh * 0.24))}px Georgia, 'Times New Roman', serif`;
      ctx.fillText('mixed media, infinite', lx + lh * 0.18, ly + lh * 0.56);
    }
    ctx.restore();
    return ctx.getImageData(0, 0, w, h).data;
  }

  // --- Mapping -------------------------------------------------------------------------
  function geometry(w, h, params) {
    const s = params.scale / 100;
    const rot = (params.rotation * Math.PI) / 180;
    const px = (params.centerX / 100) * w, py = (params.centerY / 100) * h;
    const n = params.twist === 'spiral' ? 1 : params.twist === 'double spiral' ? 2 : params.twist === 'reverse spiral' ? -1 : 0;
    return { s, rot, px, py, n, U: Math.min(w, h) };
  }

  // Gauge: 1 on the tile edge, s on the inner copy's edge (relative to p).
  function gauge(dx, dy, g) {
    const a = dx > 0 ? dx * g.irx : -dx * g.ilx;
    const b = dy > 0 ? dy * g.iby : -dy * g.ity;
    return a > b ? a : b;
  }

  /** Steps (dx,dy) into the ring; writes tile index + level into out arrays at i. */
  function wrapInto(dx, dy, g, w, h, idx, lvl, i, extraLevel) {
    const s = g.s, cr = g.cosR, sr = g.sinR;
    let level = 0;
    for (let it = 0; it < 48; it++) {
      if (gauge(dx, dy, g) >= 1) {
        // Outside the tile: this is part of a bigger level -> step out.
        const nx = (dx * cr - dy * sr) * s, ny = (dx * sr + dy * cr) * s;
        dx = nx; dy = ny; level--;
        continue;
      }
      // Inside the inner copy? -> step in.
      const qx = (dx * cr + dy * sr) / s, qy = (-dx * sr + dy * cr) / s;
      if (gauge(qx, qy, g) < 1) { dx = qx; dy = qy; level++; continue; }
      break;
    }
    let x = (g.px + dx) | 0, y = (g.py + dy) | 0;
    x = x < 0 ? 0 : x >= w ? w - 1 : x;
    y = y < 0 ? 0 : y >= h ? h - 1 : y;
    idx[i] = (y * w + x) * 4;
    lvl[i] = Math.max(0, Math.min(255, (extraLevel != null ? extraLevel : level) * 16 + 16));
  }

  function buildMap(w, h, params) {
    const key = [w, h, params.scale, params.rotation, params.centerX, params.centerY, params.twist, params.zoom].join('|');
    if (mapCache.key === key) return mapCache;
    const g = geometry(w, h, params);
    g.irx = 1 / Math.max(1, w - g.px); g.ilx = 1 / Math.max(1, g.px);
    g.iby = 1 / Math.max(1, h - g.py); g.ity = 1 / Math.max(1, g.py);
    g.cosR = Math.cos(g.rot); g.sinR = Math.sin(g.rot);
    const N = w * h;
    const zx = new Float32Array(N), zy = new Float32Array(N), depth = new Float32Array(N);
    // c = 1 + n*(ln s + i*rot)/(2*pi*i)  =  (1 + n*rot/2pi)  -  i * n*ln(s)/2pi
    const cRe = 1 + (g.n * g.rot) / (2 * Math.PI), cIm = -(g.n * Math.log(g.s)) / (2 * Math.PI);
    const lnS = Math.log(g.s);
    const zoom = params.zoom / 100;
    const Rmax = Math.hypot(Math.max(g.px, w - g.px), Math.max(g.py, h - g.py));
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        let dx = x + 0.5 - g.px, dy = y + 0.5 - g.py;
        const r = Math.hypot(dx, dy) || 0.5;
        // Continuous depth (in levels) from the output radius, for shading.
        depth[i] = Math.log(r / Rmax) / lnS;
        if (g.n !== 0) {
          const lr = Math.log(r / g.U), th = Math.atan2(dy, dx);
          const re = cRe * lr - cIm * th, im = cIm * lr + cRe * th;
          const m = Math.exp(re) * g.U;
          dx = m * Math.cos(im); dy = m * Math.sin(im);
        }
        // View zoom: >100 pulls the camera back so more levels are in view.
        zx[i] = dx * zoom; zy[i] = dy * zoom;
      }
    }
    mapCache = { key, g, zx, zy, depth, idx: new Int32Array(N), lvl: new Uint8Array(N), phase: null };
    return mapCache;
  }

  function apply(ctx, source, w, h, params, timeMs) {
    const tile = drawTile(source, w, h, params);
    const M = buildMap(w, h, params);
    const g = M.g;
    const N = w * h;
    const phase = params.spin ? ((timeMs / 1000) * params.speed / 100) % 1 : 0;
    if (M.phase !== phase) {
      // Zoom along the tunnel: scale + turn by a fraction of one level.
      const f = Math.pow(g.s, phase), a = g.rot * phase;
      const ca = Math.cos(a) * f, sa = Math.sin(a) * f;
      const twisted = g.n !== 0;
      for (let i = 0; i < N; i++) {
        const dx = M.zx[i], dy = M.zy[i];
        const ex = twisted ? Math.max(0, M.depth[i] - phase) : null;
        wrapInto(dx * ca - dy * sa, dx * sa + dy * ca, g, w, h, M.idx, M.lvl, i, ex);
      }
      M.phase = phase;
    }

    // Shading per level: darken + pull toward the tint (mirrors lose light).
    const shade = params.depthShade / 100;
    const tint = PF.fx.hexToRgb(params.tint);
    const lutR = new Float32Array(256), lutG = new Float32Array(256), lutB = new Float32Array(256);
    for (let l = 0; l < 256; l++) {
      const lev = Math.max(0, (l - 16) / 16);
      const k = Math.pow(1 - shade * 0.28, lev);
      const tAmt = 1 - Math.pow(1 - shade * 0.35, lev);
      lutR[l] = k * (1 - tAmt + tAmt * tint[0] / 255);
      lutG[l] = k * (1 - tAmt + tAmt * tint[1] / 255);
      lutB[l] = k * (1 - tAmt + tAmt * tint[2] / 255);
    }
    const out = ctx.createImageData(w, h);
    const d = out.data;
    const idx = M.idx, lvl = M.lvl;
    for (let i = 0, o = 0; i < N; i++, o += 4) {
      const s = idx[i], l = lvl[i];
      d[o] = tile[s] * lutR[l];
      d[o + 1] = tile[s + 1] * lutG[l];
      d[o + 2] = tile[s + 2] * lutB[l];
      d[o + 3] = 255;
    }
    ctx.clearRect(0, 0, w, h);
    ctx.putImageData(out, 0, 0);
  }

  PF.Effects.register({
    id: 'droste',
    name: 'Droste',
    tagline: 'An endless framed picture-in-picture, wound into an impossible gallery spiral.',
    accepts: ['image', 'video'],
    // Tells the engine to keep redrawing still images while this is on.
    animated: (p) => p.spin,
    params: [
      { key: 'twist', label: 'Twist', type: 'select', options: ['spiral', 'straight', 'double spiral', 'reverse spiral'], default: 'spiral' },
      { key: 'scale', label: 'Shrink per level', type: 'range', min: 20, max: 80, step: 1, default: 32 },
      { key: 'rotation', label: 'Turn per level', type: 'range', min: -45, max: 45, step: 1, default: 0 },
      { key: 'zoom', label: 'View zoom out', type: 'range', min: 60, max: 250, step: 1, default: 135 },
      { key: 'centerX', label: 'Tunnel center (across)', type: 'range', min: 15, max: 85, step: 1, default: 64 },
      { key: 'centerY', label: 'Tunnel center (down)', type: 'range', min: 15, max: 88, step: 1, default: 78 },
      { key: 'frame', label: 'Frame', type: 'select', options: ['gilded', 'gallery black', 'mirror', 'none'], default: 'gilded' },
      { key: 'frameWidth', label: 'Frame width', type: 'range', min: 1, max: 12, step: 0.5, default: 5 },
      { key: 'wall', label: 'Wall around frame', type: 'range', min: 0, max: 15, step: 0.5, default: 6 },
      { key: 'wallColor', label: 'Wall color', type: 'color', default: '#5e2b2b' },
      { key: 'title', label: 'Wall label', type: 'text', default: 'Untitled (again)' },
      { key: 'depthShade', label: 'Darken with depth', type: 'range', min: 0, max: 100, step: 1, default: 30 },
      { key: 'tint', label: 'Depth tint', type: 'color', default: '#ffd9a0' },
      { key: 'spin', label: 'Animate zoom', type: 'toggle', default: false },
      { key: 'speed', label: 'Zoom speed', type: 'range', min: 5, max: 100, step: 1, default: 25 },
    ],
    presets: {
      'spiral gallery': { twist: 'spiral', scale: 32, rotation: 0, zoom: 135, centerX: 64, centerY: 78, frame: 'gilded', frameWidth: 5, wall: 6, wallColor: '#5e2b2b', title: 'Untitled (again)', depthShade: 30, tint: '#ffd9a0', spin: false, speed: 25 },
      'frame tunnel':   { twist: 'straight', scale: 55, rotation: 0, zoom: 100, centerX: 50, centerY: 88, frame: 'gallery black', frameWidth: 2, wall: 4, wallColor: '#e9e6df', title: 'Study in depth', depthShade: 15, tint: '#fffaf0', spin: false, speed: 25 },
      'mirror hall':    { twist: 'straight', scale: 64, rotation: 4, zoom: 100, centerX: 52, centerY: 88, frame: 'mirror', frameWidth: 2.5, wall: 0, wallColor: '#1c2024', title: '', depthShade: 60, tint: '#7fd1b9', spin: false, speed: 25 },
      vortex:           { twist: 'double spiral', scale: 45, rotation: 18, zoom: 120, centerX: 58, centerY: 74, frame: 'gilded', frameWidth: 4, wall: 3, wallColor: '#1d1633', title: 'Vortex', depthShade: 40, tint: '#c3a6ff', spin: true, speed: 30 },
    },
    apply,
  });
})();
