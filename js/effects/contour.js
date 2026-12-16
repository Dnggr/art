/**
 * effects/contour.js
 * "Trail Map": your picture printed as a hiking map. Brightness becomes
 * terrain height; brown contour lines follow it, every fifth one bolder
 * and labelled with its elevation; the land gets a pale hypsometric tint
 * (green valleys, buff and tan heights); a red dashed trail climbs to the
 * summit; and the sheet has a map frame with grid ticks, a north arrow, a
 * scale bar and a contour-interval note. Other map styles are presets: a
 * nautical chart (depth contours, soundings, compass rose), a neon night
 * topo, and a white-on-blue survey blueprint.
 *
 * PROBLEM: marking contour pixels where the quantized band changes (the
 * old way) gives 1-px stair-step lines that thicken on gentle slopes and
 * break up on steep ones.
 * SOLUTION: measure each pixel's distance to the nearest contour level in
 * pixels: (distance in height units) / (height gradient). Lines drawn
 * from that distance are anti-aliased and keep the same printed width on
 * any slope, and index contours just use a wider width.
 *
 * PROBLEM: elevation numbers dropped at random points land beside the
 * lines, not on them.
 * SOLUTION: from a candidate point, step along the gradient by exactly the
 * height difference to the nearest index contour, which lands on the line;
 * rotate the number to the line's tangent and knock out the line behind it,
 * as printed maps do.
 *
 * The height field is built on a ~2px grid with box blurs (no
 * ctx.filter, which Safari lacks) and upsampled bilinearly; see apply().
 */
