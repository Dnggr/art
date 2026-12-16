/**
 * effects/halftone.js
 * Riso Print: the picture is separated into two or three spot-color ink
 * layers (fluorescent pink and blue by default), each one screened into
 * its own halftone at its own angle, then "printed" on top of each other
 * on off-white uncoated paper -- the look of a zine run off a stencil
 * duplicator: overprinted inks that darken where they cross, layers that
 * never quite line up, patchy ink coverage, grainy dot edges, paper fibres
 * and the blank margin the drum can't print into. The last preset keeps
 * the old single-ink newsprint dot.
 *
 * PROBLEM: "which ink goes where" can't come from brightness alone -- a
 * two-ink print that just splits shadows/midtones reads as a tinted
 * photo, not a color separation.
 * SOLUTION: work in optical density (how much light each ink removes per
 * R/G/B channel, measured against the paper). Every pixel's density is
 * solved as a least-squares mix of the ink densities, so warm skin goes
 * mostly to pink, cool or dark areas pull in blue, and black hair gets
 * full coverage of every layer -- a real (if tiny) color separation.
 *
 * PROBLEM: drawing tens of thousands of dots per layer with arc() is far
 * too slow for three layers on video.
 * SOLUTION: one ImageData pass at full size. Each layer's screen is a
 * spot function evaluated on rotated coordinates that are stepped
 * incrementally along each row (two adds per pixel), and the inks are
 * multiplied straight into the paper color. Paper fibres, grain and the
 * patchy coverage map are built once per frame size and cached.
 */
