/**
 * effects/cells.js  ("Stained Glass")
 * Rebuilds the picture as a leaded church window: irregular pieces of
 * jewel-colored glass (ruby, cobalt, emerald, amber, violet) held in dark
 * lead came, lit from behind so every pane glows brightest in its middle,
 * with streaks and tiny seed bubbles in the glass, iron saddle bars, and a
 * pointed stone arch around it. Rose window, opaline lamp shade and the
 * old flat mosaic are presets of the same engine.
 *
 * The pieces are a Voronoi diagram: scatter seed points, give every pixel
 * the color of its nearest seed, and draw lead where two cells meet.
 *
 * PROBLEM: finding the nearest of thousands of seeds for every pixel is
 * O(pixels x seeds) -- far too slow.
 * SOLUTION: put exactly one seed in each square of a coarse grid (jittered
 * inside its square). Then a pixel's nearest seed must be in its own
 * square or one of the 8 around it, so each pixel checks just 9 seeds.
 * Tracking the nearest AND second-nearest distance also gives the borders
 * for free: a pixel is on a border where those two are almost equal --
 * and how far from equal they are is the profile across the lead, which
 * gives the rounded came its highlight.
 *
 * PROBLEM: one cell size for the whole frame either shreds a flat wall
 * into confetti or melts eyes and lips into one blob.
 * SOLUTION: score every grid square by how much its brightness varies,
 * and split the busiest ones (the "Detail" share) into four smaller seeds.
 *
 * PROBLEM: a camera's skin tones and beige walls cut into cells still look
 * like a photo filter, not glass. Real windows use a few saturated glass
 * colors.
 * SOLUTION: per piece (not per pixel, so it is cheap), snap the hue toward
 * the nearest glass color of the chosen palette, force saturation up, and
 * compress lightness into the range colored glass actually has. Grey
 * pieces (walls, sky) get a glass color picked by a stable hash, which is
 * what gives the background its patchwork of blues and reds.
 *
 * PROBLEM: the window outline, tracery and stone wall don't depend on the
 * picture, and computing them per pixel every frame would waste time.
 * SOLUTION: build them once per size + window + lead width into cached
 * arrays (and a cached wall image); the per-frame loop only does the
 * Voronoi search for pixels inside the glass.
 */
