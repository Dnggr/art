/**
 * effects/gridsplit.js
 * Cuts the picture into a grid of panels, like a contact sheet or a comic
 * page, and gives individual panels their own treatment: halftone dots,
 * thermal colors, a glitch, chunky pixels, mono or invert. Which panels
 * get treated follows a pattern (random, checker, diagonal, or all), and
 * "Reshuffle" re-deals the treatments on a beat for video.
 *
 * Each panel shows the part of the picture that's actually under it, so
 * the image still reads as one picture through the grid lines.
 */
(function () {
  const srcCache = {};
  const pixCache = {};
  const FX = ['halftone', 'thermal', 'glitch', 'pixel', 'mono', 'invert'];

  function cellFx(ctx, kind, x, y, cw, ch, seed, ink, paper) {
    x = Math.round(x); y = Math.round(y); cw = Math.max(1, Math.round(cw)); ch = Math.max(1, Math.round(ch));
    if (kind === 'pixel') {
      const s = Math.max(4, Math.round(Math.min(cw, ch) / 14));
      const tw = Math.max(1, Math.round(cw / s)), th = Math.max(1, Math.round(ch / s));
      const t = PF.canvas.scratchCanvas(pixCache, tw, th);
      const tctx = t.getContext('2d');
      tctx.imageSmoothingEnabled = true;
      tctx.drawImage(ctx.canvas, x, y, cw, ch, 0, 0, tw, th);
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(t, 0, 0, tw, th, x, y, cw, ch);
      ctx.restore();
      return;
    }
    if (kind === 'invert') {
      ctx.save();
      ctx.globalCompositeOperation = 'difference';
      ctx.fillStyle = '#fff';
      ctx.fillRect(x, y, cw, ch);
      ctx.restore();
      return;
    }

    const img = ctx.getImageData(x, y, cw, ch);
    const d = img.data;
    if (kind === 'thermal') {
      const L = PF.fx.THERMAL;
      for (let i = 0; i < d.length; i += 4) {
        const v = PF.fx.lum(d, i) | 0;
        d[i] = L[v * 3]; d[i + 1] = L[v * 3 + 1]; d[i + 2] = L[v * 3 + 2];
      }
      ctx.putImageData(img, x, y);
    } else if (kind === 'mono') {
      for (let i = 0; i < d.length; i += 4) {
        const v = PF.fx.lum(d, i);
        const c = v > 128 ? 255 : v * 0.6; // punchy, high-contrast mono
        d[i] = d[i + 1] = d[i + 2] = c;
      }
      ctx.putImageData(img, x, y);
    } else if (kind === 'glitch') {
      const src = new Uint8ClampedArray(d);
      const rnd = PF.fx.rng(seed);
      const shift = Math.max(2, Math.round(cw * 0.03));
      let rowOff = 0;
      for (let yy = 0; yy < ch; yy++) {
        if (rnd() < 0.06) rowOff = Math.round((rnd() - 0.5) * cw * 0.2);
        if (rnd() < 0.1) rowOff = 0;
        for (let xx = 0; xx < cw; xx++) {
          const o = (yy * cw + xx) * 4;
          const sx = (xx + rowOff + cw) % cw;
          const r = (yy * cw + Math.min(cw - 1, Math.max(0, sx - shift))) * 4;
          const b = (yy * cw + Math.min(cw - 1, Math.max(0, sx + shift))) * 4;
          d[o] = src[r]; d[o + 1] = src[(yy * cw + sx) * 4 + 1]; d[o + 2] = src[b + 2];
        }
      }
      ctx.putImageData(img, x, y);
    } else if (kind === 'halftone') {
      const step = Math.max(5, Math.round(Math.min(cw, ch) / 16));
      ctx.fillStyle = paper;
      ctx.fillRect(x, y, cw, ch);
      ctx.fillStyle = ink;
      for (let yy = step / 2; yy < ch; yy += step) {
        for (let xx = step / 2; xx < cw; xx += step) {
          const o = ((yy | 0) * cw + (xx | 0)) * 4;
          const dark = 1 - PF.fx.lum(d, o) / 255;
          const r = (step / 2) * Math.sqrt(dark) * 1.05;
          if (r < 0.5) continue;
          ctx.beginPath();
          ctx.arc(x + xx, y + yy, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  function pick(pattern, gx, gy, seed) {
    if (pattern === 'every panel') return true;
    if (pattern === 'checker') return (gx + gy) % 2 === 0;
    if (pattern === 'diagonal') return gx === gy || gx === gy + 1;
    return PF.fx.hash(gx, gy, seed) < 0.5;
  }

  function apply(ctx, source, w, h, params, timeMs) {
    const cols = params.cols, rows = params.rows;
    const gap = params.gap;
    const cw = (w - gap * (cols + 1)) / cols;
    const ch = (h - gap * (rows + 1)) / rows;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = params.lineColor;
    ctx.fillRect(0, 0, w, h);

    let seed = params.seed;
    if (params.reshuffle) seed += Math.floor(timeMs / (60000 / params.bpm));

    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const x = gap + gx * (cw + gap), y = gap + gy * (ch + gap);
        if (cw < 1 || ch < 1) continue;
        // Same region of the source, so the picture lines up across panels.
        ctx.drawImage(source, (x / w) * (source.videoWidth || source.width), (y / h) * (source.videoHeight || source.height),
          (cw / w) * (source.videoWidth || source.width), (ch / h) * (source.videoHeight || source.height), x, y, cw, ch);
        if (!pick(params.pattern, gx, gy, seed)) continue;
        let kind = params.effect;
        if (kind === 'mixed') kind = FX[Math.floor(PF.fx.hash(gx + 31, gy + 17, seed) * FX.length)];
        cellFx(ctx, kind, x, y, cw, ch, seed * 977 + gy * 31 + gx, params.ink, params.paper);
      }
    }
  }

  PF.Effects.register({
    id: 'gridsplit',
    name: 'Grid Split',
    tagline: 'Cut your picture into panels and give each one its own treatment.',
    accepts: ['image', 'video'],
    animated: (p) => p.reshuffle,
    params: [
      { key: 'cols', label: 'Columns', type: 'range', min: 1, max: 16, step: 1, default: 4 },
      { key: 'rows', label: 'Rows', type: 'range', min: 1, max: 16, step: 1, default: 3 },
      { key: 'gap', label: 'Grid line width', type: 'range', min: 0, max: 30, step: 1, default: 6 },
      { key: 'effect', label: 'Panel effect', type: 'select', options: ['mixed', 'halftone', 'thermal', 'glitch', 'pixel', 'mono', 'invert'], default: 'mixed' },
      { key: 'pattern', label: 'Which panels', type: 'select', options: ['random', 'checker', 'diagonal', 'every panel'], default: 'random' },
      { key: 'seed', label: 'Shuffle', type: 'range', min: 1, max: 99, step: 1, default: 4 },
      { key: 'lineColor', label: 'Grid lines', type: 'color', default: '#fcfcf7' },
      { key: 'ink', label: 'Dot ink', type: 'color', default: '#2e2d33' },
      { key: 'paper', label: 'Dot paper', type: 'color', default: '#fcfcf7' },
      { key: 'reshuffle', label: 'Reshuffle on the beat', type: 'toggle', default: false },
      { key: 'bpm', label: 'Reshuffle tempo (BPM)', type: 'range', min: 30, max: 180, step: 1, default: 90 },
    ],
    presets: {
      'contact sheet': { cols: 4, rows: 3, gap: 6, effect: 'mixed', pattern: 'random', seed: 4, lineColor: '#fcfcf7', reshuffle: false },
      thermal:         { cols: 3, rows: 3, gap: 4, effect: 'thermal', pattern: 'checker', seed: 4, lineColor: '#111111', reshuffle: false },
      'comic page':    { cols: 3, rows: 2, gap: 14, effect: 'halftone', pattern: 'diagonal', seed: 4, lineColor: '#fcfcf7', ink: '#1b1a20', paper: '#ffe34a', reshuffle: false },
      'beat grid':     { cols: 6, rows: 4, gap: 2, effect: 'mixed', pattern: 'random', seed: 9, lineColor: '#000000', reshuffle: true, bpm: 120 },
    },
    apply,
  });
})();
