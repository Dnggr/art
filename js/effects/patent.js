/**
 * effects/patent.js
 * An old patent figure. The picture becomes pen outlines (XDoG, see
 * below) plus stipple dots or ruled 45-degree lines for shading, on an aged drawing
 * sheet with a ruled border, a title, "FIG. 1" and reference numerals
 * (10, 12, 14...) with curved leader lines pointing at the busiest parts.
 *
 * Ruled shading, blueprint and a crisp technical manual page are presets.
 */
(function () {
  const cache = {};

  const STYLES = {
    'patent sheet': { paper: '#f3eddd', ink: '#1b1a1e', font: 'Georgia, "Times New Roman", serif', stains: true, grid: false },
    blueprint:      { paper: '#1d4f91', ink: '#eef4ff', font: '"Courier New", monospace', stains: false, grid: true },
    'technical manual': { paper: '#fbfbf8', ink: '#111114', font: 'Helvetica, Arial, sans-serif', stains: false, grid: false },
  };

  function apply(ctx, source, w, h, params) {
    const S = STYLES[params.style] || STYLES['patent sheet'];
    const s = PF.fx.frameScale(w, h);
    const ink = PF.fx.hexToRgb(S.ink), paper = PF.fx.hexToRgb(S.paper);
    const m = Math.round(Math.min(w, h) * 0.05);
    const head = h > 160 ? Math.round(Math.max(14, 26 * s)) : 0;
    const foot = h > 160 ? Math.round(Math.max(18, 44 * s)) : 0;
    const ax = m * 2, ay = m * 2 + head, aw = Math.max(8, w - m * 4), ah = Math.max(8, h - m * 4 - head - foot);

    // Tone on a grid ~1.5px per cell, cover-cropped into the drawing area.
    const cell = Math.max(1.2, 1.5 * s);
    const gw = Math.max(8, Math.round(aw / cell)), gh = Math.max(8, Math.round(ah / cell));
    const gc = PF.canvas.scratchCanvas(cache, gw, gh);
    const gx2 = gc.getContext('2d', { willReadFrequently: true });
    const sw = source.videoWidth || source.width || gw, sh = source.videoHeight || source.height || gh;
    const k0 = Math.max(gw / sw, gh / sh), cw0 = gw / k0, ch0 = gh / k0;
    gx2.imageSmoothingEnabled = true; gx2.imageSmoothingQuality = 'high';
    gx2.clearRect(0, 0, gw, gh);
    gx2.drawImage(source, (sw - cw0) / 2, (sh - ch0) / 2, cw0, ch0, 0, 0, gw, gh);
    const data = gx2.getImageData(0, 0, gw, gh).data;
    let L = PF.fx.stretchTones(PF.grid.luminance(data, gw, gh), 1);

    /*
     * Pen outlines: XDoG (eXtended Difference of Gaussians). Two blurs of
     * the picture at different widths; where the narrow one is darker
     * than the wide one there is an edge or a thin dark feature, which is
     * exactly where a draughtsman puts a line. It finds the outlines of
     * soft photos that a plain gradient threshold misses, and it gives
     * one clean line per edge instead of a double line. The threshold is
     * relative to the picture's own spread, so flat and contrasty photos
     * both get lines.
     */
    const r1 = Math.max(1, Math.round(1.2 * s / cell + 0.3));
    const g1 = PF.grid.blur(PF.grid.blur(L, gw, gh, r1), gw, gh, r1);
    const g2 = PF.grid.blur(PF.grid.blur(L, gw, gh, r1 * 2), gw, gh, r1 * 2);
    const D = new Float32Array(L.length);
    let sum2 = 0;
    for (let i = 0; i < L.length; i++) { D[i] = g1[i] - g2[i]; sum2 += D[i] * D[i]; }
    const sd = Math.sqrt(sum2 / L.length) || 0.01;
    const detail = params.lines / 100;
    const eps = sd * (1.6 - detail * 1.35);
    const LINE = new Float32Array(L.length);
    for (let i = 0; i < L.length; i++) {
      const v = (-D[i] - eps) / (sd * 0.5);
      LINE[i] = v <= 0 ? 0 : v >= 1 ? 1 : v;
    }
    // Shading tone: a smoothed copy, so dots and rules describe forms, not grain.
    const T = PF.grid.blur(L, gw, gh, Math.max(1, r1));

    const aging = params.aging / 100;
    const stain = PF.grid.noise(12, 9, 21), fine = PF.grid.noise(120, 90, 23);
    const shade = params.shading;
    const ruled = shade === 'ruled lines' || shade === 'both';
    const rulePer = Math.max(3, 4.2 * s);
    const ruleAmt = params.stipple / 100;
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
          const gx = u * (gw - 1), gy = v * (gh - 1);
          let a = PF.grid.sample(LINE, gw, gh, gx, gy);
          if (ruled && ruleAmt > 0) {
            // Ruled surface shading: 45-degree lines, thicker in the darks
            // (the standard patent-office convention for a shaded surface).
            const t = PF.grid.sample(T, gw, gh, gx, gy);
            const dark = Math.max(0, 0.82 - t) / 0.82 * ruleAmt * 1.2;
            if (dark > 0.04) {
              const ph = (x + y) / (rulePer * 1.414);
              const f = ph - Math.floor(ph);
              const dist = (f < 0.5 ? f : 1 - f) * rulePer;
              const hw = Math.min(0.42, dark * 0.45) * rulePer;
              a = Math.max(a, Math.min(1, Math.max(0, hw - dist + 0.5)));
            }
          }
          if (a > 0) { r += (ink[0] - r) * a; g += (ink[1] - g) * a; b += (ink[2] - b) * a; }
        }
        d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    // Stipple: dots on a jittered grid, density from darkness, dot size
    // growing a little in the deepest shadows. Placement is hashed from
    // position, so it holds still on video.
    const dens = params.stipple / 100;
    if (dens > 0 && (shade === 'stipple' || shade === 'both')) {
      const sc = Math.max(1.8, 2.4 * s), rr = Math.max(0.55, 0.75 * s);
      const dots = new Path2D();
      for (let y = 0; y < ah; y += sc) {
        for (let x = 0; x < aw; x += sc) {
          const t = PF.grid.sample(T, gw, gh, x / aw * (gw - 1), y / ah * (gh - 1));
          const dark = Math.pow(Math.max(0, 0.9 - t) / 0.9, 1.25) * dens * 1.25;
          const ix = Math.round(x / sc), iy = Math.round(y / sc);
          if (PF.fx.hash(ix, iy, 5) < dark) {
            const px = ax + x + (PF.fx.hash(ix, iy, 6) - 0.5) * sc * 0.9, py = ay + y + (PF.fx.hash(ix, iy, 7) - 0.5) * sc * 0.9;
            const rad = rr * (0.8 + Math.min(1, dark) * 0.5);
            dots.moveTo(px + rad, py); dots.arc(px, py, rad, 0, Math.PI * 2);
          }
        }
      }
      ctx.fillStyle = S.ink; ctx.fill(dots);
    }
    const mag = PF.grid.sobel(g1, gw, gh).mag;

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
        ctx.fillText(str, x, y);
      };
      const hy = m + 4 * s + head * 0.7;
      text(params.title.toUpperCase(), w / 2, hy, 'center', fs, '');
      text('Sheet 1', w - m * 2, hy, 'right', Math.round(fs * 0.85), 'italic');
      text(params.date, m * 2, hy, 'left', Math.round(fs * 0.85), 'italic');
      const fy = h - m - foot * 0.55;
      text('FIG. 1', w / 2, fy, 'center', Math.round(fs * 1.6), 'italic bold');
      if (params.inventor) text('Inventor: ' + params.inventor, w - m * 2, fy, 'right', Math.round(fs * 0.85), 'italic');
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
      { key: 'shading', label: 'Shading', type: 'select', options: ['stipple', 'ruled lines', 'both'], default: 'stipple' },
      { key: 'stipple', label: 'Shading amount', type: 'range', min: 0, max: 100, step: 1, default: 60 },
      { key: 'labels', label: 'Reference numbers', type: 'range', min: 0, max: 9, step: 1, default: 6 },
      { key: 'aging', label: 'Paper age', type: 'range', min: 0, max: 100, step: 1, default: 45 },
      { key: 'title', label: 'Title', type: 'text', default: 'Optical apparatus' },
      { key: 'inventor', label: 'Inventor', type: 'text', default: '' },
      { key: 'date', label: 'Date', type: 'text', default: 'Dec. 15, 1926' },
    ],
    presets: {
      'patent sheet':      { style: 'patent sheet', shading: 'stipple', lines: 62, stipple: 60, aging: 45 },
      'ruled shading':     { style: 'patent sheet', shading: 'ruled lines', lines: 60, stipple: 65, aging: 30 },
      blueprint:           { style: 'blueprint', shading: 'ruled lines', lines: 66, stipple: 45, aging: 0 },
      'technical manual':  { style: 'technical manual', shading: 'both', lines: 58, stipple: 55, aging: 0 },
    },
    apply,
  });
})();
