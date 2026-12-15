/**
 * effects/patent.js
 * An old patent figure. The picture becomes thin ink outlines (edges of
 * the smoothed tone) plus stipple dots for shading, on an aged drawing
 * sheet with a ruled border, a title, "FIG. 1" and reference numerals
 * (10, 12, 14...) with curved leader lines pointing at the busiest parts.
 *
 * Blueprint, a crisp technical manual page and a sepia notebook with
 * mirror-written notes are presets.
 */
(function () {
  const cache = {};

  const STYLES = {
    'patent sheet': { paper: '#f3eddd', ink: '#1b1a1e', font: 'Georgia, "Times New Roman", serif', stains: true, grid: false, mirror: false },
    blueprint:      { paper: '#1d4f91', ink: '#eef4ff', font: '"Courier New", monospace', stains: false, grid: true, mirror: false },
    'technical manual': { paper: '#fbfbf8', ink: '#111114', font: 'Helvetica, Arial, sans-serif', stains: false, grid: false, mirror: false },
    'da vinci notebook': { paper: '#e6d2a6', ink: '#4f3115', font: 'Georgia, serif', stains: true, grid: false, mirror: true },
  };

  function apply(ctx, source, w, h, params) {
    const S = STYLES[params.style] || STYLES['patent sheet'];
    const s = PF.fx.frameScale(w, h);
    const ink = PF.fx.hexToRgb(S.ink), paper = PF.fx.hexToRgb(S.paper);
    const m = Math.round(Math.min(w, h) * 0.05);
    const head = h > 160 ? Math.round(Math.max(14, 26 * s)) : 0;
    const foot = h > 160 ? Math.round(Math.max(18, 44 * s)) : 0;
    const ax = m * 2, ay = m * 2 + head, aw = Math.max(8, w - m * 4), ah = Math.max(8, h - m * 4 - head - foot);

    // Tone and edges on a grid ~2px per cell.
    const cell = Math.max(1.5, 2 * s);
    const gw = Math.max(4, Math.round(aw / cell)), gh = Math.max(4, Math.round(ah / cell));
    const data = PF.grid.pixels(cache, source, gw, gh);
    let L = PF.grid.blur(PF.grid.luminance(data, gw, gh), gw, gh, 1);
    let lo = 1, hi = 0;
    for (let i = 0; i < L.length; i++) { if (L[i] < lo) lo = L[i]; if (L[i] > hi) hi = L[i]; }
    const span = Math.max(0.05, hi - lo);
    L = L.map((v) => (v - lo) / span);
    const mag = PF.grid.sobel(L, gw, gh).mag;
    const edgeThr = 0.9 - params.lines / 100 * 0.75;

    const aging = params.aging / 100;
    const stain = PF.grid.noise(12, 9, 21), fine = PF.grid.noise(120, 90, 23);
    const img = ctx.createImageData(w, h);
    const d = img.data;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        let r = paper[0], g = paper[1], b = paper[2];
        if (S.stains && aging > 0) {
          const st = PF.grid.sample(stain, 12, 9, x / w * 11, y / h * 8);
          const fn = PF.grid.sample(fine, 120, 90, x / w * 119, y / h * 89);
          const edge = Math.min(x, y, w - x, h - y) / (Math.min(w, h) * 0.25);
          const k = aging * (Math.max(0, st - 0.55) * 0.5 + (1 - Math.min(1, edge)) * 0.12 + fn * 0.05);
          r -= k * 90; g -= k * 110; b -= k * 150;
        }
        if (S.grid) {
          const gs = Math.max(8, 24 * s);
          if (x % gs < 1 || y % gs < 1) { r += 18; g += 24; b += 30; }
        }
        const u = (x - ax) / aw, v = (y - ay) / ah;
        if (u >= 0 && u < 1 && v >= 0 && v < 1) {
          const e = PF.grid.sample(mag, gw, gh, u * (gw - 1), v * (gh - 1));
          if (e > edgeThr) {
            const a = Math.min(1, (e - edgeThr) / (edgeThr * 0.6 + 0.05));
            r += (ink[0] - r) * a; g += (ink[1] - g) * a; b += (ink[2] - b) * a;
          }
        }
        d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    // Stipple: dot density follows darkness.
    const dens = params.stipple / 100;
    if (dens > 0) {
      const sc = Math.max(2.2, 3.2 * s), rr = Math.max(0.6, 0.85 * s);
      const dots = new Path2D();
      for (let y = 0; y < ah; y += sc) {
        for (let x = 0; x < aw; x += sc) {
          const t = PF.grid.sample(L, gw, gh, x / aw * (gw - 1), y / ah * (gh - 1));
          const dark = Math.pow(Math.max(0, 0.78 - t) / 0.78, 1.5) * dens * 1.3;
          const hsh = PF.fx.hash(x | 0, y | 0, 5);
          if (hsh < dark) {
            const px = ax + x + (PF.fx.hash(x | 0, y | 0, 6) - 0.5) * sc, py = ay + y + (PF.fx.hash(x | 0, y | 0, 7) - 0.5) * sc;
            dots.moveTo(px + rr, py); dots.arc(px, py, rr, 0, Math.PI * 2);
          }
        }
      }
      ctx.fillStyle = S.ink; ctx.fill(dots);
    }

    ctx.save();
    ctx.strokeStyle = S.ink; ctx.fillStyle = S.ink;
    // Sheet border: heavy line with a thin one inside.
    ctx.lineWidth = Math.max(1, 2 * s); ctx.strokeRect(m, m, w - m * 2, h - m * 2);
    ctx.lineWidth = Math.max(0.6, 0.8 * s); ctx.strokeRect(m + 4 * s, m + 4 * s, w - m * 2 - 8 * s, h - m * 2 - 8 * s);

    // Reference numerals on the busiest spots.
    const n = Math.round(params.labels);
    if (n > 0 && h > 120) {
      const spots = [];
      const bx = 4, by = 3;
      for (let j = 0; j < by; j++) {
        for (let i = 0; i < bx; i++) {
          let best = -1, bi = 0;
          for (let y = Math.floor(j * gh / by); y < Math.floor((j + 1) * gh / by); y += 2) {
            for (let x = Math.floor(i * gw / bx); x < Math.floor((i + 1) * gw / bx); x += 2) {
              const e = mag[y * gw + x]; if (e > best) { best = e; bi = y * gw + x; }
            }
          }
          spots.push({ e: best, x: ax + (bi % gw) / gw * aw, y: ay + Math.floor(bi / gw) / gh * ah });
        }
      }
      spots.sort((p, q) => q.e - p.e);
      const fs = Math.max(10, Math.round(17 * s));
      ctx.font = 'italic ' + fs + 'px ' + S.font;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = Math.max(0.7, 1 * s);
      spots.slice(0, n).forEach((p, k) => {
        const cx = ax + aw / 2, cy = ay + ah / 2;
        let dx = p.x - cx, dy = p.y - cy; const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
        const reach = Math.min(aw, ah) * 0.16;
        const lx = Math.min(w - m - fs * 1.5, Math.max(m + fs * 1.5, p.x + dx * reach));
        const ly = Math.min(h - m - foot * 0.5 - fs, Math.max(m + head + fs, p.y + dy * reach));
        // Small white knock-out so the numeral reads over the drawing.
        ctx.save(); ctx.fillStyle = S.paper; ctx.globalAlpha = 0.85;
        ctx.fillRect(lx - fs * 0.8, ly - fs * 0.55, fs * 1.6, fs * 1.1); ctx.restore();
        ctx.beginPath();
        ctx.moveTo(lx - dx * fs * 0.8, ly - dy * fs * 0.6);
        ctx.quadraticCurveTo((lx + p.x) / 2 + dy * reach * 0.25, (ly + p.y) / 2 - dx * reach * 0.25, p.x, p.y);
        ctx.stroke();
        ctx.fillText(String(10 + k * 2), lx, ly);
      });
    }

    // Header, figure number and signature line.
    if (head) {
      const fs = Math.max(9, Math.round(14 * s));
      const text = (str, x, y, align, size, style) => {
        ctx.font = (style || '') + ' ' + size + 'px ' + S.font;
        ctx.textAlign = align; ctx.textBaseline = 'middle';
        if (!S.mirror) { ctx.fillText(str, x, y); return; }
        // Leonardo wrote his notes right-to-left, mirrored.
        ctx.save(); ctx.translate(x, y); ctx.scale(-1, 1);
        ctx.textAlign = align === 'left' ? 'right' : align === 'right' ? 'left' : 'center';
        ctx.fillText(str, 0, 0); ctx.restore();
      };
      const hy = m + 4 * s + head * 0.7;
      text(params.title.toUpperCase(), w / 2, hy, 'center', fs, '');
      text('Sheet 1', w - m * 2, hy, 'right', Math.round(fs * 0.85), 'italic');
      text(params.date, m * 2, hy, 'left', Math.round(fs * 0.85), 'italic');
      const fy = h - m - foot * 0.55;
      text('FIG. 1', w / 2, fy, 'center', Math.round(fs * 1.6), 'italic bold');
      text('Inventor: ' + params.inventor, w - m * 2, fy, 'right', Math.round(fs * 0.85), 'italic');
    }
    ctx.restore();
  }

  PF.Effects.register({
    id: 'patent',
    name: 'Patent Drawing',
    tagline: 'An old patent figure: ink outlines, stippled shading, FIG. 1 and numbered leader lines.',
    accepts: ['image', 'video'],
    params: [
      { key: 'style', label: 'Sheet', type: 'select', options: Object.keys(STYLES), default: 'patent sheet' },
      { key: 'lines', label: 'Line detail', type: 'range', min: 0, max: 100, step: 1, default: 62 },
      { key: 'stipple', label: 'Stipple shading', type: 'range', min: 0, max: 100, step: 1, default: 55 },
      { key: 'labels', label: 'Reference numbers', type: 'range', min: 0, max: 9, step: 1, default: 6 },
      { key: 'aging', label: 'Paper age', type: 'range', min: 0, max: 100, step: 1, default: 45 },
      { key: 'title', label: 'Title', type: 'text', default: 'Apparatus for looking' },
      { key: 'inventor', label: 'Inventor', type: 'text', default: 'You' },
      { key: 'date', label: 'Date', type: 'text', default: 'Dec. 15, 1926' },
    ],
    presets: {
      'patent sheet':      { style: 'patent sheet', lines: 62, stipple: 55, aging: 45 },
      blueprint:           { style: 'blueprint', lines: 66, stipple: 35, aging: 0 },
      'technical manual':  { style: 'technical manual', lines: 58, stipple: 65, aging: 0 },
      'da vinci notebook': { style: 'da vinci notebook', lines: 70, stipple: 45, aging: 80, labels: 3 },
    },
    apply,
  });
})();
