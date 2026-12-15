/**
 * effects/kaleidoscope.js
 * Classic mirror kaleidoscope: one pie-slice wedge of the picture is
 * repeated around the center, every other copy mirrored, so the seams
 * always match up into a symmetric mandala.
 *
 * PROBLEM: clipping each wedge exactly at its angle leaves hairline gaps
 * between neighbors from anti-aliasing.
 * SOLUTION: overdraw each wedge by a tiny angular margin. Neighboring
 * wedges are mirror images, so the overlap is invisible.
 */
(function () {
  function apply(ctx, source, w, h, params, timeMs) {
    const n = Math.max(2, Math.round(params.segments));
    const wedge = (Math.PI * 2) / n;
    const R = Math.hypot(w, h) / 2 + 2;
    const spin = params.spin ? (timeMs / 1000) * 0.35 : 0;
    const rot = (params.rotation * Math.PI) / 180 + spin;
    const zoom = params.zoom / 100;
    const ox = (params.offsetX / 100) * w, oy = (params.offsetY / 100) * h;

    ctx.save();
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    ctx.translate(w / 2, h / 2);

    for (let i = 0; i < n; i++) {
      ctx.save();
      ctx.rotate(i * wedge);
      if (params.mirror && i % 2 === 1) ctx.scale(1, -1);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, R, -wedge / 2 - 0.012, wedge / 2 + 0.012);
      ctx.closePath();
      ctx.clip();
      ctx.rotate(rot);
      ctx.scale(zoom, zoom);
      ctx.drawImage(source, -w / 2 + ox, -h / 2 + oy, w, h);
      ctx.restore();
    }
    ctx.restore();
  }

  PF.Effects.register({
    id: 'kaleidoscope',
    name: 'Kaleidoscope',
    tagline: 'Mirror a slice of your picture into a symmetric mandala.',
    accepts: ['image', 'video'],
    animated: (p) => p.spin,
    params: [
      { key: 'segments', label: 'Segments', type: 'range', min: 2, max: 24, step: 1, default: 8 },
      { key: 'zoom', label: 'Zoom', type: 'range', min: 40, max: 400, step: 1, default: 140 },
      { key: 'rotation', label: 'Rotation', type: 'range', min: 0, max: 360, step: 1, default: 0 },
      { key: 'offsetX', label: 'Slice position, across', type: 'range', min: -50, max: 50, step: 1, default: 12 },
      { key: 'offsetY', label: 'Slice position, down', type: 'range', min: -50, max: 50, step: 1, default: 0 },
      { key: 'mirror', label: 'Mirror alternate slices', type: 'toggle', default: true },
      { key: 'spin', label: 'Spin', type: 'toggle', default: false },
    ],
    presets: {
      mandala: { segments: 8, zoom: 140, rotation: 0, offsetX: 12, offsetY: 0, mirror: true, spin: false },
      snowflake: { segments: 12, zoom: 220, rotation: 30, offsetX: 20, offsetY: -10, mirror: true, spin: false },
      prism: { segments: 3, zoom: 100, rotation: 0, offsetX: 0, offsetY: 0, mirror: false, spin: false },
      whirl: { segments: 16, zoom: 180, rotation: 0, offsetX: 25, offsetY: 15, mirror: true, spin: true },
    },
    apply,
  });
})();
