/**
 * effects/blur-studio.js
 * Three different blur "modes" sharing one intensity slider:
 *   - linear: a plain Gaussian blur (native ctx.filter, GPU-backed, cheap)
 *   - radial: a zoom/motion blur radiating from the center
 *   - spin: a rotational blur around the center
 *   - wave: a horizontal heat-haze / VHS wobble warp
 *
 * PROBLEM: canvas has no built-in "motion blur" primitive.
 * SOLUTION (radial): the standard trick for faking motion/zoom blur on a
 * canvas is an "accumulation buffer" -- draw the same image several times
 * at slightly different transforms with reduced opacity, so the copies
 * blend into a directional streak. It isn't a physically exact average,
 * but it's the well-established practical technique and looks convincing.
 */
(function () {
  function linearBlur(ctx, source, w, h, amount) {
    ctx.clearRect(0, 0, w, h);
    ctx.filter = `blur(${(amount / 100) * 30}px)`;
    ctx.drawImage(source, 0, 0, w, h);
    ctx.filter = 'none';
  }

  function radialBlur(ctx, source, w, h, amount) {
    const steps = 12;
    const maxScale = 1 + (amount / 100) * 0.5; // spreads up to 1.5x at full intensity
    // Scaled-up copies always cover the frame; fold each one in as a
    // running average over the sharp base.
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0, w, h);
    for (let i = 0; i < steps; i++) {
      ctx.globalAlpha = 1 / (i + 2);
      const t = i / (steps - 1);
      const s = 1 + (maxScale - 1) * t;
      ctx.save();
      ctx.translate(w / 2, h / 2);
      ctx.scale(s, s);
      ctx.translate(-w / 2, -h / 2);
      ctx.drawImage(source, 0, 0, w, h);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  // Spin: the same accumulation trick as radial, but rotating copies
  // around the center instead of scaling them.
  function spinBlur(ctx, source, w, h, amount) {
    const steps = Math.round(10 + amount * 0.3); // more copies as the arc widens, so no banding
    const maxAngle = (amount / 100) * 0.35; // radians either side
    // Start from the sharp frame so the corners a rotated copy can't reach
    // stay filled, then fold each copy in as a running average.
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0, w, h);
    for (let i = 0; i < steps; i++) {
      ctx.globalAlpha = 1 / (i + 2);
      const a = -maxAngle + (2 * maxAngle * i) / (steps - 1);
      ctx.save();
      ctx.translate(w / 2, h / 2);
      ctx.rotate(a);
      ctx.translate(-w / 2, -h / 2);
      ctx.drawImage(source, 0, 0, w, h);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  function waveBlur(ctx, source, w, h, amount, freq, phase) {
    // Rows slide sideways, so lay the frame down first: the gap a shifted
    // row leaves at the edge shows the picture, not transparency.
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0, w, h);
    const amplitude = (amount / 100) * (w * 0.06);
    // Batch rows into slices so a tall frame doesn't need one drawImage per
    // pixel row -- a slice height that scales with h keeps the draw-call
    // count bounded regardless of the source resolution.
    const sliceH = Math.max(1, Math.round(h / 240));
    for (let y = 0; y < h; y += sliceH) {
      const dx = Math.sin((y / h) * freq + phase) * amplitude;
      ctx.drawImage(source, 0, y, w, sliceH, dx, y, w, sliceH);
    }
  }

  function apply(ctx, source, w, h, params, timeMs) {
    if (params.mode === 'spin') {
      spinBlur(ctx, source, w, h, params.amount);
    } else if (params.mode === 'radial') {
      radialBlur(ctx, source, w, h, params.amount);
    } else if (params.mode === 'wave') {
      const phase = params.animate ? (timeMs / 1000) * 1.5 : 0;
      waveBlur(ctx, source, w, h, params.amount, params.waveFreq, phase);
    } else {
      linearBlur(ctx, source, w, h, params.amount);
    }
  }

  PF.Effects.register({
    id: 'blur-studio',
    name: 'Blur Studio',
    tagline: 'Linear, radial zoom, spin and wave blur modes for images and video.',
    accepts: ['image', 'video'],
    // Tells the engine to keep redrawing still images while this is on.
    animated: (p) => p.mode === 'wave' && p.animate,
    params: [
      { key: 'mode', label: 'Mode', type: 'select', options: ['linear', 'radial', 'spin', 'wave'], default: 'linear' },
      { key: 'amount', label: 'Intensity', type: 'range', min: 0, max: 100, step: 1, default: 40 },
      { key: 'waveFreq', label: 'Wave frequency', type: 'range', min: 1, max: 40, step: 1, default: 10 },
      { key: 'animate', label: 'Animate wave', type: 'toggle', default: false },
    ],
    presets: {
      soft:  { mode: 'linear', amount: 25, waveFreq: 10, animate: false },
      zoom:  { mode: 'radial', amount: 55, waveFreq: 10, animate: false },
      spin:  { mode: 'spin', amount: 45, waveFreq: 10, animate: false },
      heat:  { mode: 'wave', amount: 35, waveFreq: 16, animate: true },
    },
    apply,
  });
})();
