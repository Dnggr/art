/**
 * effects/glitch.js
 * Combines what artkit.cc splits across two tools (Super-G's channel-shift
 * glitch aesthetic and Scanline's CRT/VHS/block-corruption look) into one
 * module with four layered, independently-toggleable effects, selected via
 * presets or individual sliders. See the copy-move block corruption note
 * below for the one genuinely tricky part.
 */
(function () {
  /**
   * PROBLEM: canvas has no per-channel offset primitive, so pulling red
   * and blue apart requires a manual pixel pass.
   * SOLUTION: read from an unmodified snapshot while writing into the live
   * buffer, and fold grain into the same pass. (Identical technique to the
   * original PixelForge Glitch FX tool -- already covered by a dedicated
   * unit test, see /tests in the project history.)
   */
  function applyChannelShiftAndGrain(imgData, w, h, shift, grainAmount) {
    if (shift <= 0 && grainAmount <= 0) return;
    const src = new Uint8ClampedArray(imgData.data);
    const dst = imgData.data;
    const dx = Math.round(shift);
    for (let y = 0; y < h; y++) {
      const rowStart = y * w * 4;
      for (let x = 0; x < w; x++) {
        const i = rowStart + x * 4;
        const rIdx = rowStart + PF.canvas.clampInt(x - dx, 0, w - 1) * 4;
        const bIdx = rowStart + PF.canvas.clampInt(x + dx, 0, w - 1) * 4;
        let r = src[rIdx];
        let g = src[i + 1];
        let b = src[bIdx + 2];
        if (grainAmount > 0) {
          const n = (Math.random() - 0.5) * grainAmount * 2.2;
          r += n; g += n; b += n;
        }
        dst[i] = r; dst[i + 1] = g; dst[i + 2] = b;
      }
    }
  }

  function drawScanlines(ctx, w, h, opacityPct, spacing) {
    if (opacityPct <= 0) return;
    ctx.fillStyle = `rgba(0,0,0,${opacityPct / 100})`;
    for (let y = 0; y < h; y += spacing) ctx.fillRect(0, y, w, 1);
  }

  /**
   * Copies a handful of random rectangles from elsewhere in the frame on
   * top of themselves, imitating corrupted video macroblocks.
   *
   * PROBLEM: the source and destination of a "copy this block elsewhere"
   * operation are the SAME canvas -- does drawImage(canvas, ...) even work
   * when the canvas is also its own source, especially when the regions
   * overlap?
   * SOLUTION: per the HTML spec, when a canvas draws from itself, the
   * source bitmap is treated as a snapshot taken before the draw begins,
   * so overlapping self-copies are well-defined in every modern browser --
   * this is a standard, safe technique, not an edge case we're relying on
   * working by luck. Later blocks in the same pass legitimately sample
   * from already-corrupted regions, which is what gives repeated calls a
   * cascading, "signal getting worse" look.
   */
  function corruptBlocks(ctx, w, h, count, blockSize) {
    for (let i = 0; i < count; i++) {
      const bw = Math.max(2, blockSize * (0.5 + Math.random()));
      const bh = Math.max(2, blockSize * 0.25 * (0.5 + Math.random()));
      const dx = Math.random() * Math.max(1, w - bw);
      const dy = Math.random() * Math.max(1, h - bh);
      const sx = Math.random() * Math.max(1, w - bw);
      const sy = Math.random() * Math.max(1, h - bh);
      ctx.drawImage(ctx.canvas, sx, sy, bw, bh, dx, dy, bw, bh);
    }
  }

  function apply(ctx, source, w, h, params) {
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0, w, h);

    if (params.blockCorruption > 0) {
      corruptBlocks(ctx, w, h, Math.round(params.blockCorruption), params.blockSize);
    }
    if (params.shift > 0 || params.grain > 0) {
      const imgData = ctx.getImageData(0, 0, w, h);
      applyChannelShiftAndGrain(imgData, w, h, params.shift, params.grain);
      ctx.putImageData(imgData, 0, 0);
    }
    drawScanlines(ctx, w, h, params.scanlineOpacity, params.scanlineSpacing);
  }

  PF.Effects.register({
    id: 'glitch',
    name: 'Glitch',
    tagline: 'Channel-shift, grain, scanlines, and block corruption.',
    accepts: ['image', 'video'],
    params: [
      { key: 'shift', label: 'Channel shift', type: 'range', min: 0, max: 30, step: 1, default: 6 },
      { key: 'grain', label: 'Grain', type: 'range', min: 0, max: 100, step: 1, default: 12 },
      { key: 'scanlineOpacity', label: 'Scanlines', type: 'range', min: 0, max: 100, step: 1, default: 18 },
      { key: 'scanlineSpacing', label: 'Scanline spacing', type: 'range', min: 2, max: 16, step: 1, default: 3 },
      { key: 'blockCorruption', label: 'Block corruption', type: 'range', min: 0, max: 20, step: 1, default: 0 },
      { key: 'blockSize', label: 'Block size', type: 'range', min: 8, max: 80, step: 1, default: 30 },
    ],
    presets: {
      clean:     { shift: 0, grain: 0, scanlineOpacity: 0, scanlineSpacing: 3, blockCorruption: 0, blockSize: 30 },
      vhs:       { shift: 2, grain: 20, scanlineOpacity: 15, scanlineSpacing: 2, blockCorruption: 0, blockSize: 30 },
      crt:       { shift: 1, grain: 6, scanlineOpacity: 40, scanlineSpacing: 3, blockCorruption: 0, blockSize: 30 },
      corrupted: { shift: 14, grain: 15, scanlineOpacity: 10, scanlineSpacing: 4, blockCorruption: 6, blockSize: 40 },
      datamosh:  { shift: 4, grain: 5, scanlineOpacity: 0, scanlineSpacing: 4, blockCorruption: 14, blockSize: 60 },
    },
    apply,
  });
})();