(function () {
  const srcCache = {}, tinyCache = {};
  const texCache = { key: '', T: null };
  const winCache = { key: '' };

  const PALETTES = {
    jewel:   { hues: [352, 38, 52, 140, 218, 272, 186], grey: [218, 228, 272, 206, 352], sat: [0.68, 0.95], light: [0.06, 0.66], snap: 0.8, opal: 0 },
    opaline: { hues: [26, 40, 52, 78, 100, 12], grey: [78, 100, 92, 88], sat: [0.42, 0.78], light: [0.1, 0.72], snap: 0.85, opal: 0.42 },
  };

  // --- Small color helpers (per piece, so speed doesn't matter much) -----------------------
  function rgb2hsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
    if (mx === mn) return [0, 0, l];
    const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s, l];
  }
  function hsl2rgb(h, s, l) {
    h = ((h % 360) + 360) % 360 / 360;
    if (!s) return [l * 255, l * 255, l * 255];
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const f = (t) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
    return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
  }
  function toGlass(r, g, b, pal, fx, fy) {
    const [h, s, l] = rgb2hsl(r, g, b);
    const j1 = PF.fx.hash(fx, fy, 5), j2 = PF.fx.hash(fx, fy, 6);
    // Grey areas take their color from a coarse patch hash, so backgrounds
    // form calm zones of blue or violet instead of confetti.
    const zone = PF.fx.hash(fx >> 3, fy >> 3, 7) * 0.75 + j1 * 0.25;
    let hue;
    if (s < 0.14 || l < 0.08) {
      hue = pal.grey[Math.floor(zone * pal.grey.length)];
    } else {
      let best = pal.hues[0], bd = 999;
      pal.hues.forEach((c) => { const dd = Math.abs(((h - c + 540) % 360) - 180); if (dd < bd) { bd = dd; best = c; } });
      const diff = ((best - h + 540) % 360) - 180;
      hue = h + diff * pal.snap;
    }
    hue += (j2 - 0.5) * 14;
    const sat = pal.sat[0] + (pal.sat[1] - pal.sat[0]) * Math.min(1, s * 1.6) - (l > 0.8 ? 0.25 : 0);
    const lo = pal.light[0], hi = pal.light[1];
    const light = lo + (hi - lo) * Math.pow(l, 1.05) + (j1 - 0.5) * 0.05;
    return hsl2rgb(hue, Math.max(0.2, Math.min(1, sat)), Math.max(0.05, Math.min(0.85, light)));
  }

  // --- Glass texture: streaky value noise + seed bubbles (cached) ----------------------
  function glassTexture(w, h) {
    const key = w + 'x' + h;
    if (texCache.key === key) return texCache.T;
    const T = new Float32Array(w * h);
    const hash = PF.fx.hash;
    const vnoise = (x, y, s) => {
      const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
      const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
      const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
      return (a + (b - a) * u) + ((c + (d - c) * u) - (a + (b - a) * u)) * v;
    };
    const sc = Math.max(w, h) / 900;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // Streaks: stretched along a diagonal, like rolled cathedral glass.
        const u = (x + y * 0.35) / (26 * sc), v = (y - x * 0.2) / (7 * sc);
        T[y * w + x] = (vnoise(u, v, 1) - 0.5) * 1.3 + (vnoise(x / (60 * sc), y / (60 * sc), 2) - 0.5) * 0.9 + (hash(x, y, 3) - 0.5) * 0.12;
      }
    }
    // Seed bubbles: tiny bright rings with a dark dot.
    const n = Math.round(w * h / 2600);
    const rnd = PF.fx.rng(77);
    for (let i = 0; i < n; i++) {
      const bx = rnd() * w, by = rnd() * h, br = (0.8 + rnd() * 1.6) * Math.max(1, sc);
      for (let y = Math.max(0, Math.floor(by - br - 1)); y < Math.min(h, by + br + 1); y++) {
        for (let x = Math.max(0, Math.floor(bx - br - 1)); x < Math.min(w, bx + br + 1); x++) {
          const dd = Math.hypot(x - bx, y - by) / br;
          if (dd < 1) T[y * w + x] += dd > 0.55 ? 0.9 : -0.5;
        }
      }
    }
    texCache.key = key; texCache.T = T;
    return T;
  }

  // --- Window shape, tracery and wall (cached) ------------------------------------------
  // region: 0 = wall, 1 = glass. trace: distance (px) to the nearest
  // tracery/frame lead line inside the glass (large where there is none).
  function windowLayout(w, h, kind, lead, wallHex, leadHex) {
    const key = [w, h, kind, lead, wallHex, leadHex].join('|');
    if (winCache.key === key) return winCache;
    const n = w * h;
    const region = new Uint8Array(n), trace = new Float32Array(n).fill(1e9);
    const bg = new ImageData(w, h), bd = bg.data;
    const [wr, wg, wb] = PF.fx.hexToRgb(wallHex);
    const m = Math.min(w, h);
    const fw = Math.max(3, lead * 2.6);       // frame lead
    const hash = PF.fx.hash;
    // Signed distance to the window outline (positive inside), per shape.
    let sdf, extra = null;
    if (kind === 'gothic arch') {
      const x0 = w * 0.1, x1 = w * 0.9, W = x1 - x0;
      const apex = h * 0.05, ys = Math.min(h * 0.62, apex + W * 0.866), yb = h * 0.95;
      sdf = (x, y) => {
        let d = Math.min(yb - y, x - x0, x1 - x);
        if (y < ys) d = Math.min(yb - y, W - Math.hypot(x - x1, y - ys), W - Math.hypot(x - x0, y - ys));
        return d;
      };
      // Iron saddle bars across the straight part, a central mullion line.
      const bars = [];
      for (let yy = ys; yy < yb - 20; yy += (yb - ys) / 4) bars.push(yy);
      extra = (x, y) => {
        let d = 1e9;
        bars.forEach((b) => { if (b > ys + 1) d = Math.min(d, Math.abs(y - b) - lead * 0.6); });
        d = Math.min(d, Math.abs(y - ys) - lead * 0.6);
        return d;
      };
    } else if (kind === 'rose') {
      const cx = w / 2, cy = h / 2, R = m * 0.47;
      sdf = (x, y) => R - Math.hypot(x - cx, y - cy);
      const spokes = 12;
      extra = (x, y) => {
        const dx = x - cx, dy = y - cy, r = Math.hypot(dx, dy);
        let d = Math.abs(r - R * 0.24);
        d = Math.min(d, Math.abs(r - R * 0.66));
        if (r > R * 0.24) {
          const a = Math.atan2(dy, dx), step = (Math.PI * 2) / spokes;
          const k = Math.round(a / step), da = a - k * step;
          d = Math.min(d, Math.abs(Math.sin(da)) * r);
          // Foils: a ring in each outer bay.
          const ac = (k + 0.5) * step;
          const fr = R * 0.83, fx = cx + Math.cos(ac) * fr, fy = cy + Math.sin(ac) * fr;
          const near = Math.abs(Math.hypot(x - fx, y - fy) - R * 0.11);
          const ac2 = (k - 0.5) * step;
          const near2 = Math.abs(Math.hypot(x - (cx + Math.cos(ac2) * fr), y - (cy + Math.sin(ac2) * fr)) - R * 0.11);
          d = Math.min(d, near, near2);
        }
        return d - lead * 0.9;
      };
    } else if (kind === 'lamp shade') {
      const cx = w / 2, y0 = h * 0.08, y1 = h * 0.8;
      const hw = (y) => w * (0.11 + 0.36 * Math.pow(Math.max(0, (y - y0) / (y1 - y0)), 0.5));
      const scallop = (x) => y1 + Math.pow(Math.abs(Math.sin((x - cx) / (w * 0.06) * Math.PI)), 0.6) * h * 0.025;
      sdf = (x, y) => Math.min(y - y0, scallop(x) - y, hw(y) - Math.abs(x - cx));
      // Curved horizontal bands and panel seams, like a dome of panels.
      const bands = [0.2, 0.55, 0.85];
      extra = (x, y) => {
        const t = (y - y0) / (y1 - y0), half = hw(y), u = (x - cx) / Math.max(1, half);
        let d = 1e9;
        bands.forEach((b) => { const yb = y0 + b * (y1 - y0) + (u * u) * h * 0.035; d = Math.min(d, Math.abs(y - yb)); });
        if (t < 0.2) { for (let s = -3; s <= 3; s++) d = Math.min(d, Math.abs(u - s / 3.5) * half); }
        return d - lead * 0.7;
      };
    } else {
      sdf = () => 1e9;
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x, sd = sdf(x + 0.5, y + 0.5);
        if (sd > 0) {
          region[i] = 1;
          let t = sd < 1e8 ? sd - fw : 1e9;     // frame lead around the edge
          if (extra) t = Math.min(t, extra(x + 0.5, y + 0.5));
          trace[i] = t;
        } else {
          // Wall: dressed stone around the opening, darker wall beyond.
          const o = i * 4, ds = -sd;
          const sw = m * 0.045;
          let k;
          if (kind === 'lamp shade') {
            k = 0.85 + (hash(x, y, 4) - 0.5) * 0.05;
          } else if (ds < sw) {
            // Chamfered stone surround, lit from the top-left.
            k = 1.25 - (ds / sw) * 0.35 + (hash(x >> 2, y >> 2, 6) - 0.5) * 0.12;
          } else {
            const bh = m * 0.06, row = Math.floor(y / bh), bw = m * 0.13;
            const bx = (x + (row & 1) * bw * 0.5) % bw, by = y % bh;
            const joint = bx < 2 || by < 2;
            k = (joint ? 0.55 : 0.85 + (hash(Math.floor((x + (row & 1) * bw * 0.5) / bw), row, 8) - 0.5) * 0.2) + (hash(x, y, 9) - 0.5) * 0.1;
          }
          bd[o] = wr * k; bd[o + 1] = wg * k; bd[o + 2] = wb * k; bd[o + 3] = 255;
        }
      }
    }
    Object.assign(winCache, { key, region, trace, bg });
    return winCache;
  }

  /*
   * The per-pixel pass.
   *
   * PROBLEM: even with the grid trick each pixel still measures ~20 seeds
   * (9 squares, busy ones holding 4), ~9 million distance checks for a
   * phone-sized frame -- too slow for video.
   * SOLUTION: work in 4x4 pixel blocks. For a block, every candidate seed
   * gets its nearest and farthest possible distance to the block. Two
   * seeds are guaranteed within M2 (the second-smallest "farthest"
   * distance) of every pixel in the block, so a seed whose nearest
   * possible distance is beyond M2 can never be a pixel's first or second
   * nearest. That cull typically leaves 2-4 seeds, which the 16 pixels
   * then share.
   */
  const keep = new Int32Array(256);
  function paint(P) {
    const { d, w, h, s, gw, gh, cOff, cand, sx, sy, sz, cr, cg, cb, region, trace, wallD, T, TL, TO, br, bg, bb, lead, glass, shaded, hasTrace, opal, natural, src, cl, paintAmt } = P;
    const B = 8, invS = 1 / s;
    for (let y0 = 0; y0 < h; y0 += B) {
      const y1 = Math.min(h, y0 + B) - 1;
      for (let x0 = 0; x0 < w; x0 += B) {
        const x1 = Math.min(w, x0 + B) - 1;
        // Candidate squares: those of the block's corners (usually one).
        const ja = Math.min(gh - 1, (y0 * invS) | 0), jb = Math.min(gh - 1, (y1 * invS) | 0);
        const ia = Math.min(gw - 1, (x0 * invS) | 0), ib = Math.min(gw - 1, (x1 * invS) | 0);
        let M1 = Infinity, M2 = Infinity;
        for (let j = ja; j <= jb; j++) for (let i = ia; i <= ib; i++) {
          const ck = j * gw + i;
          for (let c = cOff[ck], ce = cOff[ck + 1]; c < ce; c++) {
            const q = cand[c], qx = sx[q], qy = sy[q];
            const fx = Math.max(Math.abs(qx - x0), Math.abs(qx - x1)), fy = Math.max(Math.abs(qy - y0), Math.abs(qy - y1));
            const far = fx * fx + fy * fy;
            if (far < M1) { M2 = M1; M1 = far; } else if (far < M2) M2 = far;
          }
        }
        let nk = 0;
        for (let j = ja; j <= jb; j++) for (let i = ia; i <= ib; i++) {
          const ck = j * gw + i;
          for (let c = cOff[ck], ce = cOff[ck + 1]; c < ce; c++) {
            const q = cand[c], qx = sx[q], qy = sy[q];
            const nx = qx < x0 ? x0 - qx : qx > x1 ? qx - x1 : 0, ny = qy < y0 ? y0 - qy : qy > y1 ? qy - y1 : 0;
            if (nx * nx + ny * ny <= M2) {
              let dup = false;
              for (let t = 0; t < nk; t++) if (keep[t] === q) { dup = true; break; }
              if (!dup && nk < 256) keep[nk++] = q;
            }
          }
        }
        for (let y = y0; y <= y1; y++) {
          // Daylight comes from above: the top of the window is a touch brighter.
          const sky = glass ? 1.12 - (y / h) * 0.22 : 1;
          for (let x = x0; x <= x1; x++) {
            const pi = y * w + x, o = pi * 4;
            if (region && region[pi] === 0) {
              d[o] = wallD[o]; d[o + 1] = wallD[o + 1]; d[o + 2] = wallD[o + 2]; d[o + 3] = 255;
              continue;
            }
            if (hasTrace) {
              const tr = trace[pi];
              if (tr < 0) {
                // Thick frame / tracery lead with a rounded highlight.
                const v = Math.min(1, -tr / (lead * 1.6));
                const k = 0.5 + 0.9 * v * v;
                d[o] = br * k + 10; d[o + 1] = bg * k + 10; d[o + 2] = bb * k + 12; d[o + 3] = 255;
                continue;
              }
            }
            let d1 = Infinity, d2 = Infinity, best = 0;
            for (let t = 0; t < nk; t++) {
              const q = keep[t];
              const dx = sx[q] - x, dy = sy[q] - y;
              const dd = dx * dx + dy * dy;
              if (dd < d1) { d2 = d1; d1 = dd; best = q; } else if (dd < d2) d2 = dd;
            }
            const size = sz[best];
            const sd1 = Math.sqrt(d1);
            const e = Math.sqrt(d2) - sd1; // distance to the border, roughly x2
            // Small cells get proportionally thinner borders so detail stays readable.
            const lw = lead * (size < s ? 0.7 : 1);
            if (lw > 0 && e < lw) {
              if (glass) {
                // Lead came: dark, with a soft ridge highlight down its middle.
                const v = 1 - e / lw;
                const k = 0.55 + 1.1 * v * v * v;
                d[o] = br * k + 6; d[o + 1] = bg * k + 6; d[o + 2] = bb * k + 8; d[o + 3] = 255;
              } else { d[o] = br; d[o + 1] = bg; d[o + 2] = bb; d[o + 3] = 255; }
              continue;
            }
            let r = cr[best], g = cg[best], b = cb[best];
            if (shaded) {
              const k = 1.15 - Math.min(1, sd1 / size) * 0.45;
              r *= k; g *= k; b *= k;
            } else if (glass) {
              // Light through glass: glowing middle, darker rim next to the lead,
              // streaks and bubbles from the texture, opal milkiness for lamps.
              const tx = T[(pi + TO[best]) % TL];
              const glow = (1.3 - Math.min(1, sd1 / size) * 0.5) * sky;
              const rim = e < lw * 2.4 ? 0.72 + 0.28 * (e - lw) / (lw * 1.4) : 1;
              let k = glow * rim * (1 + tx * 0.16);
              if (paintAmt) {
                // Grisaille: dark glass paint wherever the photo is darker
                // than the piece's average -- eyes, brows, folds.
                const Ls = src[o] * 0.299 + src[o + 1] * 0.587 + src[o + 2] * 0.114;
                let f = (Ls + 18) / (cl[best] + 18);
                f = f > 1.1 ? 1.1 : f < 0.12 ? 0.12 : f;
                k *= 1 + (f * f - 1) * paintAmt;
              }
              r *= k; g *= k; b *= k;
              if (opal) {
                const m = opal * Math.max(0, Math.min(1, 0.5 + tx * 0.6));
                r += (250 - r) * m * 0.55; g += (236 - g) * m * 0.55; b += (205 - b) * m * 0.55;
              }
              if (natural) { const mm = (r + g + b) / 3; r = mm + (r - mm) * 1.5; g = mm + (g - mm) * 1.5; b = mm + (b - mm) * 1.5; }
            }
            d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
          }
        }
      }
    }
  }

  // k: render scale (1 for stills, <1 for the reduced video pass); sizes
  // are taken from the full frame so both passes give the same look.
  function render(ctx, source, w, h, params, timeMs, k) {
    const fullMin = Math.min(w, h) / k;
    // Scale with the frame both ways, so a phone clip and a big photo get the same look.
    const s = Math.max(3, params.cellSize * Math.max(0.45, fullMin / 900) * k);
    const gw = Math.ceil(w / s) + 1, gh = Math.ceil(h / s) + 1;
    const n = gw * gh;
    const jit = params.jitter / 100;
    const t = params.animate ? timeMs / 1000 : 0;

    // A 2x-resolution thumbnail of the grid area: four samples per square,
    // used both for detail scores and for seed colors.
    const fw = gw * 2, fh = gh * 2;
    const tiny = PF.canvas.scratchCanvas(tinyCache, fw, fh);
    const tctx = tiny.getContext('2d', { willReadFrequently: true });
    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = 'high';
    tctx.clearRect(0, 0, fw, fh);
    tctx.drawImage(source, 0, 0, gw * s * ((source.videoWidth || source.width) / w), gh * s * ((source.videoHeight || source.height) / h), 0, 0, fw, fh);
    const td = tctx.getImageData(0, 0, fw, fh).data;
    const lumAt = (x, y) => { const q = (Math.min(fh - 1, y) * fw + Math.min(fw - 1, x)) * 4; return td[q] * 0.299 + td[q + 1] * 0.587 + td[q + 2] * 0.114; };

    // Detail score per square: brightness spread across its samples.
    const score = new Float32Array(n);
    for (let j = 0; j < gh; j++) {
      for (let i = 0; i < gw; i++) {
        let lo = 255, hi = 0;
        for (let b = 0; b < 3; b++) for (let a = 0; a < 3; a++) { const v = lumAt(i * 2 + a, j * 2 + b); if (v < lo) lo = v; if (v > hi) hi = v; }
        score[j * gw + i] = hi - lo;
      }
    }
    let cut = Infinity;
    if (params.detail > 0) {
      const sorted = Float32Array.from(score).sort();
      cut = sorted[Math.min(n - 1, Math.floor(n * (1 - params.detail / 100)))];
      cut = Math.max(cut, 12); // a nearly flat square never splits
    }

    // Seeds: 1 per square, or 4 per busy square.
    const start = new Uint32Array(n + 1);
    const SX = [], SY = [], SZ = [], CR = [], CG = [], CB = [], CL = [];
    const src = PF.fx.readSource(srcCache, source, w, h).data;
    const pal = PALETTES[params.palette] || null;
    const addSeed = (x, y, size, fx, fy, fwid) => {
      // Color: the pixel under the seed blended with the area's average.
      let r = 0, g = 0, b = 0, m = 0;
      for (let v = fy; v < fy + fwid; v++) for (let u = fx; u < fx + fwid; u++) { const q = (Math.min(fh - 1, v) * fw + Math.min(fw - 1, u)) * 4; r += td[q]; g += td[q + 1]; b += td[q + 2]; m++; }
      const px = Math.min(w - 1, Math.max(0, x | 0)), py = Math.min(h - 1, Math.max(0, y | 0));
      const p = (py * w + px) * 4;
      r = (src[p] + r / m) / 2; g = (src[p + 1] + g / m) / 2; b = (src[p + 2] + b / m) / 2;
      CL.push(r * 0.299 + g * 0.587 + b * 0.114);
      if (pal) [r, g, b] = toGlass(r, g, b, pal, fx, fy);
      SX.push(x); SY.push(y); SZ.push(size);
      CR.push(r); CG.push(g); CB.push(b);
    };
    for (let j = 0; j < gh; j++) {
      for (let i = 0; i < gw; i++) {
        const k = j * gw + i;
        start[k] = SX.length;
        if (score[k] >= cut) {
          const hs = s / 2;
          for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) {
            const fi = i * 2 + a, fj = j * 2 + b;
            let ox = PF.fx.hash(fi, fj, 3), oy = PF.fx.hash(fi, fj, 4);
            if (t) { ox += Math.sin(t * 1.1 + fi * 1.7 + fj) * 0.15; oy += Math.cos(t * 0.9 + fj * 1.3 + fi) * 0.15; }
            addSeed((fi + 0.5 + (ox - 0.5) * jit) * hs, (fj + 0.5 + (oy - 0.5) * jit) * hs, hs, fi, fj, 1);
          }
        } else {
          let ox = PF.fx.hash(i, j, 1), oy = PF.fx.hash(i, j, 2);
          if (t) { ox += Math.sin(t * 0.9 + k) * 0.15; oy += Math.cos(t * 0.8 + k * 1.3) * 0.15; }
          addSeed((i + 0.5 + (ox - 0.5) * jit) * s, (j + 0.5 + (oy - 0.5) * jit) * s, s, i * 2, j * 2, 2);
        }
      }
    }
    start[n] = SX.length;
    const sx = Float32Array.from(SX), sy = Float32Array.from(SY), sz = Float32Array.from(SZ);
    const ns = SX.length;
    // Each piece reads the glass texture from its own spot, so neighbors differ.
    const TO = new Int32Array(ns);
    for (let q = 0; q < ns; q++) TO[q] = Math.floor(PF.fx.hash(q, 5, 9) * w * h * 0.5);

    const out = ctx.createImageData(w, h);
    const d = out.data;
    const [br, bg, bb] = PF.fx.hexToRgb(params.borderColor);
    const style = params.style;
    const glass = style === 'glass';
    const fsc = Math.min(1, Math.max(0.5, fullMin / 900)) * k;
    const lead = glass ? Math.max(params.border, 1.5) * fsc * 1.4 : params.border;
    const win = glass ? windowLayout(w, h, params.window, Math.round(lead * 10) / 10, params.wall, params.borderColor) : null;
    const region = win ? win.region : null, trace = win ? win.trace : null, wallD = win ? win.bg.data : null;
    const T = glass ? glassTexture(w, h) : null;
    const TL = T ? T.length : 0;
    const opal = pal ? pal.opal : 0;
    const shadeWin = glass && params.window !== 'none';
    const hasTrace = !!(win && params.window !== 'none');

    // Candidate lists: for every grid square, the seeds of its 3x3
    // neighborhood in one flat array, so the pixel loop is a single tight
    // loop with no bounds checks.
    const cOff = new Uint32Array(n + 1);
    let total = 0;
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      cOff[j * gw + i] = total;
      for (let b = Math.max(0, j - 1); b <= Math.min(gh - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(gw - 1, i + 1); a++) total += start[b * gw + a + 1] - start[b * gw + a];
    }
    cOff[n] = total;
    const cand = new Int32Array(total);
    for (let j = 0, c = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      for (let b = Math.max(0, j - 1); b <= Math.min(gh - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(gw - 1, i + 1); a++) {
        for (let q = start[b * gw + a], e = start[b * gw + a + 1]; q < e; q++) cand[c++] = q;
      }
    }
    const cr = Float32Array.from(CR), cg = Float32Array.from(CG), cb = Float32Array.from(CB);

    paint({ d, w, h, s, gw, gh, cOff, cand, sx, sy, sz, cr, cg, cb, region, trace, wallD, T, TL, TO, br, bg, bb, lead, glass, shaded: style === 'shaded', hasTrace, opal, natural: !pal, src, cl: Float32Array.from(CL), paintAmt: glass ? params.paint / 100 : 0 });
    ctx.putImageData(out, 0, 0);

    if (shadeWin && params.window === 'lamp shade') drawLampParts(ctx, w, h);
    if (shadeWin) {
      // Soft vignette: a dim church interior around the lit glass.
      const vg = ctx.createRadialGradient(w / 2, h * 0.45, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75);
      vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.5)');
      ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h);
    }
  }

  /*
   * PROBLEM: even culled, the Voronoi pass costs ~40-60 ns per pixel, so a
   * 576x768 phone clip sits right at the edge of real time.
   * SOLUTION: on video, build the window at 0.75x and let drawImage scale
   * it up. Pieces and lead are several pixels wide, so the softening is
   * invisible in motion; stills always render at full resolution.
   */
  const lowCache = {};
  function apply(ctx, source, w, h, params, timeMs, info) {
    if (info && !info.isStatic && w * h > 250000) {
      const lw = Math.round(w * 0.75), lh = Math.round(h * 0.75);
      const low = PF.canvas.scratchCanvas(lowCache, lw, lh);
      render(low.getContext('2d'), source, lw, lh, params, timeMs, lw / w);
      ctx.save();
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(low, 0, 0, w, h);
      ctx.restore();
      return;
    }
    render(ctx, source, w, h, params, timeMs, 1);
  }

  // Bronze cap, stem and foot under a leaded-glass shade, plus a warm glow.
  function drawLampParts(ctx, w, h) {
    const cx = w / 2, y0 = h * 0.08, y1 = h * 0.8;
    ctx.save();
    // Round the dome: the glass darkens toward its left and right edges.
    ctx.globalCompositeOperation = 'multiply';
    const roundG = ctx.createLinearGradient(cx - w * 0.47, 0, cx + w * 0.47, 0);
    roundG.addColorStop(0, 'rgb(70,64,58)'); roundG.addColorStop(0.3, 'rgb(235,230,225)'); roundG.addColorStop(0.42, '#fff');
    roundG.addColorStop(0.7, 'rgb(225,220,215)'); roundG.addColorStop(1, 'rgb(60,55,50)');
    ctx.fillStyle = roundG; ctx.fillRect(0, y0, w, y1 - y0 + h * 0.04);
    ctx.globalCompositeOperation = 'destination-over';
    const glow = ctx.createRadialGradient(cx, y1 * 0.8, 10, cx, y1 * 0.8, Math.max(w, h) * 0.6);
    glow.addColorStop(0, 'rgba(255,190,110,0.35)'); glow.addColorStop(1, 'rgba(255,190,110,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
    const bronze = (x0, x1) => {
      const g = ctx.createLinearGradient(x0, 0, x1, 0);
      g.addColorStop(0, '#2a1d10'); g.addColorStop(0.35, '#9c7442'); g.addColorStop(0.5, '#e2c088'); g.addColorStop(0.7, '#7a5530'); g.addColorStop(1, '#22170c');
      return g;
    };
    // Cap and finial.
    const capW = w * 0.24;
    ctx.fillStyle = bronze(cx - capW / 2, cx + capW / 2);
    ctx.beginPath(); ctx.ellipse(cx, y0, capW / 2, h * 0.018, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillRect(cx - w * 0.015, y0 - h * 0.05, w * 0.03, h * 0.05);
    ctx.beginPath(); ctx.arc(cx, y0 - h * 0.055, w * 0.025, 0, Math.PI * 2); ctx.fill();
    // Stem and foot below the scalloped rim.
    const stemTop = y1 + h * 0.03, foot = h * 0.975;
    ctx.fillStyle = bronze(cx - w * 0.035, cx + w * 0.035);
    ctx.fillRect(cx - w * 0.03, stemTop, w * 0.06, foot - stemTop);
    ctx.fillStyle = bronze(cx - w * 0.2, cx + w * 0.2);
    ctx.beginPath(); ctx.ellipse(cx, foot, w * 0.2, h * 0.02, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  PF.Effects.register({
    id: 'cells',
    name: 'Stained Glass',
    tagline: 'Turn your picture into a glowing leaded church window, rose window or glass lamp shade.',
    accepts: ['image', 'video'],
    animated: (p) => p.animate,
    params: [
      { key: 'window', label: 'Window', type: 'select', options: ['gothic arch', 'rose', 'lamp shade', 'none'], default: 'gothic arch' },
      { key: 'palette', label: 'Glass colors', type: 'select', options: ['jewel', 'opaline', 'picture'], default: 'jewel' },
      { key: 'style', label: 'Style', type: 'select', options: ['glass', 'flat', 'shaded'], default: 'glass' },
      { key: 'cellSize', label: 'Piece size', type: 'range', min: 6, max: 90, step: 1, default: 30 },
      { key: 'detail', label: 'Detail', type: 'range', min: 0, max: 80, step: 5, default: 55 },
      { key: 'jitter', label: 'Irregularity', type: 'range', min: 0, max: 100, step: 1, default: 90 },
      { key: 'paint', label: 'Painted detail', type: 'range', min: 0, max: 100, step: 5, default: 80 },
      { key: 'border', label: 'Lead width', type: 'range', min: 0, max: 8, step: 0.5, default: 3 },
      { key: 'borderColor', label: 'Lead', type: 'color', default: '#26252b' },
      { key: 'wall', label: 'Wall', type: 'color', default: '#57524c' },
      { key: 'animate', label: 'Let pieces drift', type: 'toggle', default: false },
    ],
    presets: {
      cathedral:      { window: 'gothic arch', palette: 'jewel', style: 'glass', cellSize: 30, detail: 55, paint: 80, jitter: 90, border: 3, borderColor: '#26252b', wall: '#57524c', animate: false },
      'rose window':  { window: 'rose', palette: 'jewel', style: 'glass', cellSize: 24, detail: 50, paint: 60, jitter: 95, border: 2.5, borderColor: '#26252b', wall: '#4f4a45', animate: false },
      'glass lamp': { window: 'lamp shade', palette: 'opaline', style: 'glass', cellSize: 24, detail: 50, paint: 55, jitter: 100, border: 2, borderColor: '#3b2a1a', wall: '#17120d', animate: false },
      'mosaic tiles': { window: 'none', palette: 'picture', style: 'flat', cellSize: 20, detail: 40, paint: 0, jitter: 70, border: 1, borderColor: '#f2efe6', wall: '#57524c', animate: false },
    },
    apply,
  });
})();
