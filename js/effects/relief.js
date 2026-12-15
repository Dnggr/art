/**
 * effects/relief.js  ("Coin")
 * Strikes the picture into a commemorative coin: the image becomes a low
 * relief portrait inside a round metal coin, with a beaded inner circle,
 * raised lettering around the rim, a raised rim, and the reeded edge
 * showing where the coin tilts toward you -- lying on a dark velvet tray
 * under a gallery light. Gold, silver and patinated bronze, plus the old
 * full-frame reliefs (stone tablet, plaster, chrome) as presets.
 *
 * How the lighting works: everything is a height field. Brightness of the
 * (blurred) picture becomes height inside the coin; the rim, bead circle
 * and letters are added on top as flat raised shapes. Then each pixel's
 * slope gives a surface normal, and it is lit: diffuse = how directly the
 * surface faces the light, specular = a sharp highlight where it reflects
 * the light toward you. Metals also reflect a simple studio (bright above,
 * dark below), which is what makes gold read as gold rather than yellow
 * plastic.
 *
 * PROBLEM: a photo's raw brightness as height gives a noisy, sandpaper
 * relief, nothing like a struck coin where forms are soft and the field is
 * smooth.
 * SOLUTION: blur first (Smoothness), stretch the tones so the subject
 * fills the relief range, then squash the height with a soft curve so the
 * portrait sits proud of a calm field instead of being all peaks.
 *
 * PROBLEM: the rim lettering, bead circle and rim never change between
 * frames, but drawing text into a height field every frame is wasteful.
 * SOLUTION: render them once into a cached "die" canvas (keyed on size and
 * text) and read its pixels back as extra height.
 */
