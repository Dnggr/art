/**
 * effects/dither.js
 * Pocket LCD: the picture is shown the way an old low-resolution screen
 * would show it -- by default a four-shade green-tinted handheld LCD in a
 * plastic case: a coarse grid of dithered pixels with visible gaps
 * between the liquid-crystal cells, each dark cell casting a faint shadow
 * onto the backing, and slow pixels that smear (ghost) on video. Other
 * presets swap the screen and its housing: a one-bit desktop window, a
 * four-color PC monitor, and a grey e-ink reader.
 *
 * Dithering is done on the low-resolution grid with one of two classic
 * algorithms:
 *   - Bayer (ordered): every pixel is compared against a fixed 4x4
 *     threshold tile. No pixel depends on any other, so it's fast and
 *     stable on video (no crawling noise).
 *   - Floyd-Steinberg (error diffusion): each pixel's rounding error is
 *     pushed into its unprocessed neighbors -- more organic, but noisier
 *     from frame to frame.
 *
 * PROBLEM: drawing hundreds of small rectangles (one per LCD cell, plus
 * gaps and shadows) with fillRect every video frame is slow.
 * SOLUTION: the screen area is written in one ImageData pass using
 * per-column and per-row lookup tables (which cell, is this a gap, which
 * cell casts a shadow here). The case/bezel around it is vector-drawn once
 * per size and frame style and reused.
 */
