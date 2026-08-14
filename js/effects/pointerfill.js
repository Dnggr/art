/**
 * effects/pointerfill.js
 * Binarizes the source into a black/white mask, then fills the bright side
 * of that mask with a repeating small glyph (dot, cross, ring, grid, or a
 * pointer-like triangle) instead of a flat color.
 *
 * PROBLEM: canvas has no "fill this raster mask with a pattern" primitive
 * -- fillStyle+pattern always fills a whole shape/rect, and clip paths only
 * work with vector geometry, not an arbitrary pixel mask.
 * SOLUTION: a two-step composite trick. First fill a rect with the pattern
 * using globalCompositeOperation = 'source-in' against the mask canvas --
 * "source-in" keeps the new fill only where the existing (mask) pixels
 * were already opaque, which is exactly a raster clip. Then draw that
 * result on top of a plain background fill.
 */
(function () {
  const workCache = {};
  let patternCache = { key: null, pattern: null };

  function getPattern(glyph, tileSize, color, ctxForCreate) {
    const key = glyph + '|' + tileSize + '|' + color;
    if (patternCache.key === key) return patternCache.pattern;

    const tile = document.createElement('canvas');
    tile.width = tileSize;
    tile.height = tileSize;
    const tctx = tile.getContext('2d');
    tctx.clearRect(0, 0, tileSize, tileSize);
    tctx.fillStyle = color;
    tctx.strokeStyle = color;
    tctx.lineWidth = Math.max(1, tileSize * 0.12);
    const cx = tileSize / 2, cy = tileSize / 2, r = tileSize * 0.28;

    if (glyph === 'dot') {
      tctx.beginPath(); tctx.arc(cx, cy, r, 0, Math.PI * 2); tctx.fill();
    } else if (glyph === 'cross') {
      tctx.beginPath();
      tctx.moveTo(cx - r, cy); tctx.lineTo(cx + r, cy);
      tctx.moveTo(cx, cy - r); tctx.lineTo(cx, cy + r);
      tctx.stroke();
    } else if (glyph === 'ring') {
      tctx.beginPath(); tctx.arc(cx, cy, r, 0, Math.PI * 2); tctx.stroke();
    } else if (glyph === 'grid') {
      tctx.strokeRect(1, 1, tileSize - 2, tileSize - 2);
    } else { // 'pointer' -- a small triangle, a nod to the tool's namesake
      tctx.beginPath();
      tctx.moveTo(cx - r, cy - r); tctx.lineTo(cx + r, cy); tctx.lineTo(cx - r, cy + r);
      tctx.closePath(); tctx.fill();
    }

    const pattern = ctxForCreate.createPattern(tile, 'repeat');
    patternCache = { key, pattern };
    return pattern;
  }

  function apply(ctx, source, w, h, params) {
    // 1. Build the binary mask, encoded as alpha: opaque where "on", fully
    // transparent where "off". Reused as the compositing target below.
    const mask = PF.canvas.scratchCanvas(workCache, w, h);
    const mctx = mask.getContext('2d', { willReadFrequently: true });
    mctx.clearRect(0, 0, w, h);
    mctx.drawImage(source, 0, 0, w, h);
    const imgData = mctx.getImageData(0, 0, w, h);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      const lum = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
      let on = lum > params.threshold;
      if (params.invert) on = !on;
      d[i] = 255; d[i + 1] = 255; d[i + 2] = 255;
      d[i + 3] = on ? 255 : 0;
    }
    mctx.putImageData(imgData, 0, 0);

    // 2. Clip the repeating glyph pattern to that mask in place.
    const pattern = getPattern(params.glyph, params.tileSize, params.glyphColor, ctx);
    mctx.globalCompositeOperation = 'source-in';
    mctx.fillStyle = pattern;
    mctx.fillRect(0, 0, w, h);
    mctx.globalCompositeOperation = 'source-over';

    // 3. Composite: solid background first, then the clipped pattern on top.
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = params.bg;
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(mask, 0, 0);
  }

  PF.Effects.register({
    id: 'pointerfill',
    name: 'PointerFill',
    tagline: 'Binarize the image, then fill the bright regions with a tiled glyph.',
    accepts: ['image', 'video'],
    params: [
      { key: 'threshold', label: 'Threshold', type: 'range', min: 0, max: 255, step: 1, default: 128 },
      { key: 'tileSize', label: 'Tile size', type: 'range', min: 6, max: 28, step: 1, default: 12 },
      { key: 'glyph', label: 'Glyph', type: 'select', options: ['pointer', 'dot', 'cross', 'ring', 'grid'], default: 'pointer' },
      { key: 'glyphColor', label: 'Glyph color', type: 'color', default: '#edeff6' },
      { key: 'bg', label: 'Background', type: 'color', default: '#0b0c10' },
      { key: 'invert', label: 'Invert mask', type: 'toggle', default: false },
    ],
    presets: {
      classic: { threshold: 128, tileSize: 12, glyph: 'pointer', glyphColor: '#edeff6', bg: '#0b0c10', invert: false },
      dotmap:  { threshold: 140, tileSize: 10, glyph: 'dot', glyphColor: '#4fd8c4', bg: '#0b0c10', invert: false },
      blueprint: { threshold: 110, tileSize: 16, glyph: 'grid', glyphColor: '#4fd8c4', bg: '#0b1a2e', invert: true },
    },
    apply,
  });
})();
