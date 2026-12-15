/**
 * effects/relief.js
 * Sculpts the picture into a lit surface: brightness becomes height, and
 * the result is shaded as stone, plaster, chrome, gold, or the picture's
 * own colors, under a light you can move (or let circle around).
 *
 * How: blur the brightness (so the relief has smooth forms, not pixel
 * noise), take its slope in x and y to get a surface normal per pixel,
 * then light it: diffuse = how directly the surface faces the light,
 * specular = a sharp highlight where it reflects the light toward you.
 * Chrome swaps the flat base color for a fake reflected environment
 * (sky above, horizon, dark ground) picked by which way the normal tilts.
 */
(function () {
  const smallCache = {}, bigCache = {}, srcCache = {};
  let H = null, hLen = 0;

  const MATERIALS = {
    stone:   { base: [148, 144, 136], spec: 0.15, shine: 12, grain: 26 },
    plaster: { base: [238, 233, 222], spec: 0.08, shine: 8, grain: 6 },
    chrome:  { base: null, spec: 0.9, shine: 60, grain: 0 },
    gold:    { base: [212, 160, 58], spec: 0.75, shine: 40, grain: 0, metal: true },
    'own colors': { base: 'src', spec: 0.2, shine: 18, grain: 0 },
  };

  function apply(ctx, source, w, h, params, timeMs) {
    const blurred = PF.fx.softRead(smallCache, bigCache, source, w, h, Math.max(1, params.smoothness));
    const bd = blurred.data;
    const n = w * h;
    if (hLen !== n) { H = new Float32Array(n); hLen = n; }
    const sign = params.carve ? -1 : 1;
    for (let i = 0, p = 0; i < n; i++, p += 4) H[i] = sign * PF.fx.lum(bd, p) / 255;

    const mat = MATERIALS[params.material];
    const src = mat.base === 'src' ? PF.fx.readSource(srcCache, source, w, h).data : null;
    const depth = (params.depth / 100) * 12;
    const ang = ((params.lightAngle + (params.orbit ? (timeMs / 1000) * 40 : 0)) * Math.PI) / 180;
    const elev = (params.lightHeight * Math.PI) / 180;
    const lx = Math.cos(ang) * Math.cos(elev), ly = -Math.sin(ang) * Math.cos(elev), lz = Math.sin(elev);
    // Half-vector between the light and a viewer looking straight down.
    let hx = lx, hy = ly, hz = lz + 1;
    const hn = Math.hypot(hx, hy, hz); hx /= hn; hy /= hn; hz /= hn;

    const out = ctx.createImageData(w, h);
    const d = out.data;
    for (let y = 0; y < h; y++) {
      const ym = y > 0 ? y - 1 : y, yp = y < h - 1 ? y + 1 : y;
      for (let x = 0; x < w; x++) {
        const xm = x > 0 ? x - 1 : x, xp = x < w - 1 ? x + 1 : x;
        const dx = (H[y * w + xp] - H[y * w + xm]) * depth;
        const dy = (H[yp * w + x] - H[ym * w + x]) * depth;
        let nx = -dx, ny = -dy, nz = 1;
        const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;

        const diff = Math.max(0, nx * lx + ny * ly + nz * lz);
        const spec = Math.pow(Math.max(0, nx * hx + ny * hy + nz * hz), mat.shine) * mat.spec;
        const o = (y * w + x) * 4;
        let r, g, b;
        if (mat.base === null) {
          // Chrome: reflect a simple studio environment.
          const t = ny * 0.5 + 0.5;
          const sky = t < 0.5 ? 1 - t * 1.6 : 0.2 + (1 - t) * 0.3;
          const v = 40 + sky * 200 + (nx * 30);
          r = v * 0.92; g = v * 0.97; b = v * 1.05;
          r += spec * 255; g += spec * 255; b += spec * 255;
        } else {
          let base = mat.base;
          if (src) base = [src[o], src[o + 1], src[o + 2]];
          const amb = 0.32, k = amb + diff * 0.85;
          const gr = mat.grain ? (PF.fx.hash(x, y, 3) - 0.5) * mat.grain : 0;
          const sc = mat.metal ? base : [255, 255, 255];
          r = base[0] * k + gr + spec * sc[0];
          g = base[1] * k + gr + spec * sc[1];
          b = base[2] * k + gr + spec * sc[2];
        }
        d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0);
  }

  PF.Effects.register({
    id: 'relief',
    name: 'Relief',
    tagline: 'Sculpt your picture into stone, plaster, chrome or gold.',
    accepts: ['image', 'video'],
    animated: (p) => p.orbit,
    params: [
      { key: 'material', label: 'Material', type: 'select', options: Object.keys(MATERIALS), default: 'stone' },
      { key: 'depth', label: 'Depth', type: 'range', min: 0, max: 100, step: 1, default: 45 },
      { key: 'smoothness', label: 'Smoothness', type: 'range', min: 1, max: 12, step: 1, default: 2 },
      { key: 'lightAngle', label: 'Light direction', type: 'range', min: 0, max: 360, step: 1, default: 135 },
      { key: 'lightHeight', label: 'Light height', type: 'range', min: 5, max: 85, step: 1, default: 40 },
      { key: 'carve', label: 'Carve in instead of raise', type: 'toggle', default: false },
      { key: 'orbit', label: 'Circle the light', type: 'toggle', default: false },
    ],
    presets: {
      'stone tablet': { material: 'stone', depth: 45, smoothness: 2, lightAngle: 135, lightHeight: 40, carve: true },
      plaster:        { material: 'plaster', depth: 35, smoothness: 3, lightAngle: 120, lightHeight: 35, carve: false },
      chrome:         { material: 'chrome', depth: 70, smoothness: 4, lightAngle: 135, lightHeight: 50, carve: false },
      'gold coin':    { material: 'gold', depth: 55, smoothness: 3, lightAngle: 150, lightHeight: 35, carve: false },
    },
    apply,
  });
})();
