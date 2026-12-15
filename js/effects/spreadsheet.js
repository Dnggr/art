/**
 * effects/spreadsheet.js
 * Renders the picture as a spreadsheet: lettered column headers, numbered
 * rows, grey gridlines, and every cell filled with a color from the image,
 * snapped to a small palette, the way people paint pixel art in office
 * software. Cells can also show their own value (hex code or a 0-99 shade)
 * like real data, and a selection box can sit on one cell.
 */
(function () {
  const tinyCache = {};

  const PALETTES = {
    'source colors': null,
    'office chart': ['#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47', '#264478', '#9e480e', '#ffffff', '#000000'],
    heatmap: ['#63be7b', '#ffeb84', '#f8696b'],
    'green screen': ['#001a00', '#00ff41'],
    pastel: ['#fde2e4', '#fad2e1', '#e2ece9', '#bee1e6', '#dfe7fd', '#cddafd', '#fff1e6'],
  };

  function colName(i) {
    let s = '';
    i += 1;
    while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); }
    return s;
  }

  function nearest(r, g, b, pal) {
    let best = 0, bd = Infinity;
    for (let k = 0; k < pal.length; k++) {
      const p = pal[k];
      const d = (r - p[0]) ** 2 + (g - p[1]) ** 2 + (b - p[2]) ** 2;
      if (d < bd) { bd = d; best = k; }
    }
    return pal[best];
  }

  function apply(ctx, source, w, h, params) {
    const ch = params.cellHeight;
    const cw = Math.round(ch * params.cellWidth / 10);
    const headH = params.headers ? Math.max(12, Math.round(ch * 1.1)) : 0;
    const headW = params.headers ? Math.max(22, Math.round(ch * 2.4)) : 0;
    const cols = Math.max(1, Math.floor((w - headW) / cw));
    const rows = Math.max(1, Math.floor((h - headH) / ch));

    const tiny = PF.canvas.scratchCanvas(tinyCache, cols, rows);
    const tctx = tiny.getContext('2d', { willReadFrequently: true });
    tctx.imageSmoothingEnabled = true;
    tctx.drawImage(source, 0, 0, cols, rows);
    const data = tctx.getImageData(0, 0, cols, rows).data;

    // Palette: a fixed sheet palette mapped by brightness order, or the
    // source's own colors posterized to N levels per channel.
    let pal = PALETTES[params.palette];
    let ramp = null;
    if (pal) {
      pal = pal.map(PF.fx.hexToRgb);
      if (params.palette === 'heatmap' || params.palette === 'green screen') ramp = PF.fx.ramp(PALETTES[params.palette]);
    }
    const levels = params.levels;
    const q = 255 / (levels - 1);

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);

    const fontPx = Math.max(7, Math.round(ch * 0.62));
    ctx.textBaseline = 'middle';

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = (y * cols + x) * 4;
        let r = data[i], g = data[i + 1], b = data[i + 2];
        if (ramp) {
          const v = Math.round(Math.round((PF.fx.lum(data, i) / 255) * (levels - 1)) * q);
          r = ramp[v * 3]; g = ramp[v * 3 + 1]; b = ramp[v * 3 + 2];
        } else if (pal) {
          [r, g, b] = nearest(r, g, b, pal);
        } else {
          r = Math.round(Math.round(r / q) * q); g = Math.round(Math.round(g / q) * q); b = Math.round(Math.round(b / q) * q);
        }
        const px = headW + x * cw, py = headH + y * ch;
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(px, py, cw, ch);

        if (params.values !== 'none' && ch >= 9) {
          const light = r * 0.299 + g * 0.587 + b * 0.114 > 140;
          ctx.fillStyle = light ? 'rgba(0,0,0,0.75)' : 'rgba(255,255,255,0.85)';
          ctx.font = `${fontPx}px Calibri, Arial, sans-serif`;
          const label = params.values === 'hex'
            ? ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1).toUpperCase()
            : String(Math.round((1 - (r * 0.299 + g * 0.587 + b * 0.114) / 255) * 99));
          ctx.textAlign = 'right';
          ctx.fillText(label, px + cw - 2, py + ch / 2 + 0.5, cw - 3);
        }
      }
    }

    // Gridlines.
    ctx.strokeStyle = params.gridColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= cols; x++) { const X = Math.round(headW + x * cw) + 0.5; ctx.moveTo(X, headH); ctx.lineTo(X, headH + rows * ch); }
    for (let y = 0; y <= rows; y++) { const Y = Math.round(headH + y * ch) + 0.5; ctx.moveTo(headW, Y); ctx.lineTo(headW + cols * cw, Y); }
    ctx.stroke();

    // Headers.
    if (params.headers) {
      const hf = Math.max(8, Math.round(headH * 0.6));
      ctx.fillStyle = '#f3f3f3';
      ctx.fillRect(0, 0, w, headH);
      ctx.fillRect(0, 0, headW, h);
      ctx.strokeStyle = '#c6c6c6';
      ctx.beginPath();
      ctx.moveTo(0, headH + 0.5); ctx.lineTo(w, headH + 0.5);
      ctx.moveTo(headW + 0.5, 0); ctx.lineTo(headW + 0.5, h);
      for (let x = 0; x <= cols; x++) { const X = Math.round(headW + x * cw) + 0.5; ctx.moveTo(X, 0); ctx.lineTo(X, headH); }
      for (let y = 0; y <= rows; y++) { const Y = Math.round(headH + y * ch) + 0.5; ctx.moveTo(0, Y); ctx.lineTo(headW, Y); }
      ctx.stroke();
      ctx.fillStyle = '#444';
      ctx.font = `${hf}px Calibri, Arial, sans-serif`;
      ctx.textAlign = 'center';
      if (cw >= hf * 0.9) for (let x = 0; x < cols; x++) ctx.fillText(colName(x), headW + x * cw + cw / 2, headH / 2 + 0.5, cw - 2);
      for (let y = 0; y < rows; y++) ctx.fillText(String(y + 1), headW / 2, headH + y * ch + ch / 2 + 0.5, headW - 2);
    }

    // Selected cell, like the active cell in a sheet.
    if (params.selection) {
      const sx = Math.min(cols - 1, 1), sy = Math.min(rows - 1, 1);
      ctx.strokeStyle = '#107c41';
      ctx.lineWidth = 2;
      ctx.strokeRect(headW + sx * cw + 1, headH + sy * ch + 1, cw - 2, ch - 2);
      ctx.fillStyle = '#107c41';
      ctx.fillRect(headW + (sx + 1) * cw - 3, headH + (sy + 1) * ch - 3, 5, 5);
    }
  }

  PF.Effects.register({
    id: 'spreadsheet',
    name: 'Spreadsheet',
    tagline: 'Your picture painted into spreadsheet cells, headers and gridlines included.',
    accepts: ['image', 'video'],
    params: [
      { key: 'cellHeight', label: 'Row height', type: 'range', min: 6, max: 40, step: 1, default: 14 },
      { key: 'cellWidth', label: 'Column width (x row height / 10)', type: 'range', min: 10, max: 40, step: 1, default: 24 },
      { key: 'palette', label: 'Palette', type: 'select', options: Object.keys(PALETTES), default: 'source colors' },
      { key: 'levels', label: 'Shades', type: 'range', min: 2, max: 8, step: 1, default: 4 },
      { key: 'values', label: 'Cell values', type: 'select', options: ['none', 'hex', 'numbers'], default: 'none' },
      { key: 'gridColor', label: 'Gridlines', type: 'color', default: '#d4d4d4' },
      { key: 'headers', label: 'Row and column headers', type: 'toggle', default: true },
      { key: 'selection', label: 'Selected cell', type: 'toggle', default: true },
    ],
    presets: {
      'pixel sheet': { cellHeight: 14, cellWidth: 10, palette: 'source colors', levels: 4, values: 'none', headers: true, selection: true },
      'chart colors': { cellHeight: 16, cellWidth: 24, palette: 'office chart', levels: 4, values: 'none', headers: true, selection: true },
      'heat map':    { cellHeight: 18, cellWidth: 26, palette: 'heatmap', levels: 6, values: 'numbers', headers: true, selection: false },
      'hex dump':    { cellHeight: 20, cellWidth: 34, palette: 'source colors', levels: 5, values: 'hex', headers: true, selection: true },
    },
    apply,
  });
})();
