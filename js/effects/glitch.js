/**
 * effects/glitch.js
 * VHS: a worn home-video tape. The picture is re-recorded the way an
 * analog tape stores it -- sharp-ish brightness, smeared low-resolution
 * color -- then damaged: wobbling lines, rolling tracking-error bands, a
 * torn head-switching strip at the bottom, tape noise and dropouts, and a
 * blocky on-screen display (PLAY, date stamp, or a camcorder's REC dot and
 * battery). The old digital block-corruption glitch survives as the
 * "digital glitch" signal type and as an extra on top of tape.
 *
 * PROBLEM: a VHS look is mostly about WHERE the blur is: tape keeps
 * brightness fairly crisp but stores color at a fraction of the
 * resolution, so colors bleed sideways past edges. A plain blur or an RGB
 * split doesn't read as tape.
 * SOLUTION: split each scanline into brightness (Y) and two color
 * channels (I, Q). Blur only I and Q along the row with a running box
 * sum, shift them a few pixels right, and give Y a little edge
 * "sharpening" halo, which is what tape decks of the era did.
 *
 * PROBLEM: doing that per pixel at full resolution is slow, and a full
 * resolution frame looks too clean for tape anyway.
 * SOLUTION: work on a downscaled frame capped at 576 lines (a tape frame
 * never had more), with horizontal resolution cut further still, then
 * scale up with smoothing. The softness is part of the look and the pass
 * stays a few milliseconds.
 */
