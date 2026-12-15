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
    const cell = Math.max(3, Math.round(params.cellSize * PF.fx.frameScale(w, h)));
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

    // PROBLEM: rotating an image-sized grid of dots around the center
    // leaves the corners of the frame uncovered (the rotated grid no longer
    // reaches them), which is very visible at angles like 15 or 45 degrees.
    // SOLUTION: walk the lattice in ROTATED space over a square that spans
    // the image's diagonal, map each lattice point back into image space,
    // skip points that land outside the frame, and sample the downsampled
    // image at wherever the dot actually lands. Full coverage at any angle.
    const half = Math.ceil(Math.hypot(w, h) / 2 / cell) + 1;
    const cxImg = w / 2, cyImg = h / 2;
    for (let v = -half; v <= half; v++) {
      for (let u = -half; u <= half; u++) {
        const lx = u * cell, ly = v * cell;
        const rx = lx * cos - ly * sin + cxImg;
        const ry = lx * sin + ly * cos + cyImg;
        if (rx < -cell / 2 || ry < -cell / 2 || rx > w + cell / 2 || ry > h + cell / 2) continue;

        const sx = Math.min(cols - 1, Math.max(0, Math.floor(rx / cell)));
        const sy = Math.min(rows - 1, Math.max(0, Math.floor(ry / cell)));
        const i = (sy * cols + sx) * 4;
        const lum = (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) / 255;
        let darkness = 1 - lum;
        if (params.invert) darkness = 1 - darkness;
        if (darkness <= 0.02) continue; // skip near-empty cells: cheaper, and avoids dust-speck dots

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
