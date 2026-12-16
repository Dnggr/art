/**
 * effects/blur-studio.js
 * Toy Camera: the look of a cheap plastic film camera. A single plastic
 * lens is only sharp in the middle, so corners go soft and dark; the film
 * comes back with lifted, shifted colors (or wildly cross-processed ones),
 * grain, and warm light leaks where the body lets light in. The print can
 * sit on a square print with a filed black film border, an instant-film
 * card, or a plain black rebate.
 *
 * The old blur modes (linear, radial zoom, spin, wave) stay available as
 * the "Blur" choice; the film treatment goes on top of whichever is used.
 *
 * PROBLEM: canvas has no "sharp middle, blurry edges" blur.
 * SOLUTION: blur a copy cheaply (draw it tiny, then back up with
 * smoothing -- a GPU-friendly blur that works in every browser), punch a
 * clear hole in its middle with a radial gradient ('destination-in'), and
 * lay it over the sharp picture. The fall-off follows the gradient, so
 * sharpness fades into blur smoothly.
 *
 * PROBLEM (radial / spin): no built-in motion blur either.
 * SOLUTION: the accumulation trick -- draw the same image several times at
 * slightly different scales or angles, each folded in as a running
 * average, so the copies blend into a streak.
 *
 * Color, vignette and grain share ONE pixel pass over the picture area,
 * using per-channel curves (lookup tables) built once per color choice.
 */
