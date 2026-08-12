/**
 * dom-utils.js
 * Small DOM helpers shared by every tool page.
 *
 * NOTE ON ARCHITECTURE: this project intentionally uses plain <script> tags
 * instead of ES modules (`import`/`export`).
 *   PROBLEM: ES module imports are blocked by the browser's CORS policy when
 *   a page is opened directly from disk (file:// ...), which is exactly how
 *   a lot of people will first try this project ("just open index.html").
 *   SOLUTION: use classic scripts and hang everything off one global
 *   namespace object, `window.PF` ("PixelForge"), so there's nothing to
 *   configure and no local server is required to try the app.
 */
window.PF = window.PF || {};

PF.dom = {
  /** querySelector shorthand, scoped to a root (defaults to document). */
  qs(selector, root) {
    return (root || document).querySelector(selector);
  },

  /** querySelectorAll shorthand that returns a real array (not a NodeList). */
  qsa(selector, root) {
    return Array.from((root || document).querySelectorAll(selector));
  },

  /**
   * Wires up a drop-zone element + a hidden <input type="file"> so both
   * drag-and-drop and click-to-browse land in the same callback.
   *
   * PROBLEM: browsers navigate to / open a dropped file by default, which
   * would blow away the whole app if we don't intercept it.
   * SOLUTION: preventDefault() on dragover AND drop -- dragover is easy to
   * forget, but without it `drop` never fires with the file payload in some
   * browsers.
   *
   * @param {HTMLElement} dropZone
   * @param {HTMLInputElement} fileInput
   * @param {(file: File) => void} onFile
   */
  wireFileDrop(dropZone, fileInput, onFile) {
    const openPicker = () => fileInput.click();
    dropZone.addEventListener('click', openPicker);
    dropZone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPicker(); }
    });

    fileInput.addEventListener('change', () => {
      if (fileInput.files && fileInput.files[0]) onFile(fileInput.files[0]);
    });

    ['dragenter', 'dragover'].forEach((evt) => {
      dropZone.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropZone.classList.add('dragover');
      });
    });
    ['dragleave', 'dragend'].forEach((evt) => {
      dropZone.addEventListener(evt, () => dropZone.classList.remove('dragover'));
    });
    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropZone.classList.remove('dragover');
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) onFile(file);
    });
  },

  /**
   * Runs `fn` at most once per animation frame, no matter how many times
   * `schedule()` is called in between frames.
   *
   * PROBLEM: <input type="range"> fires 'input' far faster than an
   * expensive per-pixel canvas effect can redraw, so naive "recompute on
   * every input event" queues up stale work and the UI feels laggy/janky.
   * SOLUTION: a "dirty flag" pattern -- mark dirty, and let a single
   * requestAnimationFrame loop coalesce any number of updates into one
   * redraw per frame.
   */
  rafThrottle(fn) {
    let scheduled = false;
    let lastArgs = [];
    let lastThis = null;
    return function throttled(...args) {
      // Every call updates the pending args, even if a frame is already
      // scheduled -- otherwise the eventually-executed call would use
      // whichever call happened to be FIRST in the batch instead of the
      // most recent (and therefore most current) one.
      lastArgs = args;
      lastThis = this;
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        fn.apply(lastThis, lastArgs);
      });
    };
  },

  /** Formats seconds as m:ss for timeline / duration readouts. */
  formatTime(totalSeconds) {
    if (!isFinite(totalSeconds) || totalSeconds < 0) totalSeconds = 0;
    const m = Math.floor(totalSeconds / 60);
    const s = Math.floor(totalSeconds % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  },
};
