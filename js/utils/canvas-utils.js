/**
 * canvas-utils.js
 * Canvas helpers shared by the studio engine and the effect modules.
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
