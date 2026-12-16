/**
 * effects/brushwork.js
 * "Ink Wash": your picture as an East-Asian ink wash painting (sumi-e).
 * Grey-black ink in a few dilutions pooled on warm rice paper, bold
 * dry-brush strokes for the darkest shapes, a few confident outlines, a
 * lot of untouched paper, fibres in the paper, and a small red seal in the
 * corner. "Splash ink" is the wilder, wetter version. The older Western
 * paint looks (impasto oil, watercolor, felt marker) are still here as
 * media, repainting the picture with strokes that follow its shapes.
 *
 * Ink wash pipeline:
 *   1. two softened gray copies: a light blur for outlines and brush
 *      placement, a heavy blur for the washes
 *   2. darkness above the "empty paper" level is cut into a few ink
 *      dilutions; a value-noise wobble on the cut makes edges bleed like
 *      wet ink, and each wash darkens slightly at its rim where pigment
 *      pools as it dries
 *   3. the paper's fibres soak up a little more ink than the paper around
 *      them; strong edges become brush outlines broken by dry streaks
 *   4. dry-brush strokes, each a bundle of dashed bristle lines, are laid
 *      along the shapes in the darkest areas; then the seal is stamped
 *
 * PROBLEM: if stroke positions were random on every frame, video would
 * boil and flicker.
 * SOLUTION: positions and jitter come from a SEEDED generator, so the
 * same strokes land in the same places every frame; only their color and
 * direction follow the video. That reads as a painted film, not static.
 *
 * PROBLEM: rice paper fibres and the seal are drawn with hundreds of
 * canvas calls, far too slow to repeat every video frame.
 * SOLUTION: both are drawn once into a cached scratch canvas keyed on size
 * and colors; per frame they cost one drawImage / one array lookup.
 */
