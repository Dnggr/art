/**
 * effects/glass.js
 * Fluted Glass: the picture seen through patterned glass and mounted like a
 * small Swiss design poster -- a flat paper margin, the glass panel, and a
 * quiet sans-serif caption block under it. Four kinds of glass:
 *   - fluted:  vertical reeds; each reed is a little cylinder lens that shows
 *              a narrow, mirrored, magnified strip of what's behind it, with
 *              a bright specular line and a dark groove between reeds.
 *   - frosted: stippled bathroom glass -- small bumps displace the picture,
 *              everything is softened, the bumps catch light.
 *   - blocks:  a wall of glass bricks; every brick is a pillow lens with a
 *              mortar line around it.
 *   - rain:    fogged glass with water drops; each drop is a tiny lens that
 *              shows the sharp scene upside down, and runs wipe clear trails.
 *
 * PROBLEM: doing lens math (or calling a noise function) for every pixel
 * of every video frame is too slow.
 * SOLUTION: fluted glass and glass blocks are SEPARABLE: where a column
 * samples depends only on x, where a row samples only on y. So the lens
 * math runs once per column and once per row into small lookup arrays, and
 * the per-pixel loop is just two array reads. Frosted glass needs a real 2D
 * field, so that map is built once (cached on size + scale + seed) and
 * reused every frame. Rain drops are laid out once per size + seed too.
 *
 * PROBLEM: the panel's color should feel like real glass, not a filter.
 * SOLUTION: a per-channel lookup table blends a soft tint in and lifts the
 * blacks a little (glass never shows a true black), applied in the same
 * pass as the lens lookup so it costs nothing extra.
 */