(function () {
  const workCache = {}, bezelCache = {};
  let bezelKey = '';
  let ghost = null, ghostKey = '';

  // Classic 4x4 Bayer threshold matrix (values 0-15), normalized to (0,1)
  // on use. Exactly half its cells are above 0.5, so flat 50% grey dithers
  // into a clean checkerboard.
  const BAYER4 = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
  const bayer = (x, y) => (BAYER4[y & 3][x & 3] + 0.5) / 16;

  // Palettes, dark to light. 'grey' palettes are indexed by brightness;
  // 'color' palettes pick the nearest color.
  const PALETTES = {
    'pocket green': { kind: 'grey', colors: ['#1f3a1c', '#4a6b27', '#8ba33a', '#b9c97a'], back: '#c3d189' },
    '1-bit': { kind: 'grey', colors: ['#141414', '#f1efe6'], back: '#f1efe6' },
    'four-color': { kind: 'color', colors: ['#000000', '#55ffff', '#ff55ff', '#ffffff'], back: '#000000' },
    'e-ink grey': { kind: 'grey', colors: null, back: '#e4e2da' },
    'rgb levels': { kind: 'rgb', colors: null, back: '#000000' },
  };

  function rgbList(hexes) { return hexes.map(PF.fx.hexToRgb); }

  /** Draws the housing around the screen and returns the screen rect. */
  function layout(w, h, frame) {
    const m = Math.min(w, h);
    if (frame === 'handheld') {
      const mo = m * 0.05, pg = m * 0.075;
      const glass = { x: mo, y: mo, w: w - 2 * mo, h: h - 2 * mo };
      return { glass, lcd: { x: glass.x + pg * 1.25, y: glass.y + pg * 1.1, w: glass.w - pg * 2.5, h: glass.h - pg * 2.4 } };
    }
    if (frame === 'window') {
      const mo = m * 0.06, bar = Math.max(10, m * 0.05);
      const win = { x: mo, y: mo, w: w - 2 * mo - m * 0.012, h: h - 2 * mo - m * 0.012 };
      return { glass: win, bar, lcd: { x: win.x + 2, y: win.y + bar + 2, w: win.w - 4, h: win.h - bar - 4 } };
    }
    if (frame === 'monitor') {
      const mo = m * 0.07;
      const glass = { x: mo, y: mo, w: w - 2 * mo, h: h - 2 * mo - m * 0.05 };
      const pg = m * 0.045;
      return { glass, lcd: { x: glass.x + pg, y: glass.y + pg, w: glass.w - 2 * pg, h: glass.h - 2 * pg } };
    }
    if (frame === 'e-reader') {
      const mo = m * 0.07;
      const glass = { x: mo * 0.35, y: mo * 0.35, w: w - mo * 0.7, h: h - mo * 0.7 };
      return { glass, lcd: { x: mo, y: mo * 1.1, w: w - 2 * mo, h: h - mo * 2.6 } };
    }
    return { glass: { x: 0, y: 0, w, h }, lcd: { x: 0, y: 0, w, h } };
  }

  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }

  function drawBezel(w, h, frame, L, back) {
    const c = PF.canvas.scratchCanvas(bezelCache, w, h).getContext('2d');
    const m = Math.min(w, h), g = L.glass;
    c.clearRect(0, 0, w, h);
    if (frame === 'handheld') {
      // Plastic body: soft vertical light falloff plus a fine molded texture.
      const grad = c.createLinearGradient(0, 0, w * 0.3, h);
      grad.addColorStop(0, '#d9d6cd'); grad.addColorStop(1, '#b9b5aa');
      c.fillStyle = grad; c.fillRect(0, 0, w, h);
      const img = c.getImageData(0, 0, w, h), d = img.data;
      for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p += 4) {
        const n = (PF.fx.hash(x, y, 17) - 0.5) * 10;
        d[p] += n; d[p + 1] += n; d[p + 2] += n;
      }
      c.putImageData(img, 0, 0);
      // Screen surround: dark tinted glass, rounded, with a thin highlight.
      roundRect(c, g.x, g.y, g.w, g.h, m * 0.035);
      c.fillStyle = '#4b4f5c'; c.fill();
      c.strokeStyle = 'rgba(0,0,0,0.35)'; c.lineWidth = Math.max(1, m * 0.004); c.stroke();
      c.strokeStyle = 'rgba(255,255,255,0.12)'; c.lineWidth = Math.max(1, m * 0.002);
      roundRect(c, g.x + m * 0.004, g.y + m * 0.004, g.w - m * 0.008, g.h - m * 0.008, m * 0.03); c.stroke();
      // Recessed LCD well.
      const l = L.lcd, e = Math.max(1, m * 0.006);
      c.fillStyle = '#2d3027'; c.fillRect(l.x - e, l.y - e, l.w + 2 * e, l.h + 2 * e);
      // Power LED and a printed label under the screen.
      const ly = g.y + g.h - (g.y + g.h - (l.y + l.h)) / 2;
      const r = Math.max(2, m * 0.009);
      const lx = g.x + m * 0.045;
      c.fillStyle = '#e8312a'; c.shadowColor = '#ff4a3a'; c.shadowBlur = r * 2.5;
      c.beginPath(); c.arc(lx, ly, r, 0, Math.PI * 2); c.fill();
      c.shadowBlur = 0;
      c.fillStyle = 'rgba(220,222,230,0.75)';
      c.font = `600 ${Math.max(7, m * 0.022)}px system-ui, sans-serif`;
      c.textBaseline = 'middle';
      c.fillText('POWER', lx + r * 2.2, ly);
      c.textAlign = 'right';
      c.font = `italic 700 ${Math.max(7, m * 0.026)}px system-ui, sans-serif`;
      c.fillText('LIQUID CRYSTAL DISPLAY', g.x + g.w - m * 0.045, ly);
    } else if (frame === 'window') {
      // Desktop: checker pattern, then a window with a striped title bar.
      c.fillStyle = '#f1efe6'; c.fillRect(0, 0, w, h);
      const s = Math.max(1, Math.round(m / 300));
      c.fillStyle = '#141414';
      for (let y = 0; y < h; y += s) for (let x = ((y / s) & 1) * s; x < w; x += 2 * s) c.fillRect(x, y, s, s);
      const sh = Math.round(m * 0.012);
      c.fillRect(g.x + sh, g.y + sh, g.w, g.h);
      c.fillStyle = '#f1efe6'; c.fillRect(g.x, g.y, g.w, g.h);
      c.strokeStyle = '#141414'; c.lineWidth = 2; c.strokeRect(g.x + 1, g.y + 1, g.w - 2, g.h - 2);
      const bar = L.bar;
      c.fillStyle = '#141414';
      for (let y = g.y + bar * 0.2; y < g.y + bar * 0.85; y += Math.max(2, bar / 7)) c.fillRect(g.x + 4, y, g.w - 8, 1);
      c.fillRect(g.x, g.y + bar, g.w, 2);
      // Close box and title plate.
      const bs = bar * 0.55;
      c.fillStyle = '#f1efe6'; c.fillRect(g.x + bar * 0.6 - 2, g.y + (bar - bs) / 2 - 2, bs + 4, bs + 4);
      c.strokeRect(g.x + bar * 0.6, g.y + (bar - bs) / 2, bs, bs);
      c.font = `700 ${Math.max(8, bar * 0.55)}px system-ui, sans-serif`;
      const title = 'untitled.pic', tw = c.measureText(title).width + bar * 0.8;
      c.fillRect(g.x + (g.w - tw) / 2, g.y + 3, tw, bar - 5);
      c.fillStyle = '#141414'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(title, g.x + g.w / 2, g.y + bar / 2 + 1);
    } else if (frame === 'monitor') {
      // Beige CRT case with a dark curved-glass surround and a badge strip.
      const grad = c.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, '#ddd4bd'); grad.addColorStop(1, '#c4b99d');
      c.fillStyle = grad; c.fillRect(0, 0, w, h);
      roundRect(c, g.x, g.y, g.w, g.h, m * 0.045);
      c.fillStyle = '#1b1c1e'; c.fill();
      c.strokeStyle = 'rgba(0,0,0,0.3)'; c.lineWidth = m * 0.01; c.stroke();
      const by = g.y + g.h + (h - g.y - g.h) / 2;
      c.fillStyle = '#7a7260'; c.fillRect(g.x, by - 1, g.w * 0.25, 2);
      c.fillStyle = '#3fbf4f'; c.beginPath(); c.arc(g.x + g.w - m * 0.03, by, Math.max(2, m * 0.007), 0, Math.PI * 2); c.fill();
    } else if (frame === 'e-reader') {
      roundRect(c, g.x, g.y, g.w, g.h, m * 0.05);
      const grad = c.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#3a3a3d'); grad.addColorStop(1, '#232325');
      c.fillStyle = grad; c.fill();
      const l = L.lcd;
      c.fillStyle = back; c.fillRect(l.x, l.y, l.w, l.h);
      // Page-turn bar under the screen.
      const by = l.y + l.h + (g.y + g.h - l.y - l.h) / 2;
      roundRect(c, w / 2 - m * 0.08, by - m * 0.008, m * 0.16, m * 0.016, m * 0.008);
      c.fillStyle = '#4a4a4e'; c.fill();
    }
  }

  function apply(ctx, source, w, h, params, timeMs, info) {
    const pal = PALETTES[params.palette] || PALETTES['pocket green'];
    const frame = params.frame;
    const L = layout(w, h, frame);
    const LW = Math.max(4, Math.round(L.lcd.w)), LH = Math.max(4, Math.round(L.lcd.h));
    const levels = Math.max(2, Math.round(params.levels));

    // Palette as RGB arrays.
    let cols;
    if (params.palette === 'e-ink grey') {
      cols = [];
      for (let k = 0; k < levels; k++) { const t = k / (levels - 1), v = 38 + t * (226 - 38); cols.push([v, v * 0.995, v * 0.965]); }
    } else if (pal.colors) cols = rgbList(pal.colors);
    const back = PF.fx.hexToRgb(pal.back);

    // Logical grid: the number of LCD cells across, rows from the aspect.
    // PROBLEM: a non-integer cell size makes the gaps between cells land
    // unevenly (some cells get a gap line, neighbours don't).
    // SOLUTION: snap to a whole number of screen pixels per cell and center
    // the screen in its well; the few leftover pixels show the backing.
    const want = Math.max(8, Math.round(params.res));
    const cpx = Math.max(1, Math.round(LW / want));
    const gw = Math.max(8, Math.floor(LW / cpx)), gh = Math.max(8, Math.floor(LH / cpx));
    const lw = gw * cpx, lh = gh * cpx;
    const lx = Math.round(L.lcd.x + (LW - lw) / 2), ly = Math.round(L.lcd.y + (LH - lh) / 2);

    // Cover-crop the source into the screen aspect.
    const sW = source.videoWidth || source.width, sH = source.videoHeight || source.height;
    const k = Math.max(gw / sW, gh / sH);
    const cw = gw / k, ch = gh / k;
    const work = PF.canvas.scratchCanvas(workCache, gw, gh);
    const wctx = work.getContext('2d', { willReadFrequently: true });
    wctx.imageSmoothingEnabled = true; wctx.imageSmoothingQuality = 'high';
    wctx.drawImage(source, (sW - cw) / 2, (sH - ch) / 2, cw, ch, 0, 0, gw, gh);
    const sd = wctx.getImageData(0, 0, gw, gh).data;
    const n = gw * gh;

    // Target colors per cell (float RGB).
    const target = new Float32Array(n * 3);
    const dark = new Float32Array(n); // 0..1 how dark each cell is (for shadows)
    if (pal.kind === 'grey') {
      const Lm = new Float32Array(n);
      for (let i = 0, p = 0; i < n; i++, p += 4) Lm[i] = (sd[p] * 0.299 + sd[p + 1] * 0.587 + sd[p + 2] * 0.114) / 255;
      PF.fx.stretchTones(Lm, params.contrast / 100);
      const N = cols.length;
      if (params.mode === 'floyd') {
        for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
          const i = y * gw + x, v = Math.min(1, Math.max(0, Lm[i]));
          const idx = Math.round(v * (N - 1)), err = Lm[i] - idx / (N - 1);
          Lm[i] = idx;
          if (x + 1 < gw) Lm[i + 1] += err * 7 / 16;
          if (y + 1 < gh) { if (x) Lm[i + gw - 1] += err * 3 / 16; Lm[i + gw] += err * 5 / 16; if (x + 1 < gw) Lm[i + gw + 1] += err / 16; }
        }
      } else {
        for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
          const i = y * gw + x, c = Math.min(1, Math.max(0, Lm[i])) * (N - 1), f = Math.floor(c);
          Lm[i] = Math.min(N - 1, f + (c - f > bayer(x, y) ? 1 : 0));
        }
      }
      for (let i = 0; i < n; i++) {
        const c = cols[Lm[i]];
        target[i * 3] = c[0]; target[i * 3 + 1] = c[1]; target[i * 3 + 2] = c[2];
        dark[i] = 1 - Lm[i] / (N - 1);
      }
    } else if (pal.kind === 'color') {
      // Nearest palette color, after an ordered or diffused offset in RGB.
      const buf = new Float32Array(n * 3);
      for (let i = 0, p = 0; i < n; i++, p += 4) {
        // Mild contrast boost so a small palette catches the subject.
        for (let c = 0; c < 3; c++) buf[i * 3 + c] = (sd[p + c] - 128) * (1 + params.contrast / 200) + 128;
      }
      const nearest = (r, g, b) => {
        let best = 0, bd = 1e12;
        for (let q = 0; q < cols.length; q++) {
          const dr = r - cols[q][0], dg = g - cols[q][1], db = b - cols[q][2];
          const dd = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
          if (dd < bd) { bd = dd; best = q; }
        }
        return best;
      };
      for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
        const i = y * gw + x, o = (bayer(x, y) - 0.5) * 150;
        const floyd = params.mode === 'floyd';
        const r = buf[i * 3] + (floyd ? 0 : o), g = buf[i * 3 + 1] + (floyd ? 0 : o), b = buf[i * 3 + 2] + (floyd ? 0 : o);
        const q = nearest(r, g, b), c = cols[q];
        target[i * 3] = c[0]; target[i * 3 + 1] = c[1]; target[i * 3 + 2] = c[2];
        dark[i] = 1 - (c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114) / 255;
        if (floyd) {
          for (let ch2 = 0; ch2 < 3; ch2++) {
            const err = buf[i * 3 + ch2] - c[ch2];
            if (x + 1 < gw) buf[(i + 1) * 3 + ch2] += err * 7 / 16;
            if (y + 1 < gh) { if (x) buf[(i + gw - 1) * 3 + ch2] += err * 3 / 16; buf[(i + gw) * 3 + ch2] += err * 5 / 16; if (x + 1 < gw) buf[(i + gw + 1) * 3 + ch2] += err / 16; }
          }
        }
      }
    } else {
      // Free per-channel levels (the old color dither).
      const step = 255 / (levels - 1);
      const buf = new Float32Array(n * 3);
      for (let i = 0, p = 0; i < n; i++, p += 4) for (let c = 0; c < 3; c++) buf[i * 3 + c] = sd[p + c];
      for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
        const i = y * gw + x;
        for (let c = 0; c < 3; c++) {
          const j = i * 3 + c, old = buf[j];
          let v;
          if (params.mode === 'floyd') {
            v = Math.max(0, Math.min(levels - 1, Math.round(old / step))) * step;
            const err = old - v;
            if (x + 1 < gw) buf[j + 3] += err * 7 / 16;
            if (y + 1 < gh) { if (x) buf[j + (gw - 1) * 3] += err * 3 / 16; buf[j + gw * 3] += err * 5 / 16; if (x + 1 < gw) buf[j + (gw + 1) * 3] += err / 16; }
          } else {
            const cc = (old / 255) * (levels - 1), f = Math.floor(cc);
            v = Math.max(0, Math.min(levels - 1, f + (cc - f > bayer(x, y) ? 1 : 0))) * step;
          }
          target[j] = v;
        }
        dark[i] = 1 - (target[i * 3] * 0.299 + target[i * 3 + 1] * 0.587 + target[i * 3 + 2] * 0.114) / 255;
      }
    }

    // Ghosting: slow liquid crystals ease toward the new frame (video only).
    const gKey = gw + 'x' + gh + ':' + params.palette;
    const isVideo = info && !info.isStatic;
    const gAmt = params.ghost / 100;
    if (!ghost || ghostKey !== gKey || !isVideo || gAmt <= 0) { ghost = new Float32Array(target); ghostKey = gKey; }
    else {
      const keep = 0.75 * gAmt;
      for (let j = 0; j < ghost.length; j++) ghost[j] += (target[j] - ghost[j]) * (1 - keep);
    }
    const disp = ghost;

    // Housing.
    const bKey = w + 'x' + h + ':' + frame + ':' + pal.back + ':' + params.palette;
    if (bKey !== bezelKey) { drawBezel(w, h, frame, L, pal.back); bezelKey = bKey; }
    ctx.clearRect(0, 0, w, h);
    if (frame !== 'none') ctx.drawImage(bezelCache.canvas, 0, 0);

    // Screen pixels via lookup tables.
    // Gap width in whole pixels at the right/bottom of each cell.
    const gapPx = params.grid > 0 ? Math.max(1, Math.round(cpx * (params.grid / 100) * 0.3)) : 0;
    const gap = cpx > 1 ? Math.min(cpx - 1, gapPx) / cpx : 0;
    const shadowOff = 0.22, shadowAmt = (pal.kind === 'grey' && params.palette !== 'e-ink grey') ? 0.35 * (params.grid / 100 + 0.4) : 0;
    const colOf = new Int32Array(lw), colGap = new Uint8Array(lw), colSh = new Int32Array(lw);
    for (let x = 0; x < lw; x++) {
      const f = (x + 0.5) / cpx, c = Math.min(gw - 1, (x / cpx) | 0);
      colOf[x] = c; colGap[x] = (x % cpx) >= cpx - Math.round(gap * cpx) ? 1 : 0;
      colSh[x] = Math.max(0, Math.min(gw - 1, (f - shadowOff) | 0));
    }
    const rowOf = new Int32Array(lh), rowGap = new Uint8Array(lh), rowSh = new Int32Array(lh);
    for (let y = 0; y < lh; y++) {
      const f = (y + 0.5) / cpx, r = Math.min(gh - 1, (y / cpx) | 0);
      rowOf[y] = r; rowGap[y] = (y % cpx) >= cpx - Math.round(gap * cpx) ? 1 : 0;
      rowSh[y] = Math.max(0, Math.min(gh - 1, (f - shadowOff) | 0));
    }
    const img = ctx.createImageData(lw, lh);
    const d32 = new Uint32Array(img.data.buffer);
    // Gaps show the backing; on light LCDs the backing is a touch darker
    // than the "off" pixels, on dark screens it is near black.
    const bk = pal.kind === 'grey' ? back.map((v) => v * 0.93) : back.map((v) => v * 0.25);
    const fine = PF.fx.hash;
    for (let y = 0; y < lh; y++) {
      const r = rowOf[y] * gw, rg = rowGap[y], rs = rowSh[y] * gw;
      for (let x = 0, o = y * lw; x < lw; x++, o++) {
        let R, G, B;
        if (rg || colGap[x]) { R = bk[0]; G = bk[1]; B = bk[2]; }
        else { const j = (r + colOf[x]) * 3; R = disp[j]; G = disp[j + 1]; B = disp[j + 2]; }
        if (shadowAmt) {
          const s = 1 - dark[rs + colSh[x]] * shadowAmt * (rg || colGap[x] ? 1 : 0.35);
          R *= s; G *= s; B *= s;
        }
        if (params.palette === 'e-ink grey') { const t = 1 + (fine(x, y, 3) - 0.5) * 0.06; R *= t; G *= t; B *= t; }
        R = R > 255 ? 255 : R; G = G > 255 ? 255 : G; B = B > 255 ? 255 : B;
        d32[o] = 0xff000000 | (B << 16) | (G << 8) | R;
      }
    }
    ctx.fillStyle = `rgb(${bk[0] | 0},${bk[1] | 0},${bk[2] | 0})`;
    ctx.fillRect(Math.round(L.lcd.x), Math.round(L.lcd.y), LW, LH);
    ctx.putImageData(img, lx, ly);

    // Glass: a soft reflection and an inner shadow at the top-left edges.
    if (frame !== 'none' && frame !== 'window') {
      ctx.save();
      const gr = ctx.createLinearGradient(lx, ly, lx + lw * 0.6, ly + lh);
      gr.addColorStop(0, 'rgba(255,255,255,0.10)'); gr.addColorStop(0.45, 'rgba(255,255,255,0.03)'); gr.addColorStop(0.46, 'rgba(255,255,255,0)');
      ctx.fillStyle = gr; ctx.fillRect(lx, ly, lw, lh);
      const e = Math.max(2, Math.min(lw, lh) * 0.02);
      const t = ctx.createLinearGradient(0, ly, 0, ly + e);
      t.addColorStop(0, 'rgba(0,0,0,0.28)'); t.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = t; ctx.fillRect(lx, ly, lw, e);
      const l2 = ctx.createLinearGradient(lx, 0, lx + e, 0);
      l2.addColorStop(0, 'rgba(0,0,0,0.22)'); l2.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = l2; ctx.fillRect(lx, ly, e, lh);
      if (frame === 'monitor') {
        // CRT: faint scanlines and a rounded vignette.
        ctx.fillStyle = 'rgba(0,0,0,0.18)';
        const st = Math.max(2, lh / gh);
        for (let y = ly; y < ly + lh; y += st) ctx.fillRect(lx, y + st * 0.6, lw, Math.max(1, st * 0.3));
        const v = ctx.createRadialGradient(lx + lw / 2, ly + lh / 2, Math.min(lw, lh) * 0.4, lx + lw / 2, ly + lh / 2, Math.hypot(lw, lh) * 0.58);
        v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,0.45)');
        ctx.fillStyle = v; ctx.fillRect(lx, ly, lw, lh);
      }
      ctx.restore();
    }
  }

  PF.Effects.register({
    id: 'dither',
    name: 'Pocket LCD',
    tagline: 'Old handheld screens, one-bit desktops, four-color monitors and e-ink, dithered.',
    accepts: ['image', 'video'],
    params: [
      { key: 'palette', label: 'Screen colors', type: 'select', options: ['pocket green', '1-bit', 'four-color', 'e-ink grey', 'rgb levels'], default: 'pocket green' },
      { key: 'frame', label: 'Housing', type: 'select', options: ['handheld', 'window', 'monitor', 'e-reader', 'none'], default: 'handheld' },
      { key: 'res', label: 'Screen width in pixels', type: 'range', min: 40, max: 320, step: 4, default: 120 },
      { key: 'mode', label: 'Dither', type: 'select', options: ['bayer', 'floyd'], default: 'bayer' },
      { key: 'levels', label: 'Levels (e-ink and rgb)', type: 'range', min: 2, max: 16, step: 1, default: 4 },
      { key: 'contrast', label: 'Contrast', type: 'range', min: 0, max: 100, step: 5, default: 85 },
      { key: 'grid', label: 'Pixel gaps', type: 'range', min: 0, max: 100, step: 5, default: 55 },
      { key: 'ghost', label: 'Ghosting on video', type: 'range', min: 0, max: 100, step: 5, default: 45 },
    ],
    presets: {
      'pocket lcd':   { palette: 'pocket green', frame: 'handheld', res: 120, mode: 'bayer', levels: 4, contrast: 85, grid: 55, ghost: 45 },
      '1-bit desktop': { palette: '1-bit', frame: 'window', res: 200, mode: 'floyd', levels: 2, contrast: 60, grid: 0, ghost: 0 },
      'four-color pc': { palette: 'four-color', frame: 'monitor', res: 160, mode: 'bayer', levels: 4, contrast: 50, grid: 0, ghost: 10 },
      'e-ink':        { palette: 'e-ink grey', frame: 'e-reader', res: 300, mode: 'floyd', levels: 8, contrast: 40, grid: 0, ghost: 60 },
    },
    apply,
  });
})();
