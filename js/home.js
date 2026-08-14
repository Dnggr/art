/**
 * home.js
 * Powers the "LIVE PREVIEW" canvas in the hero. Draws a small procedural
 * scene once (no external image needed), then calls the REAL, registered
 * Glitch module's apply() on it every frame -- the same function the
 * Glitch tool page itself calls. This is deliberate: rather than a
 * separate hand-copied "looks kind of like glitch" animation, the
 * homepage runs the actual production code, so it can never visually
 * drift out of sync with what the tool really does.
 *
 * Bonus: glitch.js already draws its own film grain and block-corruption
 * randomness fresh on every call (see effects/glitch.js), so simply
 * calling apply() once per animation frame is all that's needed for the
 * demo to look alive -- no extra hero-specific animation logic required.
 */
(function () {
  const canvas = PF.dom.qs('#hero-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const W = canvas.width;
  const H = canvas.height;

  // Base scene, drawn once onto an offscreen canvas -- this is the "clean"
  // frame that glitch.js's apply() reads from every time, so effects never
  // compound on top of a previous frame's own output.
  const base = document.createElement('canvas');
  base.width = W;
  base.height = H;
  drawScene(base.getContext('2d'), W, H);

  function drawScene(c, w, h) {
    const grad = c.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#2c1f45');
    grad.addColorStop(0.55, '#7a3a52');
    grad.addColorStop(1, '#f2a93c');
    c.fillStyle = grad;
    c.fillRect(0, 0, w, h);

    c.fillStyle = 'rgba(237, 239, 246, 0.92)';
    c.beginPath();
    c.arc(w * 0.68, h * 0.38, h * 0.16, 0, Math.PI * 2);
    c.fill();

    c.fillStyle = '#14151d';
    c.beginPath();
    c.moveTo(0, h * 0.7);
    c.lineTo(w * 0.2, h * 0.5);
    c.lineTo(w * 0.38, h * 0.68);
    c.lineTo(w * 0.55, h * 0.42);
    c.lineTo(w * 0.75, h * 0.66);
    c.lineTo(w, h * 0.55);
    c.lineTo(w, h);
    c.lineTo(0, h);
    c.closePath();
    c.fill();

    c.strokeStyle = 'rgba(79, 216, 196, 0.35)';
    c.lineWidth = 1;
    for (let y = h * 0.72; y < h; y += 10) {
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.stroke();
    }
  }

  const glitchMod = PF.Effects && PF.Effects.get('glitch');
  const heroParams = { shift: 5, grain: 14, scanlineOpacity: 20, scanlineSpacing: 3, blockCorruption: 3, blockSize: 26 };

  // Quality-floor requirement: this animation is purely decorative, so
  // reduced-motion users get exactly one (still slightly glitched) frame.
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function frame(t) {
    if (glitchMod) {
      glitchMod.apply(ctx, base, W, H, heroParams, t);
    } else {
      // Defensive fallback in the unlikely case registry.js/glitch.js
      // failed to load -- still show the static scene rather than a blank canvas.
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(base, 0, 0);
    }
    if (!reduceMotion) requestAnimationFrame(frame);
  }

  if (reduceMotion) {
    frame(0);
  } else {
    requestAnimationFrame(frame);
  }
})();
