/**
 * effects/slitscan.js
 * Slit-scan / time displacement: every strip of the output comes from a
 * DIFFERENT moment in time. The top row shows the current frame, lower
 * rows show frames from a moment ago, so anything that moves stretches,
 * bends and smears through time. The same idea as a photo-finish camera
 * or a scanner run over a moving subject.
 *
 * It keeps a ring buffer of recent frames (one canvas each, reused) and,
 * per strip, picks how many frames back to read using a delay map:
 * linear (a straight ramp), wave (a rolling sine) or center (mirror ramp).
 *
 * PROBLEM: a still image has no motion, so there's nothing to displace.
 * SOLUTION: for still images, the effect moves the picture itself (a slow
 * drift + sway) before recording each frame into the buffer, so stills get
 * the same liquid time-warp look. Video uses its real motion untouched.
 */
(function () {
  const MAX_FRAMES = 90;
  const ring = [];
  let head = -1, filled = 0, ringW = 0, ringH = 0;

  function reset(w, h) {
    ring.length = 0;
    head = -1; filled = 0; ringW = w; ringH = h;
  }

  function pushFrame(source, w, h, synthetic, timeMs, amount) {
    head = (head + 1) % MAX_FRAMES;
    if (!ring[head]) {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      ring[head] = c;
    }
    const fctx = ring[head].getContext('2d');
    fctx.clearRect(0, 0, w, h);
    if (synthetic) {
      // Gentle drift so stills have motion to smear.
      const t = timeMs / 1000;
      const a = amount / 100;
      fctx.save();
      fctx.translate(w / 2 + Math.sin(t * 2.6) * w * 0.12 * a, h / 2 + Math.cos(t * 1.9) * h * 0.07 * a);
      fctx.rotate(Math.sin(t * 1.4) * 0.2 * a);
      const s = 1.25 + Math.sin(t * 1.7) * 0.1 * a;
      fctx.scale(s, s);
      fctx.drawImage(source, -w / 2, -h / 2, w, h);
      fctx.restore();
    } else {
      fctx.drawImage(source, 0, 0, w, h);
    }
    filled = Math.min(MAX_FRAMES, filled + 1);
  }

  function frameAgo(k) {
    k = Math.min(k, filled - 1);
    return ring[(head - k + MAX_FRAMES * 2) % MAX_FRAMES];
  }

  function apply(ctx, source, w, h, params, timeMs, info) {
    if (w !== ringW || h !== ringH) reset(w, h);
    const synthetic = !!(info && info.isStatic);
    pushFrame(source, w, h, synthetic, timeMs, params.motion);

    const depth = Math.max(1, Math.min(MAX_FRAMES - 1, params.depth));
    const vertical = params.direction === 'columns';
    const len = vertical ? w : h;
    const slice = Math.max(1, params.slice);
    const t = timeMs / 1000;

    ctx.clearRect(0, 0, w, h);
    for (let pos = 0; pos < len; pos += slice) {
      const u = pos / len;
      let f;
      if (params.shape === 'wave') f = 0.5 + 0.5 * Math.sin(u * Math.PI * 2 * params.waves + t * 1.4);
      else if (params.shape === 'center') f = Math.abs(u - 0.5) * 2;
      else f = u;
      if (params.reverse) f = 1 - f;
      const frame = frameAgo(Math.round(f * depth));
      if (!frame) continue;
      const size = Math.min(slice, len - pos);
      if (vertical) ctx.drawImage(frame, pos, 0, size, h, pos, 0, size, h);
      else ctx.drawImage(frame, 0, pos, w, size, 0, pos, w, size);
    }
  }

  PF.Effects.register({
    id: 'slitscan',
    name: 'Slit-Scan',
    tagline: 'Every strip shows a different moment, so motion stretches through time.',
    accepts: ['image', 'video'],
    animated: true,
    note: 'Best on video with movement. Still images get a gentle drift so you can see the effect, and can be saved as a clip from the export menu.',
    params: [
      { key: 'depth', label: 'Time spread (frames)', type: 'range', min: 4, max: 89, step: 1, default: 45 },
      { key: 'shape', label: 'Delay shape', type: 'select', options: ['linear', 'wave', 'center'], default: 'wave' },
      { key: 'direction', label: 'Strips', type: 'select', options: ['rows', 'columns'], default: 'rows' },
      { key: 'slice', label: 'Strip size', type: 'range', min: 1, max: 24, step: 1, default: 2 },
      { key: 'waves', label: 'Wave count', type: 'range', min: 1, max: 6, step: 1, default: 2, showIf: (p) => p.shape === 'wave' },
      { key: 'motion', label: 'Motion for still images', type: 'range', min: 0, max: 100, step: 1, default: 60 },
      { key: 'reverse', label: 'Reverse', type: 'toggle', default: false },
    ],
    presets: {
      'photo finish': { depth: 60, shape: 'linear', direction: 'columns', slice: 2, waves: 2, motion: 60, reverse: false },
      liquid:         { depth: 45, shape: 'wave', direction: 'rows', slice: 3, waves: 2, motion: 70, reverse: false },
      mirror:         { depth: 40, shape: 'center', direction: 'rows', slice: 2, waves: 2, motion: 60, reverse: false },
      shredder:       { depth: 30, shape: 'wave', direction: 'columns', slice: 16, waves: 5, motion: 80, reverse: true },
    },
    apply,
  });
})();
