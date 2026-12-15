/**
 * effects/recolor.js
 * Cyanotype: the picture is printed the way 19th-century alternative
 * photographic processes printed it -- by default a cyanotype sun print:
 * Prussian blue in the shadows, bare watercolor paper in the highlights,
 * inside a hand-brushed patch of emulsion whose ragged, streaky edges let
 * the paper show through. The paper has a cold-press tooth, the coating is
 * a little uneven, and the sheet carries faint age stains. Presets switch
 * the chemistry (van dyke brown, albumen sepia in an oval card mount) or
 * fall back to a plain two-color duotone with free hue shift and drift.
 *
 * PROBLEM: color math per pixel (gamma, two-color mix, hue rotation) is
 * wasteful -- there are only 256 possible brightness values.
 * SOLUTION: a 256-entry lookup table maps brightness -> ink density, and
 * the two process colors are hue-rotated once per frame, not per pixel.
 *
 * PROBLEM: the paper texture, the brushed edge, the uneven coating and the
 * stains are noise fields; generating them per frame would be slow and
 * would make stills shimmer.
 * SOLUTION: every field is deterministic (seeded hash) and built once per
 * frame size, then reused; the per-pixel pass is a handful of array reads.
 */
(function () {
  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  function rgbToHsl({ r, g, b }) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (max + min) / 2;
    const d = max - min;
    if (d !== 0) {
      s = d / (1 - Math.abs(2 * l - 1));
      switch (max) {
        case r: h = ((g - b) / d) % 6; break;
        case g: h = (b - r) / d + 2; break;
        default: h = (r - g) / d + 4;
      }
      h *= 60;
      if (h < 0) h += 360;
    }
    return { h, s, l };
  }

  function hslToRgb(h, s, l) {
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 60) [r, g, b] = [c, x, 0];
    else if (h < 120) [r, g, b] = [x, c, 0];
    else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c];
    else if (h < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) };
  }

  /** Rotates a hex color's hue by `deg` degrees, keeping its saturation/lightness. */
  function rotateHue(hex, deg) {
    if (!deg) return hexToRgb(hex);
    const hsl = rgbToHsl(hexToRgb(hex));
    let h = (hsl.h + deg) % 360;
    if (h < 0) h += 360;
    return hslToRgb(h, hsl.s, hsl.l);
  }

  // brightness -> ink density (0 = bare paper, 1 = full ink), cached.
  let lutCache = { key: null, lut: null };
  function densityLUT(balance, process) {
    const key = balance + ':' + process;
    if (lutCache.key === key) return lutCache.lut;
    // balance=50 -> linear. Below 50 pushes midtones toward the ink color;
    // above 50 toward the paper.
    const gamma = Math.pow(2, (balance - 50) / 50);
    const lut = new Float32Array(256);
    for (let v = 0; v < 256; v++) {
      let D = 1 - Math.pow(v / 255, gamma);
      // Printing-out processes have a steep middle: deep shadows, clean
      // paper highlights. The plain duotone stays linear.
      if (process) D = D * D * (3 - 2 * D) * 0.6 + D * 0.4;
      lut[v] = D;
    }
    lutCache = { key, lut };
    return lut;
  }

  /** Smooth value noise (0..1) at w x h with separate x/y feature sizes. */
  function valueNoise(w, h, cellX, cellY, seed) {
    const gw = Math.max(2, Math.ceil(w / cellX) + 2), gh = Math.max(2, Math.ceil(h / cellY) + 2);
    const s = document.createElement('canvas'); s.width = gw; s.height = gh;
    const sx = s.getContext('2d');
    const img = sx.createImageData(gw, gh);
    for (let y = 0, p = 0; y < gh; y++) for (let x = 0; x < gw; x++, p += 4) {
      const v = PF.fx.hash(x, y, seed) * 255;
      img.data[p] = img.data[p + 1] = img.data[p + 2] = v; img.data[p + 3] = 255;
    }
    sx.putImageData(img, 0, 0);
    const big = document.createElement('canvas'); big.width = w; big.height = h;
    const bx = big.getContext('2d', { willReadFrequently: true });
    bx.imageSmoothingEnabled = true; bx.imageSmoothingQuality = 'high';
    bx.drawImage(s, 1, 1, gw - 2, gh - 2, 0, 0, w, h);
    const d = bx.getImageData(0, 0, w, h).data;
    const out = new Float32Array(w * h);
    for (let i = 0, p = 0; i < out.length; i++, p += 4) out[i] = d[p] / 255;
    return out;
  }

  /** 1D smooth noise (-1..1) along n samples with a feature length. */
  function noise1D(n, len, seed) {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const g = i / len, k = Math.floor(g), f = g - k, s = f * f * (3 - 2 * f);
      out[i] = (PF.fx.hash(k, 0, seed) * (1 - s) + PF.fx.hash(k + 1, 0, seed) * s) * 2 - 1;
    }
    return out;
  }

  // Static fields per frame size: paper tooth, coating unevenness, stains.
  let fields = { key: '' };
  function getFields(w, h) {
    const key = w + 'x' + h;
    if (fields.key === key) return fields;
    const fs = PF.fx.frameScale(w, h), n = w * h;
    const bumps = valueNoise(w, h, 5 * fs, 5 * fs, 11);
    const tooth = valueNoise(w, h, 18 * fs, 14 * fs, 12);
    const broad = valueNoise(w, h, 160 * fs, 160 * fs, 13);
    const streak = valueNoise(w, h, 140 * fs, 3.5 * fs, 14);   // horizontal brush strokes
    const streak2 = valueNoise(w, h, 60 * fs, 9 * fs, 15);
    const paper = new Float32Array(n), coat = new Float32Array(n);
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      const grain = PF.fx.hash(x, y, 16) - 0.5;
      paper[i] = (bumps[i] - 0.5) * 0.08 + (tooth[i] - 0.5) * 0.035 + grain * 0.04 + (broad[i] - 0.5) * 0.025;
      coat[i] = (streak[i] - 0.5) * 0.18 + (streak2[i] - 0.5) * 0.14 + (broad[i] - 0.5) * 0.3;
    }
    // Stains: a few soft tide-marked blotches and scattered foxing specks.
    const sc = document.createElement('canvas'); sc.width = w; sc.height = h;
    const sx = sc.getContext('2d', { willReadFrequently: true });
    const rand = PF.fx.rng(4242), m = Math.min(w, h);
    for (let k = 0; k < 5; k++) {
      const x = rand() * w, y = rand() * h, r = m * (0.08 + rand() * 0.22);
      const g = sx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(0,0,0,0.25)'); g.addColorStop(0.82, 'rgba(0,0,0,0.35)');
      g.addColorStop(0.9, 'rgba(0,0,0,0.6)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      sx.fillStyle = g; sx.beginPath(); sx.arc(x, y, r, 0, Math.PI * 2); sx.fill();
    }
    for (let k = 0; k < 60; k++) {
      const x = rand() * w, y = rand() * h, r = m * (0.002 + rand() * 0.006);
      sx.fillStyle = `rgba(0,0,0,${0.4 + rand() * 0.5})`;
      sx.beginPath(); sx.arc(x, y, r, 0, Math.PI * 2); sx.fill();
    }
    // Yellowing toward the edges of the sheet.
    const eg = sx.createRadialGradient(w / 2, h / 2, m * 0.4, w / 2, h / 2, Math.hypot(w, h) * 0.6);
    eg.addColorStop(0, 'rgba(0,0,0,0)'); eg.addColorStop(1, 'rgba(0,0,0,0.6)');
    sx.fillStyle = eg; sx.fillRect(0, 0, w, h);
    const sd = sx.getImageData(0, 0, w, h).data;
    const stain = new Float32Array(n);
    for (let i = 0, p = 3; i < n; i++, p += 4) stain[i] = sd[p] / 255;

    // Brushed edge offsets: left/right ends of the strokes are ragged and
    // streaky (per row), top/bottom edges wander smoothly (per column).
    const rowL = new Float32Array(h), rowR = new Float32Array(h), colT = new Float32Array(w), colB = new Float32Array(w);
    const a = noise1D(h, 90 * fs, 21), b = noise1D(h, 6 * fs, 22), c = noise1D(h, 2.2 * fs, 23);
    const a2 = noise1D(h, 110 * fs, 24), b2 = noise1D(h, 7 * fs, 25), c2 = noise1D(h, 2.5 * fs, 26);
    for (let y = 0; y < h; y++) {
      rowL[y] = a[y] * 0.9 + b[y] * 0.35 + c[y] * 0.1;
      rowR[y] = a2[y] * 0.9 + b2[y] * 0.35 + c2[y] * 0.1;
    }
    const t1 = noise1D(w, 120 * fs, 31), t2 = noise1D(w, 14 * fs, 32), u1 = noise1D(w, 130 * fs, 33), u2 = noise1D(w, 16 * fs, 34);
    for (let x = 0; x < w; x++) { colT[x] = t1[x] * 0.8 + t2[x] * 0.25; colB[x] = u1[x] * 0.8 + u2[x] * 0.25; }
    fields = { key, paper, coat, stain, rowL, rowR, colT, colB };
    return fields;
  }

  const drawCache = {};

  function apply(ctx, source, w, h, params, timeMs) {
    // Slow hue cycle for video: ~36 deg/sec is a lazy, easy-to-follow drift
    // rather than a strobing rainbow.
    const animHue = params.animate ? ((timeMs / 1000) * 36) % 360 : 0;
    const hue = params.hue + animHue;
    const ink = rotateHue(params.shadow, hue), pap = rotateHue(params.highlight, hue);
    const lut = densityLUT(params.balance, params.edges !== 'none');
    const F = getFields(w, h);
    const edges = params.edges;
    const texAmt = params.texture / 100, stainAmt = params.stain / 100;
    const stainCol = [150, 112, 58];

    const draw = PF.canvas.scratchCanvas(drawCache, w, h);
    const dctx = draw.getContext('2d', { willReadFrequently: true });
    dctx.clearRect(0, 0, w, h);
    dctx.drawImage(source, 0, 0, w, h);
    const imgData = dctx.getImageData(0, 0, w, h);
    const d = imgData.data;

    const m = Math.min(w, h);
    // Brushed patch geometry.
    const brushed = edges === 'brushed', clean = edges === 'clean border', oval = edges === 'oval mount';
    const inset = m * (brushed ? 0.085 : clean ? 0.06 : 0);
    const ampLR = m * 0.035, ampTB = m * 0.018, soft = Math.max(1, m * 0.004);
    // Faint ink tint the coating leaves even in the highlights.
    const tint = brushed || clean ? 0.07 : 0;
    const coatAmt = brushed ? 1 : clean ? 0.6 : oval ? 0.3 : texAmt * 0.6;
    const { paper: P, coat: C, stain: S, rowL, rowR, colT, colB } = F;
    // Oval mount: print shows through an elliptical window cut in a card.
    const ocx = w / 2, ocy = h / 2, orx = w * 0.36, ory = h * 0.4;
    const card = [226, 214, 188], bevel = [246, 240, 226], gold = [176, 142, 72];
    const bevelW = 0.022, goldAt = 0.05, goldW = 0.006;

    for (let y = 0, i = 0; y < h; y++) {
      const eL = inset + rowL[y] * ampLR, eR = w - inset + rowR[y] * ampLR;
      const dyo = (y - ocy) / ory;
      for (let x = 0; x < w; x++, i++) {
        const p = i * 4;
        let mask = 1;
        if (brushed) {
          const eT = inset + colT[x] * ampTB, eB = h - inset + colB[x] * ampTB;
          const dist = Math.min(x - eL, eR - x, y - eT, eB - y);
          mask = dist <= 0 ? 0 : dist >= soft ? 1 : dist / soft;
          // Dry-brush: near the stroke ends, streaks drop out.
          const endDist = Math.min(x - eL, eR - x);
          if (mask > 0 && endDist < ampLR * 1.6) {
            const thr = 1 - endDist / (ampLR * 1.6);
            if (C[i] * 2 + 0.3 < thr * 0.7) mask *= 0.12;
          }
        } else if (clean) {
          mask = x >= inset && x < w - inset && y >= inset && y < h - inset ? 1 : 0;
        }
        const lum = (d[p] * 0.299 + d[p + 1] * 0.587 + d[p + 2] * 0.114) | 0;
        let D = lut[lum];
        D = (D + tint * (1 - D)) * mask * (1 + C[i] * coatAmt * 0.45);
        if (D > 1) D = 1;
        let r = pap.r + (ink.r - pap.r) * D, g = pap.g + (ink.g - pap.g) * D, b = pap.b + (ink.b - pap.b) * D;
        if (oval) {
          const dxo = (x - ocx) / orx, e = Math.sqrt(dxo * dxo + dyo * dyo);
          if (e > 1) {
            let c = card;
            if (e < 1 + bevelW) c = bevel;
            else if (Math.abs(e - 1 - goldAt) < goldW) c = gold;
            r = c[0]; g = c[1]; b = c[2];
          } else if (e > 0.94) {
            // The card's cut edge casts a little shadow onto the print.
            const s = 1 - (e - 0.94) / 0.06 * 0.3;
            r *= s; g *= s; b *= s;
          }
        }
        if (stainAmt) {
          const s = S[i] * stainAmt * 0.45;
          r += (stainCol[0] - r) * s * 0.6; g += (stainCol[1] - g) * s * 0.6; b += (stainCol[2] - b) * s * 0.8;
        }
        if (texAmt) {
          const t = 1 + P[i] * texAmt * 1.3;
          r *= t; g *= t; b *= t;
        }
        d[p] = r; d[p + 1] = g; d[p + 2] = b;
        // alpha (d[p+3]) left untouched
      }
    }

    ctx.clearRect(0, 0, w, h);
    ctx.putImageData(imgData, 0, 0);
  }

  PF.Effects.register({
    id: 'recolor',
    name: 'Cyanotype',
    tagline: 'Sun prints and antique photo processes on brushed, stained paper.',
    accepts: ['image', 'video'],
    // Tells the engine to keep redrawing still images while this is on.
    animated: (p) => p.animate,
    params: [
      { key: 'shadow', label: 'Ink (shadows)', type: 'color', default: '#0f2f6b' },
      { key: 'highlight', label: 'Paper (highlights)', type: 'color', default: '#f1ede2' },
      { key: 'edges', label: 'Edges', type: 'select', options: ['brushed', 'oval mount', 'clean border', 'none'], default: 'brushed' },
      { key: 'texture', label: 'Paper texture', type: 'range', min: 0, max: 100, step: 1, default: 60 },
      { key: 'stain', label: 'Age stains', type: 'range', min: 0, max: 100, step: 1, default: 35 },
      { key: 'balance', label: 'Balance', type: 'range', min: 0, max: 100, step: 1, default: 48 },
      { key: 'hue', label: 'Hue shift', type: 'range', min: -180, max: 180, step: 1, default: 0 },
      { key: 'animate', label: 'Animate hue', type: 'toggle', default: false },
    ],
    presets: {
      cyanotype:        { shadow: '#0f2f6b', highlight: '#f1ede2', edges: 'brushed', texture: 60, stain: 35, balance: 48, hue: 0, animate: false },
      'van dyke brown': { shadow: '#2e1a10', highlight: '#efe3cc', edges: 'brushed', texture: 65, stain: 45, balance: 55, hue: 0, animate: false },
      'albumen sepia':  { shadow: '#3a2026', highlight: '#ecd6a6', edges: 'oval mount', texture: 25, stain: 55, balance: 50, hue: 0, animate: false },
      'toned duotone':  { shadow: '#1a1035', highlight: '#f2a93c', edges: 'none', texture: 0, stain: 0, balance: 50, hue: 0, animate: false },
    },
    apply,
  });
})();
