/**
 * effects/charcoal.js
 * A charcoal drawing on toothed paper. Four marks, layered the way the
 * medium behaves:
 *
 *   tooth    Charcoal only catches on the raised fibres of the paper, so
 *            light passes leave a broken, grainy grey and only heavy
 *            pressure fills the valleys. Deposit = darkness compared with
 *            a fine paper-height noise.
 *   strokes  The side of the stick laid in parallel diagonal strokes:
 *            the same noise stretched along the stroke direction, so the
 *            grain streaks one way.
 *   smudge   Blended with a finger or stump: a smooth copy of the tone
 *            mixed in, which softens the mid-tones.
 *   lines    The drawn contour (XDoG, see PF.grid.xdog), a little broken
 *            where the stick skipped.
 *
 * Highlights are lifted with a kneaded eraser (back to clean paper) and,
 * on toned paper, picked out with white chalk. The paper itself has a
 * laid texture and a faint dust of charcoal everywhere.
 */
(function () {
  const cache = {};

  function apply(ctx, source, w, h, params) {
    const s = PF.fx.frameScale(w, h);
    const cell = Math.max(1.2, 1.5 * s);
    const gw = Math.max(8, Math.round(w / cell)), gh = Math.max(8, Math.round(h / cell));
    const data = PF.grid.coverPixels(cache, source, gw, gh);
    let L = PF.fx.stretchTones(PF.grid.luminance(data, gw, gh), 1);
    const con = params.contrast / 50;
    for (let i = 0; i < L.length; i++) { const v = 0.5 + (L[i] - 0.5) * con; L[i] = v < 0 ? 0 : v > 1 ? 1 : v; }

    const r1 = Math.max(1, Math.round(1.4 * s / cell + 0.3));
    const xd = PF.grid.xdog(L, gw, gh, r1, params.lines / 100);
    const tone = PF.grid.blur(L, gw, gh, 1);
    const smooth = PF.grid.blur(PF.grid.blur(L, gw, gh, Math.max(2, r1 * 3)), gw, gh, Math.max(2, r1 * 3));

    const ink = PF.fx.hexToRgb(params.ink), paper = PF.fx.hexToRgb(params.paper), chalk = PF.fx.hexToRgb(params.chalk);
    const toned = params.chalkAmount > 0;
    const grainAmt = params.grain / 100, smudge = params.smudge / 100, lift = params.chalkAmount / 100;
    const ang = params.angle * Math.PI / 180, ca = Math.cos(ang), sa = Math.sin(ang);

    // Paper height: fine tooth (~1.3px) and stretched stroke grain.
    const tw = Math.max(8, Math.round(w / 1.3)), th = Math.max(8, Math.round(h / 1.3));
    const tooth = PF.grid.noise(tw, th, 41);
    const SW = 220, SH = 60;
    const streak = PF.grid.blur(PF.grid.noise(SW, SH, 43), SW, SH, 1);
    const blot = PF.grid.noise(18, 13, 45);
    const strokeLen = Math.max(6, 22 * s), strokeW = Math.max(1.2, 2.2 * s);

    const img = ctx.createImageData(w, h);
    const d = img.data;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        const gx = x / w * (gw - 1), gy = y / h * (gh - 1);
        const t = PF.grid.sample(tone, gw, gh, gx, gy);
        const sm = PF.grid.sample(smooth, gw, gh, gx, gy);
        const ln = PF.grid.sample(xd.line, gw, gh, gx, gy);
        const tt = PF.grid.sample(tooth, tw, th, x / w * (tw - 1), y / h * (th - 1));
        // Streak coordinates: along / across the stroke direction.
        const al = (ca * x + sa * y) / strokeLen, ac = (-sa * x + ca * y) / strokeW;
        const st = PF.grid.sample(streak, SW, SH, ((al % SW) + SW) % SW, ((ac % SH) + SH) % SH);
        const paperH = tt * 0.45 + st * 0.55;            // 0 valley .. 1 peak

        // Pressure from darkness: mids from the smudged tone, darks full.
        let dark = 1 - (t * (1 - smudge) + sm * smudge);
        // On toned paper the paper IS the mid-tone: charcoal only goes
        // into the darks, chalk only into the lights.
        if (toned) dark = Math.max(0, (dark - 0.42) / 0.58);
        // Deposit: how much charcoal stayed. Light pressure only on peaks.
        const thr = 1 - Math.pow(dark, 1.3) * 1.05;
        let dep = (paperH - thr) / (0.2 + smudge * 0.4);
        dep = dep < 0 ? 0 : dep > 1 ? 1 : dep;
        dep = dep * grainAmt + Math.pow(dark, 1.3) * (1 - grainAmt);
        // Heavy darks fill in completely (compressed charcoal).
        if (dark > 0.88) dep = Math.max(dep, (dark - 0.88) / 0.12 * 0.9);
        // Contour line, broken where the stick skipped a peak.
        dep = Math.max(dep, ln * (0.7 + 0.3 * paperH) * (paperH > 0.25 ? 1 : 0.6));
        // A faint dust of charcoal everywhere, heavier in blotches.
        const dust = PF.grid.sample(blot, 18, 13, x / w * 17, y / h * 12) * 0.08 * grainAmt;
        dep = Math.min(1, dep + dust * (paperH > 0.6 ? 1 : 0.3));

        let r = paper[0], g = paper[1], b = paper[2];
        // Paper tooth shows as a faint texture even where bare.
        const pt = (tt - 0.5) * 10 * grainAmt;
        r += pt; g += pt; b += pt;
        r += (ink[0] - r) * dep; g += (ink[1] - g) * dep; b += (ink[2] - b) * dep;
        // Highlights: chalk on toned paper (sits on the peaks too).
        if (toned && t > 0.56) {
          const c = Math.min(1, (t - 0.56) / 0.3) * lift;
          const cd = Math.max(0, Math.min(1, (paperH - (1 - c * 1.3)) / 0.25));
          r += (chalk[0] - r) * cd; g += (chalk[1] - g) * cd; b += (chalk[2] - b) * cd;
        }
        d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  PF.Effects.register({
    id: 'charcoal',
    name: 'Charcoal',
    tagline: 'A charcoal drawing on toothed paper: grainy strokes, smudged mid-tones, a drawn contour and chalk highlights.',
    accepts: ['image', 'video'],
    params: [
      { key: 'lines', label: 'Contour', type: 'range', min: 0, max: 100, step: 1, default: 55 },
      { key: 'grain', label: 'Paper tooth', type: 'range', min: 0, max: 100, step: 1, default: 75 },
      { key: 'smudge', label: 'Smudge', type: 'range', min: 0, max: 100, step: 1, default: 35 },
      { key: 'angle', label: 'Stroke angle', type: 'range', min: -80, max: 80, step: 1, default: 35 },
      { key: 'contrast', label: 'Contrast', type: 'range', min: 25, max: 90, step: 1, default: 48 },
      { key: 'ink', label: 'Charcoal', type: 'color', default: '#1a1918' },
      { key: 'paper', label: 'Paper', type: 'color', default: '#ece8df' },
      { key: 'chalk', label: 'Chalk', type: 'color', default: '#fbf8f0' },
      { key: 'chalkAmount', label: 'White chalk', type: 'range', min: 0, max: 100, step: 1, default: 0 },
    ],
    presets: {
      'vine charcoal':  { ink: '#1a1918', paper: '#ece8df', chalkAmount: 0, grain: 75, smudge: 35, contrast: 48, lines: 55 },
      'compressed':     { ink: '#0c0c0d', paper: '#eeebe4', chalkAmount: 0, grain: 60, smudge: 20, contrast: 75, lines: 70 },
      'toned paper':    { ink: '#17171b', paper: '#8f949a', chalk: '#fbf8f0', chalkAmount: 85, grain: 70, smudge: 30, contrast: 60, lines: 55 },
      'red chalk':      { ink: '#9a3a24', paper: '#efe3cc', chalkAmount: 0, grain: 80, smudge: 40, contrast: 50, lines: 45 },
      'blue paper':     { ink: '#141824', paper: '#5f7590', chalk: '#f6f3ea', chalkAmount: 90, grain: 65, smudge: 25, contrast: 60, lines: 50 },
    },
    apply,
  });
})();
