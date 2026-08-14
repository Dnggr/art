/**
 * noise.js
 * A tiny deterministic pseudo-random number generator plus a smooth 2D
 * "value noise" field built on top of it.
 *
 * WHY DETERMINISTIC: Math.random() is fine for effects that WANT chaos
 * every frame (Glitch's film grain, for instance -- see glitch.js). But an
 * effect like Glass needs the opposite: the distortion pattern has to look
 * like a physical piece of glass sitting in front of the footage, which
 * means it must stay put from frame to frame and only regenerate when the
 * user actually asks for a different pattern (a new "seed" or a new file).
 * A seeded PRNG makes that possible without having to store a giant array
 * of random numbers -- the same seed always reproduces the same field.
 */
window.PF = window.PF || {};

PF.noise = {
  /**
   * mulberry32 -- a small, fast, public-domain PRNG. Not cryptographically
   * anything, just a deterministic sequence generator given a 32-bit seed.
   * Returns a function that yields floats in [0, 1) on each call, like
   * Math.random() but reproducible.
   */
  mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  },

  /**
   * Builds a smooth 2D displacement field: a coarse grid of random (dx,dy)
   * vectors in [-1, 1], meant to be sampled with bilinear interpolation
   * (see sampleField) so it reads as smooth blobs rather than static.
   *
   * PROBLEM: a full per-pixel random field looks like TV static, not glass
   * -- glass distorts in smooth, rounded patches.
   * SOLUTION: only generate a coarse grid of control points (e.g. 24x18)
   * and interpolate between them for every actual pixel. This is the same
   * idea as classic Perlin/value noise, simplified to what this effect
   * needs.
   */
  buildField(gridW, gridH, seed) {
    const rand = PF.noise.mulberry32(seed);
    const field = new Float32Array(gridW * gridH * 2);
    for (let i = 0; i < gridW * gridH; i++) {
      field[i * 2] = rand() * 2 - 1;
      field[i * 2 + 1] = rand() * 2 - 1;
    }
    return { field, gridW, gridH };
  },

  /**
   * Bilinearly samples a field built by buildField() at normalized
   * coordinates u,v (each in [0, 1)). Returns [dx, dy].
   */
  sampleField(fieldObj, u, v) {
    const { field, gridW, gridH } = fieldObj;
    const gx = u * (gridW - 1);
    const gy = v * (gridH - 1);
    const x0 = Math.floor(gx), y0 = Math.floor(gy);
    const x1 = Math.min(x0 + 1, gridW - 1);
    const y1 = Math.min(y0 + 1, gridH - 1);
    const tx = gx - x0, ty = gy - y0;

    const i00 = (y0 * gridW + x0) * 2;
    const i10 = (y0 * gridW + x1) * 2;
    const i01 = (y1 * gridW + x0) * 2;
    const i11 = (y1 * gridW + x1) * 2;

    const lerp = (a, b, t) => a + (b - a) * t;
    const dx = lerp(lerp(field[i00], field[i10], tx), lerp(field[i01], field[i11], tx), ty);
    const dy = lerp(lerp(field[i00 + 1], field[i10 + 1], tx), lerp(field[i01 + 1], field[i11 + 1], tx), ty);
    return [dx, dy];
  },
};
