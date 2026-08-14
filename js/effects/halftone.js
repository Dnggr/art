/**
 * effects/halftone.js
 * Classic print-shop halftone: the image is reduced to a grid of ink dots
 * whose SIZE (not color) encodes how dark that area was -- exactly how
 * newspapers reproduced photos before continuous-tone printing existed.
 */
(function () {
  const tinyCache = {}; // reused across frames -- see PF.canvas.scratchCanvas

  function drawShape(ctx, shape, cx, cy, r, angleRad) {
    ctx.save();
    ctx.translate(cx, cy);
    if (shape !== 'circle') ctx.rotate(angleRad); // circles are rotation-invariant, skip the extra transform
    ctx.beginPath();
    if (shape === 'circle') {
      ctx.arc(0, 0, r, 0, Math.PI * 2);
    } else if (shape === 'square') {
      ctx.rect(-r, -r, r * 2, r * 2);
    } else { // diamond
      ctx.moveTo(0, -r); ctx.lineTo(r, 0); ctx.lineTo(0, r); ctx.lineTo(-r, 0); ctx.closePath();
    }
    ctx.fill();
    ctx.restore();
  }

  function apply(ctx, source, w, h, params) {
    const cell = params.cellSize;
    const cols = Math.max(1, Math.ceil(w / cell));
    const rows = Math.max(1, Math.ceil(h / cell));

    // Downsample the source to one sample per grid cell in one native draw
    // call -- the browser's own image scaler averages each cell for us,
    // the same trick used for pixelation (see glitch.js).
    const tiny = PF.canvas.scratchCanvas(tinyCache, cols, rows);
    const tctx = tiny.getContext('2d', { willReadFrequently: true });
    tctx.imageSmoothingEnabled = true;
    tctx.clearRect(0, 0, cols, rows);
    tctx.drawImage(source, 0, 0, cols, rows);
    const data = tctx.getImageData(0, 0, cols, rows).data;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = params.paper;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = params.ink;

    const angleRad = (params.angle * Math.PI) / 180;
    const cos = Math.cos(angleRad), sin = Math.sin(angleRad);

    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const i = (gy * cols + gx) * 4;
        const lum = (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) / 255;
        let darkness = 1 - lum;
        if (params.invert) darkness = 1 - darkness;
        if (darkness <= 0.02) continue; // skip near-empty cells: cheaper, and avoids dust-speck dots

        // Rotate this cell's CENTER around the canvas center before placing
        // it -- that's what produces halftone's signature angled dot
        // lattice instead of a plain grid. (Known simplification: at large
        // angles this can leave faint uncovered slivers in the extreme
        // corners, since we don't pad the sampling grid beyond the image
        // bounds -- an acceptable trade for keeping this simple and fast.)
        const cx = gx * cell + cell / 2, cy = gy * cell + cell / 2;
        const ox = cx - w / 2, oy = cy - h / 2;
        const rx = ox * cos - oy * sin + w / 2;
        const ry = ox * sin + oy * cos + h / 2;

        // sqrt so dot AREA scales linearly with darkness, not just radius
        // -- otherwise midtones read far too light.
        const radius = (cell / 2) * Math.sqrt(darkness) * 0.95;
        if (radius < 0.4) continue;

        drawShape(ctx, params.shape, rx, ry, radius, angleRad);
      }
    }
  }

  PF.Effects.register({
    id: 'halftone',
    name: 'Halftone',
    tagline: 'Retro angled dot-matrix printing patterns.',
    accepts: ['image', 'video'],
    params: [
      { key: 'cellSize', label: 'Dot spacing', type: 'range', min: 4, max: 32, step: 1, default: 10 },
      { key: 'angle', label: 'Screen angle', type: 'range', min: 0, max: 90, step: 1, default: 15 },
      { key: 'shape', label: 'Dot shape', type: 'select', options: ['circle', 'square', 'diamond'], default: 'circle' },
      { key: 'ink', label: 'Ink', type: 'color', default: '#0b0c10' },
      { key: 'paper', label: 'Paper', type: 'color', default: '#f4f1ea' },
      { key: 'invert', label: 'Invert', type: 'toggle', default: false },
    ],
    presets: {
      newsprint: { cellSize: 8, angle: 15, shape: 'circle', ink: '#0b0c10', paper: '#f4f1ea', invert: false },
      poster:    { cellSize: 18, angle: 45, shape: 'square', ink: '#1a1300', paper: '#f2a93c', invert: false },
      xray:      { cellSize: 10, angle: 0,  shape: 'diamond', ink: '#4fd8c4', paper: '#0b0c14', invert: true },
    },
    apply,
  });
})();
