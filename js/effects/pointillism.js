/**
 * effects/pointillism.js
 * Neo-impressionist divisionism: the picture painted entirely in small
 * dabs of pure, unmixed pigment, so the colors mix in the eye instead of
 * on the palette. A dull green field becomes emerald, yellow-green and a
 * few ultramarine dots; a shadow becomes violet and blue, never black.
 *
 * How each dab picks its color: the local color of the (softened)
 * picture is compared with every pigment on the palette; the dab takes
 * one of the three nearest, chosen by a hash of its position weighted by
 * closeness, so neighbouring dabs alternate and average back to the
 * local color at a distance. A few dabs (Division) are swapped for the
 * complementary pigment, the "contrast" accents those painters used to
 * make colors vibrate. Lights get white dabs, never a pale mixed tint.
 *
 * Two layers: a sparser layer of larger, softer dabs laid first (the
 * ground), then the dense top layer. Positions and choices are hashed
 * from the grid index, so the dots hold still on video and only change
 * color when the picture under them changes. Dabs are batched into one
 * Path2D per pigment, so tens of thousands draw in a few fills.
 *
 * Optional painted border: a band of dots in the complement of the
 * nearby picture color, as on several divisionist canvases.
 */
(function () {
  const cache = {}, palCache = {};

  const PALETTES = {
    // A divisionist box: spectral pigments plus white, no black.
    'divisionist': ['#f7f3e6', '#f2d23c', '#f29a2e', '#e2512b', '#c22f3b', '#8f3f8f', '#4b3a8c', '#2c4fa3', '#3f86c6', '#2f8c5a', '#8dbb3c', '#c9a66b', '#5a4b3a'],
    // Brighter, more mosaic-like later style.
    'harbour light': ['#fffaf0', '#ffe14a', '#ffb02e', '#ff6a3d', '#ff3d6e', '#b44fd1', '#5b4bd6', '#2a7bff', '#2fc4e8', '#22b07a', '#a8e04a', '#f2c9a0'],
    // Soft late-summer pastels.
    'pastel': ['#fbf7ef', '#f6e3a1', '#f4c09a', '#ef9f9f', '#d9a6d6', '#a9a6e6', '#9cc6ea', '#a6dcc4', '#c9e3a0', '#e8d4b8', '#8a8fb5', '#5d5a8f', '#4f7a78', '#7a536f', '#c2704f'],
    // Pigments picked from your own picture (median cut), still unmixed.
    'source colors': null,
  };

  /*
   * A rotated oval as four Bezier arcs. Path2D.ellipse() is ~100x slower
   * than arc() in Chromium (15k ellipses ~900 ms vs 9 ms), and a frame
   * here has tens of thousands of dabs.
   */
  const KAPPA = 0.5523;
  function oval(p, x, y, rx, ry, a) {
    const c = Math.cos(a), s = Math.sin(a);
    const ux = c * rx, uy = s * rx, vx = -s * ry, vy = c * ry;    // half axes
    const kx = KAPPA;
    p.moveTo(x + ux, y + uy);
    p.bezierCurveTo(x + ux + vx * kx, y + uy + vy * kx, x + vx + ux * kx, y + vy + uy * kx, x + vx, y + vy);
    p.bezierCurveTo(x + vx - ux * kx, y + vy - uy * kx, x - ux + vx * kx, y - uy + vy * kx, x - ux, y - uy);
    p.bezierCurveTo(x - ux - vx * kx, y - uy - vy * kx, x - vx - ux * kx, y - vy - uy * kx, x - vx, y - vy);
    p.bezierCurveTo(x - vx + ux * kx, y - vy + uy * kx, x + ux - vx * kx, y + uy - vy * kx, x + ux, y + uy);
  }

  function complement(c) {
    const m = Math.max(c[0], c[1], c[2]) + Math.min(c[0], c[1], c[2]);
    return [m - c[0], m - c[1], m - c[2]];
  }

  function apply(ctx, source, w, h, params) {
    const s = PF.fx.frameScale(w, h);
    const sp = Math.max(2, params.dot * s);          // dab spacing (top layer)
    const border = params.border && Math.min(w, h) > 160 ? Math.round(sp * 3.2) : 0;

    // Softened local color: dabs shouldn't chase pixel noise.
    const gw = Math.max(8, Math.round(w / (sp * 0.9))), gh = Math.max(8, Math.round(h / (sp * 0.9)));
    const data = PF.grid.coverPixels(cache, source, gw, gh);
    const R = new Float32Array(gw * gh), G = new Float32Array(gw * gh), B = new Float32Array(gw * gh);
    for (let i = 0; i < R.length; i++) { R[i] = data[i * 4]; G[i] = data[i * 4 + 1]; B[i] = data[i * 4 + 2]; }
    const Rb = PF.grid.blur(R, gw, gh, 1), Gb = PF.grid.blur(G, gw, gh, 1), Bb = PF.grid.blur(B, gw, gh, 1);

    let pal = PALETTES[params.palette];
    if (pal) pal = pal.map(PF.fx.hexToRgb);
    else {
      // Own colors, pushed to full saturation so they still read as pigment.
      pal = PF.grid.stablePalette(palCache, data, 10).map((c) => {
        const mx = Math.max(c[0], c[1], c[2]) || 1, mn = Math.min(c[0], c[1], c[2]);
        const m = (mx + mn) / 2;
        return c.map((v) => Math.max(0, Math.min(255, m + (v - m) * 1.6)));
      });
      pal.push([248, 244, 232]);
    }
    const paths = pal.map(() => new Path2D());
    const comp = pal.map((c) => {
      const cc = complement(c);
      return PF.grid.nearest(pal, cc[0], cc[1], cc[2]);
    });
    const vib = params.vibrance / 100;
    const div = params.division / 100;

    // Divisionist reading of a color: boost its saturation first, the way
    // these painters pushed every hue toward the spectrum.
    const pick = (r, g, b, hsh) => {
      const m = (r + g + b) / 3;
      r = m + (r - m) * (1 + vib); g = m + (g - m) * (1 + vib); b = m + (b - m) * (1 + vib);
      let i1 = -1, i2 = -1, i3 = -1, d1 = Infinity, d2 = Infinity, d3 = Infinity;
      for (let k = 0; k < pal.length; k++) {
        const p = pal[k];
        // Weighted RGB distance (rough perceptual weighting).
        const dr = r - p[0], dg = g - p[1], db = b - p[2];
        const dd = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11 + Math.abs((dr - dg)) * 0.5;
        if (dd < d1) { d3 = d2; i3 = i2; d2 = d1; i2 = i1; d1 = dd; i1 = k; }
        else if (dd < d2) { d3 = d2; i3 = i2; d2 = dd; i2 = k; }
        else if (dd < d3) { d3 = dd; i3 = k; }
      }
      // Weights ~ 1/d, sharpened as Division drops.
      const pw = 1 + (1 - div) * 2;
      const w1 = 1 / Math.pow(d1 + 40, pw), w2 = 1 / Math.pow(d2 + 40, pw), w3 = i3 < 0 ? 0 : 1 / Math.pow(d3 + 40, pw);
      let t = hsh * (w1 + w2 + w3);
      return t < w1 ? i1 : t < w1 + w2 ? i2 : i3;
    };

    // Primed canvas.
    ctx.fillStyle = params.ground;
    ctx.fillRect(0, 0, w, h);

    const layers = [
      { sp: sp * 1.6, r: sp * 0.95, seed: 11, alpha: 0.9 },  // ground layer: larger, sparser
      { sp: sp, r: sp * 0.56, seed: 23, alpha: 1 },          // top layer
    ];
    const tex = params.texture / 100;
    layers.forEach((L, li) => {
      paths.forEach((_, k) => { paths[k] = new Path2D(); });
      const cols = Math.ceil(w / L.sp) + 1, rows = Math.ceil(h / L.sp) + 1;
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const h1 = PF.fx.hash(i, j, L.seed), h2 = PF.fx.hash(i, j, L.seed + 1), h3 = PF.fx.hash(i, j, L.seed + 2);
          // Hex-ish offset rows plus jitter, so no grid shows.
          const x = (i + (j & 1) * 0.5 + (h1 - 0.5) * 0.8) * L.sp;
          const y = (j + (h2 - 0.5) * 0.8) * L.sp;
          if (x < -L.sp || y < -L.sp || x > w + L.sp || y > h + L.sp) continue;
          const gx = Math.min(gw - 1, Math.max(0, x / w * gw - 0.5)), gy = Math.min(gh - 1, Math.max(0, y / h * gh - 0.5));
          let r = PF.grid.sample(Rb, gw, gh, gx, gy), g = PF.grid.sample(Gb, gw, gh, gx, gy), b = PF.grid.sample(Bb, gw, gh, gx, gy);
          let k;
          const inBorder = border && (x < border || y < border || x > w - border || y > h - border);
          if (inBorder) {
            // Border: complement of the nearest picture color.
            const cx = Math.min(w - border - 1, Math.max(border, x)), cy = Math.min(h - border - 1, Math.max(border, y));
            const ggx = cx / w * (gw - 1), ggy = cy / h * (gh - 1);
            const c0 = [PF.grid.sample(Rb, gw, gh, ggx, ggy), PF.grid.sample(Gb, gw, gh, ggx, ggy), PF.grid.sample(Bb, gw, gh, ggx, ggy)];
            const cc = complement(c0);
            k = pick(cc[0], cc[1], cc[2], h3);
          } else {
            k = pick(r, g, b, h3);
            // Contrast accents: a few dabs in the complementary pigment.
            if (li === 1 && PF.fx.hash(i, j, 77) < div * 0.09) k = comp[k];
          }
          // Dab: a slightly oval touch of the brush, size varying a little.
          const rr = L.r * (0.75 + h1 * 0.5 * tex + (1 - tex) * 0.25);
          const a = (h2 - 0.5) * 1.2 + 0.6;
          const ex = rr * (1 + 0.35 * tex), ey = rr * (1 - 0.15 * tex);
          oval(paths[k], x, y, ex, ey, a);
        }
      }
      ctx.globalAlpha = L.alpha;
      paths.forEach((p, k) => { ctx.fillStyle = PF.grid.rgb(pal[k]); ctx.fill(p); });
      ctx.globalAlpha = 1;
    });

    // Paint body: a faint top-left light on each dab's raised side, from
    // one shared texture (cheap), only where Texture is up.
    if (tex > 0.05) {
      ctx.save();
      ctx.globalCompositeOperation = 'soft-light';
      ctx.globalAlpha = tex * 0.35;
      const n = PF.grid.noise(Math.ceil(w / sp), Math.ceil(h / sp), 31);
      ctx.fillStyle = '#fff';
      const hi = new Path2D();
      const nw = Math.ceil(w / sp), nh = Math.ceil(h / sp);
      for (let j = 0; j < nh; j++) for (let i = 0; i < nw; i++) {
        if (n[j * nw + i] > 0.6) { const x = (i + 0.3) * sp, y = (j + 0.3) * sp; hi.moveTo(x + sp * 0.18, y); hi.arc(x, y, sp * 0.18, 0, Math.PI * 2); }
      }
      ctx.fill(hi);
      ctx.restore();
    }

    if (border) {
      // A thin painted line between the border band and the picture.
      ctx.save();
      ctx.strokeStyle = 'rgba(40, 36, 60, 0.55)';
      ctx.lineWidth = Math.max(1, 1.3 * s);
      ctx.strokeRect(border, border, w - border * 2, h - border * 2);
      ctx.restore();
    }
  }

  PF.Effects.register({
    id: 'pointillism',
    name: 'Pointillism',
    tagline: 'Painted in dabs of pure, unmixed color that blend in your eye, like a Neo-Impressionist canvas.',
    accepts: ['image', 'video'],
    params: [
      { key: 'palette', label: 'Pigments', type: 'select', options: Object.keys(PALETTES), default: 'divisionist' },
      { key: 'dot', label: 'Dab size', type: 'range', min: 3, max: 16, step: 0.5, default: 6 },
      { key: 'division', label: 'Division', type: 'range', min: 0, max: 100, step: 1, default: 65 },
      { key: 'vibrance', label: 'Vibrance', type: 'range', min: 0, max: 100, step: 1, default: 45 },
      { key: 'texture', label: 'Brush texture', type: 'range', min: 0, max: 100, step: 1, default: 55 },
      { key: 'ground', label: 'Canvas ground', type: 'color', default: '#efe8d8' },
      { key: 'border', label: 'Painted border', type: 'toggle', default: false },
    ],
    presets: {
      'divisionist':  { palette: 'divisionist', dot: 6, division: 65, vibrance: 45, ground: '#efe8d8', border: false },
      'harbour light': { palette: 'harbour light', dot: 8, division: 55, vibrance: 60, ground: '#f6f0e2', border: false },
      'painted border': { palette: 'divisionist', dot: 5.5, division: 70, vibrance: 45, ground: '#ece4d2', border: true },
      'pastel':        { palette: 'pastel', dot: 6, division: 60, vibrance: 25, ground: '#f7f2e8', border: false },
      'own colors':    { palette: 'source colors', dot: 6, division: 55, vibrance: 30, ground: '#efe8d8', border: false },
    },
    apply,
  });
})();