(function () {
  const srcCache = {}, smallCache = {}, flowBig = {};
  const fineSmall = {}, fineBig = {}, washSmall = {}, washBig = {};
  const paperCanvasCache = {}, sealCache = {};
  let lumField = null, lfW = 0, lfH = 0;
  let paperData = null, paperKey = '';
  let outImg = null;
  let G = null, W = null, gLen = 0;
  let field = null, fieldKey = '';

  /*
   * PROBLEM: the wobble that makes wash edges bleed is two octaves of
   * value noise (8 hashes) per pixel, and the "fade to empty paper" toward
   * the borders is another noisy mask: together most of a frame's cost.
   * SOLUTION: neither depends on the picture, so both are packed into one
   * cached Float32Array pair per size and style.
   */
  function buildField(w, h, splash) {
    const key = w + 'x' + h + ':' + splash;
    if (field && fieldKey === key) return field;
    const s = PF.fx.frameScale(w, h);
    const bleed = splash ? 0.22 : 0.12;
    const cellA = (splash ? 70 : 38) * s + 6, cellB = 9 * s + 3;
    const wob = new Float32Array(w * h), fade = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        wob[i] = (vnoise(x, y, cellA, 1) - 0.5) * bleed + (vnoise(x, y, cellB, 2) - 0.5) * bleed * 0.5;
        // Distance to the nearest border, 0..1 over the outer ~22%, with a
        // ragged edge, so the painting dissolves into bare paper.
        const ex = Math.min(x, w - 1 - x) / w, ey = Math.min(y, h - 1 - y) / h;
        const e = Math.min(ex, ey) + (vnoise(x, y, 60 * s + 10, 6) - 0.5) * 0.12;
        const t = Math.min(1, Math.max(0, (e - 0.01) / 0.16));
        fade[i] = t * t * (3 - 2 * t);
      }
    }
    field = { wob, fade }; fieldKey = key;
    return field;
  }

  function hash(x, y, seed) {
    let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }
  function vnoise(x, y, cell, seed) {
    const gx = x / cell, gy = y / cell;
    const x0 = Math.floor(gx), y0 = Math.floor(gy);
    const fx = gx - x0, fy = gy - y0;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = hash(x0, y0, seed), b = hash(x0 + 1, y0, seed);
    const c = hash(x0, y0 + 1, seed), d = hash(x0 + 1, y0 + 1, seed);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  }

  // --- Flow field (shared by every medium) --------------------------------------------------
  function buildFlow(source, w, h) {
    const fs = 4;
    const fw = Math.max(4, Math.round(w / fs)), fh = Math.max(4, Math.round(h / fs));
    const soft = PF.fx.softRead(smallCache, flowBig, source, fw, fh, 2);
    if (lfW !== fw || lfH !== fh) { lumField = new Float32Array(fw * fh); lfW = fw; lfH = fh; }
    for (let i = 0, p = 0; i < fw * fh; i++, p += 4) lumField[i] = PF.fx.lum(soft.data, p);
    const flowAt = (x, y) => {
      const gx = Math.min(fw - 2, Math.max(1, Math.round(x / fs))), gy = Math.min(fh - 2, Math.max(1, Math.round(y / fs)));
      const i = gy * fw + gx;
      const dx = lumField[i + 1] - lumField[i - 1];
      const dy = lumField[i + fw] - lumField[i - fw];
      return [Math.atan2(dy, dx) + Math.PI / 2, Math.hypot(dx, dy)];
    };
    return { flowAt, fw, fh, lumAt: (x, y) => lumField[Math.min(fh - 1, Math.max(0, (y / fs) | 0)) * fw + Math.min(fw - 1, Math.max(0, (x / fs) | 0))] };
  }

  // --- Rice paper --------------------------------------------------------------------------
  // RGBA buffer: RGB = paper with fibres and mottling, A = how much a
  // fibre soaks up ink at that pixel (0..255).
  function buildPaper(w, h, paperHex) {
    const key = w + 'x' + h + ':' + paperHex;
    if (paperData && paperKey === key) return paperData;
    const c = PF.canvas.scratchCanvas(paperCanvasCache, w, h);
    const cx = c.getContext('2d', { willReadFrequently: true });
    const [pr, pg, pb] = PF.fx.hexToRgb(paperHex);
    cx.fillStyle = paperHex;
    cx.fillRect(0, 0, w, h);
    // Fibres: short, thin, curly hairs scattered through the sheet. They
    // are drawn into the alpha-free RGB, then read back as a soak map.
    const s = PF.fx.frameScale(w, h);
    const rnd = PF.fx.rng(4242);
    const count = Math.round((w * h) / 900);
    cx.lineCap = 'round';
    for (let pass = 0; pass < 2; pass++) {
      cx.strokeStyle = pass ? 'rgba(255,255,250,0.55)' : 'rgba(120,100,70,0.22)';
      cx.lineWidth = Math.max(0.6, (pass ? 1.2 : 0.8) * s);
      cx.beginPath();
      for (let n = 0; n < count / (pass ? 3 : 1); n++) {
        const x = rnd() * w, y = rnd() * h, a = rnd() * Math.PI * 2, l = (6 + rnd() * 26) * s;
        const bend = (rnd() - 0.5) * l * 0.8;
        cx.moveTo(x, y);
        cx.quadraticCurveTo(x + Math.cos(a) * l / 2 - Math.sin(a) * bend, y + Math.sin(a) * l / 2 + Math.cos(a) * bend, x + Math.cos(a) * l, y + Math.sin(a) * l);
      }
      cx.stroke();
    }
    const img = cx.getImageData(0, 0, w, h);
    const d = img.data;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        // How far this pixel was pulled from the base color by a fibre.
        const fib = Math.min(255, (Math.abs(d[p] - pr) + Math.abs(d[p + 1] - pg) + Math.abs(d[p + 2] - pb)) * 3);
        const mott = (vnoise(x, y, 120 * s + 30, 3) - 0.5) * 10 + (vnoise(x, y, 18 * s + 4, 4) - 0.5) * 5 + (hash(x, y, 5) - 0.5) * 6;
        const ux = x / w - 0.5, uy = y / h - 0.5;
        const v = 1 - (ux * ux + uy * uy) * 0.16;
        d[p] = (d[p] + mott) * v; d[p + 1] = (d[p + 1] + mott) * v; d[p + 2] = (d[p + 2] + mott * 1.2) * v;
        d[p + 3] = fib;
      }
    }
    paperData = d; paperKey = key;
    return d;
  }

  // --- The seal ------------------------------------------------------------------------------
  // An abstract square seal: vermilion block with a border and a few
  // original geometric marks cut out of it, worn at random spots like a
  // real stamp pressed by hand. Cached per size and colors.
  function sealCanvas(size, paperHex, sealHex) {
    const key = size + ':' + paperHex + ':' + sealHex;
    if (sealCache.key === key) return sealCache.c;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const cx = c.getContext('2d');
    const rnd = PF.fx.rng(77);
    const wob = () => (rnd() - 0.5) * size * 0.035;
    cx.fillStyle = sealHex;
    cx.beginPath();
    cx.moveTo(size * 0.04 + wob(), size * 0.05 + wob());
    cx.lineTo(size * 0.96 + wob(), size * 0.04 + wob());
    cx.lineTo(size * 0.95 + wob(), size * 0.96 + wob());
    cx.lineTo(size * 0.05 + wob(), size * 0.95 + wob());
    cx.closePath();
    cx.fill();
    // Cut-outs in paper color.
    cx.strokeStyle = paperHex;
    cx.fillStyle = paperHex;
    cx.lineCap = 'square';
    const u = size / 10;
    cx.lineWidth = u * 0.55;
    cx.strokeRect(u * 1.1, u * 1.1, u * 7.8, u * 7.8);
    cx.lineWidth = u * 0.7;
    cx.beginPath();
    // Left half: a stepped meander.
    cx.moveTo(u * 2.4, u * 2.6); cx.lineTo(u * 4.4, u * 2.6); cx.lineTo(u * 4.4, u * 4.6); cx.lineTo(u * 2.6, u * 4.6); cx.lineTo(u * 2.6, u * 7.4); cx.lineTo(u * 4.4, u * 7.4);
    // Right half: two bars and a hook.
    cx.moveTo(u * 5.8, u * 2.4); cx.lineTo(u * 5.8, u * 7.6);
    cx.moveTo(u * 5.8, u * 4.0); cx.lineTo(u * 7.6, u * 4.0); cx.lineTo(u * 7.6, u * 6.0); cx.lineTo(u * 6.8, u * 6.6);
    cx.stroke();
    cx.beginPath(); cx.arc(u * 7.0, u * 7.3, u * 0.55, 0, Math.PI * 2); cx.fill();
    // Wear: pale specks where the stamp didn't take.
    for (let i = 0; i < 70; i++) {
      cx.globalAlpha = 0.35 + rnd() * 0.5;
      cx.beginPath(); cx.arc(rnd() * size, rnd() * size, rnd() * u * 0.35 + 0.4, 0, Math.PI * 2); cx.fill();
    }
    cx.globalAlpha = 1;
    sealCache.key = key; sealCache.c = c;
    return c;
  }

  // --- Ink wash --------------------------------------------------------------------------------
  function inkWash(ctx, source, w, h, params, flow) {
    const splash = params.style === 'splash ink';
    const s = PF.fx.frameScale(w, h);
    const fine = PF.fx.softRead(fineSmall, fineBig, source, w, h, 2.5).data;
    const wash = PF.fx.softRead(washSmall, washBig, source, w, h, splash ? 16 : 9).data;
    const paper = buildPaper(w, h, params.paper);
    const [ir, ig, ib] = PF.fx.hexToRgb(params.ink);
    if (!outImg || outImg.width !== w || outImg.height !== h) outImg = ctx.createImageData(w, h);
    const d = outImg.data;

    const empty = params.empty / 100;
    const levels = splash ? 2 : 3;
    // Ink strength of each dilution: pale grey, mid grey, near-black.
    const DIL = splash ? [0, 0.3, 0.95] : [0, 0.16, 0.38, 0.8];
    const lineK = params.detail / 100;
    const eThresh = 0.1 + (1 - lineK) * 0.25;
    const { wob, fade } = buildField(w, h, splash);

    // Gray copies, contrast-stretched, as darkness 0..1.
    const n = w * h;
    if (gLen !== n) { G = new Float32Array(n); W = new Float32Array(n); gLen = n; }
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      G[i] = 1 - PF.fx.lum(fine, p) / 255;
      W[i] = 1 - PF.fx.lum(wash, p) / 255;
    }
    PF.fx.stretchTones(G, 0.7);
    PF.fx.stretchTones(W, 0.7);

    for (let y = 0; y < h; y++) {
      const r0 = y * w, rm = (y > 0 ? y - 1 : 0) * w, rp = (y < h - 1 ? y + 1 : y) * w;
      for (let x = 0; x < w; x++) {
        const i = r0 + x, p = i * 4;
        // 1. Washes: darkness past the empty-paper level, cut into dilutions,
        //    with a wobbly cut so edges bleed.
        const fd = fade[i];
        let t = (W[i] * (0.55 + 0.45 * fd) + wob[i] - empty) / (1 - empty);
        let ink = 0;
        if (t > 0) {
          // Steeper curve: mid-tones stay pale, so most of the sheet is
          // paper and only the real darks carry heavy ink.
          t = Math.pow(t, 1.2);
          if (t > 0.999) t = 0.999;
          const q = t * levels, lev = Math.floor(q), f = q - lev;
          // Soft step up into the next wash, a darker rim where it pooled,
          // and a lighter middle where the water spread the pigment.
          const step = f < 0.1 ? f / 0.1 : 1;
          const lo = DIL[lev], hi = DIL[lev + 1];
          const stepped = lo + (hi - lo) * step * (1 - f * 0.25) + (f < 0.22 ? (1 - f / 0.22) * 0.07 * step : 0);
          // Wet-on-wet: inside a wash the pigment still grades toward the
          // next dilution instead of sitting flat (flat bands read as
          // posterized camouflage on photos).
          const graded = lo + (hi - lo) * (f * f * (3 - 2 * f));
          ink = stepped * 0.55 + graded * 0.45;
          // The outermost pale wash feathers into the paper.
          if (lev === 0) ink *= Math.min(1, q / 0.35);
          // Granulation: pigment settles into the paper's texture.
          ink *= 0.9 + (paper[p + 3] / 255 - 0.5) * 0.35 + (wob[i] * 3) * 0.05;
          // Fibres soak up the wash.
          ink *= 0.88 + paper[p + 3] * (0.3 / 255);
        }
        // 2. Brush outlines on strong edges, broken by dry streaks.
        if (lineK > 0 && x > 0 && x < w - 1) {
          const gx = G[i + 1] - G[i - 1], gy = G[rp + x] - G[rm + x];
          const m2 = (gx * gx + gy * gy) * 4;
          if (m2 > eThresh * eThresh) {
            const m = Math.sqrt(m2);
            const e = Math.min(1, (m - eThresh) * 6) * (0.55 + 0.45 * Math.min(1, G[i] * 1.6));
            const dry = hash((x + y * 0.4) | 0, (y * 0.08) | 0, 9);
            ink = Math.max(ink, e * (dry < 0.18 ? 0.35 : 0.95) * (0.3 + 0.7 * fd));
          }
        }
        if (ink > 1) ink = 1;
        // Diluted ink reads slightly cool and transparent; full ink is dense.
        const lr = ir + (128 - ir) * (1 - ink) * 0.25, lg = ig + (126 - ig) * (1 - ink) * 0.25, lb = ib + (124 - ib) * (1 - ink) * 0.25;
        d[p] = paper[p] + (lr - paper[p]) * ink;
        d[p + 1] = paper[p + 1] + (lg - paper[p + 1]) * ink;
        d[p + 2] = paper[p + 2] + (lb - paper[p + 2]) * ink;
        d[p + 3] = 255;
      }
    }
    ctx.clearRect(0, 0, w, h);
    ctx.putImageData(outImg, 0, 0);

    // 3. Dry-brush strokes in the darkest areas, along the shapes.
    const dry = params.dryBrush / 100;
    if (dry > 0) {
      const rnd = PF.fx.rng(31);
      const size = params.brushSize * 1.6 * s + 3;
      const tries = Math.min(9000, Math.round((w * h) / (size * size) * (params.density / 100) * 1.4));
      const bristles = 7;
      // Three dash patterns, so bristles skip in different places.
      const dashes = [[size * 2.2, size * 0.5], [size * 0.9, size * 0.35, size * 0.3, size * 0.25], [size * 3.5, size * 0.9]];
      const paths = [new Path2D(), new Path2D(), new Path2D()];
      const cutoff = 1 - dry * 0.3;
      for (let k = 0; k < tries; k++) {
        const x = rnd() * w, y = rnd() * h, r1 = rnd(), r2 = rnd();
        const gi = (y | 0) * w + (x | 0);
        const dark = G[gi] * (0.6 + 0.4 * fade[gi]);
        if (dark < cutoff + r2 * 0.08) continue;
        const [ang] = flow.flowAt(x, y);
        const a = ang + (r1 - 0.5) * 0.4;
        const len = size * params.length * (0.8 + r1 * 0.9);
        const ca = Math.cos(a), sa = Math.sin(a);
        const [ang2] = flow.flowAt(x + ca * len * 0.5, y + sa * len * 0.5);
        const ex = x + ca * len * 0.5 + Math.cos(ang2) * len * 0.5, ey = y + sa * len * 0.5 + Math.sin(ang2) * len * 0.5;
        for (let b = 0; b < bristles; b++) {
          const o = (b / (bristles - 1) - 0.5) * size;
          // Bristles at the side of the brush run shorter, so strokes taper.
          const shorten = Math.abs(o) / size;
          const px = -sa * o, py = ca * o;
          const sx0 = x - ca * len * 0.5 * (1 - shorten) + px, sy0 = y - sa * len * 0.5 * (1 - shorten) + py;
          const path = paths[(b + k) % 3];
          path.moveTo(sx0, sy0);
          path.quadraticCurveTo(x + ca * len * 0.5 + px, y + sa * len * 0.5 + py, ex - (ex - x) * shorten * 0.6 + px, ey - (ey - y) * shorten * 0.6 + py);
        }
      }
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = params.ink;
      ctx.lineWidth = Math.max(1, (size / bristles) * 1.25);
      paths.forEach((path, i) => {
        ctx.globalAlpha = 0.55 + i * 0.12;
        ctx.setLineDash(dashes[i]);
        ctx.lineDashOffset = i * size;
        ctx.stroke(path);
      });
      ctx.restore();
    }

    // 4. Splash ink: spatter flicked off the brush near the darkest blots.
    if (splash) {
      const rnd = PF.fx.rng(57);
      ctx.save();
      ctx.fillStyle = params.ink;
      ctx.beginPath();
      for (let k = 0; k < 900; k++) {
        const x = rnd() * w, y = rnd() * h, r = rnd();
        if (W[(y | 0) * w + (x | 0)] < 0.6 + r * 0.25) continue;
        const rad = (0.6 + Math.pow(rnd(), 3) * 7) * s;
        const ox = (rnd() - 0.5) * 60 * s, oy = (rnd() - 0.5) * 60 * s;
        ctx.moveTo(x + ox + rad, y + oy);
        ctx.arc(x + ox, y + oy, rad, 0, Math.PI * 2);
      }
      ctx.globalAlpha = 0.85;
      ctx.fill();
      ctx.restore();
    }

    stampSeal(ctx, w, h, params);
  }

  function stampSeal(ctx, w, h, params) {
    if (!params.seal) return;
    const m = Math.min(w, h);
    const size = Math.max(16, Math.round(m * 0.075));
    const c = sealCanvas(size, params.paper, params.sealColor);
    ctx.save();
    ctx.globalAlpha = 0.93;
    ctx.translate(w - m * 0.06 - size / 2, h - m * 0.075 - size / 2);
    ctx.rotate(-0.025);
    ctx.drawImage(c, -size / 2, -size / 2);
    ctx.restore();
  }

  // --- Western paint (the original Brushwork) -------------------------------------------------
  function paint(ctx, source, w, h, params, flow) {
    const img = PF.fx.readSource(srcCache, source, w, h);
    const sd = img.data;
    const { flowAt, fw, fh } = flow;

    // Base: a soft underpainting so gaps never show bare canvas.
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(PF.canvas.scratchCanvas(flowBig, fw, fh), 0, 0, w, h);
    ctx.restore();

    const style = params.style;
    ctx.lineCap = style === 'marker' ? 'butt' : 'round';
    const jitter = params.colorJitter / 100;

    /*
     * PROBLEM: thousands of separate stroke() calls, each with its own
     * color, are GPU-bound (about 10 fps on a phone clip).
     * SOLUTION: strokes inside a pass land in random order anyway, so
     * group them by color (5 bits per channel) and width, and stroke each
     * group as one path. Same picture, a few hundred draw calls instead of
     * tens of thousands. Watercolor stays per-stroke: its translucent
     * strokes must overlap and build up, which one merged path can't do.
     */
    const batched = style !== 'watercolor';
    const pass = (size, density, onlyDetail, seed) => {
      const rnd = PF.fx.rng(seed);
      const count = Math.min(14000, Math.round((w * h) / (size * size) * (density / 100) * 0.8));
      const groups = new Map();
      const shine = new Map();
      const alpha = style === 'watercolor' ? 0.35 : style === 'marker' ? 0.8 : 0.95;
      for (let n = 0; n < count; n++) {
        const x = rnd() * w, y = rnd() * h;
        const [ang, mag] = flowAt(x, y);
        const r1 = rnd(), r2 = rnd(), r3 = rnd();
        if (onlyDetail && mag < 10 + (1 - params.detail / 100) * 40) continue;
        const p = ((y | 0) * w + (x | 0)) * 4;
        const j = (r3 - 0.5) * 60 * jitter;
        const r = Math.min(255, Math.max(0, sd[p] + j)), g = Math.min(255, Math.max(0, sd[p + 1] + j)), b = Math.min(255, Math.max(0, sd[p + 2] + j));
        const len = size * params.length * (0.6 + r1 * 0.8);
        const a = ang + (r2 - 0.5) * 0.35;
        const ca = Math.cos(a), sa = Math.sin(a);
        // A gentle curve: the stroke bends toward the flow at its far end.
        const [ang2] = flowAt(x + ca * len / 2, y + sa * len / 2);
        const ex = x + ca * len / 2 + Math.cos(ang2) * len / 2, ey = y + sa * len / 2 + Math.sin(ang2) * len / 2;
        const lw = size * (0.7 + r1 * 0.5);
        const seg = [x - ca * len / 2, y - sa * len / 2, x + ca * len / 2, y + sa * len / 2, ex, ey];
        if (!batched) {
          ctx.strokeStyle = `rgb(${r | 0},${g | 0},${b | 0})`;
          ctx.globalAlpha = alpha;
          ctx.lineWidth = lw;
          ctx.beginPath(); ctx.moveTo(seg[0], seg[1]); ctx.quadraticCurveTo(seg[2], seg[3], seg[4], seg[5]); ctx.stroke();
          continue;
        }
        const wq = Math.max(1, Math.round(lw * 2) / 2);
        const key = ((r >> 3) << 10 | (g >> 3) << 5 | (b >> 3)) * 256 + wq * 2;
        let list = groups.get(key);
        if (!list) { list = []; groups.set(key, list); }
        list.push(seg);
        // Oil paint catches light on one side of the stroke.
        if (style === 'oil' && size > 3) {
          const sw = Math.max(1, Math.round(size * 0.18));
          let sl = shine.get(sw);
          if (!sl) { sl = []; shine.set(sw, sl); }
          sl.push([seg[0] - sa * size * 0.25, seg[1] + ca * size * 0.25, seg[2] - sa * size * 0.25, seg[3] + ca * size * 0.25]);
        }
      }
      if (!batched) return;
      ctx.globalAlpha = alpha;
      groups.forEach((list, key) => {
        const c = Math.floor(key / 256), wq = (key % 256) / 2;
        const r = ((c >> 10) & 31) * 8 + 4, g = ((c >> 5) & 31) * 8 + 4, b = (c & 31) * 8 + 4;
        ctx.strokeStyle = `rgb(${r},${g},${b})`;
        ctx.lineWidth = wq;
        ctx.beginPath();
        for (const sg of list) { ctx.moveTo(sg[0], sg[1]); ctx.quadraticCurveTo(sg[2], sg[3], sg[4], sg[5]); }
        ctx.stroke();
      });
      ctx.globalAlpha = 0.18;
      ctx.strokeStyle = '#ffffff';
      shine.forEach((list, sw) => {
        ctx.lineWidth = sw;
        ctx.beginPath();
        for (const sg of list) { ctx.moveTo(sg[0], sg[1]); ctx.lineTo(sg[2], sg[3]); }
        ctx.stroke();
      });
    };

    // Scale with the frame both ways, so a phone clip and a big photo get the same look.
    const base = params.brushSize * Math.max(0.45, Math.min(w, h) / 900);
    pass(base * 1.8, params.density * 0.6, false, 11);
    pass(base, params.density, false, 23);
    if (params.detail > 0) pass(Math.max(1.5, base * 0.45), params.density * 1.2, true, 37);
    ctx.globalAlpha = 1;

    if (params.canvas) {
      // Canvas weave: a faint cross-hatch of light and dark threads.
      ctx.save();
      ctx.globalAlpha = 0.07;
      ctx.fillStyle = '#000';
      for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1);
      ctx.fillStyle = '#fff';
      for (let x = 0; x < w; x += 4) ctx.fillRect(x, 0, 1, h);
      ctx.restore();
    }
    stampSeal(ctx, w, h, params);
  }

  function apply(ctx, source, w, h, params) {
    const flow = buildFlow(source, w, h);
    if (params.style === 'sumi-e' || params.style === 'splash ink') inkWash(ctx, source, w, h, params, flow);
    else paint(ctx, source, w, h, params, flow);
  }

  PF.Effects.register({
    id: 'brushwork',
    name: 'Ink Wash',
    tagline: 'An East-Asian ink wash painting on rice paper, with dry-brush strokes and a red seal.',
    accepts: ['image', 'video'],
    params: [
      { key: 'style', label: 'Medium', type: 'select', options: ['sumi-e', 'splash ink', 'oil', 'watercolor', 'marker'], default: 'sumi-e' },
      { key: 'empty', label: 'Empty paper', type: 'range', min: 0, max: 80, step: 1, default: 45, showIf: (p) => p.style === 'sumi-e' || p.style === 'splash ink' },
      { key: 'dryBrush', label: 'Dry brush strokes', type: 'range', min: 0, max: 100, step: 1, default: 50, showIf: (p) => p.style === 'sumi-e' || p.style === 'splash ink' },
      { key: 'brushSize', label: 'Brush size', type: 'range', min: 2, max: 30, step: 1, default: 9 },
      { key: 'length', label: 'Stroke length', type: 'range', min: 1, max: 8, step: 0.5, default: 3.5 },
      { key: 'density', label: 'Paint density', type: 'range', min: 20, max: 200, step: 5, default: 100 },
      { key: 'detail', label: 'Outlines and detail', type: 'range', min: 0, max: 100, step: 1, default: 55 },
      { key: 'colorJitter', label: 'Color variation', type: 'range', min: 0, max: 100, step: 1, default: 25, showIf: (p) => p.style !== 'sumi-e' && p.style !== 'splash ink' },
      { key: 'ink', label: 'Ink', type: 'color', default: '#1b1a19' },
      { key: 'paper', label: 'Paper', type: 'color', default: '#efe7d5' },
      { key: 'sealColor', label: 'Seal', type: 'color', default: '#c23a2b', showIf: (p) => !!p.seal },
      { key: 'seal', label: 'Red seal', type: 'toggle', default: true },
      { key: 'canvas', label: 'Canvas texture (oil)', type: 'toggle', default: false, showIf: (p) => p.style !== 'sumi-e' && p.style !== 'splash ink' },
    ],
    presets: {
      'sumi-e':     { style: 'sumi-e', empty: 45, dryBrush: 50, brushSize: 9, length: 3.5, density: 100, detail: 55, colorJitter: 25, ink: '#1b1a19', paper: '#efe7d5', sealColor: '#c23a2b', seal: true, canvas: false },
      'splash ink': { style: 'splash ink', empty: 34, dryBrush: 62, brushSize: 16, length: 4, density: 130, detail: 35, colorJitter: 25, ink: '#121212', paper: '#f1ead9', sealColor: '#b8302a', seal: true, canvas: false },
      impasto:      { style: 'oil', empty: 38, dryBrush: 60, brushSize: 16, length: 2, density: 140, detail: 30, colorJitter: 45, ink: '#1b1a19', paper: '#efe7d5', sealColor: '#c23a2b', seal: false, canvas: true },
      watercolor:   { style: 'watercolor', empty: 38, dryBrush: 60, brushSize: 12, length: 4, density: 160, detail: 40, colorJitter: 15, ink: '#1b1a19', paper: '#efe7d5', sealColor: '#c23a2b', seal: false, canvas: false },
    },
    apply,
  });
})();
