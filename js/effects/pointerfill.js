/**
 * effects/pointerfill.js
 * Fills the picture with a grid of small glyphs (pointers, dots, crosses,
 * rings, squares). Two ways to read the image:
 *
 *  - shade: every tile keeps its glyph, scaled by that tile's brightness,
 *    so faces and soft light survive. Pointers turn to follow the edges of
 *    the picture, like iron filings around a magnet.
 *  - mask:  a hard black/white cut, glyphs only on the bright side (the
 *    classic look), with an automatic threshold.
 *
 * PROBLEM: a fixed threshold (the old default of 128) turns a dim selfie
 * almost entirely black, because nearly every pixel sits below it.
 * SOLUTION: "Auto threshold" picks the cut with Otsu's method -- the
 * brightness that best splits this picture's own histogram into two
 * groups -- so the mask follows the shot, not a magic number.
 *
 * PROBLEM: canvas has no "fill this raster mask with a pattern" primitive.
 * SOLUTION (mask mode): fill a rect with the pattern using
 * globalCompositeOperation = 'source-in' against the mask canvas, which
 * keeps the fill only where the mask is opaque -- a raster clip.
 */
(function () {
  const workCache = {};
  const gridCache = {};
  let patternCache = { key: null, pattern: null };

  function drawGlyph(c, glyph, cx, cy, r, angle) {
    if (glyph === 'dot') {
      c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill();
    } else if (glyph === 'cross') {
      c.beginPath();
      c.moveTo(cx - r, cy); c.lineTo(cx + r, cy);
      c.moveTo(cx, cy - r); c.lineTo(cx, cy + r);
      c.stroke();
    } else if (glyph === 'ring') {
      c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.stroke();
    } else if (glyph === 'grid') {
      c.fillRect(cx - r, cy - r, r * 2, r * 2);
    } else { // pointer: a small arrowhead
      const ca = Math.cos(angle), sa = Math.sin(angle);
      const p = (x, y) => [cx + x * ca - y * sa, cy + x * sa + y * ca];
      const a = p(r, 0), b = p(-r, -r * 0.8), m = p(-r * 0.45, 0), d = p(-r, r * 0.8);
      c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.lineTo(m[0], m[1]); c.lineTo(d[0], d[1]);
      c.closePath(); c.fill();
    }
  }

  function getPattern(glyph, tileSize, color, ctxForCreate) {
    const key = glyph + '|' + tileSize + '|' + color;
    if (patternCache.key === key) return patternCache.pattern;
    const tile = document.createElement('canvas');
    tile.width = tileSize; tile.height = tileSize;
    const t = tile.getContext('2d');
    t.fillStyle = color; t.strokeStyle = color;
    t.lineWidth = Math.max(1, tileSize * 0.12);
    drawGlyph(t, glyph, tileSize / 2, tileSize / 2, tileSize * 0.3, 0);
    const pattern = ctxForCreate.createPattern(tile, 'repeat');
    patternCache = { key, pattern };
    return pattern;
  }

  function otsu(hist, total) {
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0, wB = 0, best = 0, cut = 128;
    for (let t = 0; t < 256; t++) {
      wB += hist[t]; if (!wB) continue;
      const wF = total - wB; if (!wF) break;
      sumB += t * hist[t];
      const mB = sumB / wB, mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; cut = t; }
    }
    return cut;
  }

  function applyMask(ctx, source, w, h, params) {
    const mask = PF.canvas.scratchCanvas(workCache, w, h);
    const mctx = mask.getContext('2d', { willReadFrequently: true });
    mctx.globalCompositeOperation = 'source-over';
    mctx.clearRect(0, 0, w, h);
    mctx.drawImage(source, 0, 0, w, h);
    const img = mctx.getImageData(0, 0, w, h), d = img.data;
    const L = new Uint8Array(w * h), hist = new Uint32Array(256);
    for (let i = 0, j = 0; i < d.length; i += 4, j++) {
      const v = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
      L[j] = v; hist[v]++;
    }
    const cut = params.autoThreshold ? otsu(hist, w * h) : params.threshold;
    for (let i = 0, j = 0; i < d.length; i += 4, j++) {
      let on = L[j] > cut;
      if (params.invert) on = !on;
      d[i] = d[i + 1] = d[i + 2] = 255;
      d[i + 3] = on ? 255 : 0;
    }
    mctx.putImageData(img, 0, 0);
    mctx.globalCompositeOperation = 'source-in';
    mctx.fillStyle = getPattern(params.glyph, Math.max(4, Math.round(params.tileSize * PF.fx.frameScale(w, h))), params.glyphColor, ctx);
    mctx.fillRect(0, 0, w, h);
    mctx.globalCompositeOperation = 'source-over';

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = params.bg;
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(mask, 0, 0);
  }

  function applyShade(ctx, source, w, h, params) {
    const t = Math.max(4, Math.round(params.tileSize * PF.fx.frameScale(w, h)));
    const gw = Math.max(1, Math.ceil(w / t)), gh = Math.max(1, Math.ceil(h / t));
    // One averaged pixel per tile: the browser's downscale does the box filter.
    const g = PF.canvas.scratchCanvas(gridCache, gw, gh);
    const gctx = g.getContext('2d', { willReadFrequently: true });
    gctx.imageSmoothingEnabled = true; gctx.imageSmoothingQuality = 'high';
    gctx.clearRect(0, 0, gw, gh);
    gctx.drawImage(source, 0, 0, gw, gh);
    const d = gctx.getImageData(0, 0, gw, gh).data;
    const L = new Float32Array(gw * gh);
    for (let i = 0, j = 0; j < L.length; i += 4, j++) L[j] = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255;
    PF.fx.stretchTones(L, params.contrast / 100);
    const at = (x, y) => L[Math.min(gh - 1, Math.max(0, y)) * gw + Math.min(gw - 1, Math.max(0, x))];

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = params.bg;
    ctx.fillRect(0, 0, w, h);
    ctx.lineWidth = Math.max(1, t * 0.12);
    const useSource = params.colorMode === 'source';
    if (!useSource) { ctx.fillStyle = params.glyphColor; ctx.strokeStyle = params.glyphColor; }
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        let v = at(x, y);
        if (params.invert) v = 1 - v;
        if (v < 0.04) continue;
        const r = t * 0.55 * Math.pow(v, 0.7);
        // Pointers run along edges: perpendicular to the brightness gradient.
        const gx = at(x + 1, y) - at(x - 1, y), gy = at(x, y + 1) - at(x, y - 1);
        const angle = (gx || gy) ? Math.atan2(gy, gx) + Math.PI / 2 : -Math.PI / 4;
        if (useSource) {
          const i = (y * gw + x) * 4;
          const col = `rgb(${d[i]},${d[i + 1]},${d[i + 2]})`;
          ctx.fillStyle = col; ctx.strokeStyle = col;
        }
        drawGlyph(ctx, params.glyph, x * t + t / 2, y * t + t / 2, r, angle);
      }
    }
  }

  function apply(ctx, source, w, h, params) {
    if (params.fill === 'mask') applyMask(ctx, source, w, h, params);
    else applyShade(ctx, source, w, h, params);
  }

  PF.Effects.register({
    id: 'pointerfill',
    name: 'PointerFill',
    tagline: 'Rebuild the picture from tiny pointers, dots and crosses.',
    accepts: ['image', 'video'],
    params: [
      { key: 'fill', label: 'Fill', type: 'select', options: ['shade', 'mask'], default: 'shade' },
      { key: 'glyph', label: 'Glyph', type: 'select', options: ['pointer', 'dot', 'cross', 'ring', 'grid'], default: 'pointer' },
      { key: 'tileSize', label: 'Tile size', type: 'range', min: 5, max: 32, step: 1, default: 10 },
      { key: 'colorMode', label: 'Glyph color', type: 'select', options: ['ink', 'source'], default: 'ink' },
      { key: 'glyphColor', label: 'Ink', type: 'color', default: '#edeff6' },
      { key: 'bg', label: 'Background', type: 'color', default: '#0b0c10' },
      { key: 'autoThreshold', label: 'Auto threshold (mask)', type: 'toggle', default: true },
      { key: 'threshold', label: 'Threshold (mask)', type: 'range', min: 0, max: 255, step: 1, default: 128 },
      { key: 'contrast', label: 'Contrast (shade)', type: 'range', min: 0, max: 100, step: 5, default: 80 },
      { key: 'invert', label: 'Invert', type: 'toggle', default: false },
    ],
    presets: {
      field:     { fill: 'shade', glyph: 'pointer', tileSize: 10, colorMode: 'ink', glyphColor: '#edeff6', bg: '#0b0c10', invert: false },
      confetti:  { fill: 'shade', glyph: 'dot', tileSize: 9, colorMode: 'source', bg: '#0b0c10', invert: false },
      stencil:   { fill: 'mask', glyph: 'pointer', tileSize: 12, colorMode: 'ink', glyphColor: '#edeff6', bg: '#0b0c10', autoThreshold: true, invert: false },
      blueprint: { fill: 'mask', glyph: 'cross', tileSize: 14, colorMode: 'ink', glyphColor: '#9fd4ff', bg: '#0b1a2e', autoThreshold: true, invert: true },
    },
    apply,
  });
})();
