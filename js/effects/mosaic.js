/**
 * effects/mosaic.js
 * A Roman mosaic floor. The picture is laid in small hand-cut tesserae:
 * irregular 4-6 sided stones, each turned to follow the local contour
 * (andamento, the way mosaicists lay rows along shapes), colored from a
 * limited box of stone, set in grout, with a little per-stone shading
 * and chipped corners. A guilloche (braided wave) border band frames it.
 *
 * Byzantine gold smalti, clean subway tile and a pebble beach floor are
 * presets.
 */
(function () {
  const cache = {};
  const palCache = {};

  const PALETTES = {
    stone:     ['#efe6d2', '#d9c7a3', '#b8946a', '#8c5b3c', '#5e3a28', '#2c2420', '#a7412f', '#6c6f5a', '#c9b48a', '#3d4a52'],
    byzantine: ['#e8c25a', '#c9962e', '#f3e6c2', '#1f3b7a', '#2e5aa8', '#0f1e45', '#8e1f2a', '#3c6e4b', '#f8f4ea', '#14120f'],
    subway:    ['#f7f7f4', '#d6d6d2', '#9a9a96', '#4c4c4a', '#151517'],
    pebble:    ['#d8d2c4', '#b3a998', '#8a8173', '#5f584e', '#3a3631', '#a39276', '#c9c0ad', '#6f6a62'],
    'source colors': null,
  };

  function apply(ctx, source, w, h, params) {
    const s = PF.fx.frameScale(w, h);
    const size = Math.max(3, params.tile * s);
    const band = params.border && Math.min(w, h) > 120 ? Math.round(size * 5) : 0;
    ctx.fillStyle = params.grout;
    ctx.fillRect(0, 0, w, h);

    const subwayMode = params.palette === 'subway';
    // Subway tiles are 2:1 bricks.
    const gw = Math.max(2, Math.round(w / (size * (subwayMode ? 2 : 1)))), gh = Math.max(2, Math.round(h / size));
    const cw = w / gw, ch = h / gh;
    const data = PF.grid.pixels(cache, source, gw, gh);
    const L = PF.grid.luminance(data, gw, gh);
    const gr = PF.grid.sobel(PF.grid.blur(L, gw, gh, 1), gw, gh);

    let pal = PALETTES[params.palette];
    pal = pal ? pal.map(PF.fx.hexToRgb) : PF.grid.stablePalette(palCache, data, 10);
    const styles = pal.map((c) => [PF.grid.rgb(c, 1.12), PF.grid.rgb(c, 1), PF.grid.rgb(c, 0.86)]);

    const pebble = params.palette === 'pebble';
    const subway = subwayMode;
    const gap = params.gap / 100;
    const jit = params.jitter / 100;
    const r0 = Math.min(cw, ch) * 0.5 * (1 - gap);

    const borderColor = (x, y) => {
      // Two-strand braid: position along the band vs. across it.
      const inset = Math.min(x, y, w - x, h - y);
      if (inset > band) return -1;
      const along = (y < band || y > h - band) ? x : y;
      const across = inset / band; // 0 outside edge .. 1 inner edge
      if (across < 0.18 || across > 0.82) return 0; // dark framing rows
      const wave = 0.5 + 0.32 * Math.sin(along / band * Math.PI * 1.2);
      const wave2 = 0.5 - 0.32 * Math.sin(along / band * Math.PI * 1.2);
      if (Math.abs(across - wave) < 0.13) return 1;
      if (Math.abs(across - wave2) < 0.13) return 2;
      return 3;
    };
    const darkest = pal.reduce((bi, c, i, a) => (c[0] + c[1] + c[2] < a[bi][0] + a[bi][1] + a[bi][2] ? i : bi), 0);
    const lightest = pal.reduce((bi, c, i, a) => (c[0] + c[1] + c[2] > a[bi][0] + a[bi][1] + a[bi][2] ? i : bi), 0);
    const accentA = pebble || subway ? darkest : Math.min(pal.length - 1, 6);
    const accentB = pebble || subway ? Math.min(pal.length - 1, 2) : Math.min(pal.length - 1, 3);

    for (let gy = 0; gy < gh; gy++) {
      // Odd subway rows are offset half a brick, so they need one extra.
      for (let gx = subway && gy % 2 ? -1 : 0; gx < gw; gx++) {
        const i = gy * gw + Math.max(0, gx);
        const h1 = PF.fx.hash(gx, gy, 1), h2 = PF.fx.hash(gx, gy, 2), h3 = PF.fx.hash(gx, gy, 3);
        let cx = (gx + 0.5) * cw, cy = (gy + 0.5) * ch;
        if (subway) { if (gy % 2) cx += cw * 0.5; } else { const spread = pebble ? 0.6 : 0.3; cx += (h1 - 0.5) * cw * spread * jit; cy += (h2 - 0.5) * ch * spread * jit; }

        let k;
        const b = band ? borderColor(cx, cy) : -1;
        if (b === 0) k = darkest;
        else if (b === 1) k = accentA;
        else if (b === 2) k = accentB;
        else if (b === 3) k = lightest;
        else k = PF.grid.nearest(pal, data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);

        const shade = 0.9 + h3 * 0.2;
        const col = pal[k];
        ctx.fillStyle = shade === 1 ? styles[k][1] : PF.grid.rgb(col, shade);

        ctx.beginPath();
        if (pebble) {
          const rx = r0 * (1.0 + h1 * 0.4), ry = r0 * (0.8 + h2 * 0.35);
          ctx.ellipse(cx, cy, rx, ry, h3 * Math.PI, 0, Math.PI * 2);
          ctx.fill();
          // Rounded stone: soft highlight on top-left.
          ctx.fillStyle = 'rgba(255,255,255,0.18)';
          ctx.beginPath(); ctx.ellipse(cx - rx * 0.25, cy - ry * 0.3, rx * 0.5, ry * 0.35, h3 * Math.PI, 0, Math.PI * 2); ctx.fill();
          continue;
        }
        if (subway) {
          const hw = cw * 0.5 * (1 - gap * 0.6), hh = ch * 0.5 * (1 - gap * 0.6);
          ctx.rect(cx - hw, cy - hh, hw * 2, hh * 2);
          ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,0.25)';
          ctx.fillRect(cx - hw, cy - hh, hw * 2, Math.max(1, hh * 0.18));
          continue;
        }
        // Andamento: turn each stone along the contour (gradient + 90 deg).
        const rot = b >= 0 ? 0 : Math.atan2(gr.gy[i], gr.gx[i]) * (gr.mag[i] > 0.15 ? 1 : 0) + (h1 - 0.5) * 0.5 * jit;
        const sides = 4 + Math.floor(h2 * 2.2 * jit);
        for (let v = 0; v < sides; v++) {
          const a = rot + Math.PI / 4 + v / sides * Math.PI * 2 + (PF.fx.hash(gx * 7 + v, gy, 4) - 0.5) * 0.5 * jit;
          const rr = r0 * 1.3 * (0.82 + PF.fx.hash(gx, gy * 7 + v, 5) * 0.3 * jit + (1 - jit) * 0.1);
          const px = cx + Math.cos(a) * rr, py = cy + Math.sin(a) * rr;
          if (v === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
      }
    }

    // Shared light: a soft sheen across the floor and dark grout pooling.
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, 'rgba(255,255,255,0.08)');
    g.addColorStop(1, 'rgba(0,0,0,0.12)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  PF.Effects.register({
    id: 'mosaic',
    name: 'Mosaic Floor',
    tagline: 'Hand-cut stone tesserae laid along the shapes, set in grout, with a braided border.',
    accepts: ['image', 'video'],
    params: [
      { key: 'palette', label: 'Stones', type: 'select', options: Object.keys(PALETTES), default: 'stone' },
      { key: 'tile', label: 'Tile size', type: 'range', min: 4, max: 30, step: 1, default: 11 },
      { key: 'gap', label: 'Grout gap', type: 'range', min: 0, max: 40, step: 1, default: 14 },
      { key: 'jitter', label: 'Hand-cut', type: 'range', min: 0, max: 100, step: 1, default: 70 },
      { key: 'grout', label: 'Grout', type: 'color', default: '#8d8678' },
      { key: 'border', label: 'Braided border', type: 'toggle', default: true },
    ],
    presets: {
      'roman floor':    { palette: 'stone', tile: 11, gap: 14, jitter: 70, grout: '#8d8678', border: true },
      'byzantine gold': { palette: 'byzantine', tile: 9, gap: 12, jitter: 55, grout: '#3a3226', border: true },
      'subway tile':    { palette: 'subway', tile: 14, gap: 10, jitter: 0, grout: '#2a2a2c', border: false },
      'pebble beach':   { palette: 'pebble', tile: 14, gap: 4, jitter: 90, grout: '#6e6656', border: false },
    },
    apply,
  });
})();
