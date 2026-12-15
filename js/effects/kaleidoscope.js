/**
 * effects/kaleidoscope.js
 * "Acid Poster": a 1960s psychedelic concert poster built on a mirror
 * kaleidoscope. One pie-slice wedge of the picture is repeated around the
 * center into a mandala; then the whole sheet melts (wavy, dripping
 * distortion), concentric ripple bands run through it, and it is
 * screen-printed in a handful of flat fluorescent inks inside a thick
 * wavy border. Op-art (black and white stripes), blacklight (fluoro on
 * black, glowing) and the plain photographic kaleidoscope are presets.
 *
 * PROBLEM: clipping each wedge exactly at its angle leaves hairline gaps
 * between neighbors from anti-aliasing.
 * SOLUTION: overdraw each wedge by a tiny angular margin. Neighboring
 * wedges are mirror images, so the overlap is invisible.
 *
 * PROBLEM: posterizing a half-resolution mandala and scaling it up gives
 * blurry or blocky color edges, but rendering everything at full size is
 * slow.
 * SOLUTION: the mandala is drawn at half size and turned into a small
 * brightness map; every full-size pixel then samples that map bilinearly
 * (after the melt displacement) and picks its ink. Brightness is smooth,
 * so the flat-color edges come out crisp and curvy at full resolution.
 * The melt offsets depend on only x or only y, so they are tabulated once
 * per row and column instead of per pixel.
 */
