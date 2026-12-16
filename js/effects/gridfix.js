/**
 * effects/gridfix.js
 * Grid Fix: the picture is cut into a grid of tiles that slide out of
 * place and then snap back, over and over -- a puzzle that keeps scrambling
 * and fixing itself. Four ways to come apart:
 *   - slide:   each tile slides out along a row or column;
 *   - shuffle: tiles trade places with other tiles, then go home;
 *   - rows:    whole rows and columns slide like a sliding-block puzzle;
 *   - scatter: tiles fly outward from the middle, turning and shrinking.
 * Coming back uses an overshoot ease, so every tile lands with a little
 * snap (and, optionally, a flash on its edge as it clicks in).
 *
 * Timing: one cycle = come apart, hold, snap back, hold assembled. Each
 * tile runs the cycle with its own delay (random, from the middle out, or
 * as a sweep across), so the grid ripples instead of moving in lockstep.
 * On a still photo the motion plays live; switch Animate off to freeze one
 * moment of the cycle for a still export.
 *
 * PROBLEM: cropping each tile from the source (a video, a huge photo) with
 * its own scaled drawImage is slow and can blur tile edges differently.
 * SOLUTION: the frame is cover-fitted into a scratch canvas once per frame,
 * and tiles are copied 1:1 from it, so each tile is one cheap blit.
 */