(function () {
  const workCache = {};
  const osdCache = {};

  // --- Digital glitch (the original module's look) -----------------------------------
  /**
   * PROBLEM: canvas has no per-channel offset primitive, so pulling red
   * and blue apart requires a manual pixel pass.
   * SOLUTION: read from an unmodified snapshot while writing into the live
   * buffer, and fold grain into the same pass.
   */
  function applyChannelShiftAndGrain(imgData, w, h, shift, grainAmount, seed) {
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
          const n = (PF.fx.hash(x, y, seed) - 0.5) * grainAmount * 2.2;
          r += n; g += n; b += n;
        }
        dst[i] = r; dst[i + 1] = g; dst[i + 2] = b;
      }
    }
  }

  function drawScanlines(ctx, w, h, opacityPct, spacing) {
    if (opacityPct <= 0) return;
    ctx.fillStyle = `rgba(0,0,0,${opacityPct / 100})`;
    for (let y = 0; y < h; y += spacing) ctx.fillRect(0, y, w, Math.max(1, Math.round(spacing / 3)));
  }

  /**
   * Copies a handful of seeded rectangles from elsewhere in the frame on
   * top of themselves, imitating corrupted video macroblocks.
   *
   * When a canvas draws from itself, the HTML spec treats the source as a
   * snapshot taken before the draw begins, so overlapping self-copies are
   * well-defined. Later blocks legitimately sample already-corrupted
   * regions, which gives the cascading "signal getting worse" look.
   */
  function corruptBlocks(ctx, w, h, count, blockSize, seed) {
    const rnd = PF.fx.rng(seed);
    for (let i = 0; i < count; i++) {
      const bw = Math.max(2, blockSize * (0.5 + rnd()));
      const bh = Math.max(2, blockSize * 0.25 * (0.5 + rnd()));
      const dx = rnd() * Math.max(1, w - bw);
      const dy = rnd() * Math.max(1, h - bh);
      const sx = rnd() * Math.max(1, w - bw);
      const sy = rnd() * Math.max(1, h - bh);
      ctx.drawImage(ctx.canvas, sx, sy, bw, bh, dx, dy, bw, bh);
    }
  }

  // --- Tape ------------------------------------------------------------------------------
  // Reused per-row buffers (resized when the work width changes).
  let rowY = null, rowI = null, rowQ = null, sumI = null, sumQ = null;

  function ensureRows(n) {
    if (rowY && rowY.length === n) return;
    rowY = new Float32Array(n); rowI = new Float32Array(n); rowQ = new Float32Array(n);
    sumI = new Float32Array(n + 1); sumQ = new Float32Array(n + 1);
  }

  /**
   * Re-records the frame through a simulated tape, in place on `img`.
   * t is seconds (0 for stills), seed changes every video frame.
   */
  function tapePass(img, ww, hh, p, t, seed, still) {
    const d = img.data;
    const src = new Uint8ClampedArray(d);
    ensureRows(ww);
    const bleed = p.bleed / 100, track = p.tracking / 100, wob = p.wobble / 100, noise = p.grain / 100;
    const chromaR = Math.max(1, Math.round(1 + bleed * ww * 0.012));
    const chromaShift = Math.round(bleed * ww * 0.012);
    const hs = track > 0 ? Math.max(3, Math.round(hh * (0.022 + track * 0.025))) : 0; // head-switch rows
    const fade = p.fade / 100;

    // Tracking bands: one main band that rolls down the picture on video,
    // and a fainter one when the damage is heavy.
    const bands = [];
    if (track > 0) {
      const speed = 0.07;
      const pos0 = still ? 0.68 : ((t * speed) % 1.25) - 0.1;
      bands.push({ c: pos0 * hh, half: hh * (0.012 + track * 0.035), k: track });
      if (track > 0.45) {
        const pos1 = still ? 0.22 : ((t * speed * 0.6 + 0.55) % 1.3) - 0.15;
        bands.push({ c: pos1 * hh, half: hh * (0.006 + track * 0.015), k: track * 0.6 });
      }
    }
    // A slow sideways drift of the whole picture plus fast line jitter.
    const wobAmp = wob * ww * 0.006;
    const skew = still ? 0 : Math.sin(t * 0.9) * wob * ww * 0.002;

    for (let y = 0; y < hh; y++) {
      // Horizontal offset of this row.
      // Jitter is smooth noise (interpolated every 6 rows) so edges bend
      // like a stretched tape instead of zig-zagging row by row.
      const yk = y / 6, k0 = Math.floor(yk), kf = yk - k0;
      const jit = PF.fx.hash(k0, 7, seed) * (1 - kf) + PF.fx.hash(k0 + 1, 7, seed) * kf;
      let off = Math.sin(y * 0.03 + t * 3.1) * wobAmp * 0.7 + (jit - 0.5) * wobAmp * 1.6 + skew;
      let band = 0;
      for (const b of bands) {
        const dd = Math.abs(y - b.c);
        if (dd < b.half) {
          const f = 1 - dd / b.half;
          band = Math.max(band, f * b.k);
          off += (PF.fx.hash(y >> 1, 11, seed) - 0.35) * f * b.k * ww * 0.07;
        }
      }
      let torn = 0;
      if (hs && y >= hh - hs) {
        torn = (y - (hh - hs)) / hs;
        off += ww * (0.03 + torn * torn * 0.12) + (PF.fx.hash(y, 3, seed) - 0.5) * ww * 0.03;
      }
      const o = Math.round(off);

      // Gather the row in YIQ.
      const row = y * ww * 4;
      for (let x = 0; x < ww; x++) {
        const xs = x - o;
        if (xs < 0 || xs >= ww) { rowY[x] = 10; rowI[x] = 0; rowQ[x] = 0; continue; }
        const q = row + xs * 4;
        const r = src[q], g = src[q + 1], b = src[q + 2];
        rowY[x] = 0.299 * r + 0.587 * g + 0.114 * b;
        rowI[x] = 0.596 * r - 0.274 * g - 0.322 * b;
        rowQ[x] = 0.211 * r - 0.523 * g + 0.312 * b;
      }
      // Running sums for the chroma box blur.
      sumI[0] = 0; sumQ[0] = 0;
      for (let x = 0; x < ww; x++) { sumI[x + 1] = sumI[x] + rowI[x]; sumQ[x + 1] = sumQ[x] + rowQ[x]; }

      // Dropout: a short white streak where the tape lost its coating.
      let s0 = -1, s1 = -1;
      const pDrop = noise * 0.02 + band * 0.25;
      if (PF.fx.hash(y, 19, seed) < pDrop) {
        s0 = Math.floor(PF.fx.hash(y, 23, seed) * ww);
        s1 = s0 + Math.round(ww * (0.02 + PF.fx.hash(y, 29, seed) * 0.12));
      }
      // Faint per-row color wander, stronger in damaged rows.
      const wanderI = (PF.fx.hash(y >> 2, 31, seed) - 0.5) * (6 + 30 * band) * noise;
      const nAmt = noise * 46 + band * 70 + torn * 60;

      for (let x = 0; x < ww; x++) {
        // Chroma: box blur, shifted right.
        const cx = x - chromaShift;
        const a = Math.max(0, cx - chromaR), b2 = Math.min(ww, cx + chromaR + 1);
        let I = 0, Q = 0;
        if (b2 > a) { I = (sumI[b2] - sumI[a]) / (b2 - a); Q = (sumQ[b2] - sumQ[a]) / (b2 - a); }
        // Luma: a little edge halo (the deck's sharpening circuit).
        const yl = rowY[x > 1 ? x - 2 : 0], yr = rowY[x < ww - 2 ? x + 2 : ww - 1];
        let Y = rowY[x] + (rowY[x] - (yl + yr) * 0.5) * 0.55;
        // Tape tone: lifted blacks, softer whites, reds a touch hot.
        Y = 14 + fade * 18 + Y * (0.86 - fade * 0.12);
        I = I * (1.12 - fade * 0.55) + wanderI + fade * 4;
        Q = Q * (0.9 - fade * 0.45) - fade * 5;
        if (torn > 0) { I *= 1 - torn * 0.8; Q *= 1 - torn * 0.8; }
        // Tape noise: fine hiss plus brighter speckles in damaged rows.
        const hN = PF.fx.hash(x, y, seed);
        Y += (hN - 0.5) * nAmt;
        if (band > 0 && hN > 1 - band * 0.06) Y += 120;
        if (x >= s0 && x < s1) Y = Y * 0.3 + 200 * (1 - Math.abs((x - s0) / (s1 - s0) - 0.5));
        const p4 = (y * ww + x) * 4;
        d[p4] = Y + 0.956 * I + 0.621 * Q;
        d[p4 + 1] = Y - 0.272 * I - 0.647 * Q;
        d[p4 + 2] = Y - 1.106 * I + 1.703 * Q;
      }
    }
  }

  // --- On-screen display -------------------------------------------------------------------
  /**
   * PROBLEM: smooth anti-aliased text looks like a modern overlay, not a
   * tape deck's character generator.
   * SOLUTION: draw the display on a canvas a few times smaller than the
   * output and scale it up with smoothing OFF, so every letter is made of
   * chunky square pixels.
   */
  function drawOSD(ctx, w, h, p, timeMs, still) {
    if (p.osd === 'none') return;
    const px = Math.max(2, Math.round(3 * PF.fx.frameScale(w, h) * (w > h ? h : w) / 600));
    const ow = Math.ceil(w / px), oh = Math.ceil(h / px);
    const c = PF.canvas.scratchCanvas(osdCache, ow, oh);
    const o = c.getContext('2d');
    o.clearRect(0, 0, ow, oh);
    const fs = Math.max(9, Math.round(Math.min(ow, oh) * 0.055));
    o.font = `700 ${fs}px ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace`;
    o.textBaseline = 'top';
    const m = Math.round(fs * 1.1);
    const sec = still ? 754 : 754 + Math.floor(timeMs / 1000);
    const blink = still || Math.floor(timeMs / 600) % 2 === 0;

    const text = (s, x, y, align, color) => {
      o.textAlign = align || 'left';
      o.fillStyle = 'rgba(0,0,0,0.55)';
      o.fillText(s, x + 1, y + 1);
      o.fillStyle = color || '#f4f4ee';
      o.fillText(s, x, y);
    };
    const hh = String(Math.floor(sec / 3600)), mm = String(Math.floor(sec / 60) % 60).padStart(2, '0'), ss = String(sec % 60).padStart(2, '0');
    const stamp = (p.stamp || '').toUpperCase();

    if (p.osd === 'camcorder') {
      // REC dot, battery, timecode, date and clock.
      if (blink) {
        o.fillStyle = '#ff2a1e';
        o.beginPath(); o.arc(m + fs * 0.45, m + fs * 0.48, fs * 0.42, 0, Math.PI * 2); o.fill();
      }
      text('REC', m + fs * 1.15, m);
      const bw = fs * 2.1, bh = fs * 0.9, bx = ow - m - bw, by = m + fs * 0.05;
      o.fillStyle = 'rgba(0,0,0,0.55)'; o.fillRect(bx + 1, by + 1, bw, bh);
      o.strokeStyle = '#f4f4ee'; o.lineWidth = Math.max(1, fs / 9);
      o.strokeRect(bx, by, bw, bh);
      o.fillStyle = '#f4f4ee'; o.fillRect(bx - fs * 0.18, by + bh * 0.3, fs * 0.18, bh * 0.4);
      for (let i = 0; i < 2; i++) o.fillRect(bx + bw - (i + 1) * bw * 0.3 - 2, by + 2, bw * 0.26, bh - 4);
      text(`${hh}:${mm}:${ss}`, m, oh - m - fs * 2.3);
      text('SP', m, oh - m - fs);
      text(stamp, ow - m, oh - m - fs * 2.3, 'right');
      const clock = still ? 'PM 8:24' : `PM 8:${String(24 + Math.floor(sec / 60) % 36).padStart(2, '0')}`;
      text(clock, ow - m, oh - m - fs, 'right');
    } else if (p.osd === 'play') {
      if (blink) text('PLAY ▶', m, m);
      text('SP', m, oh - m - fs);
      text(stamp, ow - m, oh - m - fs, 'right');
    } else if (p.osd === 'tracking') {
      text('TRACKING', ow / 2, oh * 0.78, 'center');
      const n = 14, bw = fs * 0.5, gap = fs * 0.18, total = n * bw + (n - 1) * gap;
      const lit = still ? 9 : 4 + Math.floor((timeMs / 300) % 10);
      for (let i = 0; i < n; i++) {
        o.fillStyle = 'rgba(0,0,0,0.55)';
        o.fillRect(ow / 2 - total / 2 + i * (bw + gap) + 1, oh * 0.78 + fs * 1.3 + 1, bw, fs * 0.7);
        o.fillStyle = i < lit ? '#f4f4ee' : 'rgba(244,244,238,0.25)';
        o.fillRect(ow / 2 - total / 2 + i * (bw + gap), oh * 0.78 + fs * 1.3, bw, fs * 0.7);
      }
      text('PLAY ▶', m, m);
      text(stamp, ow - m, oh - m - fs, 'right');
    }
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = 0.92;
    ctx.drawImage(c, 0, 0, ow, oh, 0, 0, ow * px, oh * px);
    ctx.restore();
  }

  function apply(ctx, source, w, h, params, timeMs, info) {
    const still = !info || info.isStatic;
    const t = still ? 0 : timeMs / 1000;
    const seed = still ? (params.seed || 1) : Math.floor(timeMs / 33);
    ctx.clearRect(0, 0, w, h);

    if (params.signal === 'digital glitch') {
      ctx.drawImage(source, 0, 0, w, h);
      if (params.blockCorruption > 0) corruptBlocks(ctx, w, h, Math.round(params.blockCorruption), params.blockSize, seed);
      if (params.shift > 0 || params.grain > 0) {
        const imgData = ctx.getImageData(0, 0, w, h);
        applyChannelShiftAndGrain(imgData, w, h, params.shift, params.grain * 0.5, seed);
        ctx.putImageData(imgData, 0, 0);
      }
      drawScanlines(ctx, w, h, params.scanlineOpacity, params.scanlineSpacing);
      drawOSD(ctx, w, h, params, timeMs, still);
      return;
    }

    // Tape: downscale to tape resolution, re-record, scale back up soft.
    const soft = params.softness / 100;
    const hh = Math.max(32, Math.min(576, Math.round(h * (1 - soft * 0.65))));
    const ww = Math.max(32, Math.round(w * (hh / h) * (1 - soft * 0.45)));
    const c = PF.canvas.scratchCanvas(workCache, ww, hh);
    const cx = c.getContext('2d', { willReadFrequently: true });
    cx.imageSmoothingEnabled = true;
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(source, 0, 0, ww, hh);
    if (params.blockCorruption > 0) {
      corruptBlocks(cx, ww, hh, Math.round(params.blockCorruption), params.blockSize * (ww / w), seed);
    }
    const img = cx.getImageData(0, 0, ww, hh);
    tapePass(img, ww, hh, params, t, seed, still);
    cx.putImageData(img, 0, 0);

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(c, 0, 0, w, h);
    ctx.restore();

    // Extra RGB split on request (off by default for tape).
    if (params.shift > 0) {
      const imgData = ctx.getImageData(0, 0, w, h);
      applyChannelShiftAndGrain(imgData, w, h, params.shift, 0, seed);
      ctx.putImageData(imgData, 0, 0);
    }
    // Faint field lines and a soft CRT-ish vignette.
    drawScanlines(ctx, w, h, params.scanlineOpacity, params.scanlineSpacing);
    const vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) * 0.6);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.38)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);
    drawOSD(ctx, w, h, params, timeMs, still);
  }

  PF.Effects.register({
    id: 'glitch',
    name: 'VHS',
    tagline: 'A worn home-video tape: bleeding color, tracking bands, tape noise and a blocky date stamp.',
    accepts: ['image', 'video'],
    params: [
      { key: 'signal', label: 'Signal', type: 'select', options: ['tape', 'digital glitch'], default: 'tape' },
      { key: 'bleed', label: 'Color bleed', type: 'range', min: 0, max: 100, step: 1, default: 55 },
      { key: 'tracking', label: 'Tracking damage', type: 'range', min: 0, max: 100, step: 1, default: 35 },
      { key: 'wobble', label: 'Line wobble', type: 'range', min: 0, max: 100, step: 1, default: 35 },
      { key: 'softness', label: 'Tape softness', type: 'range', min: 0, max: 100, step: 1, default: 55 },
      { key: 'fade', label: 'Faded color', type: 'range', min: 0, max: 100, step: 1, default: 15 },
      { key: 'grain', label: 'Tape noise', type: 'range', min: 0, max: 100, step: 1, default: 30 },
      { key: 'osd', label: 'On-screen display', type: 'select', options: ['play', 'camcorder', 'tracking', 'none'], default: 'play' },
      { key: 'stamp', label: 'Date stamp', type: 'text', default: 'JAN 01 1998' },
      { key: 'scanlineOpacity', label: 'Scanlines', type: 'range', min: 0, max: 100, step: 1, default: 12 },
      { key: 'scanlineSpacing', label: 'Scanline spacing', type: 'range', min: 2, max: 16, step: 1, default: 3 },
      { key: 'shift', label: 'Extra RGB split', type: 'range', min: 0, max: 30, step: 1, default: 0 },
      { key: 'blockCorruption', label: 'Block corruption', type: 'range', min: 0, max: 20, step: 1, default: 0 },
      { key: 'blockSize', label: 'Block size', type: 'range', min: 8, max: 80, step: 1, default: 30 },
      { key: 'seed', label: 'Damage pattern', type: 'range', min: 1, max: 99, step: 1, default: 7 },
    ],
    presets: {
      'home tape':      { signal: 'tape', fade: 15, bleed: 55, tracking: 35, wobble: 35, softness: 55, grain: 30, osd: 'play', stamp: 'JAN 01 1998', scanlineOpacity: 12, scanlineSpacing: 3, shift: 0, blockCorruption: 0, blockSize: 30, seed: 7 },
      'worn rental':    { signal: 'tape', fade: 60, bleed: 85, tracking: 80, wobble: 70, softness: 75, grain: 65, osd: 'tracking', stamp: 'SEP 14 1994', scanlineOpacity: 18, scanlineSpacing: 3, shift: 0, blockCorruption: 0, blockSize: 30, seed: 21 },
      camcorder:        { signal: 'tape', fade: 5, bleed: 45, tracking: 12, wobble: 20, softness: 45, grain: 22, osd: 'camcorder', stamp: 'DEC 25 1996', scanlineOpacity: 10, scanlineSpacing: 3, shift: 0, blockCorruption: 0, blockSize: 30, seed: 3 },
      'digital glitch': { signal: 'digital glitch', fade: 0, bleed: 0, tracking: 0, wobble: 0, softness: 0, grain: 15, osd: 'none', stamp: 'JAN 01 1998', scanlineOpacity: 10, scanlineSpacing: 4, shift: 14, blockCorruption: 10, blockSize: 50, seed: 9 },
    },
    apply,
  });
})();