(function () {
  const sepSmall = {}, paperCache = {}, outCache = {};
  let tex = { key: '', paper: null, grain: null, patch: null };

  /** Low-frequency value noise (0..1) at w x h, built by smoothly upscaling a tiny random grid. */
  function valueNoise(w, h, cellPx, seed, cache) {
    const gw = Math.max(2, Math.ceil(w / cellPx) + 2), gh = Math.max(2, Math.ceil(h / cellPx) + 2);
    const s = document.createElement('canvas'); s.width = gw; s.height = gh;
    const sx = s.getContext('2d');
    const img = sx.createImageData(gw, gh);
    for (let y = 0, p = 0; y < gh; y++) for (let x = 0; x < gw; x++, p += 4) {
      const v = PF.fx.hash(x, y, seed) * 255;
      img.data[p] = img.data[p + 1] = img.data[p + 2] = v; img.data[p + 3] = 255;
    }
    sx.putImageData(img, 0, 0);
    const big = PF.canvas.scratchCanvas(cache, w, h);
    const bx = big.getContext('2d', { willReadFrequently: true });
    bx.imageSmoothingEnabled = true; bx.imageSmoothingQuality = 'high';
    bx.drawImage(s, 1, 1, gw - 2, gh - 2, 0, 0, w, h);
    const d = bx.getImageData(0, 0, w, h).data;
    const out = new Float32Array(w * h);
    for (let i = 0, p = 0; i < out.length; i++, p += 4) out[i] = d[p] / 255;
    return out;
  }

  /**
   * Static textures for one frame size: paper (fibres + tooth, as a 0..1
   * brightness multiplier), per-pixel grain (ragged dot edges) and a blotchy
   * coverage map (ink starving in patches, the way a stencil drum lays it).
   */
  function textures(w, h) {
    const key = w + 'x' + h;
    if (tex.key === key) return tex;
    const n = w * h, fs = PF.fx.frameScale(w, h);
    const grain = new Float32Array(n);
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) grain[i] = PF.fx.hash(x, y, 71) - 0.5;
    const blotA = valueNoise(w, h, 70 * fs, 5, {}), blotB = valueNoise(w, h, 18 * fs, 9, {});
    const patch = new Float32Array(n);
    for (let i = 0; i < n; i++) patch[i] = blotA[i] * 0.65 + blotB[i] * 0.35;

    // Fibres: short, faint, mostly-horizontal strokes on an off-screen canvas.
    const pc = PF.canvas.scratchCanvas(paperCache, w, h);
    const px = pc.getContext('2d', { willReadFrequently: true });
    px.fillStyle = '#808080'; px.fillRect(0, 0, w, h);
    const rand = PF.fx.rng(1234);
    const count = Math.round(n / 900);
    px.lineCap = 'round';
    for (let k = 0; k < count; k++) {
      const x = rand() * w, y = rand() * h, len = (6 + rand() * 26) * fs, a = (rand() - 0.5) * 1.2;
      px.strokeStyle = rand() < 0.55 ? 'rgba(0,0,0,0.10)' : 'rgba(255,255,255,0.16)';
      px.lineWidth = Math.max(0.6, (0.5 + rand() * 0.9) * fs);
      px.beginPath(); px.moveTo(x, y);
      px.quadraticCurveTo(x + Math.cos(a) * len * 0.5, y + Math.sin(a) * len * 0.5 + (rand() - 0.5) * 4 * fs, x + Math.cos(a) * len, y + Math.sin(a) * len);
      px.stroke();
    }
    const fd = px.getImageData(0, 0, w, h).data;
    const paper = new Float32Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      // Fibre layer + fine tooth + a very soft large-scale unevenness.
      paper[i] = 1 + (fd[p] - 128) / 255 * 0.9 + grain[i] * 0.035 + (blotA[i] - 0.5) * 0.03;
    }
    tex = { key, paper, grain, patch };
    return tex;
  }

  // Ink density per channel against the paper, capped so a channel the
  // ink fully blocks (blue ink in red light) doesn't dominate the solve.
  function densityOf(ink, paper) {
    return ink.map((c, k) => Math.min(1.6, Math.max(0, -Math.log(Math.max(6, c) / Math.max(1, paper[k])))));
  }

  /** Least-squares solve matrix: coverage = M * density, for n inks (ridge-regularised). */
  function solver(dens) {
    const n = dens.length, lam = 0.04;
    const A = [];
    for (let i = 0; i < n; i++) { A.push([]); for (let j = 0; j < n; j++) A[i].push(dens[i][0] * dens[j][0] + dens[i][1] * dens[j][1] + dens[i][2] * dens[j][2] + (i === j ? lam : 0)); }
    // Invert the small n x n matrix by Gauss-Jordan.
    const inv = A.map((row, i) => row.concat(A.map((_, j) => (i === j ? 1 : 0))));
    for (let c = 0; c < n; c++) {
      let piv = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(inv[r][c]) > Math.abs(inv[piv][c])) piv = r;
      [inv[c], inv[piv]] = [inv[piv], inv[c]];
      const d = inv[c][c] || 1e-6;
      for (let k = 0; k < 2 * n; k++) inv[c][k] /= d;
      for (let r = 0; r < n; r++) if (r !== c) { const f = inv[r][c]; for (let k = 0; k < 2 * n; k++) inv[r][k] -= f * inv[c][k]; }
    }
    const Ai = inv.map((row) => row.slice(n));
    // M = Ai * D^T  (n x 3)
    return Ai.map((row) => [0, 1, 2].map((ch) => row.reduce((s, v, j) => s + v * dens[j][ch], 0)));
  }

  // Spot functions: map a position inside one screen cell (fu, fv in
  // -0.5..0.5) to the coverage at which that spot turns inked (0..1).
  const SPOT = {
    dots: (fu, fv) => { const d = fu * fu + fv * fv; return d < 0.25 ? d * 3.1416 : 0.785 + (d - 0.25) * 0.86; },
    squares: (fu, fv) => { const m = Math.max(Math.abs(fu), Math.abs(fv)) * 2; return m * m; },
    diamonds: (fu, fv) => { const m = Math.abs(fu) + Math.abs(fv); return m < 0.5 ? 2 * m * m : 1 - 2 * (1 - m) * (1 - m); },
    lines: (fu) => Math.abs(fu) * 2,
  };

  const spotTables = {};
  /** 64x64 table of a spot function over one screen cell. */
  function spotTable(name) {
    if (spotTables[name]) return spotTables[name];
    const f = SPOT[name] || SPOT.dots, t = new Float32Array(64 * 64);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) t[y * 64 + x] = f((x + 0.5) / 64 - 0.5, (y + 0.5) / 64 - 0.5);
    spotTables[name] = t;
    return t;
  }
  let acc = null; // RGB ink multiplier per pixel, reused across frames

  function apply(ctx, source, w, h, params, timeMs, info) {
    const fs = PF.fx.frameScale(w, h);
    const cell = Math.max(2.5, params.cellSize * fs);
    const nInk = Math.max(1, Math.min(3, Math.round(Number(params.inks) || 2)));
    const paperRGB = PF.fx.hexToRgb(params.paper);
    const inks = [params.inkA, params.inkB, params.inkC].slice(0, nInk).map(PF.fx.hexToRgb);
    const T = textures(w, h);

    // Unprintable margin: the drum never prints to the very edge.
    const m = Math.round(Math.min(w, h) * (params.margin / 100));
    const ix0 = m, iy0 = m, iw = Math.max(4, w - 2 * m), ih = Math.max(4, h - 2 * m);

    // Separation at half resolution (the screen quantises anyway).
    const sw = Math.max(2, Math.round(iw / 2)), sh = Math.max(2, Math.round(ih / 2));
    const sc = PF.canvas.scratchCanvas(sepSmall, sw, sh);
    const sx = sc.getContext('2d', { willReadFrequently: true });
    sx.imageSmoothingEnabled = true; sx.imageSmoothingQuality = 'high';
    sx.drawImage(source, 0, 0, sw, sh);
    const sd = sx.getImageData(0, 0, sw, sh).data;

    const dens = inks.map((c) => densityOf(c, paperRGB));
    const M = nInk === 1 ? null : solver(dens);
    const logLut = new Float32Array(256 * 3);
    for (let v = 0; v < 256; v++) for (let k = 0; k < 3; k++) logLut[v * 3 + k] = Math.max(0, -Math.log(Math.max(4, v) / Math.max(1, paperRGB[k])));
    const density = params.density / 100;
    const cov = [];
    for (let k = 0; k < nInk; k++) cov.push(new Float32Array(sw * sh));
    for (let i = 0, p = 0; i < sw * sh; i++, p += 4) {
      const r = sd[p], g = sd[p + 1], b = sd[p + 2];
      const dk = 1 - (r * 0.299 + g * 0.587 + b * 0.114) / 255;
      if (nInk === 1) {
        cov[0][i] = Math.min(1, Math.pow(dk, 1.3) * density * 1.1);
        continue;
      }
      const D0 = logLut[r * 3], D1 = logLut[g * 3 + 1], D2 = logLut[b * 3 + 2];
      for (let k = 0; k < nInk; k++) {
        const row = M[k];
        let a = row[0] * D0 + row[1] * D1 + row[2] * D2;
        // A little plain darkness in every layer keeps tonal structure
        // (eyes, hair) readable in any ink pair.
        a = a * 0.8 + dk * dk * 0.55;
        cov[k][i] = Math.max(0, Math.min(1, a * density));
      }
    }

    // Per-layer screen setup: angle, misregistration offset, ink multiplier.
    const base = (params.angle * Math.PI) / 180;
    const ANG = [0, 60, 30];
    const mis = params.misregister * fs;
    const OFF = [[0, 0], [mis, -mis * 0.6], [-mis * 0.7, mis * 0.8]];
    const stochastic = params.screen === 'stochastic';
    const grainAmt = params.grain / 100;
    const layers = inks.map((c, k) => {
      const a = base + (ANG[k] * Math.PI) / 180;
      return {
        cos: Math.cos(a) / cell, sin: Math.sin(a) / cell,
        dx: OFF[k][0], dy: OFF[k][1],
        // multiply factor per channel: (1 - coverage * (1 - ink/255))
        mr: 1 - c[0] / 255, mg: 1 - c[1] / 255, mb: 1 - c[2] / 255,
        patchShift: k * (w * 131 + 977),
      };
    });

    const out = PF.canvas.scratchCanvas(outCache, w, h);
    const ox = out.getContext('2d', { willReadFrequently: true });
    const img = ox.createImageData(w, h);
    const d = img.data;
    const { paper: P, grain: G, patch: PA } = T;
    const n = w * h;
    if (!acc || acc.length !== n * 3) acc = new Float32Array(n * 3);
    acc.fill(1);
    const animG = info && !info.isStatic ? ((timeMs / 66) | 0) % 7 * 131 : 0;
    const sxk = sw / iw, syk = sh / ih;
    const spotLut = spotTable(params.screen);
    const gAmt = grainAmt * 0.55, starve = grainAmt * 0.45;

    // One pass per ink layer over the printable area, multiplying the ink
    // into an RGB accumulator. Screen coordinates step incrementally along
    // each row; the spot function is a 64x64 lookup table.
    for (let k = 0; k < nInk; k++) {
      const L = layers[k], C = cov[k];
      const dx = Math.round(L.dx), dy = Math.round(L.dy);
      const colIdx = new Int32Array(iw);
      for (let x = 0; x < iw; x++) colIdx[x] = Math.min(sw - 1, Math.max(0, ((x + dx) * sxk) | 0));
      const shiftP = L.patchShift % n, shiftG = (L.patchShift * 3 + animG) % n;
      // Large positive origin so (u | 0) behaves like floor.
      const OR = 4096;
      for (let yy = 0; yy < ih; yy++) {
        const y = yy + iy0;
        const ly = yy + dy;
        const crow = Math.min(sh - 1, Math.max(0, (ly * syk) | 0)) * sw;
        let u = OR + (dx) * L.cos + ly * L.sin, v = OR + ly * L.cos - (dx) * L.sin;
        let i = y * w + ix0;
        let ip = i + shiftP; if (ip >= n) ip -= n;
        let ig = i + shiftG; if (ig >= n) ig -= n;
        for (let x = 0; x < iw; x++, i++, ip++, ig++, u += L.cos, v -= L.sin) {
          if (ip >= n) ip -= n;
          if (ig >= n) ig -= n;
          let a = C[crow + colIdx[x]];
          if (a <= 0.005) continue;
          const pa = PA[ip];
          a *= 1 - starve * (1 - pa);
          const gr = G[ig];
          let t;
          if (stochastic) t = gr + 0.5;
          else t = spotLut[(((v - (v | 0)) * 64) | 0) * 64 + (((u - (u | 0)) * 64) | 0)] + gr * gAmt;
          // Soft edge over ~1px so dots don't alias.
          let c = (a - t) * 6 + 0.5;
          if (c <= 0) continue;
          if (c > 1) c = 1;
          // Ink sits in the paper unevenly even where it is solid.
          c *= 0.86 + 0.14 * pa;
          const q = i * 3;
          acc[q] *= 1 - c * L.mr; acc[q + 1] *= 1 - c * L.mg; acc[q + 2] *= 1 - c * L.mb;
        }
      }
    }
    const pr = paperRGB[0], pg = paperRGB[1], pb = paperRGB[2];
    // Packed 32-bit writes (little-endian ABGR): far cheaper than four
    // clamped byte stores per pixel.
    const d32 = new Uint32Array(d.buffer);
    for (let i = 0, q = 0; i < n; i++, q += 3) {
      const tP = P[i];
      let r = pr * acc[q] * tP, g = pg * acc[q + 1] * tP, b = pb * acc[q + 2] * tP;
      r = r > 255 ? 255 : r; g = g > 255 ? 255 : g; b = b > 255 ? 255 : b;
      d32[i] = 0xff000000 | (b << 16) | (g << 8) | r;
    }
    ctx.clearRect(0, 0, w, h);
    ctx.putImageData(img, 0, 0);
  }

  PF.Effects.register({
    id: 'halftone',
    name: 'Riso Print',
    tagline: 'Two- and three-ink risograph zine prints, misregistered on uncoated paper.',
    accepts: ['image', 'video'],
    params: [
      { key: 'inks', label: 'Ink layers', type: 'range', min: 1, max: 3, step: 1, default: 2 },
      { key: 'inkA', label: 'First ink', type: 'color', default: '#ff48b0' },
      { key: 'inkB', label: 'Second ink', type: 'color', default: '#0078bf', showIf: (p) => p.inks >= 2 },
      { key: 'inkC', label: 'Third ink', type: 'color', default: '#ffe800', showIf: (p) => p.inks >= 3 },
      { key: 'paper', label: 'Paper', type: 'color', default: '#f2ede1' },
      { key: 'screen', label: 'Screen', type: 'select', options: ['dots', 'stochastic', 'squares', 'diamonds', 'lines'], default: 'dots' },
      { key: 'cellSize', label: 'Dot spacing', type: 'range', min: 3, max: 32, step: 1, default: 7 },
      { key: 'angle', label: 'Screen angle', type: 'range', min: 0, max: 90, step: 1, default: 15 },
      { key: 'misregister', label: 'Misregistration', type: 'range', min: 0, max: 16, step: 0.5, default: 4 },
      { key: 'grain', label: 'Ink grain', type: 'range', min: 0, max: 100, step: 1, default: 60 },
      { key: 'density', label: 'Ink density', type: 'range', min: 40, max: 150, step: 1, default: 100 },
      { key: 'margin', label: 'Paper margin', type: 'range', min: 0, max: 10, step: 0.5, default: 3.5 },
    ],
    presets: {
      'pink + blue':      { inks: 2, inkA: '#ff48b0', inkB: '#0078bf', inkC: '#ffe800', paper: '#f2ede1', screen: 'dots', cellSize: 7, angle: 15, misregister: 4, grain: 60, density: 100, margin: 3.5 },
      'teal + orange':    { inks: 2, inkA: '#ff6c2f', inkB: '#00838a', inkC: '#ffe800', paper: '#f4efe3', screen: 'stochastic', cellSize: 7, angle: 22, misregister: 5, grain: 70, density: 105, margin: 3.5 },
      'three-color zine': { inks: 3, inkA: '#ff48b0', inkB: '#3255a4', inkC: '#ffe800', paper: '#f5f0e4', screen: 'dots', cellSize: 9, angle: 15, misregister: 6, grain: 65, density: 100, margin: 5 },
      newsprint:          { inks: 1, inkA: '#141418', inkB: '#0078bf', inkC: '#ffe800', paper: '#ece6d6', screen: 'dots', cellSize: 8, angle: 45, misregister: 0, grain: 30, density: 100, margin: 0 },
    },
    apply,
  });
})();