(function () {
  const mandalaCache = {}, glowCache = {};
  let lum = null, lumLen = 0;
  let outImg = null;
  let grain = null, grainKey = '';

  function hash(x, y, seed) {
    let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }

  // Inks, darkest to lightest. `border` and `rule` are indexes into them.
  const PALETTES = {
  // `res` is how far the mandala is shrunk before posterizing: bigger means
  // bolder, smoother shapes. `gamma` pushes more of the picture to dark inks.
    'acid poster': { inks: ['#2b0a4f', '#ff2d8f', '#ff7a00', '#c6ff1a', '#fff1b8'], border: 0, rule: 3, res: 3, gamma: 1 },
    'op-art':      { inks: ['#0b0b0b', '#f4f1e8'], border: 0, rule: 1, res: 8, gamma: 1, stripes: true },
    'blacklight':  { inks: ['#000000', '#000000', '#8a1cff', '#ff1fcf', '#2dff5a', '#fff200'], border: 0, rule: 4, res: 3, gamma: 1.7, glow: 0.75 },
  };

  function grainFor(w, h) {
    const key = w + 'x' + h;
    if (grain && grainKey === key) return grain;
    grain = new Int8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) grain[y * w + x] = Math.round((hash(x, y, 1) - 0.5) * 10);
    grainKey = key;
    return grain;
  }

  function drawMandala(ctx, source, w, h, params, timeMs) {
    const n = Math.max(2, Math.round(params.segments));
    const wedge = (Math.PI * 2) / n;
    const R = Math.hypot(w, h) / 2 + 2;
    const spin = params.spin ? (timeMs / 1000) * 0.35 : 0;
    const rot = (params.rotation * Math.PI) / 180 + spin;
    const zoom = params.zoom / 100;
    const ox = (params.offsetX / 100) * w, oy = (params.offsetY / 100) * h;

    ctx.save();
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    ctx.translate(w / 2, h / 2);
    for (let i = 0; i < n; i++) {
      ctx.save();
      ctx.rotate(i * wedge);
      if (params.mirror && i % 2 === 1) ctx.scale(1, -1);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, R, -wedge / 2 - 0.012, wedge / 2 + 0.012);
      ctx.closePath();
      ctx.clip();
      ctx.rotate(rot);
      ctx.scale(zoom, zoom);
      ctx.drawImage(source, -w / 2 + ox, -h / 2 + oy, w, h);
      ctx.restore();
    }
    ctx.restore();
  }

  function apply(ctx, source, w, h, params, timeMs) {
    const pal = PALETTES[params.palette];
    if (!pal) { drawMandala(ctx, source, w, h, params, timeMs); return; }   // plain kaleidoscope

    // 1. Mandala at reduced size -> brightness map, stretched to full range.
    const sw = Math.max(8, Math.round(w / pal.res)), sh = Math.max(8, Math.round(h / pal.res));
    const mc = PF.canvas.scratchCanvas(mandalaCache, sw, sh);
    const mctx = mc.getContext('2d', { willReadFrequently: true });
    mctx.imageSmoothingEnabled = true;
    drawMandala(mctx, source, sw, sh, params, timeMs);
    const md = mctx.getImageData(0, 0, sw, sh).data;
    if (lumLen !== sw * sh) { lum = new Float32Array(sw * sh); lumLen = sw * sh; }
    for (let i = 0, p = 0; i < lum.length; i++, p += 4) lum[i] = (md[p] * 0.299 + md[p + 1] * 0.587 + md[p + 2] * 0.114) / 255;
    /*
     * PROBLEM: a dark picture (hair, a black shirt) posterizes into one or
     * two inks and the poster turns into a purple blob.
     * SOLUTION: equalize the brightness histogram first, so every ink
     * covers a fair share of the sheet whatever the picture's exposure.
     */
    const hist = new Uint32Array(256);
    for (let i = 0; i < lum.length; i++) hist[(lum[i] * 255) | 0]++;
    const cdf = new Float32Array(256);
    let acc = 0;
    for (let v = 0; v < 256; v++) { acc += hist[v]; cdf[v] = acc / lum.length; }
    for (let i = 0; i < lum.length; i++) {
      const e = cdf[(lum[i] * 255) | 0] * 0.85 + lum[i] * 0.15;
      lum[i] = pal.gamma !== 1 ? Math.pow(e, pal.gamma) : e;
    }

    // 2. Melt offsets (per column / per row) and ripple settings.
    const m = Math.min(w, h);
    const t = params.flow ? timeMs / 1000 : 0;
    const melt = params.melt / 100;
    const A = m * 0.045 * melt;
    const offX = new Float32Array(h), offY = new Float32Array(w);
    for (let y = 0; y < h; y++) offX[y] = A * Math.sin(y / h * 9.5 + t * 1.3) + A * 0.45 * Math.sin(y / h * 23 - t * 0.9 + 1);
    // Columns drip downward by different amounts, like paint running.
    for (let x = 0; x < w; x++) offY[x] = -A * (0.6 + 0.6 * Math.sin(x / w * 13 + 0.7 + t)) + A * 0.35 * Math.sin(x / w * 31 + t * 1.7);
    // Ripple: a sine of the distance from the center, tabulated per half pixel.
    const rip = params.ripples / 100 * 0.24;
    const ripF = (Math.PI * 2) / (m * 0.06);
    const ripPhase = t * 2.4;
    const cx = w / 2, cy = h / 2;
    const ripTab = new Float32Array(Math.ceil(Math.hypot(w, h)) * 2 + 4);
    for (let k = 0; k < ripTab.length; k++) ripTab[k] = rip * Math.sin(k * 0.5 * ripF - ripPhase);

    // 3. Inks.
    const inks = pal.inks.map(PF.fx.hexToRgb);
    const nInk = pal.stripes ? 2 : Math.max(2, Math.min(inks.length, Math.round(params.levels)));
    const pick = [];
    for (let k = 0; k < nInk; k++) pick.push(inks[Math.round(k * (inks.length - 1) / (nInk - 1))]);
    const stripeN = Math.round(params.levels) + 3;
    const ringK = 1 / (m * 0.03);

    // 4. Border: a thick frame whose inner edge wobbles, with a thin rule inside.
    const bw = params.border ? m * 0.06 : 0;
    const bcol = inks[pal.border], rcol = inks[pal.rule];
    const gr = grainFor(w, h);
    if (!outImg || outImg.width !== w || outImg.height !== h) outImg = ctx.createImageData(w, h);
    const d = outImg.data;
    const kx = (sw - 1) / Math.max(1, w - 1), ky = (sh - 1) / Math.max(1, h - 1);
    const wobCol = new Float32Array(w);
    for (let x = 0; x < w; x++) wobCol[x] = bw * 0.22 * Math.sin(x / m * 38);

    for (let y = 0; y < h; y++) {
      const ox = offX[y];
      const dy0 = y - cy;
      const wobY = bw ? bw * 0.22 * Math.sin(y / m * 38) : 0;
      for (let x = 0; x < w; x++) {
        const i = y * w + x, p = i * 4;
        let col;
        if (bw) {
          const wobX = wobCol[x];
          const e = Math.min(x + wobY, w - 1 - x - wobY, y + wobX, h - 1 - y - wobX);
          if (e < bw) col = bcol;
          else if (e < bw + m * 0.012 && e > bw + m * 0.004) col = rcol;
        }
        if (!col) {
          // Melted sample position in the half-size map, clamped.
          let sx = (x + ox) * kx, sy = (y + offY[x]) * ky;
          sx = sx < 0 ? 0 : sx > sw - 1.001 ? sw - 1.001 : sx;
          sy = sy < 0 ? 0 : sy > sh - 1.001 ? sh - 1.001 : sy;
          const x0 = sx | 0, y0 = sy | 0, fx = sx - x0, fy = sy - y0, j = y0 * sw + x0;
          const top = lum[j] + (lum[j + 1] - lum[j]) * fx, bot = lum[j + sw] + (lum[j + sw + 1] - lum[j + sw]) * fx;
          let L = top + (bot - top) * fy;
          if (pal.stripes) {
            // Op-art: concentric black/white rings, bent by the picture.
            const dx0 = x - cx;
            const v = Math.sqrt(dx0 * dx0 + dy0 * dy0) * ringK + L * stripeN * (1 - rip * 2.2);
            col = pick[Math.floor(v) & 1];
          } else {
            if (rip) {
              const dx0 = x - cx;
              L += ripTab[(Math.sqrt(dx0 * dx0 + dy0 * dy0) * 2) | 0];
            }
            let k = Math.floor(L * nInk);
            k = k < 0 ? 0 : k >= nInk ? nInk - 1 : k;
            col = pick[k];
          }
        }
        const g = gr[i];
        d[p] = col[0] + g; d[p + 1] = col[1] + g; d[p + 2] = col[2] + g; d[p + 3] = 255;
      }
    }
    ctx.clearRect(0, 0, w, h);
    ctx.putImageData(outImg, 0, 0);

    // Blacklight: the fluoro inks bleed light into the black around them.
    if (pal.glow) {
      const gw = Math.max(2, Math.round(w / 8)), gh = Math.max(2, Math.round(h / 8));
      const gc = PF.canvas.scratchCanvas(glowCache, gw, gh);
      const gcx = gc.getContext('2d');
      gcx.imageSmoothingEnabled = true;
      gcx.drawImage(ctx.canvas, 0, 0, gw, gh);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = pal.glow;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(gc, 0, 0, w, h);
      ctx.restore();
    }
  }

  PF.Effects.register({
    id: 'kaleidoscope',
    name: 'Acid Poster',
    tagline: 'A 1960s psychedelic poster: a melting mandala in flat fluorescent inks.',
    accepts: ['image', 'video'],
    animated: (p) => p.spin || p.flow,
    params: [
      { key: 'palette', label: 'Inks', type: 'select', options: ['acid poster', 'op-art', 'blacklight', 'photo'], default: 'acid poster' },
      { key: 'levels', label: 'Flat colors', type: 'range', min: 2, max: 6, step: 1, default: 5 },
      { key: 'melt', label: 'Melt', type: 'range', min: 0, max: 100, step: 1, default: 55 },
      { key: 'ripples', label: 'Ripple bands', type: 'range', min: 0, max: 100, step: 1, default: 45 },
      { key: 'border', label: 'Poster border', type: 'toggle', default: true },
      { key: 'segments', label: 'Segments', type: 'range', min: 2, max: 24, step: 1, default: 8 },
      { key: 'zoom', label: 'Zoom', type: 'range', min: 40, max: 400, step: 1, default: 140 },
      { key: 'rotation', label: 'Rotation', type: 'range', min: 0, max: 360, step: 1, default: 0 },
      { key: 'offsetX', label: 'Slice position, across', type: 'range', min: -50, max: 50, step: 1, default: 12 },
      { key: 'offsetY', label: 'Slice position, down', type: 'range', min: -50, max: 50, step: 1, default: 0 },
      { key: 'mirror', label: 'Mirror alternate slices', type: 'toggle', default: true },
      { key: 'spin', label: 'Spin', type: 'toggle', default: false },
      { key: 'flow', label: 'Flowing melt', type: 'toggle', default: false },
    ],
    presets: {
      'acid poster':  { palette: 'acid poster', levels: 5, melt: 55, ripples: 45, border: true, segments: 8, zoom: 140, rotation: 0, offsetX: 12, offsetY: 0, mirror: true, spin: false, flow: false },
      'op-art':       { palette: 'op-art', levels: 5, melt: 35, ripples: 70, border: true, segments: 12, zoom: 180, rotation: 30, offsetX: 18, offsetY: -8, mirror: true, spin: false, flow: false },
      blacklight:     { palette: 'blacklight', levels: 6, melt: 70, ripples: 35, border: false, segments: 10, zoom: 160, rotation: 15, offsetX: 20, offsetY: 10, mirror: true, spin: false, flow: true },
      kaleidoscope:   { palette: 'photo', levels: 5, melt: 0, ripples: 0, border: false, segments: 8, zoom: 140, rotation: 0, offsetX: 12, offsetY: 0, mirror: true, spin: false, flow: false },
    },
    apply,
  });
})();
