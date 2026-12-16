/**
 * effects/gridsplit.js
 * Contact Sheet: the darkroom proof a photographer prints from a roll of
 * film. The picture is repeated as frames along strips of film -- black
 * film base, sprocket holes, edge numbers in warm edge print -- each frame
 * reframed and exposed a little differently, as if shot one after another.
 * The strips lie on printing paper (or a light table) and a red grease
 * pencil circles the keeper. Square medium-format strips are an option.
 *
 * The original grid-of-treated-panels look lives on as "pop panels":
 * panels cut from the picture, each with its own treatment (halftone,
 * thermal, glitch, chunky pixels, mono, invert), re-dealt on a beat.
 *
 * PROBLEM: film geometry is easiest to reason about in millimetres (a
 * 35mm strip is 35 wide, frames 36x24 at a 38 pitch, sprocket holes every
 * 4.75), but the canvas can be any size and either orientation.
 * SOLUTION: lay everything out in film units `u` (1 unit = 1 mm of film),
 * pick u so the whole sheet fits the canvas, and run strips along the
 * canvas's long side so portrait pictures get portrait frames.
 *
 * PROBLEM: up to 30 frames each need a graded, cropped copy of the picture.
 * SOLUTION: grade ONE small copy of the picture per render (a pixel loop
 * over a canvas only about twice a frame's size), then each frame is a
 * single cropped drawImage plus an exposure wash.
 */