(function () {
  const smallCache = {}, srcCache = {};
  const dieCache = { key: '', data: null };
  let H = null, hLen = 0;

  const MATERIALS = {
    gold:    { base: [222, 170, 66], spec: 0.85, shine: 34, grain: 0, metal: true, env: 0.55 },
    silver:  { base: [192, 197, 205], spec: 0.95, shine: 46, grain: 0, metal: true, env: 0.7 },
    bronze:  { base: [176, 112, 62], spec: 0.55, shine: 22, grain: 4, metal: true, env: 0.35 },
    stone:   { base: [148, 144, 136], spec: 0.15, shine: 12, grain: 26 },
    plaster: { base: [238, 233, 222], spec: 0.08, shine: 8, grain: 6 },
    chrome:  { base: null, spec: 0.9, shine: 60, grain: 0 },
    'own colors': { base: 'src', spec: 0.2, shine: 18, grain: 0 },
  };

  function coverCrop(sw, sh, tw, th) {
    const s = Math.max(tw / sw, th / sh);
    const cw = tw / s, ch = th / s;
    return [(sw - cw) / 2, (sh - ch) / 2, cw, ch];
  }

  function coinGeometry(w, h) {
    const R = Math.min(w, h) * 0.44;
    const thick = R * 0.06;
    return { cx: w / 2, cy: h / 2 - thick * 0.6, R, thick, inner: R * 0.86, field: R * 0.74 };
  }

  // The die: rim, bead circle and lettering as a height map (0..255 alpha).
  function buildDie(w, h, G, text) {
    const key = [w, h, text].join('|');
    if (dieCache.key === key) return dieCache.data;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d');
    const { cx, cy, R, inner, field } = G;
    g.fillStyle = '#fff'; g.strokeStyle = '#fff';
    // Bead circle between the portrait field and the lettering.
    const beadR = Math.max(1.2, R * 0.012), ringR = field + beadR * 2.2;
    const nb = Math.round((Math.PI * 2 * ringR) / (beadR * 3.2));
    for (let i = 0; i < nb; i++) {
      const a = (i / nb) * Math.PI * 2;
      g.beginPath(); g.arc(cx + Math.cos(a) * ringR, cy + Math.sin(a) * ringR, beadR, 0, Math.PI * 2); g.fill();
    }
    // Lettering, centred at the top and reading clockwise; two stars at the bottom.
    const fs = Math.max(8, R * 0.085);
    g.font = `700 ${fs}px Georgia, 'Times New Roman', serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const tr = (ringR + inner) / 2 + beadR * 0.6;
    const str = String(text || '').toUpperCase();
    const widths = [...str].map((ch) => g.measureText(ch).width + fs * 0.12);
    const total = widths.reduce((a, b) => a + b, 0);
    const span = Math.min(Math.PI * 1.55, total / tr);
    const scale = span / Math.max(1e-6, total / tr);
    let a = -Math.PI / 2 - span / 2;
    [...str].forEach((ch, i) => {
      const da = (widths[i] / tr) * scale;
      const mid = a + da / 2;
      g.save(); g.translate(cx + Math.cos(mid) * tr, cy + Math.sin(mid) * tr); g.rotate(mid + Math.PI / 2);
      g.scale(Math.min(1, scale), 1);
      g.fillText(ch, 0, 0); g.restore();
      a += da;
    });
    const star = (x, y, r) => {
      g.beginPath();
      for (let k = 0; k < 10; k++) { const rr = k & 1 ? r * 0.45 : r, an = -Math.PI / 2 + (k * Math.PI) / 5; g.lineTo(x + Math.cos(an) * rr, y + Math.sin(an) * rr); }
      g.closePath(); g.fill();
    };
    [Math.PI / 2 - 0.22, Math.PI / 2, Math.PI / 2 + 0.22].forEach((an, i) => star(cx + Math.cos(an) * tr, cy + Math.sin(an) * tr, fs * (i === 1 ? 0.5 : 0.36)));
    const data = g.getImageData(0, 0, w, h).data;
    const A = new Uint8Array(w * h);
    for (let i = 0; i < A.length; i++) A[i] = data[i * 4 + 3];
    dieCache.key = key; dieCache.data = A;
    return A;
  }

  // Background tray + the reeded edge band, drawn under the face.
  function drawSetting(ctx, w, h, G, mat, bgHex) {
    const { cx, cy, R, thick } = G;
    const bg = PF.fx.hexToRgb(bgHex);
    ctx.fillStyle = bgHex; ctx.fillRect(0, 0, w, h);
    const spot = ctx.createRadialGradient(cx, cy - R * 0.3, R * 0.2, cx, cy, Math.max(w, h) * 0.7);
    spot.addColorStop(0, `rgba(${Math.min(255, bg[0] + 40)},${Math.min(255, bg[1] + 40)},${Math.min(255, bg[2] + 40)},0.9)`);
    spot.addColorStop(1, 'rgba(0,0,0,0.7)');
    ctx.fillStyle = spot; ctx.fillRect(0, 0, w, h);
    // Soft contact shadow.
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.75)'; ctx.shadowBlur = R * 0.12; ctx.shadowOffsetY = R * 0.06;
    ctx.fillStyle = '#000';
    ctx.beginPath(); ctx.arc(cx, cy + thick, R, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  // Static coin parts as height: rim + die (S), and how much of the
  // portrait shows at each pixel (FW: 1 in the field, feathered at its edge).
  const staticCache = { key: '' };
  function coinStatics(w, h, G, text) {
    const key = [w, h, text].join('|');
    if (staticCache.key === key) return staticCache;
    const die = buildDie(w, h, G, text);
    const S = new Float32Array(w * h), FW = new Float32Array(w * h);
    for (let y = 0, i = 0; y < h; y++) {
      for (let x = 0; x < w; x++, i++) {
        const dx = x - G.cx, dy = y - G.cy, r = Math.sqrt(dx * dx + dy * dy);
        if (r < G.field) FW[i] = Math.min(1, (G.field - r) / (G.R * 0.04));
        let hh = 0;
        if (r > G.inner) {
          const t = Math.min(1, (r - G.inner) / (G.R - G.inner));
          hh = 0.9 * Math.sin(Math.min(1, t * 1.6) * Math.PI * 0.5);
        }
        S[i] = hh + (die[i] / 255) * 0.42;
      }
    }
    Object.assign(staticCache, { key, S, FW });
    return staticCache;
  }

  // The tray behind the coin, cached as pixels.
  const settingCache = { key: '', data: null };
  function settingPixels(ctx, w, h, G, bg) {
    const key = [w, h, bg].join('|');
    if (settingCache.key !== key) {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d');
      drawSetting(g, w, h, G, null, bg);
      settingCache.data = g.getImageData(0, 0, w, h).data;
      settingCache.key = key;
    }
    return settingCache.data;
  }

  // x^n lookup for the specular term (Math.pow per pixel is slow).
  const powCache = { n: -1, lut: new Float32Array(1025) };
  function powLut(n) {
    if (powCache.n !== n) { for (let i = 0; i <= 1024; i++) powCache.lut[i] = Math.pow(i / 1024, n); powCache.n = n; }
    return powCache.lut;
  }

  // Running-sum box blur, horizontal then vertical, in place.
  let tmpBuf = null, colAcc = null;
  function boxBlur(A, w, h, r, bx0, by0, bx1, by1) {
    if (!tmpBuf || tmpBuf.length !== A.length) tmpBuf = new Float32Array(A.length);
    const T = tmpBuf, k = 1 / (2 * r + 1);
    for (let y = by0; y < by1; y++) {
      const row = y * w;
      let acc = 0;
      for (let x = bx0 - r; x <= bx0 + r; x++) acc += A[row + Math.min(w - 1, Math.max(0, x))];
      for (let x = bx0; x < bx1; x++) {
        T[row + x] = acc * k;
        const xa = x + r + 1, xb = x - r;
        acc += A[row + (xa < w ? xa : w - 1)] - A[row + (xb > 0 ? xb : 0)];
      }
    }
    // Vertical pass row by row (one running sum per column) so memory is
    // read in order rather than striding down columns.
    if (!colAcc || colAcc.length < w) colAcc = new Float32Array(w);
    const C = colAcc;
    for (let x = bx0; x < bx1; x++) C[x] = 0;
    for (let y = by0 - r; y <= by0 + r; y++) { const row = Math.min(by1 - 1, Math.max(by0, y)) * w; for (let x = bx0; x < bx1; x++) C[x] += T[row + x]; }
    for (let y = by0; y < by1; y++) {
      const row = y * w, ya = Math.min(by1 - 1, y + r + 1) * w, yb = Math.max(by0, y - r) * w;
      for (let x = bx0; x < bx1; x++) { A[row + x] = C[x] * k; C[x] += T[ya + x] - T[yb + x]; }
    }
  }

  // Smooth blotches for toning (bilinear value noise, deterministic).
  function blotch(x, y, cell, seed) {
    const fx = x / cell, fy = y / cell, xi = fx | 0, yi = fy | 0, tx = fx - xi, ty = fy - yi;
    const hs = PF.fx.hash;
    const a = hs(xi, yi, seed), b = hs(xi + 1, yi, seed), c = hs(xi, yi + 1, seed), d = hs(xi + 1, yi + 1, seed);
    const u = tx * tx * (3 - 2 * tx), v = ty * ty * (3 - 2 * ty);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }

  // The toning blotches never change, so they are computed once per size.
  const toneCache = { key: '', N: null };
  function toneNoise(w, h) {
    const key = w + 'x' + h;
    if (toneCache.key === key) return toneCache.N;
    const N = new Float32Array(w * h), cell = Math.max(4, Math.min(w, h) * 0.02);
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      const v = blotch(x, y, cell, 21) * 0.75 + blotch(x, y, cell * 0.3, 22) * 0.25;
      N[i] = v * v * 2.2;
    }
    toneCache.key = key; toneCache.N = N;
    return N;
  }

  let outImg = null;
  function apply(ctx, source, w, h, params, timeMs) {
    const mat = MATERIALS[params.material] || MATERIALS.gold;
    const coin = params.shape === 'coin';
    const G = coin ? coinGeometry(w, h) : null;
    const fs = PF.fx.frameScale(w, h);

    /*
     * PROBLEM: reading a blurred full-size copy back from the canvas
     * (getImageData on w x h) was the slowest step of the whole effect.
     * SOLUTION: the blur is "draw small, scale up", so only read the SMALL
     * canvas and do the scale-up ourselves (bilinear) while building the
     * height field. Same result, a fraction of the readback.
     */
    const factor = Math.max(1, params.smoothness * fs * 1.2);
    const sw = Math.max(2, Math.round(w / factor)), sh = Math.max(2, Math.round(h / factor));
    const small = PF.canvas.scratchCanvas(smallCache, sw, sh);
    const sc = small.getContext('2d', { willReadFrequently: true });
    sc.imageSmoothingEnabled = true; sc.imageSmoothingQuality = 'high';
    if (coin) {
      // The picture cover-cropped into the round field (biased upward a
      // little, where faces usually are).
      sc.fillStyle = '#000'; sc.fillRect(0, 0, sw, sh);
      const iw = source.videoWidth || source.width, ih = source.videoHeight || source.height;
      const side = G.field * 2;
      const [cx0, cy0, cW, cH] = coverCrop(iw, ih, side, side);
      const k = sw / w;
      sc.drawImage(source, cx0, Math.max(0, cy0 - cH * 0.08), cW, cH, (G.cx - G.field) * k, (G.cy - G.field) * k, side * k, side * k);
    } else {
      sc.drawImage(source, 0, 0, sw, sh);
    }
    const sd = sc.getImageData(0, 0, sw, sh).data;
    const L = new Float32Array(sw * sh);
    for (let i = 0; i < L.length; i++) L[i] = (sd[i * 4] * 0.299 + sd[i * 4 + 1] * 0.587 + sd[i * 4 + 2] * 0.114) / 255;

    // Tone stretch inside the area that carries the picture.
    let lo = 0, hi = 1;
    {
      const hist = new Uint32Array(256); let cnt = 0;
      for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
        if (coin) { const dx = x * w / sw - G.cx, dy = y * h / sh - G.cy; if (dx * dx + dy * dy > G.field * G.field * 0.9) continue; }
        hist[(L[y * sw + x] * 255) | 0]++; cnt++;
      }
      const at = (q) => { let acc = 0; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= q * cnt) return v / 255; } return 1; };
      if (cnt > 16) { lo = at(0.02); hi = Math.max(lo + 0.1, at(0.98)); }
    }

    const n = w * h;
    if (hLen !== n) { H = new Float32Array(n); hLen = n; }
    const sign = params.carve ? -1 : 1;
    const st = coin ? coinStatics(w, h, G, params.text) : null;
    const S = st ? st.S : null, FW = st ? st.FW : null;
    const relief = 0.55;
    const kx = (sw - 1) / Math.max(1, w - 1), ky = (sh - 1) / Math.max(1, h - 1), inv = 1 / (hi - lo);
    // 1) portrait height (bilinear from the small blur), 2) a box blur to
    // remove the faint facets bilinear leaves in the slope, 3) add the
    // static rim and lettering.
    for (let y = 0, i = 0; y < h; y++) {
      const fy = y * ky, y0 = fy | 0, y1 = Math.min(sh - 1, y0 + 1), ty = fy - y0;
      const r0 = y0 * sw, r1 = y1 * sw;
      for (let x = 0; x < w; x++, i++) {
        if (coin && FW[i] === 0) { H[i] = 0; continue; }
        const fx = x * kx, x0 = fx | 0, x1 = x0 + 1 < sw ? x0 + 1 : x0, tx = fx - x0;
        const a = L[r0 + x0] + (L[r0 + x1] - L[r0 + x0]) * tx;
        const b = L[r1 + x0] + (L[r1 + x1] - L[r1 + x0]) * tx;
        let v = ((a + (b - a) * ty) - lo) * inv;
        v = v < 0 ? 0 : v > 1 ? 1 : v;
        if (!coin) { H[i] = sign * v; continue; }
        // Soft curve: shadows sink to the field, lights rise smoothly.
        const sv = v * v * (3 - 2 * v);
        H[i] = (sign * sv + (sign < 0 ? 1 : 0)) * relief * FW[i];
      }
    }
    const br = Math.max(1, Math.round(factor * 0.5));
    if (coin) {
      const m = G.field + br * 2;
      boxBlur(H, w, h, br, Math.max(0, Math.floor(G.cx - m)), Math.max(0, Math.floor(G.cy - m)), Math.min(w, Math.ceil(G.cx + m)), Math.min(h, Math.ceil(G.cy + m)));
    } else boxBlur(H, w, h, br, 0, 0, w, h);
    if (coin) for (let i = 0; i < n; i++) H[i] += S[i];

    const src = mat.base === 'src' ? PF.fx.readSource(srcCache, source, w, h).data : null;
    const depth = (params.depth / 100) * 12 * (coin ? 1.4 : 1) * fs;
    const ang = ((params.lightAngle + (params.orbit ? (timeMs / 1000) * 40 : 0)) * Math.PI) / 180;
    const elev = (params.lightHeight * Math.PI) / 180;
    const lx = Math.cos(ang) * Math.cos(elev), ly = -Math.sin(ang) * Math.cos(elev), lz = Math.sin(elev);
    // Half-vector between the light and a viewer looking straight down.
    let hx = lx, hy = ly, hz = lz + 1;
    const hn = Math.hypot(hx, hy, hz); hx /= hn; hy /= hn; hz /= hn;
    const wear = params.wear / 100;
    const bronze = params.material === 'bronze';
    const patina = bronze ? wear : wear * 0.35;
    const PL = powLut(mat.shine);
    const TN = coin && wear > 0 ? toneNoise(w, h) : null;

    if (!outImg || outImg.width !== w || outImg.height !== h) outImg = new ImageData(w, h);
    const out = outImg, d = out.data;
    if (coin) d.set(settingPixels(ctx, w, h, G, params.bg));
    const base0 = mat.base;
    const x0 = coin ? Math.max(0, Math.floor(G.cx - G.R - 2)) : 0, x1 = coin ? Math.min(w, Math.ceil(G.cx + G.R + 2)) : w;
    const y0 = coin ? Math.max(0, Math.floor(G.cy - G.R - 2)) : 0, y1 = coin ? Math.min(h, Math.ceil(G.cy + G.R + G.thick + 2)) : h;
    const R2 = coin ? G.R * G.R : 0;
    const ridges = coin ? Math.round(G.R * 0.9) : 0;
    const mr = base0 ? base0[0] : 200, mg = base0 ? base0[1] : 200, mb = base0 ? base0[2] : 205;
    const scr = Math.min(255, mr * 1.2 + 30), scg = Math.min(255, mg * 1.2 + 30), scb = Math.min(255, mb * 1.2 + 30);
    const env = mat.env || 0, spk = mat.spec, grain = mat.grain || 0, metal = !!mat.metal;
    for (let y = y0; y < y1; y++) {
      const ym = y > 0 ? y - 1 : y, yp = y < h - 1 ? y + 1 : y;
      for (let x = x0; x < x1; x++) {
        const o = (y * w + x) * 4;
        if (coin) {
          const dx = x - G.cx, dy = y - G.cy;
          if (dx * dx + dy * dy > R2) {
            // The reeded edge: visible below the face where the coin tilts to us.
            const eyy = dy - G.thick;
            if (dx * dx + eyy * eyy > R2 || dy < 0) continue;
            const a = Math.atan2(dy, dx);
            const rid = 0.55 + 0.45 * Math.cos(a * ridges);
            const side = Math.cos(a) * 0.5 + 0.5;               // darker toward the right
            const k = (0.35 + 0.4 * rid) * (1.05 - side * 0.5) * (0.75 + 0.25 * (1 - dy / (G.R + G.thick)));
            d[o] = mr * k; d[o + 1] = mg * k; d[o + 2] = mb * k; d[o + 3] = 255;
            continue;
          }
        }
        const xm = x > 0 ? x - 1 : x, xp = x < w - 1 ? x + 1 : x;
        const ddx = (H[y * w + xp] - H[y * w + xm]) * depth;
        const ddy = (H[yp * w + x] - H[ym * w + x]) * depth;
        const nl = 1 / Math.sqrt(ddx * ddx + ddy * ddy + 1);
        const nx = -ddx * nl, ny = -ddy * nl, nz = nl;

        const dl = nx * lx + ny * ly + nz * lz, diff = dl > 0 ? dl : 0;
        const hd = nx * hx + ny * hy + nz * hz;
        const spec = (hd > 0 ? PL[(hd * 1024) | 0] : 0) * spk;
        let r, g, b;
        if (base0 === null) {
          // Chrome: reflect a simple studio environment.
          const t = ny * 0.5 + 0.5;
          const sky = t < 0.5 ? 1 - t * 1.6 : 0.2 + (1 - t) * 0.3;
          const v = 40 + sky * 200 + (nx * 30);
          r = v * 0.92 + spec * 255; g = v * 0.97 + spec * 255; b = v * 1.05 + spec * 255;
        } else {
          let br = mr, bgc = mg, bb = mb;
          if (src) { br = src[o]; bgc = src[o + 1]; bb = src[o + 2]; }
          let k = 0.32 + diff * 0.85;
          if (env) {
            // Metal: mostly a reflected studio, tinted by the metal itself.
            const t = ny * 0.5 + 0.5 - nx * 0.15;
            const envv = t < 0.45 ? 1.25 - t * 0.9 : 0.45 + (1 - t) * 0.5;
            k = k * (1 - env) + envv * env * (0.55 + diff * 0.6);
          }
          const gr = grain ? (PF.fx.hash(x, y, 3) - 0.5) * grain : 0;
          if (metal) { r = br * k + gr + spec * scr; g = bgc * k + gr + spec * scg; b = bb * k + gr + spec * scb; }
          else { r = br * k + gr + spec * 255; g = bgc * k + gr + spec * 255; b = bb * k + gr + spec * 255; }
          if (coin && wear > 0) {
            // Wear: toning/patina settles in the low, sheltered parts;
            // fine scuffs on the high points.
            const hgt = H[y * w + x];
            const low = hgt < 0.5 ? (0.5 - hgt) * 2 : 0;
            if (low > 0) {
              const m = Math.min(0.9, patina * low * TN[y * w + x]);
              // Old metal darkens overall in the recesses, then greens (bronze).
              const dk = 1 - wear * (0.15 + low * 0.3);
              r *= dk; g *= dk; b *= dk;
              if (bronze) { r += (52 - r) * m; g += (98 - g) * m; b += (80 - b) * m; }
              else { r *= 1 - m * 0.55; g *= 1 - m * 0.6; b *= 1 - m * 0.65; }
            }
          }
        }
        d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0);
  }

  PF.Effects.register({
    id: 'relief',
    name: 'Coin',
    tagline: 'Strike your picture into a gold, silver or bronze coin with a lettered rim and reeded edge.',
    accepts: ['image', 'video'],
    animated: (p) => p.orbit,
    params: [
      { key: 'shape', label: 'Shape', type: 'select', options: ['coin', 'full frame'], default: 'coin' },
      { key: 'material', label: 'Metal / material', type: 'select', options: Object.keys(MATERIALS), default: 'gold' },
      { key: 'text', label: 'Rim lettering', type: 'text', default: 'PIXEL MINT · MMXXVI', maxLength: 40 },
      { key: 'depth', label: 'Depth', type: 'range', min: 0, max: 100, step: 1, default: 45 },
      { key: 'smoothness', label: 'Smoothness', type: 'range', min: 1, max: 12, step: 1, default: 4 },
      { key: 'wear', label: 'Wear and toning', type: 'range', min: 0, max: 100, step: 5, default: 15 },
      { key: 'lightAngle', label: 'Light direction', type: 'range', min: 0, max: 360, step: 1, default: 135 },
      { key: 'lightHeight', label: 'Light height', type: 'range', min: 5, max: 85, step: 1, default: 40 },
      { key: 'bg', label: 'Background', type: 'color', default: '#1b1a1f' },
      { key: 'carve', label: 'Carve in instead of raise', type: 'toggle', default: false },
      { key: 'orbit', label: 'Circle the light', type: 'toggle', default: false },
    ],
    presets: {
      'gold coin':    { shape: 'coin', material: 'gold', text: 'PIXEL MINT · MMXXVI', depth: 45, smoothness: 4, wear: 15, lightAngle: 135, lightHeight: 40, bg: '#1b1a1f', carve: false, orbit: false },
      'silver medal': { shape: 'coin', material: 'silver', text: 'FOR DISTINGUISHED PORTRAITURE', depth: 50, smoothness: 4, wear: 10, lightAngle: 120, lightHeight: 45, bg: '#13233a', carve: false, orbit: false },
      'old bronze':   { shape: 'coin', material: 'bronze', text: 'PIXEL MINT · ANNO MMXXVI', depth: 55, smoothness: 5, wear: 60, lightAngle: 150, lightHeight: 35, bg: '#221a14', carve: false, orbit: false },
      'stone tablet': { shape: 'full frame', material: 'stone', text: 'PIXEL MINT · MMXXVI', depth: 45, smoothness: 2, wear: 0, lightAngle: 135, lightHeight: 40, bg: '#1b1a1f', carve: true, orbit: false },
    },
    apply,
  });
})();