(function () {
  const frameCache = {};

  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  // Overshoot: passes the target slightly and settles -- the "snap".
  const easeOutBack = (t, s) => 1 + (s + 1) * Math.pow(t - 1, 3) + s * Math.pow(t - 1, 2);

  /** How far out of place a tile is (0 = home, 1 = fully out) at cycle phase p. */
  function displacement(p, hold, snap) {
    const work = 1 - hold;              // share of the cycle spent moving
    const out = work * 0.42, wait = work * 0.18, back = work * 0.4;
    if (p < out) return easeInOut(p / out);
    if (p < out + wait) return 1;
    if (p < out + wait + back) {
      const t = (p - out - wait) / back;
      return 1 - easeOutBack(t, snap);
    }
    return 0;
  }

  // Seeded shuffle for the 'shuffle' mode, cached per grid + seed.
  let permKey = '', perm = null;
  function permutation(n, seed) {
    const key = n + ':' + seed;
    if (key === permKey) return perm;
    perm = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(PF.fx.hash(i, seed, 17) * (i + 1));
      [perm[i], perm[j]] = [perm[j], perm[i]];
    }
    permKey = key;
    return perm;
  }

  function apply(ctx, source, w, h, params, timeMs, info) {
    const fs = PF.fx.frameScale(w, h);
    // Cover-fit the frame once.
    const frame = PF.canvas.scratchCanvas(frameCache, w, h);
    const fctx = frame.getContext('2d');
    const sW = source.videoWidth || source.width, sH = source.videoHeight || source.height;
    const k = Math.max(w / sW, h / sH), cw = w / k, ch = h / k;
    fctx.imageSmoothingEnabled = true; fctx.imageSmoothingQuality = 'high';
    fctx.drawImage(source, (sW - cw) / 2, (sH - ch) / 2, cw, ch, 0, 0, w, h);

    // Grid: 'tiles' is the count across; rows follow the frame's aspect.
    const cols = Math.max(2, Math.round(params.tiles));
    const tw = w / cols;
    const rows = Math.max(2, Math.round(h / tw));
    const th = h / rows;
    const n = cols * rows;

    // Clock. Animate off freezes the cycle at 'moment'.
    const period = Math.max(0.6, params.cycle);
    const live = params.animate;
    // Starting part-way in, so the first frame (and the home-page thumbnail)
    // already shows the grid broken up.
    const base = live ? (timeMs || 0) / 1000 / period + 0.3 : params.moment / 100;
    const hold = params.hold / 100;
    const snap = params.snap / 100 * 2.6;
    const amt = params.amount / 100;
    const stagger = params.stagger / 100;
    const seed = Math.round(params.seed);
    const order = params.order;
    const mode = params.mode;
    const gap = params.gap * fs;
    const cx = w / 2, cy = h / 2, maxR = Math.hypot(cx, cy);
    const P = mode === 'shuffle' ? permutation(n, seed) : null;

    ctx.save();
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = params.background;
    ctx.fillRect(0, 0, w, h);
    // Ghost of the finished picture in the background, so the holes read
    // as "where the tile belongs".
    if (params.ghost > 0) {
      ctx.globalAlpha = params.ghost / 100 * 0.6;
      ctx.drawImage(frame, 0, 0);
      ctx.globalAlpha = 1;
    }

    // Per-row / per-column slide amounts for 'rows' mode.
    const flashes = [];
    // Draw tiles that are home first, moving ones on top.
    const moving = [];
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const idx = j * cols + i;
        const x = i * tw, y = j * th;
        const tcx = x + tw / 2, tcy = y + th / 2;
        // Delay for this tile, as a fraction of the cycle.
        let delay;
        if (order === 'from center') delay = Math.hypot(tcx - cx, tcy - cy) / maxR;
        else if (order === 'sweep') delay = (i / cols) * 0.7 + (j / rows) * 0.3;
        else delay = PF.fx.hash(i, j, seed + 3);
        let ph = base - delay * stagger;
        ph -= Math.floor(ph);
        const d = displacement(ph, hold, snap);
        let dx = 0, dy = 0, rot = 0, sc = 1;
        if (d !== 0) {
          const r1 = PF.fx.hash(i, j, seed), r2 = PF.fx.hash(i, j, seed + 1);
          if (mode === 'shuffle') {
            const t = P[idx], ti = t % cols, tj = (t / cols) | 0;
            dx = (ti - i) * tw * d * amt; dy = (tj - j) * th * d * amt;
          } else if (mode === 'rows') {
            // Even cycles move rows, odd cycles move columns.
            const cyc = Math.floor(base - delay * stagger);
            const byRow = ((cyc % 2) + 2) % 2 === 0;
            const lane = byRow ? j : i;
            const dir = PF.fx.hash(lane, cyc, seed + 5) < 0.5 ? -1 : 1;
            const steps = 1 + Math.floor(PF.fx.hash(lane, cyc, seed + 6) * 3);
            if (byRow) dx = dir * steps * tw * d * amt; else dy = dir * steps * th * d * amt;
          } else if (mode === 'scatter') {
            const ang = Math.atan2(tcy - cy, tcx - cx) + (r1 - 0.5) * 0.9;
            const dist = (0.25 + r2 * 0.6) * Math.min(w, h) * 0.55 * amt;
            dx = Math.cos(ang) * dist * d; dy = Math.sin(ang) * dist * d;
            rot = (r1 - 0.5) * 1.4 * d * amt;
            sc = 1 - 0.35 * d * amt;
          } else {
            // slide: along x or y, by one to two tiles.
            const along = (1 + r2) * amt * d;
            if (r1 < 0.5) dx = (r1 < 0.25 ? -1 : 1) * tw * along;
            else dy = (r1 < 0.75 ? -1 : 1) * th * along;
          }
        }
        const tile = { x, y, dx, dy, rot, sc, d, wrap: mode === 'rows' };
        if (Math.abs(d) > 0.002) moving.push(tile); else drawTile(tile);
        // A flash on the tile's edge for a moment after it clicks home.
        if (params.flash) {
          const since = ph - (1 - hold);
          if (since >= 0 && since < 0.1) flashes.push({ x, y, a: 1 - since / 0.1 });
        }
      }
    }
    // Shadows then tiles for the ones in motion. Sliding rows wrap around
    // like a sliding puzzle: what leaves one edge comes in at the other.
    for (const t of moving) {
      if (t.wrap) {
        t.dx = ((t.x + t.dx) % w + w) % w - t.x;
        t.dy = ((t.y + t.dy) % h + h) % h - t.y;
        drawTile(t, true);
        if (t.x + t.dx + tw > w) drawTile({ ...t, dx: t.dx - w }, true);
        if (t.y + t.dy + th > h) drawTile({ ...t, dy: t.dy - h }, true);
      } else drawTile(t, true);
    }

    function drawTile(t, lifted) {
      const sw = tw - gap, sh = th - gap;
      const px = t.x + gap / 2, py = t.y + gap / 2;
      if (lifted || t.rot || t.sc !== 1) {
        ctx.save();
        ctx.translate(px + sw / 2 + t.dx, py + sh / 2 + t.dy);
        if (t.rot) ctx.rotate(t.rot);
        if (t.sc !== 1) ctx.scale(t.sc, t.sc);
        if (lifted && params.shadow) {
          // A soft drop shadow from three stacked translucent rects: canvas
          // shadowBlur on dozens of moving tiles costs ~40 ms a frame.
          const lift = Math.min(1, Math.abs(t.d)), off = 5 * fs * lift;
          ctx.fillStyle = 'rgba(0,0,0,' + (0.16 * lift).toFixed(3) + ')';
          for (let q = 0; q < 3; q++) {
            const g = (q + 1) * 2 * fs * lift;
            ctx.fillRect(-sw / 2 - g + off * 0.3, -sh / 2 - g + off, sw + g * 2, sh + g * 2);
          }
        }
        ctx.drawImage(frame, px, py, sw, sh, -sw / 2, -sh / 2, sw, sh);
        if (params.outline) {
          ctx.strokeStyle = params.lineColor; ctx.lineWidth = Math.max(1, fs);
          ctx.strokeRect(-sw / 2 + 0.5, -sh / 2 + 0.5, sw - 1, sh - 1);
        }
        ctx.restore();
      } else {
        ctx.drawImage(frame, px, py, sw, sh, px, py, sw, sh);
        if (params.outline) {
          ctx.strokeStyle = params.lineColor; ctx.lineWidth = Math.max(1, fs);
          ctx.strokeRect(px + 0.5, py + 0.5, sw - 1, sh - 1);
        }
      }
    }

    if (flashes.length) {
      ctx.strokeStyle = params.lineColor;
      ctx.lineWidth = Math.max(1.5, 2.5 * fs);
      for (const f of flashes) {
        ctx.globalAlpha = Math.max(0, Math.min(1, f.a)) * 0.9;
        ctx.strokeRect(f.x + gap / 2 + 1, f.y + gap / 2 + 1, tw - gap - 2, th - gap - 2);
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  PF.Effects.register({
    id: 'gridfix',
    name: 'Grid Fix',
    tagline: 'The picture as a grid of tiles that slide out of place and snap back, over and over.',
    accepts: ['image', 'video'],
    // Plays live on stills too, unless frozen.
    animated: (p) => !!p.animate,
    params: [
      { key: 'mode', label: 'Come apart by', type: 'select', options: ['slide', 'shuffle', 'rows', 'scatter'], default: 'slide' },
      { key: 'tiles', label: 'Tiles across', type: 'range', min: 3, max: 24, step: 1, default: 8 },
      { key: 'amount', label: 'How far', type: 'range', min: 0, max: 100, step: 1, default: 60 },
      { key: 'cycle', label: 'Cycle length (seconds)', type: 'range', min: 0.6, max: 8, step: 0.1, default: 2.4, showIf: (p) => !!p.animate },
      { key: 'hold', label: 'Time fixed', type: 'range', min: 0, max: 80, step: 1, default: 35 },
      { key: 'stagger', label: 'Stagger', type: 'range', min: 0, max: 100, step: 1, default: 45 },
      { key: 'order', label: 'Order', type: 'select', options: ['random', 'from center', 'sweep'], default: 'random' },
      { key: 'snap', label: 'Snap overshoot', type: 'range', min: 0, max: 100, step: 1, default: 55 },
      { key: 'gap', label: 'Gap between tiles', type: 'range', min: 0, max: 12, step: 0.5, default: 2 },
      { key: 'ghost', label: 'Ghost picture behind', type: 'range', min: 0, max: 100, step: 1, default: 25 },
      { key: 'shadow', label: 'Shadows on moving tiles', type: 'toggle', default: true },
      { key: 'outline', label: 'Tile outlines', type: 'toggle', default: false },
      { key: 'flash', label: 'Flash when a tile snaps in', type: 'toggle', default: true },
      { key: 'background', label: 'Background', type: 'color', default: '#111114' },
      { key: 'lineColor', label: 'Outline / flash color', type: 'color', default: '#ffffff', showIf: (p) => !!(p.outline || p.flash) },
      { key: 'animate', label: 'Animate', type: 'toggle', default: true },
      { key: 'moment', label: 'Frozen moment (Animate off)', type: 'range', min: 0, max: 100, step: 1, default: 30, showIf: (p) => !p.animate },
      { key: 'seed', label: 'Seed', type: 'range', min: 1, max: 999, step: 1, default: 7 },
    ],
    presets: {
      'slide puzzle': { mode: 'rows', tiles: 6, amount: 100, cycle: 3, hold: 30, stagger: 0, order: 'random', snap: 45, gap: 3, ghost: 0, shadow: true, outline: false, flash: true, background: '#141418', lineColor: '#ffffff', animate: true, moment: 30, seed: 7 },
      'glitch tiles': { mode: 'slide', tiles: 14, amount: 45, cycle: 1.2, hold: 45, stagger: 80, order: 'random', snap: 70, gap: 0, ghost: 60, shadow: false, outline: false, flash: false, background: '#000000', lineColor: '#ffffff', animate: true, moment: 30, seed: 21 },
      reshuffle:      { mode: 'shuffle', tiles: 7, amount: 100, cycle: 3.2, hold: 30, stagger: 35, order: 'from center', snap: 60, gap: 4, ghost: 20, shadow: true, outline: true, flash: true, background: '#efe9dc', lineColor: '#1b1b1f', animate: true, moment: 30, seed: 4 },
      'blow apart':   { mode: 'scatter', tiles: 10, amount: 70, cycle: 3.5, hold: 30, stagger: 30, order: 'from center', snap: 50, gap: 2, ghost: 15, shadow: true, outline: false, flash: true, background: '#0c0c10', lineColor: '#ffe34a', animate: true, moment: 30, seed: 9 },
      'wave sweep':   { mode: 'slide', tiles: 12, amount: 55, cycle: 2.2, hold: 20, stagger: 90, order: 'sweep', snap: 80, gap: 1.5, ghost: 30, shadow: true, outline: false, flash: true, background: '#101418', lineColor: '#9ff0ff', animate: true, moment: 30, seed: 3 },
    },
    apply,
  });
})();
