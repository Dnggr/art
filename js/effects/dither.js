/**
 * effects/dither.js
 * Reduces the image to a handful of brightness levels per channel, using
 * one of two classic 1970s/80s dithering algorithms to fake extra tones
 * out of a limited palette -- the "retro pixel art" / "old scanner" look.
 *
 *   - Bayer (ordered dithering): every pixel is compared against a fixed
 *     4x4 threshold tile. No pixel depends on any other, so it's trivially
 *     fast and safe for live video.
 *   - Floyd-Steinberg (error diffusion): each pixel's rounding error gets
 *     pushed into its unprocessed neighbors, which looks noisier/organic
 *     but is INHERENTLY sequential (each pixel depends on the ones before
 *     it), so it's the slower, more "quality" option -- fine for a still
 *     image, may visibly lag on video, which is why Bayer is the default.
 */
(function () {
  const workCache = {};

  // Classic 4x4 Bayer threshold matrix (values 0-15), normalized to (0,1)
  // on use. It's specifically designed so exactly half its cells are above
  // 0.5 and half below -- that's what makes a flat 50%-gray input dither
  // into a clean 50/50 checkerboard instead of a lopsided pattern.
  const BAYER4 = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
  const bayerThreshold = (x, y) => (BAYER4[y % 4][x % 4] + 0.5) / 16;

  /** Ordered dithering over a single float channel buffer, in place. */
  function ditherBayerChannel(buf, w, h, levels) {
    const step = 255 / (levels - 1);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const c = (buf[i] / 255) * (levels - 1); // continuous position between quant levels
        const floorC = Math.floor(c);
        const frac = c - floorC;
        let idx = floorC + (frac > bayerThreshold(x, y) ? 1 : 0);
        idx = Math.max(0, Math.min(levels - 1, idx));
        buf[i] = idx * step;
      }
    }
  }

  /** Floyd-Steinberg error diffusion over a single float channel buffer, in place. */
  function ditherFloydChannel(buf, w, h, levels) {
    const step = 255 / (levels - 1);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const old = buf[i];
        let idx = Math.round(old / step);
        idx = Math.max(0, Math.min(levels - 1, idx));
        const newV = idx * step;
        const err = old - newV;
        buf[i] = newV;
        // Push the rounding error into not-yet-processed neighbors, weighted
        // per the standard Floyd-Steinberg kernel (7/3/5/1 out of 16).
        if (x + 1 < w) buf[i + 1] += (err * 7) / 16;
        if (y + 1 < h) {
          if (x - 1 >= 0) buf[i - 1 + w] += (err * 3) / 16;
          buf[i + w] += (err * 5) / 16;
          if (x + 1 < w) buf[i + 1 + w] += (err * 1) / 16;
        }
      }
    }
  }

  function apply(ctx, source, w, h, params) {
    const scale = Math.max(1, Math.round(params.scale));
    const pw = Math.max(1, Math.round(w / scale));
    const ph = Math.max(1, Math.round(h / scale));

    // At scale > 1, work at a reduced resolution (native-scaler averaged,
    // same trick as pixelation) for a chunkier "pixel art" result, then
    // nearest-neighbor upscale at the end to keep hard edges.
    const work = PF.canvas.scratchCanvas(workCache, pw, ph);
    const wctx = work.getContext('2d', { willReadFrequently: true });
    wctx.imageSmoothingEnabled = true;
    wctx.clearRect(0, 0, pw, ph);
    wctx.drawImage(source, 0, 0, pw, ph);
    const imgData = wctx.getImageData(0, 0, pw, ph);
    const d = imgData.data;
    const n = pw * ph;
    const ditherFn = params.mode === 'floyd' ? ditherFloydChannel : ditherBayerChannel;

    if (params.grayscale) {
      const buf = new Float32Array(n);
      for (let p = 0; p < n; p++) {
        const i = p * 4;
        buf[p] = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
      }
      ditherFn(buf, pw, ph, params.levels);
      for (let p = 0; p < n; p++) {
        const i = p * 4;
        d[i] = d[i + 1] = d[i + 2] = buf[p];
      }
    } else {
      const rBuf = new Float32Array(n), gBuf = new Float32Array(n), bBuf = new Float32Array(n);
      for (let p = 0; p < n; p++) {
        const i = p * 4;
        rBuf[p] = d[i]; gBuf[p] = d[i + 1]; bBuf[p] = d[i + 2];
      }
      ditherFn(rBuf, pw, ph, params.levels);
      ditherFn(gBuf, pw, ph, params.levels);
      ditherFn(bBuf, pw, ph, params.levels);
      for (let p = 0; p < n; p++) {
        const i = p * 4;
        d[i] = rBuf[p]; d[i + 1] = gBuf[p]; d[i + 2] = bBuf[p];
      }
    }

    wctx.putImageData(imgData, 0, 0);

    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(work, 0, 0, w, h);
    ctx.imageSmoothingEnabled = true;
  }

  PF.Effects.register({
    id: 'dither',
    name: 'Dither',
    tagline: 'Ordered or error-diffusion dithering for retro pixel-art noise.',
    accepts: ['image', 'video'],
    params: [
      { key: 'mode', label: 'Algorithm', type: 'select', options: ['bayer', 'floyd'], default: 'bayer' },
      { key: 'levels', label: 'Levels', type: 'range', min: 2, max: 8, step: 1, default: 2 },
      { key: 'scale', label: 'Pixel scale', type: 'range', min: 1, max: 6, step: 1, default: 2 },
      { key: 'grayscale', label: 'Grayscale', type: 'toggle', default: true },
    ],
    presets: {
      scan:   { mode: 'bayer', levels: 2, scale: 2, grayscale: true },
      poster: { mode: 'floyd', levels: 4, scale: 1, grayscale: false },
      chunky: { mode: 'bayer', levels: 3, scale: 4, grayscale: true },
    },
    apply,
  });
})();