(function () {
  const pixCache = {};
  const gradeCache = {};
  const paperCache = {};
  const grainCache = {};
  const FX = ['halftone', 'thermal', 'glitch', 'pixel', 'mono', 'invert'];

  // --- Pop panels (the original Grid Split) -------------------------------------------
  function cellFx(ctx, kind, x, y, cw, ch, seed, ink, paper) {
    x = Math.round(x); y = Math.round(y); cw = Math.max(1, Math.round(cw)); ch = Math.max(1, Math.round(ch));
    if (kind === 'pixel') {
      const s = Math.max(4, Math.round(Math.min(cw, ch) / 14));
      const tw = Math.max(1, Math.round(cw / s)), th = Math.max(1, Math.round(ch / s));
      const t = PF.canvas.scratchCanvas(pixCache, tw, th);
      const tctx = t.getContext('2d');
      tctx.imageSmoothingEnabled = true;
      tctx.drawImage(ctx.canvas, x, y, cw, ch, 0, 0, tw, th);
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(t, 0, 0, tw, th, x, y, cw, ch);
      ctx.restore();
      return;
    }
    if (kind === 'invert') {
      ctx.save();
      ctx.globalCompositeOperation = 'difference';
      ctx.fillStyle = '#fff';
      ctx.fillRect(x, y, cw, ch);
      ctx.restore();
      return;
    }

    const img = ctx.getImageData(x, y, cw, ch);
    const d = img.data;
    if (kind === 'thermal') {
      const L = PF.fx.THERMAL;
      for (let i = 0; i < d.length; i += 4) {
        const v = PF.fx.lum(d, i) | 0;
        d[i] = L[v * 3]; d[i + 1] = L[v * 3 + 1]; d[i + 2] = L[v * 3 + 2];
      }
      ctx.putImageData(img, x, y);
    } else if (kind === 'mono') {
      for (let i = 0; i < d.length; i += 4) {
        const v = PF.fx.lum(d, i);
        const c = v > 128 ? 255 : v * 0.6; // punchy, high-contrast mono
        d[i] = d[i + 1] = d[i + 2] = c;
      }
      ctx.putImageData(img, x, y);
    } else if (kind === 'glitch') {
      const src = new Uint8ClampedArray(d);
      const rnd = PF.fx.rng(seed);
      const shift = Math.max(2, Math.round(cw * 0.03));
      let rowOff = 0;
      for (let yy = 0; yy < ch; yy++) {
        if (rnd() < 0.06) rowOff = Math.round((rnd() - 0.5) * cw * 0.2);
        if (rnd() < 0.1) rowOff = 0;
        for (let xx = 0; xx < cw; xx++) {
          const o = (yy * cw + xx) * 4;
          const sx = (xx + rowOff + cw) % cw;
          const r = (yy * cw + Math.min(cw - 1, Math.max(0, sx - shift))) * 4;
          const b = (yy * cw + Math.min(cw - 1, Math.max(0, sx + shift))) * 4;
          d[o] = src[r]; d[o + 1] = src[(yy * cw + sx) * 4 + 1]; d[o + 2] = src[b + 2];
        }
      }
      ctx.putImageData(img, x, y);
    } else if (kind === 'halftone') {
      const step = Math.max(5, Math.round(Math.min(cw, ch) / 16));
      ctx.fillStyle = paper;
      ctx.fillRect(x, y, cw, ch);
      ctx.fillStyle = ink;
      for (let yy = step / 2; yy < ch; yy += step) {
        for (let xx = step / 2; xx < cw; xx += step) {
          const o = ((yy | 0) * cw + (xx | 0)) * 4;
          const dark = 1 - PF.fx.lum(d, o) / 255;
          const r = (step / 2) * Math.sqrt(dark) * 1.05;
          if (r < 0.5) continue;
          ctx.beginPath();
          ctx.arc(x + xx, y + yy, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  function pick(pattern, gx, gy, seed) {
    if (pattern === 'every panel') return true;
    if (pattern === 'checker') return (gx + gy) % 2 === 0;
    if (pattern === 'diagonal') return gx === gy || gx === gy + 1;
    return PF.fx.hash(gx, gy, seed) < 0.5;
  }

  function popPanels(ctx, source, w, h, params, timeMs) {
    const cols = params.cols, rows = params.rows;
    const gap = params.gap;
    const cw = (w - gap * (cols + 1)) / cols;
    const ch = (h - gap * (rows + 1)) / rows;
    const sw = source.videoWidth || source.width, sh = source.videoHeight || source.height;

    ctx.fillStyle = params.lineColor;
    ctx.fillRect(0, 0, w, h);

    let seed = params.seed;
    if (params.reshuffle) seed += Math.floor(timeMs / (60000 / params.bpm));

    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const x = gap + gx * (cw + gap), y = gap + gy * (ch + gap);
        if (cw < 1 || ch < 1) continue;
        // Same region of the source, so the picture lines up across panels.
        ctx.drawImage(source, (x / w) * sw, (y / h) * sh, (cw / w) * sw, (ch / h) * sh, x, y, cw, ch);
        if (!pick(params.pattern, gx, gy, seed)) continue;
        let kind = params.effect;
        if (kind === 'mixed') kind = FX[Math.floor(PF.fx.hash(gx + 31, gy + 17, seed) * FX.length)];
        cellFx(ctx, kind, x, y, cw, ch, seed * 977 + gy * 31 + gx, params.ink, params.paper);
      }
    }
  }

  // --- Contact sheet ---------------------------------------------------------------------
  /** Printing paper or a light table, with a fixed grain. Cached per size + surface. */
  function surface(w, h, kind) {
    const c = PF.canvas.scratchCanvas(paperCache, w, h);
    if (paperCache.key === kind + w + 'x' + h) return c;
    paperCache.key = kind + w + 'x' + h;
    const x = c.getContext('2d');
    if (kind === 'light table') {
      const g = x.createRadialGradient(w / 2, h * 0.45, 0, w / 2, h / 2, Math.hypot(w, h) * 0.6);
      g.addColorStop(0, '#fbfdff'); g.addColorStop(1, '#d9e2ea');
      x.fillStyle = g; x.fillRect(0, 0, w, h);
    } else {
      x.fillStyle = '#efebe1'; x.fillRect(0, 0, w, h);
    }
    // Fiber grain: a small noise tile, stretched a little so it reads as paper.
    const tw = Math.ceil(w / 2), th = Math.ceil(h / 2);
    const t = document.createElement('canvas'); t.width = tw; t.height = th;
    const tx = t.getContext('2d'); const img = tx.createImageData(tw, th);
    for (let i = 0, p = 0; i < tw * th; i++, p += 4) {
      const n = PF.fx.hash(i % tw, (i / tw) | 0, 5);
      const v = n * 255;
      img.data[p] = v; img.data[p + 1] = v; img.data[p + 2] = v; img.data[p + 3] = kind === 'light table' ? 10 : 22;
    }
    tx.putImageData(img, 0, 0);
    x.drawImage(t, 0, 0, w, h);
    return c;
  }

  /** Film grain tile for frames (soft-light over the picture). */
  function grainTile() {
    const n = 128;
    const c = PF.canvas.scratchCanvas(grainCache, n, n);
    if (grainCache.done) return c;
    grainCache.done = true;
    const x = c.getContext('2d'); const img = x.createImageData(n, n);
    for (let i = 0, p = 0; i < n * n; i++, p += 4) {
      const v = PF.fx.hash(i % n, (i / n) | 0, 41) * 255;
      img.data[p] = img.data[p + 1] = img.data[p + 2] = v; img.data[p + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    return c;
  }

  /** One graded copy of the picture: silver print, color print, or an orange-masked negative. */
  function graded(source, maxDim, tone) {
    const sw = source.videoWidth || source.width, sh = source.videoHeight || source.height;
    const k = Math.min(1, maxDim / Math.max(sw, sh));
    const gw = Math.max(8, Math.round(sw * k)), gh = Math.max(8, Math.round(sh * k));
    const c = PF.canvas.scratchCanvas(gradeCache, gw, gh);
    const cx = c.getContext('2d', { willReadFrequently: true });
    cx.imageSmoothingEnabled = true; cx.imageSmoothingQuality = 'high';
    cx.drawImage(source, 0, 0, gw, gh);
    const img = cx.getImageData(0, 0, gw, gh), d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      if (tone === 'color') {
        // Slightly warm, slightly faded color print.
        d[i] = 10 + r * 0.95; d[i + 1] = 6 + g * 0.92; d[i + 2] = 4 + b * 0.85;
      } else if (tone === 'negative') {
        // Inverted, under the orange mask of color negative film.
        d[i] = 70 + (255 - r) * 0.72; d[i + 1] = 30 + (255 - g) * 0.55; d[i + 2] = 10 + (255 - b) * 0.38;
      } else {
        // Silver gelatin: contrasty, a touch warm in the mids.
        let v = (r * 0.299 + g * 0.587 + b * 0.114);
        v = (v - 128) * 1.25 + 128;
        v = v < 0 ? 0 : v > 255 ? 255 : v;
        d[i] = v * 0.99 + 3; d[i + 1] = v * 0.97 + 2; d[i + 2] = v * 0.9;
      }
    }
    cx.putImageData(img, 0, 0);
    return c;
  }

  /** Hand-drawn grease pencil line through points, a few waxy passes. */
  function pencil(ctx, pts, color, lw, seed, closed) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (let pass = 0; pass < 3; pass++) {
      ctx.globalAlpha = pass === 0 ? 0.9 : 0.35;
      ctx.lineWidth = lw * (pass === 0 ? 1 : 0.6);
      const j = lw * 0.35 * pass;
      ctx.beginPath();
      pts.forEach((p, i) => {
        const x = p[0] + (PF.fx.hash(i, pass, seed) - 0.5) * j, y = p[1] + (PF.fx.hash(i, pass + 9, seed) - 0.5) * j;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      if (closed) ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
  }

  /** A loose loop that overshoots its start, like a quick circle on a proof. */
  function loopAround(cx, cy, rx, ry, seed) {
    const pts = [];
    const n = 48, a0 = -2.2 + PF.fx.hash(1, 1, seed) * 0.6;
    for (let i = 0; i <= n * 1.12; i++) {
      const a = a0 + (i / n) * Math.PI * 2;
      const wob = 1 + (PF.fx.hash(i >> 3, 2, seed) - 0.5) * 0.08 + (i / n) * 0.06;
      pts.push([cx + Math.cos(a) * rx * wob, cy + Math.sin(a) * ry * wob]);
    }
    return pts;
  }

  function contactSheet(ctx, source, w, h, params, timeMs, still) {
    const medium = params.sheet === 'medium format';
    const vert = h >= w; // strips run along the long side
    const L = vert ? h : w, A = vert ? w : h; // canvas length / across
    const nStrips = Math.max(1, params.rows), nFrames = Math.max(1, params.cols);

    // Film geometry in film units (mm).
    const film = medium
      ? { width: 61, frameAcross: 56, frameAlong: 56, pitch: 62, holes: false }
      : { width: 35, frameAcross: 24, frameAlong: 36, pitch: 38, holes: true };
    const stripGap = medium ? 6 : 3.5;
    const needA = nStrips * film.width + (nStrips - 1) * stripGap;
    const needL = nFrames * film.pitch + film.pitch * 0.35;
    const margin = Math.min(w, h) * 0.055;
    const u = Math.min((A - margin * 2.6) / needA, (L - margin * 2.6) / needL);
    const offA = (A - needA * u) / 2, offL = (L - needL * u) / 2;
    // Map strip-space (along, across) to canvas x/y.
    const X = (al, ac) => (vert ? ac : al), Y = (al, ac) => (vert ? al : ac);
    const R = (al, ac, lenAl, lenAc) => (vert ? [ac, al, lenAc, lenAl] : [al, ac, lenAl, lenAc]);

    // Surface + the exposed (black) area of the print, framed by white easel borders.
    ctx.drawImage(surface(w, h, params.surface), 0, 0);
    const lightTable = params.surface === 'light table';
    if (!lightTable) {
      const pad = u * 4;
      const [ex, ey, ew, eh] = R(offL - pad, offA - pad, needL * u + pad * 2, needA * u + pad * 2);
      ctx.fillStyle = '#141312';
      ctx.fillRect(ex, ey, ew, eh);
    }

    const g = graded(source, Math.max(160, film.frameAlong * u * 2.2), params.tone);
    const gw = g.width, gh = g.height;
    const vary = params.variation / 100;
    const seed = params.seed;
    const frames = [];
    const edgeColor = params.tone === 'silver b&w' && !lightTable ? '#ddd3bd' : '#f0a24a';
    const fs = Math.max(6, u * (medium ? 2.1 : 2.6));
    const monoFont = `700 ${fs}px ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace`;
    let frameNo = (seed * 7) % 20 + 1;

    for (let s = 0; s < nStrips; s++) {
      // Each strip lies slightly crooked and a little offset, like real cut negatives.
      const jitL = (PF.fx.hash(s, 3, seed) - 0.5) * u * 6;
      const rot = (PF.fx.hash(s, 4, seed) - 0.5) * 0.012;
      const a0 = offA + s * (film.width + stripGap) * u;
      const l0 = offL + jitL;
      // The last strip is the end of the roll: fewer frames, then blank film.
      const count = s === nStrips - 1 && nStrips > 1 ? Math.max(1, nFrames - (medium ? 1 : 2)) : nFrames;
      const stripLen = needL * u - u * 4;

      ctx.save();
      const [cxs, cys] = [X(l0 + stripLen / 2, a0 + film.width * u / 2), Y(l0 + stripLen / 2, a0 + film.width * u / 2)];
      ctx.translate(cxs, cys); ctx.rotate(rot); ctx.translate(-cxs, -cys);

      // Film base.
      const [bx, by, bw, bh] = R(l0, a0, stripLen, film.width * u);
      ctx.fillStyle = lightTable ? 'rgba(25,20,16,0.92)' : '#2a2825';
      if (lightTable) { ctx.shadowColor = 'rgba(20,30,40,0.3)'; ctx.shadowBlur = u * 4; ctx.shadowOffsetY = u; }
      ctx.fillRect(bx, by, bw, bh);
      ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;

      // Sprocket holes along both edges.
      if (film.holes) {
        ctx.fillStyle = lightTable ? '#f4f8fb' : '#0b0b0a';
        const hp = 4.75 * u, hl = 2.8 * u, ha = 1.98 * u, r = u * 0.5;
        for (let al = l0 + u * 1.2; al + hl < l0 + stripLen; al += hp) {
          for (const ac of [a0 + u * 1.1, a0 + (film.width - 1.1) * u - ha]) {
            const [hx, hy, hw, hh] = R(al, ac, hl, ha);
            ctx.beginPath();
            if (ctx.roundRect) ctx.roundRect(hx, hy, hw, hh, r); else ctx.rect(hx, hy, hw, hh);
            ctx.fill();
          }
        }
      }

      // Frames.
      for (let f = 0; f < count; f++) {
        const al = l0 + u * 3 + f * film.pitch * u;
        const ac = a0 + ((film.width - film.frameAcross) / 2) * u;
        const [fx, fy, fw, fh] = R(al, ac, film.frameAlong * u, film.frameAcross * u);
        // Reframe: zoom and pan a little differently each shot.
        const hz = PF.fx.hash(s * 31 + f, 5, seed), hx = PF.fx.hash(s * 31 + f, 6, seed), hy = PF.fx.hash(s * 31 + f, 7, seed);
        const zoom = 1 + hz * hz * 1.1 * vary;
        const ar = fw / fh;
        let cw = gw, ch = gw / ar;
        if (ch > gh) { ch = gh; cw = gh * ar; }
        cw /= zoom; ch /= zoom;
        const sx = (gw - cw) * (0.5 + (hx - 0.5) * vary), sy = (gh - ch) * (0.35 + (hy - 0.5) * vary * 0.8);
        ctx.drawImage(g, sx, Math.max(0, Math.min(gh - ch, sy)), cw, ch, fx, fy, fw, fh);
        // Exposure: bracketed shots, some darker, some lighter.
        const ev = (PF.fx.hash(s * 31 + f, 8, seed) - 0.5) * vary;
        if (Math.abs(ev) > 0.02) {
          ctx.fillStyle = ev > 0 ? `rgba(255,250,240,${ev * 0.7})` : `rgba(0,0,0,${-ev * 1.1})`;
          ctx.fillRect(fx, fy, fw, fh);
        }
        // Grain + soft edge darkening (the enlarger's light falls off).
        ctx.save();
        ctx.globalCompositeOperation = 'overlay';
        ctx.globalAlpha = 0.18;
        ctx.fillStyle = ctx.createPattern(grainTile(), 'repeat');
        ctx.fillRect(fx, fy, fw, fh);
        ctx.restore();
        ctx.strokeStyle = 'rgba(0,0,0,0.35)';
        ctx.lineWidth = u * 0.6;
        ctx.strokeRect(fx + u * 0.3, fy + u * 0.3, fw - u * 0.6, fh - u * 0.6);
        frames.push({ x: fx, y: fy, w: fw, h: fh, rot, cx: cxs, cy: cys, n: frameNo });

        // Edge print: frame number, a half-number with an arrow.
        ctx.save();
        ctx.fillStyle = edgeColor;
        ctx.globalAlpha = 0.85;
        ctx.font = monoFont;
        ctx.textBaseline = 'middle';
        const tAc = medium ? a0 + u * 1.25 : a0 + (film.width - 0.45) * u - fs * 0.5;
        const putText = (txt, alPos) => {
          ctx.save();
          ctx.translate(X(alPos, tAc), Y(alPos, tAc));
          if (vert) ctx.rotate(Math.PI / 2);
          ctx.fillText(txt, 0, 0);
          ctx.restore();
        };
        putText(String(frameNo), al + film.frameAlong * u * 0.15);
        if (!medium) putText(`▸${frameNo}A`, al + film.frameAlong * u * 0.62);
        if (f === 1 && s % 2 === 0) {
          const tAc2 = medium ? a0 + (film.width - 1.25) * u : a0 + u * 0.45 + fs * 0.5;
          ctx.save();
          ctx.translate(X(al, tAc2), Y(al, tAc2));
          if (vert) ctx.rotate(Math.PI / 2);
          ctx.fillText(medium ? 'SAFETY FILM' : 'SAFETY  ▸  ' + (frameNo + 1), 0, 0);
          ctx.restore();
        }
        ctx.restore();
        frameNo++;
      }
      ctx.restore();
    }

    // Grease pencil mark-up.
    if (params.markup !== 'none' && frames.length) {
      const pc = params.pencil;
      const lw = Math.max(2, u * (medium ? 1.6 : 1.3));
      const pickN = params.pick > 0 ? Math.min(frames.length, params.pick) - 1
        : Math.floor(PF.fx.hash(9, 9, seed) * Math.min(frames.length, nFrames * 2));
      const fr = frames[pickN];
      const cx = fr.x + fr.w / 2, cy = fr.y + fr.h / 2;
      const loop = loopAround(cx, cy, fr.w * 0.68, fr.h * 0.66, seed);
      pencil(ctx, loop, pc, lw, seed, false);
      if (params.markup === 'proof marks') {
        // Crop brackets inside the keeper, X on a couple of rejects, a note.
        const ix = fr.w * 0.12, iy = fr.h * 0.1, k = Math.min(fr.w, fr.h) * 0.22;
        const tl = [fr.x + ix, fr.y + iy], br = [fr.x + fr.w - ix, fr.y + fr.h - iy];
        pencil(ctx, [[tl[0], tl[1] + k], tl, [tl[0] + k, tl[1]]], pc, lw * 0.6, seed + 1, false);
        pencil(ctx, [[br[0], br[1] - k], br, [br[0] - k, br[1]]], pc, lw * 0.6, seed + 2, false);
        [3, 7, 11].forEach((m, i) => {
          const j = (pickN + m) % frames.length;
          if (j === pickN) return;
          const q = frames[j];
          const p = q.w * 0.12;
          pencil(ctx, [[q.x + p, q.y + p], [q.x + q.w - p, q.y + q.h - p]], pc, lw * 0.8, seed + 10 + i, false);
          pencil(ctx, [[q.x + q.w - p, q.y + p], [q.x + p, q.y + q.h - p]], pc, lw * 0.8, seed + 20 + i, false);
        });
        const note = params.note || '';
        if (note) {
          ctx.save();
          ctx.fillStyle = pc;
          ctx.globalAlpha = 0.9;
          ctx.font = `700 ${Math.round(u * (medium ? 9 : 8))}px Kalam, 'Patrick Hand', cursive`;
          const right = cx < w / 2;
          ctx.textAlign = right ? 'left' : 'right';
          ctx.translate(right ? fr.x + fr.w * 1.25 : fr.x - fr.w * 0.25, cy);
          ctx.rotate(-0.12);
          ctx.fillText(note, 0, 0);
          ctx.restore();
        }
      }
    }

    // A touch of overall vignette, like light falling off the easel.
    const vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.4, w / 2, h / 2, Math.hypot(w, h) * 0.62);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, lightTable ? 'rgba(40,60,80,0.12)' : 'rgba(60,45,20,0.16)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);
  }

  function apply(ctx, source, w, h, params, timeMs, info) {
    const still = !info || info.isStatic;
    ctx.clearRect(0, 0, w, h);
    if (params.sheet === 'pop panels') popPanels(ctx, source, w, h, params, timeMs);
    else contactSheet(ctx, source, w, h, params, timeMs, still);
  }

  PF.Effects.register({
    id: 'gridsplit',
    name: 'Contact Sheet',
    tagline: 'Your picture as a darkroom proof: film strips, sprocket holes, edge numbers and a grease-pencil pick.',
    accepts: ['image', 'video'],
    animated: (p) => p.sheet === 'pop panels' && p.reshuffle,
    params: [
      { key: 'sheet', label: 'Sheet', type: 'select', options: ['35mm', 'medium format', 'pop panels'], default: '35mm' },
      { key: 'cols', label: 'Frames per strip (columns)', type: 'range', min: 1, max: 16, step: 1, default: 5 },
      { key: 'rows', label: 'Strips (rows)', type: 'range', min: 1, max: 16, step: 1, default: 4 },
      { key: 'tone', label: 'Print', type: 'select', options: ['silver b&w', 'color', 'negative'], default: 'silver b&w' },
      { key: 'surface', label: 'Lying on', type: 'select', options: ['paper', 'light table'], default: 'paper' },
      { key: 'variation', label: 'Shot-to-shot variation', type: 'range', min: 0, max: 100, step: 1, default: 55 },
      { key: 'markup', label: 'Grease pencil', type: 'select', options: ['circle', 'proof marks', 'none'], default: 'circle' },
      { key: 'pick', label: 'Circled frame (0 = auto)', type: 'range', min: 0, max: 40, step: 1, default: 0, showIf: (p) => p.markup === 'circle' },
      { key: 'pencil', label: 'Pencil color', type: 'color', default: '#d4202a', showIf: (p) => p.markup !== 'none' },
      { key: 'note', label: 'Pencil note', type: 'text', default: '8x10 ✓', showIf: (p) => p.markup !== 'none' },
      { key: 'seed', label: 'Shuffle', type: 'range', min: 1, max: 99, step: 1, default: 4 },
      { key: 'gap', label: 'Grid line width (pop panels)', type: 'range', min: 0, max: 30, step: 1, default: 6, showIf: (p) => p.sheet === 'pop panels' },
      { key: 'effect', label: 'Panel effect (pop panels)', type: 'select', options: ['mixed', 'halftone', 'thermal', 'glitch', 'pixel', 'mono', 'invert'], default: 'mixed', showIf: (p) => p.sheet === 'pop panels' },
      { key: 'pattern', label: 'Which panels (pop panels)', type: 'select', options: ['random', 'checker', 'diagonal', 'every panel'], default: 'random', showIf: (p) => p.sheet === 'pop panels' },
      { key: 'lineColor', label: 'Grid lines (pop panels)', type: 'color', default: '#fcfcf7', showIf: (p) => p.sheet === 'pop panels' },
      { key: 'ink', label: 'Dot ink (pop panels)', type: 'color', default: '#2e2d33', showIf: (p) => p.sheet === 'pop panels' },
      { key: 'paper', label: 'Dot paper (pop panels)', type: 'color', default: '#fcfcf7', showIf: (p) => p.sheet === 'pop panels' },
      { key: 'reshuffle', label: 'Reshuffle on the beat (pop panels)', type: 'toggle', default: false, showIf: (p) => p.sheet === 'pop panels' },
      { key: 'bpm', label: 'Reshuffle tempo (BPM)', type: 'range', min: 30, max: 180, step: 1, default: 90, showIf: (p) => p.sheet === 'pop panels' && !!p.reshuffle },
    ],
    presets: {
      '35mm sheet':      { sheet: '35mm', cols: 5, rows: 4, tone: 'silver b&w', surface: 'paper', variation: 55, markup: 'circle', pick: 0, pencil: '#d4202a', seed: 4, reshuffle: false },
      'medium format':   { sheet: 'medium format', cols: 4, rows: 3, tone: 'color', surface: 'light table', variation: 45, markup: 'circle', pick: 0, pencil: '#d4202a', seed: 11, reshuffle: false },
      'proof marked up': { sheet: '35mm', cols: 5, rows: 4, tone: 'silver b&w', surface: 'paper', variation: 70, markup: 'proof marks', pick: 0, pencil: '#d4202a', note: '8x10 ✓', seed: 17, reshuffle: false },
      'pop panels':      { sheet: 'pop panels', cols: 4, rows: 3, gap: 6, effect: 'mixed', pattern: 'random', seed: 4, lineColor: '#fcfcf7', ink: '#2e2d33', paper: '#fcfcf7', markup: 'none', reshuffle: false, bpm: 90 },
    },
    apply,
  });
})();
