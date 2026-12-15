/**
 * effects/pointerfill.js  ("Cursor Art")
 * Rebuilds the picture from hundreds of tiny mouse-pointer arrows and
 * shows it the way an old desktop would: inside a grey bevelled program
 * window with a title bar, menu and status bar, on a flat teal desktop,
 * every pixel hard-edged and chunky. Presets swap the pointers for
 * hourglasses (a "loading" screen), for terminal block cursors on a green
 * phosphor console, or drop the window for the plain glyph field.
 *
 * Two ways to read the image (kept from the original PointerFill):
 *  - shade: every tile keeps its glyph, sized by that tile's tone, so
 *    faces and soft light survive. Pointers can turn to follow the edges
 *    of the picture, like iron filings around a magnet.
 *  - mask:  a hard two-tone cut, glyphs only on one side, with an
 *    automatic (Otsu) threshold.
 *
 * PROBLEM: canvas paths are always anti-aliased, so arrows drawn with
 * moveTo/lineTo look soft and modern -- the opposite of a 1990s pointer.
 * SOLUTION: rasterize each glyph ourselves: test every pixel center of a
 * small sprite against the shape (point-in-polygon for the arrow), giving
 * hard 1-bit pixels, then add a 1-pixel outline around the filled ones,
 * just like real cursor bitmaps. The whole scene (desktop, window, glyphs)
 * is drawn at 1/"Pixel size" resolution and scaled up with smoothing off.
 *
 * PROBLEM: rasterizing sprites is slow if done per tile per frame.
 * SOLUTION: cache a small atlas: one sprite per (size level x angle),
 * keyed on glyph, tile size and colors. A frame is then just drawImage
 * calls, one per tile.
 *
 * PROBLEM: a fixed threshold (128) turns a dim selfie almost entirely one
 * color in mask mode.
 * SOLUTION: "Auto threshold" picks the cut with Otsu's method -- the
 * brightness that best splits this picture's own histogram in two.
 */