(function () {
  const cropCache = {};
  const blurSmall = {}, blurBig = {};
  const grainCache = {};
  let frostCache = { key: null };
  let dropCache = { key: null };

  // --- Layout -------------------------------------------------------------------------
  function layout(w, h, params) {
    const fs = Math.max(9, Math.round(Math.min(w, h) * 0.022));
    if (!params.frame) return { x: 0, y: 0, w, h, fs, band: 0 };
    const m = Math.round(Math.min(w, h) * params.margin / 100);
    const band = Math.round(fs * 3.6);
    return { x: m, y: m, w: Math.max(8, w - m * 2), h: Math.max(8, h - m * 2 - band), fs, band, m };
  }

  /** Cover-crops the source into a rw x rh buffer (the glass panel). */
  function readCrop(source, rw, rh) {
    const c = PF.canvas.scratchCanvas(cropCache, rw, rh);
    const cx = c.getContext('2d', { willReadFrequently: true });
    const sw = source.width, sh = source.height;
    const k = Math.max(rw / sw, rh / sh);
    const cw = rw / k, ch = rh / k;
    cx.clearRect(0, 0, rw, rh);
    cx.drawImage(source, (sw - cw) / 2, (sh - ch) / 2, cw, ch, 0, 0, rw, rh);
    return c;
  }

  // Mix sharp and softened copies once per frame: `soft` 0..1.
  function softMix(canvas, rw, rh, soft, factor) {
    const sharp = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, rw, rh).data;
    if (soft <= 0.01) return { buf: sharp, sharp };
    const blur = PF.fx.softRead(blurSmall, blurBig, canvas, rw, rh, factor).data;
    const out = new Uint8ClampedArray(sharp.length);
    const a = soft, b = 1 - soft;
    for (let i = 0; i < out.length; i++) out[i] = sharp[i] * b + blur[i] * a;
    return { buf: out, sharp };
  }

  // Per-channel tint + black lift + slight contrast softening.
  function toneLuts(tint, amount) {
    const t = PF.fx.hexToRgb(tint);
    const luts = [new Uint8Array(1024), new Uint8Array(1024), new Uint8Array(1024)];
    // Index offset 256 so highlight/shade adds in -256..+767 stay in range.
    for (let c = 0; c < 3; c++) {
      const mul = 1 - amount + amount * (t[c] / 255);
      const lift = 22 * amount + 6;
      for (let i = 0; i < 1024; i++) {
        const v = i - 256;
        luts[c][i] = Math.max(0, Math.min(255, lift + v * mul * (1 - lift / 300)));
      }
    }
    return luts;
  }

  // --- Fluted reeds -------------------------------------------------------------------
  function renderFluted(dst, buf, rw, rh, params, scale, luts) {
    const P = Math.max(4, params.fluteWidth * scale);
    const refr = params.refraction / 100, hl = params.highlights / 100;
    const mag = 1 - refr * 2.4;
    const sxG = new Int32Array(rw), sxR = new Int32Array(rw), sxB = new Int32Array(rw);
    const mulX = new Float32Array(rw), addX = new Float32Array(rw);
    const phase = P * 0.37;
    for (let x = 0; x < rw; x++) {
      const t = (x + phase) / P;
      const u = t - Math.floor(t);
      const cx = x - u * P + P / 2;
      const e = u * 2 - 1;
      // Cylinder lens: edges bend harder than the middle.
      const o = (u - 0.5) * P * mag * (1 + 0.5 * e * e);
      const ca = e * refr * 2.5 * scale;
      const clamp = (v) => (v < 0 ? 0 : v > rw - 1 ? rw - 1 : v | 0);
      sxG[x] = clamp(cx + o); sxR[x] = clamp(cx + o + ca); sxB[x] = clamp(cx + o - ca);
      const edge = Math.pow(Math.abs(e), 6);
      mulX[x] = 1 - hl * (0.45 * edge + 0.1 * Math.max(0, e));
      addX[x] = hl * (120 * Math.exp(-(((u - 0.24) / 0.045) ** 2)) + 38 * Math.exp(-(((u - 0.7) / 0.14) ** 2)));
    }
    const LR = luts[0], LG = luts[1], LB = luts[2];
    for (let y = 0; y < rh; y++) {
      const row = y * rw;
      const light = hl * 26 * (1 - y / rh) - 6;
      // A slow wobble per row, like the glass was rolled, not machined.
      const wob = Math.round(Math.sin(y * 0.021) * refr * 1.5 * scale);
      for (let x = 0; x < rw; x++) {
        const di = (row + x) * 4;
        const add = addX[x] + light, mul = mulX[x];
        let gx = sxG[x] + wob; gx = gx < 0 ? 0 : gx >= rw ? rw - 1 : gx;
        const r = buf[(row + Math.min(rw - 1, Math.max(0, sxR[x] + wob))) * 4];
        const g = buf[(row + gx) * 4 + 1];
        const b = buf[(row + Math.min(rw - 1, Math.max(0, sxB[x] + wob))) * 4 + 2];
        dst[di] = LR[(r * mul + add + 256) | 0];
        dst[di + 1] = LG[(g * mul + add + 256) | 0];
        dst[di + 2] = LB[(b * mul + add + 256) | 0];
        dst[di + 3] = 255;
      }
    }
    return Math.round(rw / P) + ' flutes';
  }

  // --- Glass blocks -------------------------------------------------------------------
  // Each brick is a pillow lens: it looks at a patch WIDER than itself
  // (spread > 1), magnified in the middle and squeezed towards the rim
  // (the cubic), so every brick holds its own small, bent view of the scene
  // instead of one flat color. frac[] keeps the position inside the brick
  // for the wavy pressed pattern and the bevel.
  function blockAxis(n, B, grout, refr, hl, idx, mul, add, frac, isRow) {
    const off = isRow ? B * 0.5 : B * 0.25;
    const spread = 1 + refr * 1.2;
    const lin = Math.max(0.15, 1 - refr * 1.05);
    for (let i = 0; i < n; i++) {
      const t = (i + off) / B;
      const cell = Math.floor(t);
      const f = t - cell;
      const c = (cell + 0.5) * B - off;
      const u = f * 2 - 1;
      const bend = lin * u + (1 - lin) * u * u * u;
      let s = Math.round(c + bend * (B / 2) * spread);
      idx[i] = s < 0 ? 0 : s > n - 1 ? n - 1 : s;
      frac[i] = f;
      const gEdge = Math.min(f, 1 - f) * B;
      if (gEdge < grout) { mul[i] = -1; add[i] = 0; continue; }
      // Rounded rim: lit on the top/left, in shadow bottom/right, and the
      // glass gets darker and greener toward the rim where it is thicker.
      const e = (gEdge - grout) / (B * 0.16);
      const bevel = e < 1 ? 1 - e : 0;
      const a = Math.abs(u);
      mul[i] = 1 - hl * 0.35 * a * a * a * a;
      add[i] = hl * (f < 0.5 ? 70 : -60) * bevel * bevel
             + hl * 26 * Math.exp(-(((f - 0.28) / 0.07) ** 2));
    }
  }

  function renderBlocks(dst, buf, rw, rh, params, scale, luts) {
    const B = Math.max(12, params.fluteWidth * 2.2 * scale);
    const grout = Math.max(2, B * 0.06);
    const refr = params.refraction / 100, hl = params.highlights / 100;
    const sx = new Int32Array(rw), mx = new Float32Array(rw), ax = new Float32Array(rw), fx = new Float32Array(rw);
    const sy = new Int32Array(rh), my = new Float32Array(rh), ay = new Float32Array(rh), fy = new Float32Array(rh);
    blockAxis(rw, B, grout, refr, hl, sx, mx, ax, fx, false);
    blockAxis(rh, B, grout, refr, hl, sy, my, ay, fy, true);
    // Pressed wave pattern: rows wobble sideways with the height in the
    // brick, columns wobble with the width -- the classic "wavy" glass block.
    const amp = refr * B * 0.14;
    const wx = new Int32Array(rh), wy = new Int32Array(rw);
    for (let y = 0; y < rh; y++) wx[y] = Math.round(Math.sin(fy[y] * Math.PI * 4) * amp);
    for (let x = 0; x < rw; x++) wy[x] = Math.round(Math.sin(fx[x] * Math.PI * 4) * amp * 0.6);
    const LR = luts[0], LG = luts[1], LB = luts[2];
    const mortar = PF.fx.hexToRgb(params.paper);
    for (let y = 0; y < rh; y++) {
      const drow = y * rw, wxy = wx[y];
      for (let x = 0; x < rw; x++) {
        const di = (drow + x) * 4;
        if (mx[x] < 0 || my[y] < 0) {
          // Mortar: grainy, with a soft shadow line where it meets the glass.
          const n = (PF.fx.hash(x, y, 5) - 0.5) * 22 - 18;
          dst[di] = mortar[0] + n; dst[di + 1] = mortar[1] + n; dst[di + 2] = mortar[2] + n; dst[di + 3] = 255;
          continue;
        }
        let xx = sx[x] + wxy; xx = xx < 0 ? 0 : xx >= rw ? rw - 1 : xx;
        let yy = sy[y] + wy[x]; yy = yy < 0 ? 0 : yy >= rh ? rh - 1 : yy;
        const si = (yy * rw + xx) * 4;
        const mul = mx[x] * my[y], add = ax[x] + ay[y];
        dst[di] = LR[(buf[si] * mul + add + 256) | 0];
        dst[di + 1] = LG[(buf[si + 1] * mul + add + 256) | 0];
        dst[di + 2] = LB[(buf[si + 2] * mul + add + 256) | 0];
        dst[di + 3] = 255;
      }
    }
    return Math.round(rw / B) + ' × ' + Math.round(rh / B) + ' blocks';
  }

  // --- Frosted (stippled) -------------------------------------------------------------
  function ensureFrost(rw, rh, cell, seed) {
    const key = rw + 'x' + rh + '|' + cell + '|' + seed;
    if (frostCache.key === key) return frostCache;
    const n = rw * rh;
    const hgt = new Float32Array(n);
    // Two octaves of smoothed value noise built straight from the hash.
    const octave = (size, amp, s) => {
      for (let y = 0; y < rh; y++) {
        const gy = y / size, y0 = Math.floor(gy), fy = gy - y0, sy = fy * fy * (3 - 2 * fy);
        for (let x = 0; x < rw; x++) {
          const gx = x / size, x0 = Math.floor(gx), fx = gx - x0, sx = fx * fx * (3 - 2 * fx);
          const a = PF.fx.hash(x0, y0, s), b = PF.fx.hash(x0 + 1, y0, s);
          const c = PF.fx.hash(x0, y0 + 1, s), d = PF.fx.hash(x0 + 1, y0 + 1, s);
          hgt[y * rw + x] += amp * ((a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy);
        }
      }
    };
    octave(cell, 1, seed);
    octave(cell * 0.45, 0.45, seed + 17);
    const dx = new Float32Array(n), dy = new Float32Array(n);
    for (let y = 1; y < rh - 1; y++) {
      for (let x = 1; x < rw - 1; x++) {
        const p = y * rw + x;
        dx[p] = hgt[p + 1] - hgt[p - 1];
        dy[p] = hgt[p + rw] - hgt[p - rw];
      }
    }
    frostCache = { key, dx, dy };
    return frostCache;
  }

  function renderFrosted(dst, buf, rw, rh, params, scale, luts) {
    const cell = Math.max(3, Math.round(params.fluteWidth * 0.35 * scale));
    const { dx, dy } = ensureFrost(rw, rh, cell, params.seed);
    const refr = params.refraction / 100, hl = params.highlights / 100;
    const amt = refr * cell * 5;
    const LR = luts[0], LG = luts[1], LB = luts[2];
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        const p = y * rw + x;
        const gx = dx[p], gy = dy[p];
        let sx = (x + gx * amt) | 0, sy = (y + gy * amt) | 0;
        sx = sx < 0 ? 0 : sx >= rw ? rw - 1 : sx;
        sy = sy < 0 ? 0 : sy >= rh ? rh - 1 : sy;
        const si = (sy * rw + sx) * 4, di = p * 4;
        const add = hl * (-(gx + gy) * 260 * cell / 8) + 10 * hl;
        dst[di] = LR[(buf[si] + add + 256) | 0];
        dst[di + 1] = LG[(buf[si + 1] + add + 256) | 0];
        dst[di + 2] = LB[(buf[si + 2] + add + 256) | 0];
        dst[di + 3] = 255;
      }
    }
    return 'obscured ' + Math.round(params.softness) + '%';
  }

  // --- Rain on glass ------------------------------------------------------------------
  function ensureDrops(rw, rh, size, seed) {
    const key = rw + 'x' + rh + '|' + size + '|' + seed;
    if (dropCache.key === key) return dropCache;
    const rnd = PF.fx.rng(seed * 7919 + 3);
    const drops = [], trails = [];
    const area = rw * rh;
    const big = Math.round(area / (size * size * 9));
    for (let i = 0; i < big; i++) {
      const t = rnd();
      const r = size * (0.25 + Math.pow(t, 3) * 1.1);
      drops.push({ x: rnd() * rw, y: rnd() * rh, r, sq: 1 + rnd() * 0.25 });
    }
    // Fine mist of tiny beads.
    const tiny = Math.round(area / (size * size * 0.9));
    for (let i = 0; i < tiny; i++) drops.push({ x: rnd() * rw, y: rnd() * rh, r: size * (0.07 + rnd() * 0.12), sq: 1 });
    // Runs: a drop that slid down, leaving a clear trail above it.
    const runs = Math.max(2, Math.round(rw / (size * 5)));
    for (let i = 0; i < runs; i++) {
      const x = rnd() * rw, y1 = rh * (0.25 + rnd() * 0.75), len = rh * (0.15 + rnd() * 0.5);
      const r = size * (0.7 + rnd() * 0.6);
      trails.push({ x, y0: Math.max(0, y1 - len), y1, wdt: r * 0.7, seed: i });
      drops.push({ x, y: y1, r, sq: 1.25 });
    }
    drops.sort((a, b) => a.r - b.r);
    dropCache = { key, drops, trails };
    return dropCache;
  }

  function renderRain(dst, buf, sharp, rw, rh, params, scale, luts) {
    const hl = params.highlights / 100, refr = params.refraction / 100;
    const LR = luts[0], LG = luts[1], LB = luts[2];
    // Fogged pane: the softened picture, lifted toward grey.
    for (let i = 0; i < rw * rh * 4; i += 4) {
      dst[i] = LR[(buf[i] * 0.82 + 34 + 256) | 0];
      dst[i + 1] = LG[(buf[i + 1] * 0.82 + 36 + 256) | 0];
      dst[i + 2] = LB[(buf[i + 2] * 0.82 + 40 + 256) | 0];
      dst[i + 3] = 255;
    }
    const size = Math.max(4, params.fluteWidth * 0.55 * scale);
    const { drops, trails } = ensureDrops(rw, rh, Math.round(size), params.seed);
    // Clear trails: the sharp picture shows through, a little darker.
    for (const t of trails) {
      for (let y = Math.floor(t.y0); y < t.y1; y++) {
        const wob = Math.sin(y * 0.05 + t.seed) * t.wdt * 0.4;
        const half = t.wdt * (0.55 + 0.45 * (y - t.y0) / (t.y1 - t.y0));
        const x0 = Math.max(0, Math.floor(t.x + wob - half)), x1 = Math.min(rw - 1, Math.ceil(t.x + wob + half));
        for (let x = x0; x <= x1; x++) {
          const i = (y * rw + x) * 4;
          dst[i] = LR[(sharp[i] * 0.9 + 256) | 0]; dst[i + 1] = LG[(sharp[i + 1] * 0.9 + 256) | 0]; dst[i + 2] = LB[(sharp[i + 2] * 0.9 + 256) | 0];
        }
      }
    }
    // Drops: inverted, shrunk view of the sharp scene; dark rim, bright glint.
    const k = 1.6 + refr * 2.4;
    for (const d of drops) {
      const r = d.r, ry = r * d.sq;
      const x0 = Math.max(0, Math.floor(d.x - r)), x1 = Math.min(rw - 1, Math.ceil(d.x + r));
      const y0 = Math.max(0, Math.floor(d.y - ry)), y1 = Math.min(rh - 1, Math.ceil(d.y + ry));
      for (let y = y0; y <= y1; y++) {
        const ny = (y - d.y) / ry;
        for (let x = x0; x <= x1; x++) {
          const nx = (x - d.x) / r;
          const q = nx * nx + ny * ny;
          if (q > 1) continue;
          let sx = (d.x - nx * r * k) | 0, sy = (d.y - ny * ry * k) | 0;
          sx = sx < 0 ? 0 : sx >= rw ? rw - 1 : sx;
          sy = sy < 0 ? 0 : sy >= rh ? rh - 1 : sy;
          const si = (sy * rw + sx) * 4, di = (y * rw + x) * 4;
          const rim = Math.pow(q, 3);
          const glint = Math.exp(-(((nx + 0.35) ** 2 + (ny + 0.4) ** 2) / 0.03)) * 200 * hl;
          const lowlight = Math.max(0, ny) * 30 * hl;
          const mul = 1.05 - rim * 0.75;
          const add = glint + lowlight;
          dst[di] = LR[(sharp[si] * mul + add + 256) | 0];
          dst[di + 1] = LG[(sharp[si + 1] * mul + add + 256) | 0];
          dst[di + 2] = LB[(sharp[si + 2] * mul + add + 256) | 0];
        }
      }
    }
    return drops.length + ' drops';
  }

  // --- Paper + caption ----------------------------------------------------------------
  function grainCanvas(w, h, paper) {
    const c = PF.canvas.scratchCanvas(grainCache, w, h);
    if (grainCache.paper === paper) return c;
    grainCache.paper = paper;
    const cx = c.getContext('2d');
    const img = cx.createImageData(w, h);
    const d = img.data;
    const p = PF.fx.hexToRgb(paper);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const n = (PF.fx.hash(x, y, 11) - 0.5) * 10 + (PF.fx.hash(x >> 3, y >> 3, 12) - 0.5) * 5;
        d[i] = p[0] + n; d[i + 1] = p[1] + n; d[i + 2] = p[2] + n; d[i + 3] = 255;
      }
    }
    cx.putImageData(img, 0, 0);
    return c;
  }

  const KIND = { fluted: 'Reeded glass', frosted: 'Obscured glass', blocks: 'Glass block', rain: 'Wet glass' };

  function caption(ctx, w, h, L, params, data) {
    const fs = L.fs;
    const top = L.y + L.h + fs * 1.1;
    ctx.save();
    ctx.fillStyle = params.ink;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.font = `700 ${Math.round(fs * 1.05)}px 'Helvetica Neue', Helvetica, Arial, sans-serif`;
    ctx.fillText(params.caption || '', L.x, top);
    ctx.font = `400 ${Math.round(fs * 0.78)}px 'Helvetica Neue', Helvetica, Arial, sans-serif`;
    ctx.globalAlpha = 0.72;
    ctx.fillText(KIND[params.style] + ' — study', L.x, top + fs * 1.35);
    ctx.textAlign = 'right';
    ctx.fillText(data, L.x + L.w, top + fs * 1.35);
    ctx.globalAlpha = 1;
    // A small accent square and a hairline, Swiss-poster style.
    const sq = Math.round(fs * 0.9);
    ctx.fillStyle = params.accent;
    ctx.fillRect(L.x + L.w - sq, top, sq, sq);
    ctx.fillStyle = params.ink;
    ctx.globalAlpha = 0.5;
    ctx.fillRect(L.x, top - fs * 0.45, L.w, Math.max(1, Math.round(fs * 0.06)));
    ctx.restore();
  }

  function apply(ctx, source, w, h, params) {
    const L = layout(w, h, params);
    const rw = Math.round(L.w), rh = Math.round(L.h);
    const scale = PF.fx.frameScale(w, h);
    const crop = readCrop(source, rw, rh);
    const soft = params.softness / 100;
    const factor = params.style === 'fluted' ? 2 + soft * 6 : 3 + soft * 14;
    const { buf, sharp } = softMix(crop, rw, rh, params.style === 'rain' ? Math.max(0.6, soft) : soft, factor);
    const luts = toneLuts(params.tint, params.tintAmount / 100);

    const out = ctx.createImageData(rw, rh);
    const dst = out.data;
    let data;
    if (params.style === 'blocks') data = renderBlocks(dst, buf, rw, rh, params, scale, luts);
    else if (params.style === 'frosted') data = renderFrosted(dst, buf, rw, rh, params, scale, luts);
    else if (params.style === 'rain') data = renderRain(dst, buf, sharp, rw, rh, params, scale, luts);
    else data = renderFluted(dst, buf, rw, rh, params, scale, luts);

    ctx.save();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    if (params.frame) {
      ctx.drawImage(grainCanvas(w, h, params.paper), 0, 0);
    } else {
      ctx.clearRect(0, 0, w, h);
    }
    ctx.restore();
    ctx.putImageData(out, L.x, L.y);
    if (params.frame) caption(ctx, w, h, L, params, data);
  }

  PF.Effects.register({
    id: 'glass',
    name: 'Fluted Glass',
    tagline: 'Reeded, frosted, block or rainy glass, mounted as a quiet Swiss-style poster.',
    accepts: ['image', 'video'],
    params: [
      { key: 'style', label: 'Glass', type: 'select', options: ['fluted', 'frosted', 'blocks', 'rain'], default: 'fluted' },
      { key: 'fluteWidth', label: 'Reed / pattern size', type: 'range', min: 8, max: 90, step: 1, default: 30 },
      { key: 'refraction', label: 'Refraction', type: 'range', min: 0, max: 100, step: 1, default: 62 },
      { key: 'highlights', label: 'Highlights', type: 'range', min: 0, max: 100, step: 1, default: 55 },
      { key: 'softness', label: 'Softness', type: 'range', min: 0, max: 100, step: 1, default: 30 },
      { key: 'tint', label: 'Glass tint', type: 'color', default: '#d9ece6' },
      { key: 'tintAmount', label: 'Tint strength', type: 'range', min: 0, max: 100, step: 1, default: 40 },
      { key: 'seed', label: 'Pattern', type: 'range', min: 1, max: 999, step: 1, default: 7 },
      { key: 'frame', label: 'Poster frame', type: 'toggle', default: true },
      { key: 'margin', label: 'Margin', type: 'range', min: 2, max: 20, step: 1, default: 8, showIf: (p) => !!p.frame },
      { key: 'caption', label: 'Caption', type: 'text', default: 'Study No. 7', showIf: (p) => !!p.frame },
      { key: 'paper', label: 'Paper', type: 'color', default: '#ebe7de', showIf: (p) => !!p.frame },
      { key: 'ink', label: 'Text', type: 'color', default: '#1b1b1d', showIf: (p) => !!p.frame },
      { key: 'accent', label: 'Accent', type: 'color', default: '#e0442b', showIf: (p) => !!p.frame },
    ],
    presets: {
      'fluted poster':   { style: 'fluted', fluteWidth: 30, refraction: 62, highlights: 55, softness: 30, tint: '#d9ece6', tintAmount: 40, seed: 7, frame: true, margin: 8, caption: 'Study No. 7', paper: '#ebe7de', ink: '#1b1b1d', accent: '#e0442b' },
      'frosted bathroom glass': { style: 'frosted', fluteWidth: 26, refraction: 55, highlights: 60, softness: 70, tint: '#e4eef2', tintAmount: 55, seed: 23, frame: true, margin: 6, caption: 'Study No. 12', paper: '#e9ecea', ink: '#16222b', accent: '#2f7dd1' },
      'glass blocks':    { style: 'blocks', fluteWidth: 36, refraction: 70, highlights: 65, softness: 40, tint: '#cfe6df', tintAmount: 60, seed: 7, frame: true, margin: 8, caption: 'Study No. 3', paper: '#e6e1d6', ink: '#202020', accent: '#f0b323' },
      'rain on glass':   { style: 'rain', fluteWidth: 30, refraction: 50, highlights: 70, softness: 80, tint: '#c9d6e2', tintAmount: 45, seed: 41, frame: true, margin: 6, caption: 'Study No. 19', paper: '#1d2126', ink: '#e8ecef', accent: '#e0442b' },
    },
    apply,
  });
})();
