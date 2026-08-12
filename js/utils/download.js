/**
 * download.js
 * Helpers for turning a canvas or Blob into a saved file on the user's
 * machine -- everything here runs client-side, nothing is uploaded anywhere.
 */
window.PF = window.PF || {};

PF.download = {
  /**
   * Triggers a browser "Save As" for an in-memory Blob by creating a
   * throwaway <a download> link and clicking it programmatically.
   * The object URL is revoked right after the click so it doesn't leak.
   */
  blob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Give the browser a tick to start the download before revoking.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  /**
   * Promise wrapper around the callback-based canvas.toBlob().
   *
   * PROBLEM: canvas.toBlob() is callback-based, which is awkward to
   * sequence with the rest of our async export flow (and older Safari
   * versions historically had a buggy/missing toBlob implementation).
   * SOLUTION: wrap it in a Promise, and fall back to toDataURL() -> fetch()
   * -> blob() if toBlob is ever unavailable, so export still works.
   */
  canvasToBlob(canvas, mime = 'image/png', quality = 0.92) {
    if (canvas.toBlob) {
      return new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
    }
    // Fallback path for very old browsers without canvas.toBlob.
    return fetch(canvas.toDataURL(mime, quality)).then((r) => r.blob());
  },
};
