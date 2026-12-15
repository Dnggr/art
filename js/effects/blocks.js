/**
 * effects/blocks.js
 * Reduces the image to a grid of flat-colored "bricks" with a light
 * top-left / dark bottom-right bevel (a cheap fake-3D trick: two thin
 * highlight/shadow strips per tile) and an optional raised stud on top.
 *
 * PROBLEM: a true raised-stud look would normally use a radial gradient
 * per tile, but creating a new CanvasGradient object for every tile, every
 * frame, at video framerates adds up (a modest 40x22 grid is ~900 tiles;
 * at 30fps that's ~27,000 gradient objects/sec).
 * SOLUTION: fake the highlight with two flat circle fills instead (a
 * slightly-lightened base circle plus a small offset white dot) -- looks
 * convincingly "raised" at the sizes this effect is actually used at, for
 * a fraction of the cost.
 */
(function () {
  const tinyCache = {};

  function apply(ctx, source, w, h, params) {
    const cell = Math.max(3, Math.round(params.cellSize * PF.fx.frameScale(w, h)));
    const cols = Math.max(1, Math.round(w / cell));
    const rows = Math.max(1, Math.round(h / cell));

    const tiny = PF.canvas.scratchCanvas(tinyCache, cols, rows);
    const tctx = tiny.getContext('2d', { willReadFrequently: true });
    tctx.imageSmoothingEnabled = true;
    tctx.clearRect(0, 0, cols, rows);
    tctx.drawImage(source, 0, 0, cols, rows);
    const data = tctx.getImageData(0, 0, cols, rows).data;

    ctx.clearRect(0, 0, w, h);
    const gap = Math.min(params.gap, cell * 0.4);
    const bevelAlpha = (params.bevel / 100) * 0.55; // capped so it never fully blows out to black/white

    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const i = (gy * cols + gx) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const x = gx * cell, y = gy * cell;
        const size = cell - gap;
        if (size <= 0) continue;

        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(x + gap / 2, y + gap / 2, size, size);

        if (bevelAlpha > 0) {
          const edge = Math.max(1, size * 0.12);
          ctx.fillStyle = `rgba(255,255,255,${bevelAlpha * 0.6})`;
          ctx.fillRect(x + gap / 2, y + gap / 2, size, edge);           // top highlight
          ctx.fillRect(x + gap / 2, y + gap / 2, edge, size);           // left highlight
          ctx.fillStyle = `rgba(0,0,0,${bevelAlpha})`;
          ctx.fillRect(x + gap / 2, y + gap / 2 + size - edge, size, edge); // bottom shadow
          ctx.fillRect(x + gap / 2 + size - edge, y + gap / 2, edge, size); // right shadow
        }

        if (params.style === 'studs') {
          const cx = x + cell / 2, cy = y + cell / 2, studR = size * 0.28;
          if (studR > 0.8) {
            ctx.fillStyle = `rgb(${Math.min(255, r + 18)},${Math.min(255, g + 18)},${Math.min(255, b + 18)})`;
            ctx.beginPath(); ctx.arc(cx, cy, studR, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = 'rgba(255,255,255,0.35)';
            ctx.beginPath(); ctx.arc(cx - studR * 0.3, cy - studR * 0.3, studR * 0.35, 0, Math.PI * 2); ctx.fill();
          }
        }
      }
    }
  }

  PF.Effects.register({
    id: 'blocks',
    name: 'Blocks',
    tagline: 'Lego-like block mosaics with raised studs and side shading.',
    accepts: ['image', 'video'],
    params: [
      { key: 'cellSize', label: 'Brick size', type: 'range', min: 8, max: 48, step: 1, default: 22 },
      { key: 'gap', label: 'Mortar gap', type: 'range', min: 0, max: 6, step: 1, default: 2 },
      { key: 'bevel', label: 'Bevel depth', type: 'range', min: 0, max: 100, step: 1, default: 60 },
      { key: 'style', label: 'Style', type: 'select', options: ['studs', 'flat'], default: 'studs' },
    ],
    presets: {
      lego:  { cellSize: 22, gap: 2, bevel: 60, style: 'studs' },
      tiles: { cellSize: 16, gap: 3, bevel: 40, style: 'flat' },
      chunky: { cellSize: 36, gap: 2, bevel: 75, style: 'studs' },
    },
    apply,
  });
})();