(function () {
  const smallCache = {}, srcCache = {}, glowCache = {};
  let H = null, hLen = 0, upX = null, upF = null;
  let outImg = null;
  let grain = null, grainKey = '';

  function hash(x, y, seed) {
    let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }

  // Per-style colors that aren't user params: index lines, text, grid,
  // route, and the elevation tint ramp (low -> high).
  const STYLES = {
    'trail map':        { index: '#7a4520', text: '#5a3518', grid: '#4f7fb3', route: '#d3302b', tint: ['#c9dfb2', '#dfe8bd', '#eee6bb', '#ebd3a6', '#dfbd95', '#efe3d2'], tintK: 0.6, unit: 'm', base: 1100, step: 20, font: 'Georgia, "Times New Roman", serif', glow: 0, shade: 1 },
    'nautical chart':   { index: '#2d5c86', text: '#2a4f73', grid: '#7d97ad', route: '#b0306a', tint: ['#f6f6ef', '#f6f6ef', '#dcedf5', '#bfe0f0', '#a3d0ea', '#ecd9a0'], tintK: 1, unit: 'm', base: 0, step: 2, font: 'Georgia, "Times New Roman", serif', glow: 0, shade: 0 },
    'night topo':       { index: '#ff4fd8', text: '#ff7be3', grid: '#1d5c68', route: '#ffe14d', tint: ['#07080d', '#0a0d16', '#0d1120', '#11152a', '#151a34', '#1a1f40'], tintK: 1, unit: 'm', base: 1100, step: 20, font: 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace', glow: 0.9, shade: 0.5 },
    'blueprint survey': { index: '#ffffff', text: '#eaf2ff', grid: '#8fb1e3', route: '#ffd75e', tint: ['#1b4689', '#1d4a8f', '#1f4f96', '#22549d', '#2559a4', '#285eab'], tintK: 1, unit: 'ft', base: 300, step: 10, font: 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace', glow: 0, shade: 0.5 },
  };

  function mixHex(a, b, t) {
    const A = PF.fx.hexToRgb(a), B = PF.fx.hexToRgb(b);
    return [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t];
  }

  // Fine paper grain, -1..1 scaled, cached per size.
  function grainFor(w, h) {
    const key = w + 'x' + h;
    if (grain && grainKey === key) return grain;
    grain = new Int8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      grain[y * w + x] = Math.round((hash(x, y, 1) - 0.5) * 9 + (hash(x >> 2, y >> 2, 2) - 0.5) * 5);
    }
    grainKey = key;
    return grain;
  }

  function apply(ctx, source, w, h, params, timeMs) {
    const st = STYLES[params.style] || STYLES['trail map'];
    const nautical = params.style === 'nautical chart';
    const fsc = PF.fx.frameScale(w, h);
    const m = Math.min(w, h);

    // 1. Terrain height field, 0..1, built on a ~2px grid then upsampled.
    //
    // PROBLEM: brightness straight into height turns every hard edge into
    // a cliff, so 10-20 contour lines pile up along each edge while flat
    // areas (sky, walls) get none: lines bunch, wobble and leave holes.
    // SOLUTION: (a) height = a medium blur of the picture plus a very wide
    // blur, which spreads each cliff into a slope a few lines wide; (b) a
    // gentle fractal "terrain" noise, fixed in place, so flat areas still
    // get organic hills; (c) below, intermediate lines fade out where
    // they would crowd, as cartographers drop them on cliffs.
    const cg = Math.max(1.5, 2 * fsc);
    const gw = Math.max(8, Math.round(w / cg)), gh = Math.max(8, Math.round(h / cg));
    let L = PF.grid.luminance(PF.grid.pixels(smallCache, source, gw, gh), gw, gh);
    PF.fx.stretchTones(L, 0.85);
    const rs = Math.max(1, Math.round(params.smoothness * 0.8 / fsc));
    const blur2 = (f, r) => PF.grid.blur(PF.grid.blur(f, gw, gh, r), gw, gh, r);
    const med = blur2(L, rs), wide = blur2(L, rs * 3);
    const terrain = (params.terrain == null ? 35 : params.terrain) / 100;
    const n1 = PF.grid.noise(9, 7, 61), n2 = PF.grid.noise(19, 14, 62), n3 = PF.grid.noise(37, 27, 63);
    const G = new Float32Array(gw * gh);
    for (let y = 0, i = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++, i++) {
        const u = x / (gw - 1), v = y / (gh - 1);
        const fr = PF.grid.sample(n1, 9, 7, u * 8, v * 6) * 0.55 + PF.grid.sample(n2, 19, 14, u * 18, v * 13) * 0.3 + PF.grid.sample(n3, 37, 27, u * 36, v * 26) * 0.15;
        G[i] = med[i] * 0.72 + wide[i] * 0.28 + (fr - 0.5) * terrain * 0.35;
      }
    }
    const Gs = blur2(G, 1);
    const n = w * h;
    if (hLen !== n) { H = new Float32Array(n); hLen = n; }
    // Bilinear upsample with the x weights precomputed once per row width.
    if (!upX || upX.length !== w) { upX = new Int32Array(w); upF = new Float32Array(w); }
    for (let x = 0; x < w; x++) {
      const fx = Math.min(gw - 1.001, Math.max(0, (x + 0.5) / cg - 0.5));
      upX[x] = fx | 0; upF[x] = fx - (fx | 0);
    }
    for (let y = 0, i = 0; y < h; y++) {
      const fy = Math.min(gh - 1.001, Math.max(0, (y + 0.5) / cg - 0.5));
      const y0 = fy | 0, ty = fy - y0, r0 = y0 * gw, r1 = r0 + gw;
      for (let x = 0; x < w; x++, i++) {
        const x0 = upX[x], tx = upF[x];
        const a = Gs[r0 + x0], b = Gs[r0 + x0 + 1], c = Gs[r1 + x0], d2 = Gs[r1 + x0 + 1];
        H[i] = (a + (b - a) * tx) * (1 - ty) + (c + (d2 - c) * tx) * ty;
      }
    }
    PF.fx.stretchTones(H, 0.85);

    // 2. Lines + tint, per pixel.
    const levels = params.levels;
    const drift = params.drift ? ((timeMs / 1000) * 0.25) % 1 : 0;
    const [pr, pg, pb] = PF.fx.hexToRgb(params.paper);
    const [lr, lg, lb] = PF.fx.hexToRgb(params.lineColor);
    const [xr, xg, xb] = PF.fx.hexToRgb(st.index);
    const fill = params.fill;
    // Tint lookup per band.
    const tint = [];
    for (let b = 0; b <= levels + 1; b++) {
      const t = Math.min(1, Math.max(0, b / levels)) * (st.tint.length - 1);
      const k = Math.min(st.tint.length - 2, Math.floor(t));
      const c = mixHex(st.tint[k], st.tint[k + 1], t - k);
      // Nautical: hard step from water to land at the "coastline".
      if (nautical) tint.push(b / levels > 0.82 ? PF.fx.hexToRgb(st.tint[5]) : c);
      else tint.push([pr + (c[0] - pr) * st.tintK, pg + (c[1] - pg) * st.tintK, pb + (c[2] - pb) * st.tintK]);
    }
    let src = null;
    if (fill === 'photo') {
      const sc = PF.canvas.scratchCanvas(srcCache, w, h);
      const scx = sc.getContext('2d', { willReadFrequently: true });
      scx.drawImage(source, 0, 0, w, h);
      src = scx.getImageData(0, 0, w, h).data;
    }
    const gr = grainFor(w, h);
    const lw = params.lineWidth * Math.max(0.7, fsc);
    const hwN = lw * 0.5, hwI = lw * 1.15;
    const pstep = 255 / Math.max(1, Math.min(8, levels) - 1);
    if (!outImg || outImg.width !== w || outImg.height !== h) outImg = ctx.createImageData(w, h);
    const d = outImg.data;
    const coast = nautical ? Math.floor(levels * 0.82) + 1 : -1;
    const crowd = lw * 3.2 + 1.5;
    const shadeAmt = (params.shade == null ? 40 : params.shade) / 100 * (st.shade == null ? 1 : st.shade);

    for (let y = 0; y < h; y++) {
      const r0 = y * w, rm = (y > 0 ? y - 1 : 0) * w, rp = (y < h - 1 ? y + 1 : y) * w;
      for (let x = 0; x < w; x++) {
        const i = r0 + x, p = i * 4;
        const v = H[i] * levels + drift;
        const b = Math.floor(v);
        let r, g, bb;
        if (fill === 'tint') { const c = tint[b < 0 ? 0 : b > levels + 1 ? levels + 1 : b]; r = c[0]; g = c[1]; bb = c[2]; }
        else if (fill === 'photo') {
          r = Math.round(src[p] / pstep) * pstep; g = Math.round(src[p + 1] / pstep) * pstep; bb = Math.round(src[p + 2] / pstep) * pstep;
          r = pr + (r - pr) * 0.75; g = pg + (g - pg) * 0.75; bb = pb + (bb - pb) * 0.75;
        } else { r = pr; g = pg; bb = pb; }
        const gn = gr[i];
        r += gn; g += gn; bb += gn;

        // Distance (px) to the nearest contour level.
        const gx = (H[r0 + (x < w - 1 ? x + 1 : x)] - H[r0 + (x > 0 ? x - 1 : 0)]) * 0.5 * levels;
        const gy = (H[rp + x] - H[rm + x]) * 0.5 * levels;
        const gm = Math.sqrt(gx * gx + gy * gy);
        // Hill shading: slopes facing the north-west light are lit.
        if (shadeAmt > 0) {
          let lit = (gx + gy) * 2.2;
          lit = lit < -1 ? -1 : lit > 1 ? 1 : lit;
          const f = 1 + lit * shadeAmt * 0.22;
          r *= f; g *= f; bb *= f;
        }
        if (gm > 1e-4) {
          const k = Math.round(v);
          const dist = Math.abs(v - k) / gm;
          const isIndex = k % 5 === 0;
          const isCoast = k === coast;
          const half = isCoast ? hwI * 1.3 : isIndex ? hwI : hwN;
          if (dist < half + 0.5) {
            let a = Math.min(1, half + 0.5 - dist);
            // On near-flat ground lines fade rather than smear.
            if (gm < 0.04) a *= gm / 0.04;
            // Crowding: where lines would be closer than ~3 widths apart,
            // drop the intermediate ones (index lines carry the cliff).
            if (!isIndex && !isCoast) {
              const gap = 1 / gm;
              if (gap < crowd) a *= Math.max(0, (gap - lw * 1.4) / (crowd - lw * 1.4));
            }
            const cr = isIndex || isCoast ? xr : lr, cg = isIndex || isCoast ? xg : lg, cb = isIndex || isCoast ? xb : lb;
            r += (cr - r) * a; g += (cg - g) * a; bb += (cb - bb) * a;
          }
        }
        d[p] = r; d[p + 1] = g; d[p + 2] = bb; d[p + 3] = 255;
      }
    }
    ctx.clearRect(0, 0, w, h);
    ctx.putImageData(outImg, 0, 0);

    // Night topo: a soft neon glow from a blurred copy, added on top.
    if (st.glow) {
      const gw = Math.max(2, Math.round(w / 6)), gh = Math.max(2, Math.round(h / 6));
      const gc = PF.canvas.scratchCanvas(glowCache, gw, gh);
      const gcx = gc.getContext('2d');
      gcx.imageSmoothingEnabled = true;
      gcx.drawImage(ctx.canvas, 0, 0, gw, gh);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = st.glow;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(gc, 0, 0, w, h);
      ctx.restore();
    }

    const font = st.font;
    const fs = Math.max(9, Math.round(13 * fsc));
    if (params.trail) drawTrail(ctx, w, h, levels, st, fsc, fs, nautical, params.paper);
    if (params.labels) {
      // Label backing: the fill color of the band under the label (never a
      // line pixel, which would hide the number).
      const bgAt = (x, y) => {
        if (fill !== 'tint') return params.paper;
        const b = Math.floor(H[y * w + x] * levels + drift);
        const c = tint[b < 0 ? 0 : b > levels + 1 ? levels + 1 : b];
        return `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
      };
      drawLabels(ctx, w, h, levels, drift, st, fsc, fs, bgAt, nautical);
    }
    if (params.furniture) drawFurniture(ctx, w, h, m, st, params, fsc, fs, nautical);
  }

  // --- Elevation labels on index contours -------------------------------------------------------
  function drawLabels(ctx, w, h, levels, drift, st, fsc, fs, bgAt, nautical) {
    const cell = Math.round(110 * fsc);
    const placed = [];
    ctx.save();
    ctx.font = `italic 600 ${fs}px ${st.font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const inset = Math.round(Math.min(w, h) * 0.06);
    for (let cy = inset; cy < h - inset; cy += cell) {
      for (let cx = inset; cx < w - inset; cx += cell) {
        if (placed.length > 22) break;
        let x = cx + hash(cx, cy, 3) * cell * 0.8, y = cy + hash(cy, cx, 4) * cell * 0.8;
        if (x >= w - 2 || y >= h - 2) continue;
        let xi = x | 0, yi = y | 0;
        const i = yi * w + xi;
        const gx = (H[i + 1] - H[i - 1]) * 0.5 * levels, gy = (H[i + w] - H[i - w]) * 0.5 * levels;
        const gm = Math.hypot(gx, gy);
        // Labels need a steady, not-too-steep slope to sit on.
        if (gm < 0.035 || gm > 0.5) continue;
        const v = H[i] * levels + drift;
        const K = Math.round(v / 5) * 5;
        const dv = v - K;
        if (Math.abs(dv) / gm > cell * 0.45) continue;
        x -= (dv / gm) * (gx / gm); y -= (dv / gm) * (gy / gm);
        if (x < inset || y < inset || x > w - inset || y > h - inset) continue;
        if (placed.some((q) => (q[0] - x) ** 2 + (q[1] - y) ** 2 < (cell * 0.9) ** 2)) continue;
        placed.push([x, y]);
        let ang = Math.atan2(gy, gx) + Math.PI / 2;
        if (ang > Math.PI / 2) ang -= Math.PI;
        if (ang < -Math.PI / 2) ang += Math.PI;
        const val = nautical ? Math.max(0, Math.round((levels - K) * st.step)) : st.base + K * st.step;
        const txt = String(val);
        const tw = ctx.measureText(txt).width;
        xi = Math.min(w - 1, Math.max(0, x | 0)); yi = Math.min(h - 1, Math.max(0, y | 0));
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(ang);
        // Knock the line out behind the number.
        ctx.fillStyle = bgAt(xi, yi);
        ctx.fillRect(-tw / 2 - fs * 0.25, -fs * 0.55, tw + fs * 0.5, fs * 1.1);
        ctx.fillStyle = st.text;
        ctx.fillText(txt, 0, 1);
        ctx.restore();
      }
    }
    // Nautical: scattered depth soundings in open water.
    if (nautical) {
      ctx.font = `italic ${Math.round(fs * 0.85)}px ${st.font}`;
      ctx.fillStyle = st.text;
      const step = Math.round(62 * fsc);
      for (let y = step; y < h - step; y += step) {
        for (let x = step; x < w - step; x += step) {
          const jx = x + (hash(x, y, 8) - 0.5) * step * 0.7, jy = y + (hash(y, x, 9) - 0.5) * step * 0.7;
          const v = H[(jy | 0) * w + (jx | 0)];
          if (v > 0.8 || hash(x, y, 10) < 0.45) continue;
          if (placed.some((q) => (q[0] - jx) ** 2 + (q[1] - jy) ** 2 < (step * 0.8) ** 2)) continue;
          const depth = (1 - v) * levels * st.step;
          ctx.fillText(depth >= 10 ? String(Math.round(depth)) : depth.toFixed(1).replace('.', ''), jx, jy);
        }
      }
    }
    ctx.restore();
  }

  // --- Trail to the summit ------------------------------------------------------------------------
  function drawTrail(ctx, w, h, levels, st, fsc, fs, nautical, paperHex) {
    // Summit (or, on a chart, the deepest point). A mild pull toward the
    // middle keeps it on the subject rather than a bright corner.
    let best = -9, bx = w / 2, by = h / 2, bv = 0;
    const inset = Math.round(Math.min(w, h) * 0.1);
    for (let y = inset; y < h - inset; y += 4) for (let x = inset; x < w - inset; x += 4) {
      const v = H[y * w + x], ux = x / w - 0.5, uy = y / h - 0.45;
      const score = (nautical ? 1 - v : v) - (ux * ux + uy * uy) * 1.6;
      if (score > best) { best = score; bx = x; by = y; bv = v; }
    }
    // Trailhead: the lowest point along the bottom of the map.
    let low = 2, tx = w / 2;
    const ty = h - inset;
    for (let x = inset; x < w - inset; x += 3) { const v = H[ty * w + x]; if (v < low) { low = v; tx = x; } }

    ctx.save();
    if (!nautical) {
      /*
       * The route: walk from trailhead to summit, swinging side to side in
       * switchbacks whose width grows where the ground is steep, like a
       * path cut into a slope. Deterministic, so it holds still on video.
       */
      const dx = bx - tx, dy = by - ty, dl = Math.hypot(dx, dy) || 1;
      const nx = -dy / dl, ny = dx / dl;
      const steps = Math.max(20, Math.round(dl / (4 * fsc + 1)));
      const pts = [];
      let swing = 0;
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        let x = tx + dx * t, y = ty + dy * t;
        const xi = Math.min(w - 2, Math.max(1, x | 0)), yi = Math.min(h - 2, Math.max(1, y | 0)), i = yi * w + xi;
        const slope = Math.min(1, Math.hypot(H[i + 1] - H[i - 1], H[i + w] - H[i - w]) * levels * 1.5);
        swing += (slope - swing) * 0.15;
        const amp = (0.012 + swing * 0.05) * Math.min(w, h) * Math.sin(t * Math.PI);
        const off = Math.sin(t * dl / (38 * fsc + 10)) * amp + Math.sin(t * 7.3 + 1) * amp * 0.4;
        pts.push([x + nx * off, y + ny * off]);
      }
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = st.route;
      ctx.lineWidth = Math.max(1.5, 2.6 * fsc);
      ctx.setLineDash([9 * fsc + 2, 5 * fsc + 2]);
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
      ctx.stroke();
      ctx.setLineDash([]);
      // Trailhead marker.
      ctx.fillStyle = st.route;
      ctx.beginPath(); ctx.arc(tx, ty, 4.5 * fsc + 1, 0, Math.PI * 2); ctx.fill();
    }
    // Summit / sounding mark.
    const r = 7 * fsc + 2;
    ctx.fillStyle = st.text;
    ctx.strokeStyle = st.text;
    ctx.lineWidth = Math.max(1, 1.4 * fsc);
    ctx.beginPath();
    if (nautical) {
      // Anchorage-style mark: circle with a cross.
      ctx.arc(bx, by, r * 0.8, 0, Math.PI * 2); ctx.moveTo(bx - r * 1.2, by); ctx.lineTo(bx + r * 1.2, by); ctx.moveTo(bx, by - r * 1.2); ctx.lineTo(bx, by + r * 1.2);
      ctx.stroke();
    } else {
      ctx.moveTo(bx, by - r); ctx.lineTo(bx + r * 0.9, by + r * 0.6); ctx.lineTo(bx - r * 0.9, by + r * 0.6); ctx.closePath();
      ctx.fill();
    }
    const val = nautical ? Math.round((1 - bv) * levels * st.step) : Math.round(st.base + bv * levels * st.step + 7);
    ctx.font = `700 ${fs}px ${st.font}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = Math.max(2, fs * 0.28);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = paperHex;
    const label = val + ' ' + st.unit;
    ctx.strokeText(label, bx + r * 1.4, by);
    ctx.fillText(label, bx + r * 1.4, by);
    ctx.restore();
  }

  // --- Map furniture: frame, grid ticks, north arrow, scale bar -------------------------------------
  function drawFurniture(ctx, w, h, m, st, params, fsc, fs, nautical) {
    const pad = Math.round(m * 0.035);
    const ink = st.index;
    ctx.save();
    // Collar: paper outside the neatline.
    ctx.fillStyle = params.paper;
    ctx.fillRect(0, 0, w, pad); ctx.fillRect(0, h - pad, w, pad); ctx.fillRect(0, 0, pad, h); ctx.fillRect(w - pad, 0, pad, h);
    // Faint grid lines across the map, with ticks and numbers in the collar.
    const gs = Math.round(m / 5.5);
    ctx.strokeStyle = st.grid;
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = Math.max(1, fsc);
    ctx.beginPath();
    for (let x = pad + gs; x < w - pad; x += gs) { ctx.moveTo(x + 0.5, pad); ctx.lineTo(x + 0.5, h - pad); }
    for (let y = pad + gs; y < h - pad; y += gs) { ctx.moveTo(pad, y + 0.5); ctx.lineTo(w - pad, y + 0.5); }
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    ctx.font = `${Math.round(fs * 0.75)}px ${st.font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.beginPath();
    let k = 0;
    for (let x = pad + gs; x < w - pad; x += gs, k++) {
      ctx.moveTo(x, pad); ctx.lineTo(x, pad * 0.55); ctx.moveTo(x, h - pad); ctx.lineTo(x, h - pad * 0.55);
      ctx.fillText(String(41 + k).padStart(2, '0'), x + fs * 0.9, pad * 0.5);
    }
    k = 0;
    for (let y = pad + gs; y < h - pad; y += gs, k++) {
      ctx.moveTo(pad, y); ctx.lineTo(pad * 0.55, y); ctx.moveTo(w - pad, y); ctx.lineTo(w - pad * 0.55, y);
      ctx.save(); ctx.translate(pad * 0.45, y - fs * 0.9); ctx.rotate(-Math.PI / 2); ctx.fillText(String(87 - k), 0, 0); ctx.restore();
    }
    ctx.lineWidth = Math.max(1, fsc);
    ctx.stroke();
    // Neatline: a heavy and a thin rule.
    ctx.lineWidth = Math.max(1.5, 2.4 * fsc);
    ctx.strokeRect(pad, pad, w - pad * 2, h - pad * 2);
    ctx.lineWidth = Math.max(1, 0.8 * fsc);
    ctx.strokeRect(pad * 0.35, pad * 0.35, w - pad * 0.7, h - pad * 0.7);

    // North arrow (or a compass rose on a chart), top right.
    const ax = w - pad - m * 0.085, ay = pad + m * 0.11, ar = m * 0.045;
    if (nautical) {
      ctx.lineWidth = Math.max(1, fsc);
      ctx.beginPath(); ctx.arc(ax, ay, ar * 1.25, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(ax, ay, ar * 1.05, 0, Math.PI * 2); ctx.stroke();
      for (let t = 0; t < 32; t++) {
        const a = (t / 32) * Math.PI * 2, l = t % 8 === 0 ? 0.16 : t % 2 === 0 ? 0.09 : 0.05;
        ctx.beginPath(); ctx.moveTo(ax + Math.cos(a) * ar * 1.25, ay + Math.sin(a) * ar * 1.25); ctx.lineTo(ax + Math.cos(a) * ar * (1.25 - l), ay + Math.sin(a) * ar * (1.25 - l)); ctx.stroke();
      }
      for (let t = 0; t < 8; t++) {
        const a = (t / 8) * Math.PI * 2 - Math.PI / 2, l = t % 2 === 0 ? 1 : 0.6;
        const a1 = a + Math.PI / 2, wv = ar * 0.13;
        ctx.beginPath(); ctx.moveTo(ax + Math.cos(a) * ar * l, ay + Math.sin(a) * ar * l);
        ctx.lineTo(ax + Math.cos(a1) * wv, ay + Math.sin(a1) * wv); ctx.lineTo(ax, ay); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.moveTo(ax + Math.cos(a) * ar * l, ay + Math.sin(a) * ar * l);
        ctx.lineTo(ax - Math.cos(a1) * wv, ay - Math.sin(a1) * wv); ctx.lineTo(ax, ay); ctx.closePath(); ctx.stroke();
      }
    } else {
      ctx.lineWidth = Math.max(1, 1.2 * fsc);
      ctx.beginPath(); ctx.moveTo(ax, ay - ar); ctx.lineTo(ax + ar * 0.42, ay + ar * 0.7); ctx.lineTo(ax, ay + ar * 0.35); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(ax, ay - ar); ctx.lineTo(ax - ar * 0.42, ay + ar * 0.7); ctx.lineTo(ax, ay + ar * 0.35); ctx.closePath(); ctx.stroke();
    }
    ctx.font = `700 ${Math.round(fs * 1.25)}px ${st.font}`;
    ctx.fillText('N', ax, ay - ar * (nautical ? 1.6 : 1.45));

    // Scale bar, bottom left: alternating blocks on a small legend panel.
    const sx = pad + m * 0.05, sy = h - pad - m * 0.07, seg = m * 0.06, sh = Math.max(3, m * 0.009);
    ctx.fillStyle = params.paper;
    ctx.globalAlpha = 0.92;
    ctx.fillRect(sx - fs * 0.8, sy - fs * 2, seg * 4 + fs * 4.2, sh + fs * 3.4);
    ctx.globalAlpha = 1;
    ctx.lineWidth = Math.max(1, 0.8 * fsc);
    ctx.strokeRect(sx - fs * 0.8, sy - fs * 2, seg * 4 + fs * 4.2, sh + fs * 3.4);
    ctx.lineWidth = Math.max(1, fsc);
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = i % 2 ? params.paper : ink;
      ctx.fillRect(sx + seg * i, sy, seg, sh);
    }
    ctx.strokeRect(sx, sy, seg * 4, sh);
    ctx.fillStyle = ink;
    ctx.font = `${Math.round(fs * 0.8)}px ${st.font}`;
    const units = nautical ? ['0', '', '1', '', '2 nm'] : st.unit === 'ft' ? ['0', '', '1000', '', '2000 ft'] : ['0', '', '500', '', '1 km'];
    units.forEach((u, i) => { if (u) ctx.fillText(u, sx + seg * i, sy + sh + fs * 0.85); });
    ctx.textAlign = 'left';
    const note = nautical ? 'Soundings in metres' : `Contour interval ${st.step} ${st.unit === 'ft' ? 'feet' : 'metres'}`;
    ctx.fillText(note, sx, sy - fs * 0.9);
    ctx.restore();
  }

  PF.Effects.register({
    id: 'contour',
    name: 'Trail Map',
    tagline: 'Your picture printed as a hiking map: contour lines, elevations, a trail to the summit.',
    accepts: ['image', 'video'],
    animated: (p) => p.drift,
    params: [
      { key: 'style', label: 'Map style', type: 'select', options: ['trail map', 'nautical chart', 'night topo', 'blueprint survey'], default: 'trail map' },
      { key: 'levels', label: 'Number of lines', type: 'range', min: 6, max: 60, step: 1, default: 26 },
      { key: 'smoothness', label: 'Smoothness', type: 'range', min: 1, max: 16, step: 1, default: 7 },
      { key: 'terrain', label: 'Terrain', type: 'range', min: 0, max: 100, step: 1, default: 35 },
      { key: 'shade', label: 'Hill shading', type: 'range', min: 0, max: 100, step: 1, default: 40 },
      { key: 'lineWidth', label: 'Line width', type: 'range', min: 0.5, max: 4, step: 0.5, default: 1.5 },
      { key: 'fill', label: 'Fill', type: 'select', options: ['tint', 'plain', 'photo'], default: 'tint' },
      { key: 'labels', label: 'Elevation numbers', type: 'toggle', default: true },
      { key: 'trail', label: 'Trail and summit', type: 'toggle', default: true },
      { key: 'furniture', label: 'Map frame, north arrow and scale', type: 'toggle', default: true },
      { key: 'lineColor', label: 'Lines', type: 'color', default: '#a8703f' },
      { key: 'paper', label: 'Paper', type: 'color', default: '#f4efdf' },
      { key: 'drift', label: 'Drift', type: 'toggle', default: false },
    ],
    presets: {
      'trail map':        { style: 'trail map', levels: 26, smoothness: 7, lineWidth: 1.5, fill: 'tint', labels: true, trail: true, furniture: true, lineColor: '#a8703f', paper: '#f4efdf', drift: false },
      'nautical chart':   { style: 'nautical chart', levels: 20, smoothness: 7, lineWidth: 1.5, fill: 'tint', labels: true, trail: true, furniture: true, lineColor: '#6f97ba', paper: '#f6f6ef', drift: false },
      'night topo':       { style: 'night topo', levels: 22, smoothness: 6, lineWidth: 1.5, fill: 'tint', labels: true, trail: false, furniture: true, lineColor: '#2de2e6', paper: '#07080d', drift: false },
      'blueprint survey': { style: 'blueprint survey', levels: 24, smoothness: 6, lineWidth: 1, fill: 'tint', labels: true, trail: true, furniture: true, lineColor: '#cfe0ff', paper: '#1d4a8f', drift: false },
    },
    apply,
  });
})();
