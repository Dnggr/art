/**
 * effects/droste.js
 * The "picture within a picture within a picture" tunnel effect (named
 * after the Droste cocoa tin that famously depicts itself). Each pass
 * draws the CURRENT accumulated image, then layers a shrunk + rotated copy
 * of that same accumulated image on top -- since the accumulated image
 * already contains every previous pass's nested copies, a handful of
 * passes quickly builds up a deep-looking tunnel.
 *
 * PROBLEM: allocating a fresh canvas for every one of N iterations, every
 * single video frame, would mean N new canvases ~30 times a second.
 * SOLUTION: keep exactly two reusable "ping-pong" canvases in this
 * module's closure and swap which one is "current" vs "scratch" each pass
 * -- allocation only happens once, or when the working resolution changes.
 */
(function () {
  let scratchA = null, scratchB = null, cachedW = 0, cachedH = 0;

  function ensureScratch(w, h) {
    if (!scratchA || cachedW !== w || cachedH !== h) {
      scratchA = document.createElement('canvas'); scratchA.width = w; scratchA.height = h;
      scratchB = document.createElement('canvas'); scratchB.width = w; scratchB.height = h;
      cachedW = w; cachedH = h;
    }
  }

  function apply(ctx, source, w, h, params, timeMs) {
    ensureScratch(w, h);

    const actx = scratchA.getContext('2d');
    actx.clearRect(0, 0, w, h);
    actx.drawImage(source, 0, 0, w, h);

    let cur = scratchA, other = scratchB;
    const spinOffset = params.spin ? (timeMs / 1000) * 20 : 0; // slow 20 deg/sec drift when animated
    const rot = ((params.rotation + spinOffset) * Math.PI) / 180;
    const scale = params.scale / 100;
    const iterations = Math.round(params.iterations);

    for (let i = 0; i < iterations; i++) {
      const octx = other.getContext('2d');
      octx.clearRect(0, 0, w, h);
      octx.drawImage(cur, 0, 0); // outer layer: everything accumulated so far, untouched
      octx.save();
      octx.translate(w / 2, h / 2);
      octx.rotate(rot);
      octx.scale(scale, scale);
      octx.translate(-w / 2, -h / 2);
      octx.drawImage(cur, 0, 0); // inner layer: a shrunk + rotated copy of the SAME accumulated image
      octx.restore();
      const tmp = cur; cur = other; other = tmp; // swap for next pass
    }

    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(cur, 0, 0);
  }

  PF.Effects.register({
    id: 'droste',
    name: 'Droste',
    tagline: 'Recursive picture-in-picture zoom tunnel.',
    accepts: ['image', 'video'],
    // Tells the engine to keep redrawing still images while this is on.
    animated: (p) => p.spin,
    params: [
      { key: 'iterations', label: 'Depth', type: 'range', min: 1, max: 14, step: 1, default: 7 },
      { key: 'scale', label: 'Shrink per layer', type: 'range', min: 50, max: 95, step: 1, default: 78 },
      { key: 'rotation', label: 'Rotation per layer', type: 'range', min: -60, max: 60, step: 1, default: 12 },
      { key: 'spin', label: 'Animate spin', type: 'toggle', default: false },
    ],
    presets: {
      gentle: { iterations: 4, scale: 85, rotation: 6, spin: false },
      tunnel: { iterations: 9, scale: 72, rotation: 14, spin: false },
      vortex: { iterations: 10, scale: 70, rotation: 25, spin: true },
    },
    apply,
  });
})();
