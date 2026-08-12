/**
 * home.js
 * Powers the little "LIVE PREVIEW" canvas in the hero. It draws a small
 * procedural scene (no external image needed, so the landing page has zero
 * asset dependencies) and then continuously re-applies scanlines + an
 * occasional RGB slice-glitch on top of it -- the same category of effect
 * as the Glitch FX tool, just running unattended as a demo.
 */
(function () {
  const canvas = PF.dom.qs('#hero-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const W = canvas.width;
  const H = canvas.height;

  // --- 1. Draw the base scene once onto an offscreen canvas -----------------
  // Kept separate from the visible canvas so every animation frame can start
  // from this clean copy instead of accumulating effects on top of effects.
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

    // Sun / focal circle.
    c.fillStyle = 'rgba(237, 239, 246, 0.92)';
    c.beginPath();
    c.arc(w * 0.68, h * 0.38, h * 0.16, 0, Math.PI * 2);
    c.fill();

    // Mountain silhouette.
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

    // Cyan "data grid" across the foreground for a digital touch.
    c.strokeStyle = 'rgba(79, 216, 196, 0.35)';
    c.lineWidth = 1;
    for (let y = h * 0.72; y < h; y += 10) {
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.stroke();
    }
  }

  // --- 2. Per-frame effect pass -----------------------------------------------
  function glitchSlice(c, w, h, maxOffset) {
    // Grabs a few random horizontal strips and redraws them with a small
    // horizontal offset, imitating a corrupted signal. This is the same
    // getImageData/putImageData technique glitch-fx.js uses for its
    // interactive "channel shift" effect.
    const stripH = 6 + Math.floor(Math.random() * 10);
    for (let i = 0; i < 4; i++) {
      const y = Math.floor(Math.random() * (h - stripH));
      const dx = Math.round((Math.random() - 0.5) * maxOffset);
      const strip = c.getImageData(0, y, w, stripH);
      c.putImageData(strip, dx, y);
    }
  }

  // Quality-floor requirement: this animation is purely decorative, so if
  // the user has asked the OS for reduced motion, draw exactly one frame
  // (with a light glitch, so the tool's personality still shows) and stop.
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function frame(t) {
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(base, 0, 0);

    // Faint static scanlines every 3px.
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    for (let y = 0; y < H; y += 3) ctx.fillRect(0, y, W, 1);

    // A short glitch burst roughly every 2.5 seconds rather than constant
    // noise -- an idle/steady state reads as more "alive" than nonstop chaos.
    const cyclePos = (t / 1000) % 2.5;
    if (cyclePos < 0.15) glitchSlice(ctx, W, H, 8 + Math.random() * 10);

    if (!reduceMotion) requestAnimationFrame(frame);
  }

  if (reduceMotion) {
    frame(0);
  } else {
    requestAnimationFrame(frame);
  }
})();
