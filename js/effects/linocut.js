/**
 * effects/linocut.js
 * Carved relief print. Deep shadows stay solid ink, highlights are cut
 * away to bare paper, and the mid-tones become gouge lines whose width
 * follows the tone and whose direction follows the shapes (the local
 * contour direction), the way a lino cutter works. Ink is mottled where
 * the roller ran light, the paper has fibre, and the print is signed in
 * pencil under the image with an edition number.
 *
 * Two-color adds a lighter key block printed first, a little off
 * register. Woodcut runs the cuts along a wavy wood grain instead.
 */
(function () {
  const cache = {};

  function hexRgb(h) { return PF.fx.hexToRgb(h); }

  function apply(ctx, source, w, h, params) {
    const s = PF.fx.frameScale(w, h);
    const margin = params.margin / 100 * Math.min(w, h);
    const sign = params.signature && h > 120;
    const bottom = margin + (sign ? Math.max(14, margin * 0.9) : 0);
    const ix = Math.round(margin), iy = Math.round(margin);
    const iw = Math.max(8, Math.round(w - margin * 2)), ih = Math.max(8, Math.round(h - margin - bottom));

    // Picture on a coarse grid: tone and smoothed contour direction.
    const cell = Math.max(2, params.detail * s * 0.75);
    const gw = Math.max(4, Math.round(iw / cell)), gh = Math.max(4, Math.round(ih / cell));
    const data = PF.grid.pixels(cache, source, gw, gh);
    let L = PF.grid.blur(PF.grid.luminance(data, gw, gh), gw, gh, 1);
    let lo = 1, hi = 0;
    for (let i = 0; i < L.length; i++) { if (L[i] < lo) lo = L[i]; if (L[i] > hi) hi = L[i]; }
    const span = Math.max(0.05, hi - lo);
    L = L.map((v) => (v - lo) / span);
    const g = PF.grid.sobel(PF.grid.blur(L, gw, gh, 2), gw, gh);
    // Contour direction = gradient rotated 90 degrees; store as doubled
    // angle (cos 2a, sin 2a) so opposite directions blur together.
    const c2 = new Float32Array(L.length), s2 = new Float32Array(L.length);
    for (let i = 0; i < L.length; i++) {
      const a = Math.atan2(g.gy[i], g.gx[i]) + Math.PI / 2;
      const m = Math.min(1, g.mag[i] * 4) + 0.05;
      c2[i] = Math.cos(2 * a) * m; s2[i] = Math.sin(2 * a) * m;
    }
    const cB = PF.grid.blur(c2, gw, gh, 3), sB = PF.grid.blur(s2, gw, gh, 3);

    const ink = hexRgb(params.ink), ink2 = hexRgb(params.ink2), paper = hexRgb(params.paper);
    const NW = 40, NH = 30;
    const mottle = PF.grid.noise(NW, NH, 7), fibre = PF.grid.noise(160, 120, 11), grain = PF.grid.noise(24, 90, 5);

    const img = ctx.createImageData(w, h);
    const d = img.data;
    const thr = params.threshold / 100;
    const solid = thr * 0.55, open = Math.min(0.98, thr + 0.32);
    const period = Math.max(3, params.detail * s * 1.9);
    const tex = params.texture / 100;
    const wood = params.style === 'woodcut';
    const two = params.style === 'two-color';
    const off = two ? Math.max(1, 3 * s) : 0;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        const fb = PF.grid.sample(fibre, 160, 120, x / w * 159, y / h * 119);
        let r = paper[0] - fb * 14 * tex, gg = paper[1] - fb * 14 * tex, b = paper[2] - fb * 16 * tex;
        const u = (x - ix) / iw, v = (y - iy) / ih;
        if (u >= 0 && u < 1 && v >= 0 && v < 1) {
          const gx = u * (gw - 1), gy = v * (gh - 1);
          const t = PF.grid.sample(L, gw, gh, gx, gy);
          const ca = PF.grid.sample(cB, gw, gh, gx, gy), sa = PF.grid.sample(sB, gw, gh, gx, gy);
          const ang = Math.atan2(sa, ca) / 2;
          // Distance across the cut lines.
          let across = (-Math.sin(ang) * x + Math.cos(ang) * y) / period;
          if (wood) across = (y + Math.sin(x / (period * 6)) * period * 1.5 + PF.grid.sample(grain, 24, 90, u * 23, v * 89) * period * 3) / period;
          const frac = across - Math.floor(across);
          const tri = Math.abs(frac - 0.5) * 2; // 0 at line centre, 1 between lines
          // Darker tone -> wider ink line between cuts.
          const k = (t - solid) / (open - solid);
          const nz = PF.grid.sample(mottle, NW, NH, u * (NW - 1), v * (NH - 1));
          const inked = t < solid || (k < 1 && tri > k * 0.92 + (nz - 0.5) * 0.06);

          if (two) {
            // Key block: everything but the lightest tones, slightly off register.
            const t2 = PF.grid.sample(L, gw, gh, ((x - off - ix) / iw) * (gw - 1), ((y - off * 0.6 - iy) / ih) * (gh - 1));
            if (t2 < Math.min(0.95, thr + 0.38)) { const a = 0.85 - nz * 0.3 * tex; r += (ink2[0] - r) * a; gg += (ink2[1] - gg) * a; b += (ink2[2] - b) * a; }
          }
          if (inked) {
            const a = 1 - (nz > 0.7 ? (nz - 0.7) * 0.9 : 0) * tex - (fb > 0.8 ? (fb - 0.8) * 1.5 : 0) * tex;
            r += (ink[0] - r) * a; gg += (ink[1] - gg) * a; b += (ink[2] - b) * a;
          }
        }
        d[o] = r; d[o + 1] = gg; d[o + 2] = b; d[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    if (sign) {
      const fs = Math.max(9, Math.round(Math.min(margin * 0.42, 16 * s + 4)));
      const ty = h - bottom + (bottom - margin) * 0.25 + fs;
      ctx.save();
      ctx.fillStyle = 'rgba(70, 70, 78, 0.75)';
      ctx.font = 'italic ' + fs + 'px "Patrick Hand", "Kalam", cursive';
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left'; ctx.fillText(params.edition, ix + 2, Math.min(h - 3, ty));
      ctx.textAlign = 'center'; ctx.fillText(params.title, w / 2, Math.min(h - 3, ty));
      // A quick pencil signature scribble.
      ctx.strokeStyle = 'rgba(70, 70, 78, 0.7)'; ctx.lineWidth = Math.max(1, fs / 12);
      ctx.beginPath();
      const sx = ix + iw - fs * 5, sy = Math.min(h - 3, ty) - fs * 0.3;
      ctx.moveTo(sx, sy);
      for (let i = 1; i <= 28; i++) ctx.lineTo(sx + i * fs * 0.16 + Math.cos(i * 2.1) * fs * 0.12, sy + Math.sin(i * 1.7) * fs * (0.25 + 0.2 * Math.sin(i * 0.6)) - (i < 5 ? fs * 0.25 : 0));
      ctx.stroke();
      ctx.restore();
    }
  }

  PF.Effects.register({
    id: 'linocut',
    name: 'Linocut',
    tagline: 'A carved relief print: solid ink, gouge lines that follow the shapes, signed in pencil.',
    accepts: ['image', 'video'],
    params: [
      { key: 'style', label: 'Block', type: 'select', options: ['black ink', 'two-color', 'woodcut'], default: 'black ink' },
      { key: 'detail', label: 'Cut size', type: 'range', min: 2, max: 12, step: 0.5, default: 5 },
      { key: 'threshold', label: 'Ink amount', type: 'range', min: 20, max: 80, step: 1, default: 50 },
      { key: 'texture', label: 'Ink texture', type: 'range', min: 0, max: 100, step: 1, default: 60 },
      { key: 'ink', label: 'Ink', type: 'color', default: '#16151a' },
      { key: 'ink2', label: 'Key block ink', type: 'color', default: '#d8402f' },
      { key: 'paper', label: 'Paper', type: 'color', default: '#f1ead9' },
      { key: 'margin', label: 'Paper margin', type: 'range', min: 0, max: 14, step: 0.5, default: 7 },
      { key: 'signature', label: 'Pencil signature', type: 'toggle', default: true },
      { key: 'edition', label: 'Edition', type: 'text', default: '3/20' },
      { key: 'title', label: 'Title', type: 'text', default: 'untitled' },
    ],
    presets: {
      'black ink':   { style: 'black ink', ink: '#16151a', paper: '#f1ead9', threshold: 50, detail: 5 },
      'two-color':   { style: 'two-color', ink: '#16151a', ink2: '#d8402f', paper: '#f3ecdc', threshold: 46, detail: 5 },
      woodcut:       { style: 'woodcut', ink: '#231a14', paper: '#ece0c6', threshold: 52, detail: 4.5, texture: 80 },
      'gold on navy': { style: 'black ink', ink: '#d9b45a', paper: '#16213f', threshold: 58, detail: 4, texture: 45 },
    },
    apply,
  });
})();
