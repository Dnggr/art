/**
 * canvas-utils.js
 * Canvas helpers shared by the photo editor, video editor, and glitch FX tool.
 */
window.PF = window.PF || {};

PF.canvas = {
  /**
   * Loads a File (from an <input> or drop event) into an <img> element and
   * resolves with it once decoded.
   *
   * PROBLEM: canvases become "tainted" (drawImage still works, but
   * .toDataURL()/.toBlob() throw a SecurityError) when the source image was
   * loaded cross-origin without CORS headers. That would make export
   * completely broken.
   * SOLUTION: we only ever load images from a local object URL
   * (URL.createObjectURL(file)), never a remote <img src="https://...">, so
   * every canvas in this app stays same-origin and exportable.
   *
   * PROBLEM: object URLs are not automatically freed and leak memory if a
   * user loads many images in one session.
   * SOLUTION: revoke the URL as soon as the image has decoded -- the <img>
   * keeps the decoded bitmap after that, it doesn't need the URL anymore.
   *
   * @param {File} file
   * @returns {Promise<HTMLImageElement>}
   */
  loadImageFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = (err) => {
        URL.revokeObjectURL(url);
        reject(err);
      };
      img.src = url;
    });
    // KNOWN LIMITATION: we don't parse EXIF orientation metadata, so a photo
    // taken in portrait mode on some phones may render sideways/upside down
    // here even though it looks correct in the OS file browser. Flagged in
    // the README rather than silently guessed at.
  },

  /**
   * Sizes a canvas so it's crisp on high-DPI (retina) screens: the backing
   * pixel buffer is `devicePixelRatio` times bigger than the CSS box, and a
   * matching transform scales drawing commands back down to CSS units.
   *
   * PROBLEM: if you just set canvas.width/height to the CSS display size,
   * the browser upsamples the canvas like a photo, so everything -- text,
   * hairlines, photo detail -- looks soft on retina/4K screens.
   * SOLUTION: allocate the backing store at devicePixelRatio resolution and
   * scale the context so all drawing code can keep using CSS-pixel
   * coordinates without doing DPR math everywhere else.
   */
  setupHiDPICanvas(canvas, cssWidth, cssHeight) {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(cssWidth * dpr);
    canvas.height = Math.round(cssHeight * dpr);
    canvas.style.width = cssWidth + 'px';
    canvas.style.height = cssHeight + 'px';
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  },

  /**
   * Builds a CSS/Canvas `filter` string from a plain adjustments object.
   * Using ctx.filter (backed by the browser's own compositor) instead of a
   * hand-rolled per-pixel loop is what makes brightness/contrast/etc. run
   * smoothly at 60fps even on a live video canvas -- the browser does the
   * heavy lifting in native/GPU code.
   *
   * @param {{brightness:number, contrast:number, saturation:number, hue:number, blur:number, grayscale:number, sepia:number, invert:number}} a
   */
  buildFilterString(a) {
    return [
      `brightness(${a.brightness}%)`,
      `contrast(${a.contrast}%)`,
      `saturate(${a.saturation}%)`,
      `hue-rotate(${a.hue}deg)`,
      `blur(${a.blur}px)`,
      `grayscale(${a.grayscale}%)`,
      `sepia(${a.sepia}%)`,
      `invert(${a.invert}%)`,
    ].join(' ');
  },

  /** Default "neutral" adjustment values, reused by any ctx.filter-based effect. */
  defaultAdjustments() {
    return {
      brightness: 100, contrast: 100, saturation: 100,
      hue: 0, blur: 0, grayscale: 0, sepia: 0, invert: 0,
    };
  },

  /**
   * Returns a cached offscreen canvas sized exactly w x h, creating (or
   * resizing) it only when needed.
   *
   * PROBLEM: video effects redraw on every animation frame (~30fps). Any
   * effect that needs an offscreen scratch canvas (a downsampled copy, a
   * ping-pong buffer, etc.) would otherwise call `document.createElement`
   * dozens of times a second, which churns garbage collection and can
   * cause visible stutter.
   * SOLUTION: each effect module keeps one small `{}` "cache" object in
   * its own closure and passes it here; this function only allocates a new
   * canvas the first time, or when the requested size actually changes
   * (e.g. the user picked a new working resolution) -- every other call
   * just clears and returns the existing one.
   *
   * @param {{canvas?: HTMLCanvasElement, w?: number, h?: number}} cache a plain object the caller owns and reuses across calls
   */
  scratchCanvas(cache, w, h) {
    if (!cache.canvas || cache.w !== w || cache.h !== h) {
      cache.canvas = document.createElement('canvas');
      cache.canvas.width = w;
      cache.canvas.height = h;
      cache.w = w;
      cache.h = h;
    }
    return cache.canvas;
  },

  /** Clamps an integer to [min, max]. Shared by any effect doing manual
   * pixel-index math (channel shift, displacement sampling, etc.) where an
   * out-of-range index would read outside the source image. */
  clampInt(v, min, max) {
    return v < min ? min : v > max ? max : v;
  },
};