(function () {
  const lowCache = {}, gridCache = {}, maskCache = {}, fillCache = {};
  const atlas = new Map();   // a few sprite sets, keyed on glyph/size/colors
  const LEVELS = 9, ANGLES = 16;

  // --- Glyph shapes, in unit coordinates (-1..1) ---------------------------------------
  // The classic arrow, drawn in a 12x19 box with its tip at the top-left.
  const ARROW = [[0, 0], [0, 16], [4, 12.2], [6.9, 18.6], [9.4, 17.6], [6.6, 11.4], [11.6, 11.4]]
    .map(([x, y]) => [(x - 5.8) / 9.5, (y - 9.3) / 9.5]);
  const ARROW_DIR = Math.atan2(ARROW[0][1], ARROW[0][0]);   // direction the tip points

  function inPoly(poly, x, y) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  // t: 0..1 tone level (the block cursor grows in height instead of size).
  function insideGlyph(glyph, u, v, t) {
    switch (glyph) {
      case 'pointer': return inPoly(ARROW, u, v);
      case 'hourglass': {
        const av = Math.abs(v);
        if (av > 1) return false;
        if (av > 0.8) return Math.abs(u) < 0.78;                     // top and bottom plates
        return Math.abs(u) < av * 0.72 + 0.1;                         // two glass bulbs
      }
      case 'ring': {
        const r = Math.hypot(u, v);
        if (r > 1 || r < 0.5) return false;
        const a = Math.atan2(v, u);
        return !(a > -0.2 && a < 0.75);                              // busy ring with a gap
      }
      case 'block': return Math.abs(u) <= 0.7 && v <= 1 && v >= 1 - 2 * t;
      case 'dot': return u * u + v * v <= 1;
      case 'cross': return (Math.abs(u) < 0.26 && Math.abs(v) <= 1) || (Math.abs(v) < 0.26 && Math.abs(u) <= 1);
      default: return Math.abs(u) <= 0.8 && Math.abs(v) <= 0.8;       // grid
    }
  }

  // One sprite: hard-edged fill plus a 1px outline. mode: 'both' | 'fill' | 'outline'.
  function rasterize(glyph, R, angle, t, fillRgb, lineRgb, mode) {
    const S = Math.ceil(R * 2) + 3, c = S / 2;
    const fill = new Uint8Array(S * S);
    const ca = Math.cos(-angle), sa = Math.sin(-angle);
    for (let j = 0; j < S; j++) {
      for (let i = 0; i < S; i++) {
        const px = (i + 0.5 - c) / R, py = (j + 0.5 - c) / R;
        const u = px * ca - py * sa, v = px * sa + py * ca;
        if (insideGlyph(glyph, u, v, t)) fill[j * S + i] = 1;
      }
    }
    const cv = document.createElement('canvas'); cv.width = S; cv.height = S;
    const g = cv.getContext('2d');
    const img = g.createImageData(S, S), d = img.data;
    for (let j = 0; j < S; j++) {
      for (let i = 0; i < S; i++) {
        const k = j * S + i, o = k * 4;
        if (fill[k]) {
          if (mode === 'outline') continue;
          d[o] = fillRgb[0]; d[o + 1] = fillRgb[1]; d[o + 2] = fillRgb[2]; d[o + 3] = 255;
        } else if (mode !== 'fill') {
          let edge = false;
          for (let b = -1; b <= 1 && !edge; b++) for (let a = -1; a <= 1; a++) {
            const x = i + a, y = j + b;
            if (x >= 0 && y >= 0 && x < S && y < S && fill[y * S + x]) { edge = true; break; }
          }
          if (edge) { d[o] = lineRgb[0]; d[o + 1] = lineRgb[1]; d[o + 2] = lineRgb[2]; d[o + 3] = 255; }
        }
      }
    }
    g.putImageData(img, 0, 0);
    return { cv, off: c };
  }

  function getAtlas(glyph, tile, ink, line, mode, turning) {
    const key = [glyph, tile, ink, line, mode, turning].join('|');
    if (atlas.has(key)) return atlas.get(key);
    const fillRgb = PF.fx.hexToRgb(ink), lineRgb = PF.fx.hexToRgb(line);
    const nA = turning ? ANGLES : 1;
    const sprites = [];
    for (let k = 1; k <= LEVELS; k++) {
      const f = k / LEVELS;
      const R = glyph === 'block' ? tile * 0.5 : Math.max(1.5, tile * 0.66 * Math.pow(f, 0.75));
      const row = [];
      for (let a = 0; a < nA; a++) {
        const ang = turning ? (a / ANGLES) * Math.PI * 2 : 0;
        // Pointers keep their classic up-left tilt when not turning.
        row.push(rasterize(glyph, R, glyph === 'pointer' && turning ? ang - ARROW_DIR : ang, f, fillRgb, lineRgb, mode));
      }
      sprites.push(row);
    }
    if (atlas.size > 6) atlas.clear();
    atlas.set(key, sprites);
    return sprites;
  }

  function otsu(hist, total) {
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0, wB = 0, best = 0, cut = 128;
    for (let t = 0; t < 256; t++) {
      wB += hist[t]; if (!wB) continue;
      const wF = total - wB; if (!wF) break;
      sumB += t * hist[t];
      const mB = sumB / wB, mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; cut = t; }
    }
    return cut;
  }

  function coverCrop(sw, sh, tw, th) {
    const s = Math.max(tw / sw, th / sh);
    const cw = tw / s, ch = th / s;
    return [(sw - cw) / 2, (sh - ch) / 2, cw, ch];
  }

  // --- Glyph art into the client rect (low-res units) ---------------------------------
  function drawArt(c, source, R, params, tile) {
    const gw = Math.max(1, Math.ceil(R.w / tile)), gh = Math.max(1, Math.ceil(R.h / tile));
    const g = PF.canvas.scratchCanvas(gridCache, gw, gh);
    const gctx = g.getContext('2d', { willReadFrequently: true });
    gctx.imageSmoothingEnabled = true; gctx.imageSmoothingQuality = 'high';
    const sw = source.videoWidth || source.width, sh = source.videoHeight || source.height;
    const [sx, sy, sW, sH] = coverCrop(sw, sh, gw * tile, gh * tile);
    gctx.clearRect(0, 0, gw, gh);
    gctx.drawImage(source, sx, sy, sW, sH, 0, 0, gw, gh);
    const d = gctx.getImageData(0, 0, gw, gh).data;
    const L = new Float32Array(gw * gh);
    for (let i = 0, j = 0; j < L.length; i += 4, j++) L[j] = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255;

    c.save();
    c.beginPath(); c.rect(R.x, R.y, R.w, R.h); c.clip();
    c.fillStyle = params.bg; c.fillRect(R.x, R.y, R.w, R.h);

    if (params.fill === 'mask') {
      const hist = new Uint32Array(256);
      for (let j = 0; j < L.length; j++) hist[(L[j] * 255) | 0]++;
      const cut = (params.autoThreshold ? otsu(hist, L.length) : params.threshold) / 255;
      const sprites = getAtlas(params.glyph, tile, params.glyphColor, params.outline, 'both', false);
      const sp = sprites[LEVELS - 1][0];
      for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
        let on = L[y * gw + x] > cut;
        if (params.invert) on = !on;
        if (on) c.drawImage(sp.cv, Math.round(R.x + x * tile + tile / 2 - sp.off), Math.round(R.y + y * tile + tile / 2 - sp.off));
      }
      c.restore();
      return { gw, gh };
    }

    PF.fx.stretchTones(L, params.contrast / 100);
    const at = (x, y) => L[Math.min(gh - 1, Math.max(0, y)) * gw + Math.min(gw - 1, Math.max(0, x))];
    const turning = params.followEdges && (params.glyph === 'pointer' || params.glyph === 'ring' || params.glyph === 'cross' || params.glyph === 'hourglass');
    // Dark glyphs on a light canvas eat the midtones, so lift them a bit.
    const gamma = params.invert ? 1.15 : 0.85;
    const useSource = params.colorMode === 'source';
    const main = getAtlas(params.glyph, tile, useSource ? '#ffffff' : params.glyphColor, params.outline, useSource ? 'outline' : 'both', turning);
    let fillSprites = null, fl = null, fctx = null;
    if (useSource) {
      // Fill layer: white glyphs, then tinted per tile with the picture.
      fillSprites = getAtlas(params.glyph, tile, '#ffffff', params.outline, 'fill', turning);
      fl = PF.canvas.scratchCanvas(fillCache, R.w, R.h);
      fctx = fl.getContext('2d');
      fctx.globalCompositeOperation = 'source-over';
      fctx.clearRect(0, 0, R.w, R.h);
    }
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        let v = at(x, y);
        if (params.invert) v = 1 - v;
        const k = Math.round(Math.pow(v, gamma) * LEVELS);
        if (k <= 0) continue;
        let ai = 0;
        if (turning) {
          // Glyphs run along edges: perpendicular to the brightness gradient.
          const gx = at(x + 1, y) - at(x - 1, y), gy = at(x, y + 1) - at(x, y - 1);
          const angle = (gx || gy) ? Math.atan2(gy, gx) + Math.PI / 2 : ARROW_DIR;
          ai = ((Math.round((angle / (Math.PI * 2)) * ANGLES) % ANGLES) + ANGLES) % ANGLES;
        }
        const sp = main[k - 1][ai];
        const px = Math.round(R.x + x * tile + tile / 2 - sp.off), py = Math.round(R.y + y * tile + tile / 2 - sp.off);
        c.drawImage(sp.cv, px, py);
        if (fctx) fctx.drawImage(fillSprites[k - 1][ai].cv, px - R.x, py - R.y);
      }
    }
    if (fctx) {
      fctx.globalCompositeOperation = 'source-atop';
      fctx.imageSmoothingEnabled = false;
      fctx.drawImage(g, 0, 0, gw * tile, gh * tile);
      fctx.globalCompositeOperation = 'source-over';
      c.drawImage(fl, R.x, R.y);
    }
    c.restore();
    return { gw, gh };
  }

  // --- Desktop chrome ------------------------------------------------------------------
  function bevel(c, x, y, w, h, raised) {
    const lt = raised ? '#ffffff' : '#808080', dk = raised ? '#404040' : '#ffffff';
    const lt2 = raised ? '#dfdfdf' : '#404040', dk2 = raised ? '#808080' : '#dfdfdf';
    c.fillStyle = lt; c.fillRect(x, y, w, 1); c.fillRect(x, y, 1, h);
    c.fillStyle = dk; c.fillRect(x, y + h - 1, w, 1); c.fillRect(x + w - 1, y, 1, h);
    c.fillStyle = lt2; c.fillRect(x + 1, y + 1, w - 2, 1); c.fillRect(x + 1, y + 1, 1, h - 2);
    c.fillStyle = dk2; c.fillRect(x + 1, y + h - 2, w - 2, 1); c.fillRect(x + w - 2, y + 1, 1, h - 2);
  }

  function titleButtons(c, x, y, s, dark) {
    // Minimize, maximize, close -- plain generic symbols.
    for (let i = 0; i < 3; i++) {
      const bx = x - (3 - i) * (s + 2) + (i === 2 ? 2 : 0);
      if (dark) { c.strokeStyle = '#6fd18a'; c.lineWidth = 1; c.strokeRect(bx + 0.5, y + 0.5, s - 1, s - 1); }
      else { c.fillStyle = '#c0c0c0'; c.fillRect(bx, y, s, s); bevel(c, bx, y, s, s, true); }
      c.fillStyle = dark ? '#6fd18a' : '#000';
      const m = Math.max(3, Math.round(s * 0.28)), ins = s - m * 2;
      if (i === 0) c.fillRect(bx + m, y + s - m - 1, ins, 2);
      else if (i === 1) { c.fillRect(bx + m, y + m, ins, 2); c.fillRect(bx + m, y + m, 1, ins); c.fillRect(bx + m + ins - 1, y + m, 1, ins); c.fillRect(bx + m, y + m + ins - 1, ins, 1); }
      else { for (let k = 0; k < ins; k++) { c.fillRect(bx + m + k, y + m + k, 2, 1); c.fillRect(bx + m + ins - 1 - k, y + m + k, 2, 1); } }
    }
  }

  function layout(L, LH, chrome) {
    if (chrome === 'none') return { client: { x: 0, y: 0, w: L, h: LH } };
    const unit = Math.max(9, Math.round(Math.min(L, LH) / 38));      // title bar height
    const mx = Math.round(L * 0.05), my = Math.round(LH * 0.035);
    const win = { x: mx, y: my, w: L - mx * 2, h: LH - my * 2 - Math.round(unit * 0.6) };
    const title = { x: win.x + 3, y: win.y + 3, w: win.w - 6, h: unit };
    const menu = { x: win.x + 3, y: title.y + unit + 1, w: win.w - 6, h: Math.round(unit * 0.95) };
    const status = { x: win.x + 3, y: win.y + win.h - 3 - Math.round(unit * 0.95), w: win.w - 6, h: Math.round(unit * 0.95) };
    const top = chrome === 'terminal' ? title.y + unit + 2 : menu.y + menu.h + 1;
    const bottom = chrome === 'terminal' ? win.y + win.h - 4 : status.y - 2;
    const client = { x: win.x + 5, y: top + 2, w: win.w - 10, h: bottom - top - 2 };
    return { unit, win, title, menu, status, client };
  }

  function drawChrome(c, Lw, Lh, Lo, params, art, timeMs) {
    const { unit, win, title, menu, status, client } = Lo;
    const font = (px, bold) => `${bold ? 700 : 400} ${px}px "Segoe UI", Verdana, Arial, sans-serif`;
    const term = params.chrome === 'terminal';
    c.save();
    c.textBaseline = 'middle';
    // Window frame.
    if (term) {
      c.fillStyle = '#23262c'; c.fillRect(win.x, win.y, win.w, win.h);
      c.strokeStyle = '#4a515c'; c.lineWidth = 1; c.strokeRect(win.x + 0.5, win.y + 0.5, win.w - 1, win.h - 1);
      c.fillStyle = '#30353d'; c.fillRect(title.x, title.y, title.w, title.h);
      c.fillStyle = '#8fd6a0'; c.font = font(Math.round(unit * 0.62), true);
      c.fillText('> ' + params.title, title.x + 6, title.y + title.h / 2 + 1);
    } else {
      c.fillStyle = '#c0c0c0'; c.fillRect(win.x, win.y, win.w, win.h);
      bevel(c, win.x, win.y, win.w, win.h, true);
      const tg = c.createLinearGradient(title.x, 0, title.x + title.w, 0);
      tg.addColorStop(0, '#0b2a78'); tg.addColorStop(1, '#5b8fd0');
      c.fillStyle = tg; c.fillRect(title.x, title.y, title.w, title.h);
      // Tiny pointer icon, then the title.
      const icon = getIcon(Math.max(5, Math.round(unit * 0.38)));
      c.drawImage(icon.cv, title.x + 3, Math.round(title.y + title.h / 2 - icon.off));
      c.fillStyle = '#fff'; c.font = font(Math.round(unit * 0.62), true);
      c.fillText(params.title, title.x + 6 + icon.off * 2, title.y + title.h / 2 + 1);
      // Menu bar.
      c.fillStyle = '#000'; c.font = font(Math.round(unit * 0.6), false);
      let mxp = menu.x + 6;
      ['File', 'Edit', 'View', 'Image', 'Help'].forEach((m) => {
        c.fillText(m, mxp, menu.y + menu.h / 2 + 1);
        c.fillRect(mxp, Math.round(menu.y + menu.h / 2 + unit * 0.28), Math.max(2, Math.round(unit * 0.3)), 1); // underlined access key
        mxp += c.measureText(m).width + unit * 0.9;
      });
      // Status bar: sunken panels.
      const sw1 = Math.round(status.w * 0.62);
      bevel(c, status.x, status.y, sw1, status.h, false);
      bevel(c, status.x + sw1 + 2, status.y, status.w - sw1 - 2, status.h, false);
      c.font = font(Math.round(unit * 0.56), false); c.fillStyle = '#000';
      const busy = params.glyph === 'hourglass' || params.glyph === 'ring';
      if (busy) {
        // Progress bar made of blocks.
        const pct = 0.62 + 0.3 * Math.sin((timeMs || 0) / 1400) * (params.animateStatus ? 1 : 0);
        const bw = Math.max(3, Math.round(unit * 0.45)), n = Math.floor((sw1 - 8) / (bw + 2));
        c.fillStyle = '#0b2a78';
        for (let i = 0; i < Math.round(n * pct); i++) c.fillRect(status.x + 4 + i * (bw + 2), status.y + 3, bw, status.h - 6);
        c.fillStyle = '#000';
        c.fillText(Math.round(pct * 100) + '% done', status.x + sw1 + 8, status.y + status.h / 2 + 1);
      } else {
        c.fillText(`${art.gw * art.gh} pointers`, status.x + 6, status.y + status.h / 2 + 1);
        c.fillText(`${art.gw} x ${art.gh}`, status.x + sw1 + 8, status.y + status.h / 2 + 1);
      }
    }
    titleButtons(c, title.x + title.w - 2, title.y + 2, title.h - 4, term);
    // Sunken client edge.
    if (!term) bevel(c, client.x - 2, client.y - 2, client.w + 4, client.h + 4, false);
    c.restore();
  }

  // A big classic pointer resting on the desktop (white with black outline).
  const iconCache = { key: '', icon: null };
  function getIcon(R) {
    const key = 'i' + R;
    if (iconCache.key !== key) { iconCache.icon = rasterize('pointer', R, 0, 1, [255, 255, 255], [0, 0, 0], 'both'); iconCache.key = key; }
    return iconCache.icon;
  }

  function apply(ctx, source, w, h, params, timeMs) {
    const fs = PF.fx.frameScale(w, h);
    const px = Math.max(1, Math.round(params.pixel * fs));
    const Lw = Math.ceil(w / px), Lh = Math.ceil(h / px);
    const low = PF.canvas.scratchCanvas(lowCache, Lw, Lh);
    const c = low.getContext('2d');
    c.imageSmoothingEnabled = false;
    const tile = Math.max(4, Math.round((params.tileSize * fs) / px));
    const Lo = layout(Lw, Lh, params.chrome);

    c.fillStyle = params.desktop; c.fillRect(0, 0, Lw, Lh);
    if (params.chrome !== 'none') {
      // Window drop shadow (hard-edged, one pixel step).
      c.fillStyle = 'rgba(0,0,0,0.35)';
      c.fillRect(Lo.win.x + 4, Lo.win.y + 4, Lo.win.w, Lo.win.h);
    }
    const art = drawArt(c, source, Lo.client, params, tile);
    if (params.chrome !== 'none') {
      // Draw chrome around (not over) the client area.
      c.save();
      c.beginPath(); c.rect(0, 0, Lw, Lh); c.rect(Lo.client.x, Lo.client.y, Lo.client.w, Lo.client.h); c.clip('evenodd');
      drawChrome(c, Lw, Lh, Lo, params, art, timeMs);
      c.restore();
      if (params.chrome === 'window') {
        // The mouse pointer itself, resting near the window's corner.
        const icon = getIcon(Math.max(6, Math.round(Lo.unit * 0.9)));
        c.drawImage(icon.cv, Math.round(Lo.win.x + Lo.win.w - Lo.unit * 2.2), Math.round(Lo.win.y + Lo.win.h - Lo.unit * 0.4));
      }
    }

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(low, 0, 0, Lw * px, Lh * px);
    if (params.chrome === 'terminal') {
      // Phosphor scanlines over the console.
      const C = Lo.client;
      ctx.fillStyle = 'rgba(0,0,0,0.38)';
      const step = Math.max(2, px + 1);
      for (let y = C.y * px; y < (C.y + C.h) * px; y += step) ctx.fillRect(C.x * px, y, C.w * px, 1);
    }
    ctx.restore();
  }

  PF.Effects.register({
    id: 'pointerfill',
    name: 'Cursor Art',
    tagline: 'Rebuild your picture from tiny mouse pointers inside a retro desktop window.',
    accepts: ['image', 'video'],
    params: [
      { key: 'chrome', label: 'Frame', type: 'select', options: ['window', 'terminal', 'none'], default: 'window' },
      { key: 'title', label: 'Window title', type: 'text', default: 'untitled.bmp', maxLength: 40 },
      { key: 'glyph', label: 'Glyph', type: 'select', options: ['pointer', 'hourglass', 'ring', 'block', 'dot', 'cross', 'grid'], default: 'pointer' },
      { key: 'fill', label: 'Fill', type: 'select', options: ['shade', 'mask'], default: 'shade' },
      { key: 'tileSize', label: 'Tile size', type: 'range', min: 6, max: 40, step: 1, default: 18 },
      { key: 'pixel', label: 'Pixel size', type: 'range', min: 1, max: 4, step: 1, default: 2 },
      { key: 'followEdges', label: 'Turn to follow edges', type: 'toggle', default: false },
      { key: 'colorMode', label: 'Glyph color', type: 'select', options: ['ink', 'source'], default: 'ink' },
      { key: 'glyphColor', label: 'Ink', type: 'color', default: '#000000' },
      { key: 'outline', label: 'Outline', type: 'color', default: '#ffffff' },
      { key: 'bg', label: 'Canvas', type: 'color', default: '#ffffff' },
      { key: 'desktop', label: 'Desktop', type: 'color', default: '#008080' },
      { key: 'invert', label: 'Invert', type: 'toggle', default: true },
      { key: 'contrast', label: 'Contrast (shade)', type: 'range', min: 0, max: 100, step: 5, default: 80 },
      { key: 'autoThreshold', label: 'Auto threshold (mask)', type: 'toggle', default: true },
      { key: 'threshold', label: 'Threshold (mask)', type: 'range', min: 0, max: 255, step: 1, default: 128 },
      { key: 'animateStatus', label: 'Animate progress bar', type: 'toggle', default: false },
    ],
    presets: {
      'desktop window': { chrome: 'window', title: 'untitled.bmp', glyph: 'pointer', fill: 'shade', tileSize: 18, pixel: 2, followEdges: false, colorMode: 'ink', glyphColor: '#000000', outline: '#ffffff', bg: '#ffffff', desktop: '#008080', invert: true, contrast: 80 },
      loading:          { chrome: 'window', title: 'please wait...', glyph: 'hourglass', fill: 'shade', tileSize: 18, pixel: 2, followEdges: false, colorMode: 'ink', glyphColor: '#000000', outline: '#ffffff', bg: '#ffffff', desktop: '#4b5a8a', invert: true, contrast: 80 },
      'terminal cursor': { chrome: 'terminal', title: 'tty1  cursor-art', glyph: 'block', fill: 'shade', tileSize: 12, pixel: 2, followEdges: false, colorMode: 'ink', glyphColor: '#46ff7a', outline: '#08130b', bg: '#050a06', desktop: '#101316', invert: false, contrast: 80 },
      field:            { chrome: 'none', title: 'untitled.bmp', glyph: 'pointer', fill: 'shade', tileSize: 10, pixel: 1, followEdges: true, colorMode: 'ink', glyphColor: '#edeff6', outline: '#0b0c10', bg: '#0b0c10', desktop: '#0b0c10', invert: false, contrast: 80 },
    },
    apply,
  });
})();