(function () {
  const baseCache = {};
  const workCache = {};
  const smallCache = {};
  const midCache = {};
  const blurCache = {};
  const lutCache = {};
  const halfCache = {};

  // --- Classic blur modes (draw into a work canvas) -----------------------------------
  function linearBlur(ctx, source, w, h, amount) {
    ctx.clearRect(0, 0, w, h);
    ctx.filter = `blur(${(amount / 100) * 30 * PF.fx.frameScale(w, h)}px)`;
    ctx.drawImage(source, 0, 0, w, h);
    ctx.filter = 'none';
  }

  function radialBlur(ctx, source, w, h, amount) {
    const steps = 12;
    const maxScale = 1 + (amount / 100) * 0.5; // spreads up to 1.5x at full intensity
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0, w, h);
    for (let i = 0; i < steps; i++) {
      ctx.globalAlpha = 1 / (i + 2);
      const t = i / (steps - 1);
      const s = 1 + (maxScale - 1) * t;
      ctx.save();
      ctx.translate(w / 2, h / 2);
      ctx.scale(s, s);
      ctx.translate(-w / 2, -h / 2);
      ctx.drawImage(source, 0, 0, w, h);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  function spinBlur(ctx, source, w, h, amount) {
    const steps = Math.round(10 + amount * 0.3); // more copies as the arc widens, so no banding
    const maxAngle = (amount / 100) * 0.35; // radians either side
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0, w, h);
    for (let i = 0; i < steps; i++) {
      ctx.globalAlpha = 1 / (i + 2);
      const a = -maxAngle + (2 * maxAngle * i) / (steps - 1);
      ctx.save();
      ctx.translate(w / 2, h / 2);
      ctx.rotate(a);
      ctx.translate(-w / 2, -h / 2);
      ctx.drawImage(source, 0, 0, w, h);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  function waveBlur(ctx, source, w, h, amount, freq, phase) {
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0, w, h);
    const amplitude = (amount / 100) * (w * 0.06);
    // Rows are batched into slices so the draw-call count stays bounded.
    const sliceH = Math.max(1, Math.round(h / 240));
    for (let y = 0; y < h; y += sliceH) {
      const dx = Math.sin((y / h) * freq + phase) * amplitude;
      ctx.drawImage(source, 0, y, w, sliceH, dx, y, w, sliceH);
    }
  }

  /** Plastic lens: sharp middle, soft smeared corners. */
  function toyLens(ctx, source, w, h, amount) {
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0, w, h);
    if (amount <= 0) return;
    const f = 5 + (amount / 100) * 14;
    const sw = Math.max(4, Math.round(w / f)), sh = Math.max(4, Math.round(h / f));
    const small = PF.canvas.scratchCanvas(smallCache, sw, sh);
    const sx = small.getContext('2d');
    sx.imageSmoothingEnabled = true; sx.imageSmoothingQuality = 'high';
    sx.drawImage(source, 0, 0, sw, sh);
    // Up in two steps so the blur is smooth rather than blocky.
    const mw = Math.max(4, Math.round(w / 3)), mh = Math.max(4, Math.round(h / 3));
    const mid = PF.canvas.scratchCanvas(midCache, mw, mh);
    const mx = mid.getContext('2d');
    mx.imageSmoothingEnabled = true; mx.imageSmoothingQuality = 'high';
    mx.clearRect(0, 0, mw, mh);
    mx.drawImage(small, 0, 0, mw, mh);
    const b = PF.canvas.scratchCanvas(blurCache, w, h);
    const bx = b.getContext('2d');
    bx.globalCompositeOperation = 'source-over';
    bx.clearRect(0, 0, w, h);
    bx.imageSmoothingEnabled = true; bx.imageSmoothingQuality = 'high';
    // A slight zoom on the blurred copy smears the corners outward, like
    // a cheap lens's field curvature.
    const z = 1 + amount / 100 * 0.04;
    bx.drawImage(mid, -(w * (z - 1)) / 2, -(h * (z - 1)) / 2, w * z, h * z);
    bx.globalCompositeOperation = 'destination-in';
    const r = Math.hypot(w, h) / 2;
    const g = bx.createRadialGradient(w / 2, h / 2, r * 0.22, w / 2, h / 2, r * 0.95);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.45, `rgba(0,0,0,${0.55 * Math.min(1, amount / 60)})`);
    g.addColorStop(1, 'rgba(0,0,0,1)');
    bx.fillStyle = g;
    bx.fillRect(0, 0, w, h);
    bx.globalCompositeOperation = 'source-over';
    ctx.drawImage(b, 0, 0);
  }

  /** Lays the sharp picture back over the middle, fading out toward the edges (zoom burst). */
  function sharpCenter(ctx, source, w, h) {
    const b = PF.canvas.scratchCanvas(blurCache, w, h);
    const bx = b.getContext('2d');
    bx.globalCompositeOperation = 'source-over';
    bx.clearRect(0, 0, w, h);
    bx.drawImage(source, 0, 0, w, h);
    bx.globalCompositeOperation = 'destination-in';
    const r = Math.min(w, h) / 2;
    const g = bx.createRadialGradient(w / 2, h * 0.4, r * 0.12, w / 2, h * 0.4, r * 0.7);
    g.addColorStop(0, 'rgba(0,0,0,1)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    bx.fillStyle = g;
    bx.fillRect(0, 0, w, h);
    bx.globalCompositeOperation = 'source-over';
    ctx.drawImage(b, 0, 0);
  }

  // --- Film color --------------------------------------------------------------------------
  function curve(v, contrast, lift, gain) {
    // Smooth S-curve around the middle, then lift/gain.
    let t = v / 255;
    t = t < 0.5 ? 0.5 * Math.pow(2 * t, contrast) : 1 - 0.5 * Math.pow(2 * (1 - t), contrast);
    return Math.max(0, Math.min(255, lift + t * gain));
  }

  /** Per-channel lookup tables + saturation for each film look. */
  function filmLUT(kind) {
    if (lutCache[kind]) return lutCache[kind];
    const R = new Uint8Array(256), G = new Uint8Array(256), B = new Uint8Array(256);
    let sat = 1;
    for (let i = 0; i < 256; i++) {
      if (kind === 'cross process') {
        // Slide film in negative chemicals: hard contrast, yellow-green
        // highlights, blue-cyan shadows.
        R[i] = curve(i, 1.6, 0, 255);
        G[i] = curve(i, 1.4, 16, 239);
        B[i] = curve(i, 0.75, 64, 120);
        sat = 1.3;
      } else if (kind === 'faded') {
        // Old print left in the sun: lifted magenta blacks, soft whites.
        R[i] = curve(i, 0.95, 38, 205);
        G[i] = curve(i, 0.95, 28, 200);
        B[i] = curve(i, 0.9, 42, 175);
        sat = 0.78;
      } else if (kind === 'natural') {
        R[i] = curve(i, 1.1, 0, 255); G[i] = curve(i, 1.1, 0, 255); B[i] = curve(i, 1.1, 0, 255);
      } else {
        // Toy film: warm, punchy, slightly lifted blacks, a cyan tinge in shadows.
        R[i] = curve(i, 1.3, 14, 240);
        G[i] = curve(i, 1.25, 12, 232);
        B[i] = curve(i, 1.15, 24, 195);
        sat = 1.22;
      }
    }
    return (lutCache[kind] = { R, G, B, sat });
  }

  /*
   * PROBLEM: blur + vignette alone reads as "a dim, soft photo", not as a
   * plastic lens. What gives a toy camera away is the glass (well, plastic):
   * colors split apart toward the corners, and bright things glow.
   * SOLUTION: in the same pixel pass,
   *   - fringe: red is read from a little further out from the center and
   *     blue from a little further in (lateral chromatic aberration), the
   *     shift growing with the square of the distance from the middle;
   *   - halation: a tiny, heavily blurred copy of the frame (glow[]) is
   *     sampled bilinearly, and whatever is brighter than ~60% in it bleeds
   *     back in as a warm orange-red haze, like light scattering in the film.
   */
  function filmPass(img, w, h, p, seed, glow, gw, gh) {
    const d = img.data;
    const srcD = d.slice();
    const lut = filmLUT(p.colors);
    const sat = lut.sat;
    const vig = p.vignette / 100, grain = p.grain / 100 * 58;
    const fringe = (p.fringe == null ? 45 : p.fringe) / 100 * 0.032;
    const halo = (p.glow == null ? 40 : p.glow) / 100;
    const cx = w / 2, cy = h / 2, inv = 1 / (cx * cx + cy * cy);
    const gsx = (gw - 1) / Math.max(1, w - 1), gsy = (gh - 1) / Math.max(1, h - 1);
    for (let y = 0; y < h; y++) {
      const dy = y - cy, dy2 = dy * dy;
      const gy = y * gsy, gy0 = gy | 0, gty = gy - gy0, gy1 = gy0 + 1 < gh ? gy0 + 1 : gy0;
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        const dx = x - cx;
        const t2 = (dx * dx + dy2) * inv;
        let r0 = srcD[o], g0 = srcD[o + 1], b0 = srcD[o + 2];
        if (fringe > 0) {
          const f = fringe * t2;
          let rx = Math.round(cx + dx * (1 + f)), ry = Math.round(cy + dy * (1 + f));
          let bx = Math.round(cx + dx * (1 - f)), by = Math.round(cy + dy * (1 - f));
          rx = rx < 0 ? 0 : rx >= w ? w - 1 : rx; ry = ry < 0 ? 0 : ry >= h ? h - 1 : ry;
          bx = bx < 0 ? 0 : bx >= w ? w - 1 : bx; by = by < 0 ? 0 : by >= h ? h - 1 : by;
          r0 = srcD[(ry * w + rx) * 4];
          b0 = srcD[(by * w + bx) * 4 + 2];
        }
        let r = lut.R[r0], g = lut.G[g0], b = lut.B[b0];
        const l = r * 0.299 + g * 0.587 + b * 0.114;
        r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat;
        if (halo > 0 && glow) {
          const gx = x * gsx, gx0 = gx | 0, gtx = gx - gx0, gx1 = gx0 + 1 < gw ? gx0 + 1 : gx0;
          const a = glow[gy0 * gw + gx0], bb = glow[gy0 * gw + gx1];
          const c = glow[gy1 * gw + gx0], dd = glow[gy1 * gw + gx1];
          const top = a + (bb - a) * gtx, bot = c + (dd - c) * gtx;
          const gl = top + (bot - top) * gty;
          if (gl > 128) {
            const k = Math.min(1, (gl - 128) / 127 * halo * 1.4);
            r += (255 - r) * k * 0.85; g += (200 - g) * k * 0.45; b += (150 - b) * k * 0.2;
          }
        }
        // Heavy toy vignette: dark corners, clear middle.
        let k = 1 - vig * Math.min(0.92, t2 * (0.35 + 0.65 * t2) * 1.5);
        // Grain: stronger in the shadows and mids than in highlights.
        if (grain > 0) {
          const n = (PF.fx.hash(x, y, seed) - 0.5) * grain * (1.1 - l / 400);
          r += n; g += n; b += n;
        }
        d[o] = r * k; d[o + 1] = g * k; d[o + 2] = b * k;
      }
    }
  }

  // A tiny, very blurred luminance copy of the frame for the halation glow.
  const glowCache = {};
  function glowMap(work, iw, ih) {
    const gw = Math.max(2, Math.round(iw / 14)), gh = Math.max(2, Math.round(ih / 14));
    const c = PF.canvas.scratchCanvas(glowCache, gw, gh);
    const x = c.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.clearRect(0, 0, gw, gh);
    x.drawImage(work, 0, 0, gw, gh);
    const d = x.getImageData(0, 0, gw, gh).data;
    const L = new Float32Array(gw * gh);
    for (let i = 0; i < gw * gh; i++) L[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
    // Two box passes widen the glow beyond one tiny pixel.
    const T = new Float32Array(L.length);
    for (let pass = 0; pass < 2; pass++) {
      for (let y = 0; y < gh; y++) for (let xx = 0; xx < gw; xx++) {
        const l = xx > 0 ? xx - 1 : xx, r = xx < gw - 1 ? xx + 1 : xx;
        T[y * gw + xx] = (L[y * gw + l] + L[y * gw + xx] * 2 + L[y * gw + r]) / 4;
      }
      for (let y = 0; y < gh; y++) for (let xx = 0; xx < gw; xx++) {
        const u = y > 0 ? y - 1 : y, dn = y < gh - 1 ? y + 1 : y;
        L[y * gw + xx] = (T[u * gw + xx] + T[y * gw + xx] * 2 + T[dn * gw + xx]) / 4;
      }
    }
    return { glow: L, gw, gh };
  }

  // --- Light leak ---------------------------------------------------------------------------
  const streakCache = {};
  function streakSprite() {
    const W = 64, H = 24;
    const c = PF.canvas.scratchCanvas(streakCache, W, H);
    if (streakCache.done) return c;
    streakCache.done = true;
    const x = c.getContext('2d'); const img = x.createImageData(W, H);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const u = i / (W - 1), v = (j / (H - 1)) * 2 - 1;
      const across = Math.exp(-v * v * 3.2), along = Math.pow(1 - u, 1.6);
      const o = (j * W + i) * 4;
      img.data[o] = 255; img.data[o + 1] = 150 - u * 90; img.data[o + 2] = 50 + u * 10;
      img.data[o + 3] = 255 * across * along * 0.85;
    }
    x.putImageData(img, 0, 0);
    return c;
  }

  function lightLeak(ctx, x, y, w, h, amount, pos, t) {
    if (amount <= 0) return;
    const a = amount / 100 * (t ? 0.85 + 0.15 * Math.sin(t * 1.7) : 1);
    const edge = pos % 4; // 0 left, 1 right, 2 top, 3 bottom
    const along = 0.2 + PF.fx.hash(pos, 1, 77) * 0.6;
    let ex, ey;
    if (edge === 0) { ex = x; ey = y + h * along; }
    else if (edge === 1) { ex = x + w; ey = y + h * along; }
    else if (edge === 2) { ex = x + w * along; ey = y; }
    else { ex = x + w * along; ey = y + h; }
    const R = Math.max(w, h) * (0.45 + 0.35 * a);
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.globalCompositeOperation = 'screen';
    let g = ctx.createRadialGradient(ex, ey, 0, ex, ey, R);
    g.addColorStop(0, `rgba(255,236,180,${0.95 * a})`);
    g.addColorStop(0.18, `rgba(255,120,30,${0.85 * a})`);
    g.addColorStop(0.5, `rgba(230,40,30,${0.45 * a})`);
    g.addColorStop(1, 'rgba(120,0,40,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    // A streak running in from the same edge: a small soft-edged sprite
    // stretched over the picture (smoothing keeps its sides soft).
    const vertical = edge >= 2;
    const sw = (vertical ? w : h) * (0.12 + 0.12 * PF.fx.hash(pos, 2, 77));
    const so = (vertical ? ex : ey) + (PF.fx.hash(pos, 3, 77) - 0.5) * sw * 2;
    const len = (vertical ? h : w) * 0.95;
    ctx.save();
    ctx.globalAlpha = Math.min(1, a * 1.1);
    ctx.translate(ex, ey);
    ctx.rotate([0, Math.PI, Math.PI / 2, -Math.PI / 2][edge]);
    // In this frame the streak runs along +x from the edge; "so" is the
    // offset across it relative to the leak center.
    const across = (vertical ? so - ex : so - ey) * (edge === 1 || edge === 2 ? -1 : 1);
    ctx.drawImage(streakSprite(), 0, across - sw / 2, len, sw);
    ctx.restore();
    // A warm cast over everything.
    ctx.globalCompositeOperation = 'soft-light';
    ctx.fillStyle = `rgba(255,140,60,${0.35 * a})`;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
  }

  // --- Print / border layouts ---------------------------------------------------------------
  function layout(w, h, border) {
    const m = Math.min(w, h);
    if (border === 'instant') {
      const s = Math.round(m * 0.065);
      return { x: s, y: s, w: w - s * 2, h: Math.max(10, h - s - Math.round(s * 3.6)) };
    }
    if (border === 'film rebate') {
      const s = Math.round(m * 0.045);
      return { x: s, y: s, w: w - s * 2, h: h - s * 2 };
    }
    if (border === 'square print') {
      const side = Math.round(m * 0.8);
      return { x: Math.round((w - side) / 2), y: Math.round((h - side) * 0.42), w: side, h: side };
    }
    return { x: 0, y: 0, w, h };
  }

  /** Filed-out negative carrier edge: black border with a rough inner edge. */
  function roughRebate(ctx, r, thick, seed) {
    ctx.save();
    ctx.fillStyle = '#0c0b0a';
    const n = 70;
    // Four sides drawn as bumpy strips overlapping the picture edge.
    for (let side = 0; side < 4; side++) {
      const horiz = side < 2;
      const len = horiz ? r.w + thick * 2 : r.h;
      ctx.beginPath();
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const bump = (PF.fx.hash(i, side, seed) * 0.5 + PF.fx.hash(i >> 2, side + 5, seed) * 0.5) * thick * 0.28;
        const a = (horiz ? r.x - thick : r.y) + t * len;
        let px, py;
        if (side === 0) { px = a; py = r.y + bump; }
        else if (side === 1) { px = a; py = r.y + r.h - bump; }
        else if (side === 2) { px = r.x + bump; py = a; }
        else { px = r.x + r.w - bump; py = a; }
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      if (side === 0) { ctx.lineTo(r.x + r.w + thick, r.y - thick); ctx.lineTo(r.x - thick, r.y - thick); }
      else if (side === 1) { ctx.lineTo(r.x + r.w + thick, r.y + r.h + thick); ctx.lineTo(r.x - thick, r.y + r.h + thick); }
      else if (side === 2) { ctx.lineTo(r.x - thick, r.y + r.h); ctx.lineTo(r.x - thick, r.y); }
      else { ctx.lineTo(r.x + r.w + thick, r.y + r.h); ctx.lineTo(r.x + r.w + thick, r.y); }
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function drawPaper(ctx, w, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(120,100,70,0.12)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  function apply(ctx, source, w, h, params, timeMs, info) {
    const still = !info || info.isStatic;
    const t = still ? 0 : timeMs / 1000;
    const seed = still ? 13 : Math.floor(timeMs / 42);
    const r = layout(w, h, params.border);
    const iw = Math.max(4, Math.round(r.w)), ih = Math.max(4, Math.round(r.h));

    // Cover-crop the picture into the print area.
    const sw = source.videoWidth || source.width, sh = source.videoHeight || source.height;
    const base = PF.canvas.scratchCanvas(baseCache, iw, ih);
    const bctx = base.getContext('2d');
    const k = Math.max(iw / sw, ih / sh);
    const cw = iw / k, ch = ih / k;
    bctx.imageSmoothingEnabled = true; bctx.imageSmoothingQuality = 'high';
    bctx.drawImage(source, (sw - cw) / 2, (sh - ch) * 0.4, cw, ch, 0, 0, iw, ih);

    // Lens / blur into a work canvas.
    const work = PF.canvas.scratchCanvas(workCache, iw, ih);
    const wctx = work.getContext('2d');
    if (params.mode === 'spin' || params.mode === 'radial') {
      // Streak blurs are soft anyway: build them at half size (a quarter
      // of the pixels per copy), then scale up into the work canvas.
      const hw = Math.max(4, iw >> 1), hh = Math.max(4, ih >> 1);
      const half = PF.canvas.scratchCanvas(halfCache, hw, hh);
      const hctx = half.getContext('2d');
      hctx.imageSmoothingEnabled = true;
      if (params.mode === 'spin') spinBlur(hctx, base, hw, hh, params.amount);
      else radialBlur(hctx, base, hw, hh, params.amount);
      wctx.clearRect(0, 0, iw, ih);
      wctx.imageSmoothingEnabled = true; wctx.imageSmoothingQuality = 'high';
      wctx.drawImage(half, 0, 0, iw, ih);
      if (params.mode === 'radial') sharpCenter(wctx, base, iw, ih);
    }
    else if (params.mode === 'wave') waveBlur(wctx, base, iw, ih, params.amount, params.waveFreq, params.animate ? t * 1.5 : 0);
    else if (params.mode === 'linear') linearBlur(wctx, base, iw, ih, params.amount);
    else toyLens(wctx, base, iw, ih, params.amount);

    // Print surface.
    ctx.clearRect(0, 0, w, h);
    if (params.border === 'instant') drawPaper(ctx, w, h, '#f5f2ea');
    else if (params.border === 'square print') drawPaper(ctx, w, h, '#f2efe7');
    else { ctx.fillStyle = '#0c0b0a'; ctx.fillRect(0, 0, w, h); }

    ctx.drawImage(work, r.x, r.y);
    const img = ctx.getImageData(r.x, r.y, iw, ih);
    const G = glowMap(work, iw, ih);
    filmPass(img, iw, ih, params, seed, G.glow, G.gw, G.gh);
    ctx.putImageData(img, r.x, r.y);
    lightLeak(ctx, r.x, r.y, iw, ih, params.leak, params.leakPos, t);

    // Borders on top.
    const fs = PF.fx.frameScale(w, h);
    if (params.border === 'square print' || params.border === 'film rebate') {
      const thick = params.border === 'square print' ? Math.round(iw * 0.045) : r.x;
      roughRebate(ctx, r, thick, params.leakPos + 3);
      if (params.border === 'square print') {
        // A thin warm edge print number on the rebate, as on roll film.
        ctx.save();
        ctx.fillStyle = 'rgba(240,160,70,0.8)';
        ctx.font = `700 ${Math.round(thick * 0.42)}px ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace`;
        ctx.textBaseline = 'middle';
        ctx.fillText(String(params.leakPos + 3), r.x + iw * 0.06, r.y + ih + thick * 0.55);
        ctx.restore();
      }
    } else if (params.border === 'instant') {
      // The picture sits slightly recessed in the card.
      ctx.save();
      ctx.strokeStyle = 'rgba(0,0,0,0.22)';
      ctx.lineWidth = Math.max(1, 2 * fs);
      ctx.strokeRect(r.x, r.y, iw, ih);
      ctx.restore();
    }
  }

  PF.Effects.register({
    id: 'blur-studio',
    name: 'Toy Camera',
    tagline: 'A plastic film camera: sharp middle, soft dark corners, odd colors, grain and light leaks.',
    accepts: ['image', 'video'],
    // Keeps redrawing stills only for the animated wave.
    animated: (p) => p.mode === 'wave' && p.animate,
    params: [
      { key: 'mode', label: 'Blur', type: 'select', options: ['toy lens', 'radial', 'spin', 'linear', 'wave'], default: 'toy lens' },
      { key: 'amount', label: 'Blur strength', type: 'range', min: 0, max: 100, step: 1, default: 60 },
      { key: 'colors', label: 'Film colors', type: 'select', options: ['toy film', 'cross process', 'faded', 'natural'], default: 'toy film' },
      { key: 'vignette', label: 'Dark corners', type: 'range', min: 0, max: 100, step: 1, default: 80 },
      { key: 'fringe', label: 'Color fringing', type: 'range', min: 0, max: 100, step: 1, default: 45 },
      { key: 'glow', label: 'Halation glow', type: 'range', min: 0, max: 100, step: 1, default: 40 },
      { key: 'leak', label: 'Light leak', type: 'range', min: 0, max: 100, step: 1, default: 35 },
      { key: 'leakPos', label: 'Leak position', type: 'range', min: 1, max: 24, step: 1, default: 3, showIf: (p) => p.leak > 0 },
      { key: 'grain', label: 'Film grain', type: 'range', min: 0, max: 100, step: 1, default: 35 },
      { key: 'border', label: 'Print', type: 'select', options: ['square print', 'instant', 'film rebate', 'none'], default: 'square print' },
      { key: 'waveFreq', label: 'Wave frequency', type: 'range', min: 1, max: 40, step: 1, default: 10, showIf: (p) => p.mode === 'wave' },
      { key: 'animate', label: 'Animate wave', type: 'toggle', default: false, showIf: (p) => p.mode === 'wave' },
    ],
    presets: {
      'toy camera':    { mode: 'toy lens', amount: 60, colors: 'toy film', vignette: 80, fringe: 50, glow: 45, leak: 35, leakPos: 3, grain: 35, border: 'square print', waveFreq: 10, animate: false },
      'light leak':    { mode: 'toy lens', amount: 45, colors: 'faded', vignette: 55, fringe: 30, glow: 60, leak: 90, leakPos: 6, grain: 30, border: 'instant', waveFreq: 10, animate: false },
      'cross process': { mode: 'toy lens', amount: 50, colors: 'cross process', vignette: 75, fringe: 60, glow: 35, leak: 15, leakPos: 9, grain: 28, border: 'film rebate', waveFreq: 10, animate: false },
      'zoom burst':    { mode: 'radial', amount: 50, colors: 'toy film', vignette: 65, fringe: 70, glow: 30, leak: 0, leakPos: 3, grain: 22, border: 'none', waveFreq: 10, animate: false },
    },
    apply,
  });
})();
