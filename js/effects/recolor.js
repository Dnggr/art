/**
 * effects/recolor.js
 * Duotone: every pixel's brightness is remapped through a two-color
 * gradient (a "shadow" color and a "highlight" color) instead of showing
 * its original hue -- the classic gig-poster/protest-poster look.
 *
 * PROBLEM: naively rotating hue by looping over every pixel and doing
 * color-space math per pixel would work, but it's wasteful -- there are
 * only 256 possible luminance values, so there are only 256 possible
 * output colors no matter how big the image is.
 * SOLUTION: precompute a 256-entry lookup table (LUT) mapping luminance ->
 * output RGB ONCE per parameter change, then the per-pixel pass is just
 * three array reads -- no color math per pixel at all.
 */
(function () {
  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  function rgbToHsl({ r, g, b }) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (max + min) / 2;
    const d = max - min;
    if (d !== 0) {
      s = d / (1 - Math.abs(2 * l - 1));
      switch (max) {
        case r: h = ((g - b) / d) % 6; break;
        case g: h = (b - r) / d + 2; break;
        default: h = (r - g) / d + 4;
      }
      h *= 60;
      if (h < 0) h += 360;
    }
    return { h, s, l };
  }

  function hslToRgb(h, s, l) {
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 60) [r, g, b] = [c, x, 0];
    else if (h < 120) [r, g, b] = [x, c, 0];
    else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c];
    else if (h < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) };
  }

  /** Rotates a hex color's hue by `deg` degrees, keeping its saturation/lightness. */
  function rotateHue(hex, deg) {
    const hsl = rgbToHsl(hexToRgb(hex));
    let h = (hsl.h + deg) % 360;
    if (h < 0) h += 360;
    return hslToRgb(h, hsl.s, hsl.l);
  }

  // Cache the LUT and only rebuild it when the inputs that affect it
  // actually change -- rebuilding 256 entries is cheap, but there's no
  // reason to redo it 30 times a second for a still frame's worth of params.
  let lutCache = { key: null, lut: null };

  function buildLUT(shadowHex, highlightHex, balance, hueDeg) {
    const key = shadowHex + '|' + highlightHex + '|' + balance + '|' + hueDeg;
    if (lutCache.key === key) return lutCache.lut;

    const s = rotateHue(shadowHex, hueDeg);
    const hl = rotateHue(highlightHex, hueDeg);
    // balance=50 -> gamma=1 (linear ramp). Below 50 pushes midtones toward
    // the shadow color; above 50 pushes them toward the highlight color.
    const gamma = Math.pow(2, (balance - 50) / 50);

    const lut = new Uint8ClampedArray(256 * 3);
    for (let v = 0; v < 256; v++) {
      const t = Math.pow(v / 255, gamma);
      lut[v * 3] = s.r + (hl.r - s.r) * t;
      lut[v * 3 + 1] = s.g + (hl.g - s.g) * t;
      lut[v * 3 + 2] = s.b + (hl.b - s.b) * t;
    }
    lutCache = { key, lut };
    return lut;
  }

  const drawCache = {};

  function apply(ctx, source, w, h, params, timeMs) {
    // Slow hue cycle for video: ~36 deg/sec is a lazy, easy-to-follow drift
    // rather than a strobing rainbow.
    const animHue = params.animate ? ((timeMs / 1000) * 36) % 360 : 0;
    const lut = buildLUT(params.shadow, params.highlight, params.balance, params.hue + animHue);

    const draw = PF.canvas.scratchCanvas(drawCache, w, h);
    const dctx = draw.getContext('2d', { willReadFrequently: true });
    dctx.clearRect(0, 0, w, h);
    dctx.drawImage(source, 0, 0, w, h);
    const imgData = dctx.getImageData(0, 0, w, h);
    const d = imgData.data;

    for (let i = 0; i < d.length; i += 4) {
      const lum = Math.round(d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114);
      d[i] = lut[lum * 3];
      d[i + 1] = lut[lum * 3 + 1];
      d[i + 2] = lut[lum * 3 + 2];
      // alpha (d[i+3]) left untouched
    }

    ctx.clearRect(0, 0, w, h);
    ctx.putImageData(imgData, 0, 0);
  }

  PF.Effects.register({
    id: 'recolor',
    name: 'ReColor',
    tagline: 'Duotone gradient-map recoloring, with optional slow hue drift.',
    accepts: ['image', 'video'],
    // Tells the engine to keep redrawing still images while this is on.
    animated: (p) => p.animate,
    params: [
      { key: 'shadow', label: 'Shadow', type: 'color', default: '#1a1035' },
      { key: 'highlight', label: 'Highlight', type: 'color', default: '#f2a93c' },
      { key: 'balance', label: 'Balance', type: 'range', min: 0, max: 100, step: 1, default: 50 },
      { key: 'hue', label: 'Hue shift', type: 'range', min: -180, max: 180, step: 1, default: 0 },
      { key: 'animate', label: 'Animate hue', type: 'toggle', default: false },
    ],
    presets: {
      poster:  { shadow: '#1a1035', highlight: '#f2a93c', balance: 50, hue: 0, animate: false },
      cyan:    { shadow: '#0b0c19', highlight: '#4fd8c4', balance: 45, hue: 0, animate: false },
      thermal: { shadow: '#1a0033', highlight: '#ffe14d', balance: 55, hue: 0, animate: false },
      drift:   { shadow: '#1a1035', highlight: '#f2a93c', balance: 50, hue: 0, animate: true },
    },
    apply,
  });
})();
