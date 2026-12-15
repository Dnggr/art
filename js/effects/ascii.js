/**
 * effects/ascii.js
 * Classic "ASCII art": the image is sampled on a character grid, and each
 * cell's brightness picks a character from a sparse-to-dense ramp. Bright
 * areas get denser (more ink-covering) characters and dark areas fade
 * toward blank space -- like content glowing out of a dark terminal,
 * rather than the traditional "dark ink on white paper" convention (the
 * Invert toggle switches to that convention instead).
 */
(function () {
  const tinyCache = {};
  const CHARSETS = {
    classic: ' .:-=+*#%@'.split(''),
    blocks: ' ░▒▓█'.split(''),
    minimal: ' .oO@'.split(''),
  };

  function apply(ctx, source, w, h, params) {
    const cell = Math.max(3, Math.round(params.cellSize * PF.fx.frameScale(w, h)));
    const cols = Math.max(1, Math.floor(w / cell));
    const rows = Math.max(1, Math.floor(h / cell));

    // Same "let the native scaler average each cell" trick as halftone.js.
    const tiny = PF.canvas.scratchCanvas(tinyCache, cols, rows);
    const tctx = tiny.getContext('2d', { willReadFrequently: true });
    tctx.imageSmoothingEnabled = true;
    tctx.clearRect(0, 0, cols, rows);
    tctx.drawImage(source, 0, 0, cols, rows);
    const data = tctx.getImageData(0, 0, cols, rows).data;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = params.bg;
    ctx.fillRect(0, 0, w, h);

    const chars = CHARSETS[params.charset] || CHARSETS.classic;
    const n = chars.length;
    ctx.font = `${Math.ceil(cell * 1.15)}px 'IBM Plex Mono', monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (params.colorMode === 'mono') ctx.fillStyle = params.ink;

    const L = new Float32Array(cols * rows);
    for (let j = 0, i = 0; j < L.length; j++, i += 4) L[j] = (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) / 255;
    PF.fx.stretchTones(L, params.contrast / 100);

    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const i = (gy * cols + gx) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        let lum = L[gy * cols + gx];
        if (params.invert) lum = 1 - lum;
        const idx = Math.min(n - 1, Math.floor(lum * n));
        const ch = chars[idx];
        if (ch === ' ') continue; // skip the fillText call entirely for blank cells

        if (params.colorMode === 'source') ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillText(ch, gx * cell + cell / 2, gy * cell + cell / 2);
      }
    }
  }

  PF.Effects.register({
    id: 'ascii',
    name: 'ASCII',
    tagline: 'Convert images and video into live ASCII art.',
    accepts: ['image', 'video'],
    params: [
      // Floor kept at 8px: each cell costs one fillText() call, and video
      // mode re-runs this every frame, so very small cells (very dense
      // grids) can visibly lag on video -- documented in the README.
      { key: 'cellSize', label: 'Character size', type: 'range', min: 8, max: 28, step: 1, default: 12 },
      { key: 'charset', label: 'Character set', type: 'select', options: ['classic', 'blocks', 'minimal'], default: 'classic' },
      { key: 'colorMode', label: 'Coloring', type: 'select', options: ['mono', 'source'], default: 'mono' },
      { key: 'ink', label: 'Ink (mono)', type: 'color', default: '#4fd8c4' },
      { key: 'bg', label: 'Background', type: 'color', default: '#0b0c10' },
      { key: 'contrast', label: 'Contrast', type: 'range', min: 0, max: 100, step: 5, default: 80 },
      { key: 'invert', label: 'Invert', type: 'toggle', default: false },
    ],
    presets: {
      terminal: { cellSize: 12, charset: 'classic', colorMode: 'mono', ink: '#4fd8c4', bg: '#0b0c10', invert: false },
      matrix:   { cellSize: 10, charset: 'minimal', colorMode: 'mono', ink: '#3ddc84', bg: '#02120a', invert: false },
      colorArt: { cellSize: 10, charset: 'blocks', colorMode: 'source', ink: '#edeff6', bg: '#0b0c10', invert: false },
      newsprint: { cellSize: 9, charset: 'classic', colorMode: 'mono', ink: '#0b0c10', bg: '#f4f1ea', invert: true },
    },
    apply,
  });
})();
