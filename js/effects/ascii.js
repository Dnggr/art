/**
 * effects/ascii.js
 * Terminal: the picture becomes ASCII art on an old computer terminal.
 * By default a green phosphor CRT: characters picked by brightness from a
 * sparse-to-dense ramp glow out of a dark screen, with bloom, scanlines,
 * a rounded tube vignette, a status line on top and a prompt with a
 * blinking cursor at the bottom. Presets swap the tube (amber monitor), go
 * to colored block characters on a bulletin-board style screen, or leave
 * the screen entirely for a typewriter: dark ink characters struck on
 * paper, each a little off its line and unevenly inked.
 *
 * PROBLEM: one fillText() call per character cell (10,000+ per frame) is
 * the bottleneck on video, and per-character colors make it worse.
 * SOLUTION: render every character once into a glyph atlas -- one row per
 * ink color (or per ink strength for the typewriter) -- and stamp cells
 * with drawImage from it. The atlas is rebuilt only when the cell size,
 * character set or colors change.
 *
 * PROBLEM: glow needs a blur, and ctx.filter blur on a full frame is slow
 * (and missing in some browsers).
 * SOLUTION: draw the text layer into a canvas a quarter the size with
 * smoothing on, then add it back on top with 'lighter' blending: a cheap,
 * soft bloom that works everywhere.
 */
(function () {
  const tinyCache = {}, textCache = {}, glowCache = {}, overlayCache = {}, paperCache = {};
  let atlas = null, atlasKey = '';
  let overlayKey = '', paperKey = '';

  const CHARSETS = {
    classic: ' .:-=+*#%@'.split(''),
    dense: ' .\'`^",:;Il!i><~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$'.split(''),
    blocks: ' ░▒▓█'.split(''),
    minimal: ' .oO@'.split(''),
    typed: ' .,:;!+=coxX&#@'.split(''),
    binary: ' 01'.split(''),
    // Half-width katakana, sorted roughly from light to heavy strokes.
    katakana: ' ･ｰﾉﾍｼﾂｿﾝｲｸｹｺｻﾀﾁﾃﾄﾅﾆﾇﾈﾊﾋﾌﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜｦｱｳｴｵｶｷｽｾ'.split(''),
  };
  // Braille: every cell is a 2 x 4 grid of dots, so it draws at eight
  // times the resolution of one-glyph-per-cell sets. U+2800 + dot bits.
  const BRAILLE = Array.from({ length: 256 }, (_, i) => String.fromCharCode(0x2800 + i));
  // Bit for the dot at (column, row) in a braille cell.
  const BRAILLE_BIT = [[0x01, 0x08], [0x02, 0x10], [0x04, 0x20], [0x40, 0x80]];
  // 2 x 4 ordered-dither thresholds for the braille dots.
  const BRAILLE_T = [[0.06, 0.56], [0.81, 0.31], [0.19, 0.69], [0.94, 0.44]];
  // Line characters for edges, by gradient angle.
  const EDGE_CHARS = ['-', '/', '|', '\\'];

  // The last frame as plain text, for "Copy as text" / "Save as .txt".
  let lastText = '';

  // Sixteen-color text-mode palette for the bulletin-board look.
  const ANSI16 = ['#000000', '#aa0000', '#00aa00', '#aa5500', '#0000aa', '#aa00aa', '#00aaaa', '#aaaaaa',
    '#555555', '#ff5555', '#55ff55', '#ffff55', '#5555ff', '#ff55ff', '#55ffff', '#ffffff'].map((c) => PF.fx.hexToRgb(c));

  const FONT = "'IBM Plex Mono', ui-monospace, Menlo, Consolas, monospace";

  /** Glyph atlas: rows = colors, columns = characters of the set. */
  // Shade blocks as dot patterns (fraction of pixels lit), so they tile
  // edge to edge the way text-mode block characters do; font glyphs for
  // them rarely fill the whole cell.
  const SHADES = { '░': 0.25, '▒': 0.5, '▓': 0.75, '█': 1 };

  function buildAtlas(chars, colors, cell, font, key) {
    if (key === atlasKey && atlas) return atlas;
    const c = document.createElement('canvas');
    c.width = chars.length * cell; c.height = colors.length * cell;
    const x = c.getContext('2d');
    x.font = font;
    x.textAlign = 'center'; x.textBaseline = 'middle';
    const dot = Math.max(1, Math.round(cell / 6));
    colors.forEach((col, r) => {
      x.fillStyle = col;
      chars.forEach((ch, i) => {
        if (ch === ' ') return;
        const bx = i * cell, by = r * cell;
        const code = ch.charCodeAt(0);
        if (code >= 0x2800 && code <= 0x28ff) {
          // Braille drawn as dots: fonts vary wildly in braille spacing.
          const bits = code - 0x2800, rr = Math.max(0.7, cell * 0.14);
          for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 2; dx++) {
            if (!(bits & BRAILLE_BIT[dy][dx])) continue;
            x.beginPath();
            x.arc(bx + cell * (0.3 + dx * 0.4), by + cell * (0.14 + dy * 0.24), rr, 0, Math.PI * 2);
            x.fill();
          }
          return;
        }
        if (SHADES[ch]) {
          const f = SHADES[ch];
          if (f === 1) { x.fillRect(bx, by, cell, cell); return; }
          for (let yy = 0; yy < cell; yy += dot) for (let xx = 0; xx < cell; xx += dot) {
            const a = (xx / dot) & 1, b = (yy / dot) & 1;
            const on = f === 0.5 ? (a ^ b) : f === 0.25 ? (a && b) : !(a && b);
            if (on) x.fillRect(bx + xx, by + yy, dot, dot);
          }
          return;
        }
        x.fillText(ch, bx + cell / 2, by + cell / 2 + cell * 0.05);
      });
    });
    atlas = c; atlasKey = key;
    return c;
  }

  /** Scanlines + rounded-tube vignette, cached per size. */
  function crtOverlay(w, h, scan, curve) {
    const key = w + 'x' + h + ':' + scan + ':' + curve;
    const c = PF.canvas.scratchCanvas(overlayCache, w, h);
    if (key === overlayKey) return c;
    const x = c.getContext('2d');
    x.clearRect(0, 0, w, h);
    const fs = PF.fx.frameScale(w, h);
    const step = Math.max(2, Math.round(3 * fs));
    x.fillStyle = `rgba(0,0,0,${0.45 * scan / 100})`;
    for (let y = 0; y < h; y += step) x.fillRect(0, y + step / 2, w, Math.max(1, step / 2));
    if (curve) {
      const g = x.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.hypot(w, h) * 0.56);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.75, 'rgba(0,0,0,0.3)'); g.addColorStop(1, 'rgba(0,0,0,0.85)');
      x.fillStyle = g; x.fillRect(0, 0, w, h);
      // Tube corners: a dark bezel outside a rounded rectangle.
      const r = Math.min(w, h) * 0.08, m = Math.min(w, h) * 0.012;
      x.fillStyle = '#050505';
      x.beginPath();
      x.rect(0, 0, w, h);
      x.moveTo(m + r, m); x.arcTo(w - m, m, w - m, h - m, r); x.arcTo(w - m, h - m, m, h - m, r);
      x.arcTo(m, h - m, m, m, r); x.arcTo(m, m, w - m, m, r); x.closePath();
      x.fill('evenodd');
      // Glass highlight in the upper-left.
      const hl = x.createRadialGradient(w * 0.28, h * 0.18, 0, w * 0.28, h * 0.18, Math.max(w, h) * 0.5);
      hl.addColorStop(0, 'rgba(255,255,255,0.06)'); hl.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = hl; x.fillRect(0, 0, w, h);
    }
    overlayKey = key;
    return c;
  }

  /** Paper with fibre tooth and a soft uneven tone, cached per size and color. */
  function paper(w, h, hex) {
    const key = w + 'x' + h + ':' + hex;
    const c = PF.canvas.scratchCanvas(paperCache, w, h);
    if (key === paperKey) return c;
    const x = c.getContext('2d', { willReadFrequently: true });
    const [pr, pg, pb] = PF.fx.hexToRgb(hex);
    const img = x.createImageData(w, h), d = img.data;
    const fs = PF.fx.frameScale(w, h), big = 90 * fs;
    for (let y = 0, p = 0; y < h; y++) for (let xx = 0; xx < w; xx++, p += 4) {
      const gx = xx / big, gy = y / big, ix = gx | 0, iy = gy | 0, fx = gx - ix, fy = gy - iy;
      const a = PF.fx.hash(ix, iy, 4), b = PF.fx.hash(ix + 1, iy, 4), cc = PF.fx.hash(ix, iy + 1, 4), dd = PF.fx.hash(ix + 1, iy + 1, 4);
      const low = (a + (b - a) * fx) * (1 - fy) + (cc + (dd - cc) * fx) * fy;
      const t = 1 + (PF.fx.hash(xx, y, 8) - 0.5) * 0.07 + (PF.fx.hash(xx >> 2, y, 9) - 0.5) * 0.04 + (low - 0.5) * 0.07;
      d[p] = pr * t; d[p + 1] = pg * t; d[p + 2] = pb * t * 0.99; d[p + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    // Darkened edges, like an old sheet.
    const g = x.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.45, w / 2, h / 2, Math.hypot(w, h) * 0.6);
    g.addColorStop(0, 'rgba(90,60,20,0)'); g.addColorStop(1, 'rgba(90,60,20,0.18)');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    paperKey = key;
    return c;
  }

  function mixHex(a, b, t) {
    const A = PF.fx.hexToRgb(a), B = PF.fx.hexToRgb(b);
    return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',')})`;
  }

  function apply(ctx, source, w, h, params, timeMs, info) {
    const fs = PF.fx.frameScale(w, h);
    const cell = Math.max(4, Math.round(params.cellSize * fs));
    const onPaper = params.screen === 'paper';
    const crt = params.screen === 'crt';
    // Keep text clear of the tube's rounded corners, or of the page edge.
    const margin = crt ? Math.min(w, h) * 0.045 : onPaper ? Math.min(w, h) * 0.07 : 0;
    const cols = Math.max(1, Math.floor((w - 2 * margin) / cell));
    const lines = Math.max(1, Math.floor((h - 2 * margin) / cell));
    const ox = Math.floor((w - cols * cell) / 2), oy = Math.floor((h - lines * cell) / 2);
    // Reserve a status row on top and a prompt row at the bottom.
    const chrome = params.prompt && lines > 6;
    const top = chrome ? 2 : 0, bottom = chrome ? 2 : 0;
    const rows = Math.max(1, lines - top - bottom);

    // Average each character cell with the native scaler. Braille samples
    // a 2 x 4 grid of dots per cell instead.
    const braille = params.charset === 'braille';
    const sx = braille ? 2 : 1, sy = braille ? 4 : 1;
    const tw = cols * sx, th = rows * sy;
    const tiny = PF.canvas.scratchCanvas(tinyCache, tw, th);
    const tctx = tiny.getContext('2d', { willReadFrequently: true });
    tctx.imageSmoothingEnabled = true; tctx.imageSmoothingQuality = 'high';
    tctx.clearRect(0, 0, tw, th);
    // Cover-crop into the text area's aspect so nothing is squashed.
    const sW = source.videoWidth || source.width, sH = source.videoHeight || source.height;
    const aw = cols * cell, ah = rows * cell;
    const kk = Math.max(aw / sW, ah / sH), cw = aw / kk, ch = ah / kk;
    tctx.drawImage(source, (sW - cw) / 2, (sH - ch) / 2, cw, ch, 0, 0, tw, th);
    const fine = tctx.getImageData(0, 0, tw, th).data;
    let data = fine;
    if (braille) {
      // Per-cell average color, for the color modes.
      data = new Uint8ClampedArray(cols * rows * 4);
      for (let gy = 0; gy < rows; gy++) for (let gx = 0; gx < cols; gx++) {
        let r = 0, g = 0, b = 0;
        for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 2; dx++) {
          const i = ((gy * 4 + dy) * tw + gx * 2 + dx) * 4;
          r += fine[i]; g += fine[i + 1]; b += fine[i + 2];
        }
        const o = (gy * cols + gx) * 4;
        data[o] = r / 8; data[o + 1] = g / 8; data[o + 2] = b / 8; data[o + 3] = 255;
      }
    }

    let chars = braille ? BRAILLE : params.charset === 'custom'
      ? Array.from(String(params.customChars || ' .:-=+*#%@'))
      : (CHARSETS[params.charset] || CHARSETS.classic);
    if (chars.length < 2) chars = CHARSETS.classic;
    const n = chars.length;
    const L = new Float32Array(cols * rows);
    for (let j = 0, i = 0; j < L.length; j++, i += 4) L[j] = (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) / 255;
    PF.fx.stretchTones(L, params.contrast / 100);
    let Lf = null;
    if (braille) {
      Lf = new Float32Array(tw * th);
      for (let j = 0, i = 0; j < Lf.length; j++, i += 4) Lf[j] = (fine[i] * 0.299 + fine[i + 1] * 0.587 + fine[i + 2] * 0.114) / 255;
      PF.fx.stretchTones(Lf, params.contrast / 100);
    }
    /*
     * Edge characters: where the picture has a clear edge, the cell gets a
     * line character along it (- / | \) instead of a shade, the way hand
     * ASCII artists draw outlines. The angle comes from a Sobel gradient
     * on the cell grid; the edge runs perpendicular to the gradient.
     */
    const edgeIdx = new Int8Array(cols * rows).fill(-1);
    const edgeAmt = (params.edges || 0) / 100;
    if (edgeAmt > 0 && !braille && cols > 2 && rows > 2) {
      const T = 0.8 - edgeAmt * 0.5;
      for (let gy = 1; gy < rows - 1; gy++) for (let gx = 1; gx < cols - 1; gx++) {
        const j = gy * cols + gx;
        const a = L[j - cols - 1], b = L[j - cols], c = L[j - cols + 1];
        const d = L[j - 1], f = L[j + 1];
        const g = L[j + cols - 1], hh = L[j + cols], k = L[j + cols + 1];
        const ex = (c + 2 * f + k) - (a + 2 * d + g);
        const ey = (g + 2 * hh + k) - (a + 2 * b + c);
        if (ex * ex + ey * ey < T * T) continue;
        // Edge direction = gradient rotated 90 degrees, folded to 0..180.
        let ang = Math.atan2(ey, ex) * 180 / Math.PI + 90;
        ang = ((ang % 180) + 180) % 180;
        // Screen y points down, so a rising edge (/) is near 135 degrees.
        edgeIdx[j] = ang < 22.5 || ang >= 157.5 ? 0 : ang < 67.5 ? 3 : ang < 112.5 ? 2 : 1;
      }
    }
    const atlasChars = edgeAmt > 0 && !braille ? chars.concat(EDGE_CHARS) : chars;

    // Ink rows of the atlas.
    const mode = params.colorMode;
    let colorRows;
    if (mode === 'ansi 16') colorRows = ANSI16.map((c) => `rgb(${c.join(',')})`);
    else if (mode === 'source') {
      // 27 levels of RGB (3 per channel) keeps the atlas small but colorful.
      colorRows = [];
      for (let r = 0; r < 3; r++) for (let g = 0; g < 3; g++) for (let b = 0; b < 3; b++) colorRows.push(`rgb(${[r, g, b].map((v) => 40 + v * 107).join(',')})`);
    } else if (onPaper) {
      // Typewriter: four ink strengths, from a dry ribbon to a fresh one.
      const [ir, ig, ib] = PF.fx.hexToRgb(params.ink);
      colorRows = [0.55, 0.72, 0.86, 1].map((t) => `rgba(${ir},${ig},${ib},${t})`);
    } else {
      // Phosphor: three intensities, brightest for the densest glyphs.
      colorRows = [0.55, 0.8, 1].map((t) => mixHex(params.bg, params.ink, t));
    }
    const font = onPaper ? `700 ${Math.ceil(cell * 1.15)}px 'Courier New', Courier, monospace` : `${Math.ceil(cell * 1.12)}px ${FONT}`;
    const A = buildAtlas(atlasChars, colorRows, cell, font, [atlasChars.join(''), colorRows.join(';'), cell, font].join('|'));
    const textRows = [];

    // Background.
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, w, h);
    if (onPaper) ctx.drawImage(paper(w, h, params.bg), 0, 0);
    else { ctx.fillStyle = params.bg; ctx.fillRect(0, 0, w, h); }

    // Text layer (separate canvas so the glow can be made from it).
    // On paper the ink goes straight onto the sheet (translucent ink rows
    // already read as uneven ribbon); screens draw to a layer for the glow.
    const text = onPaper ? null : PF.canvas.scratchCanvas(textCache, w, h);
    const tx = onPaper ? ctx : text.getContext('2d');
    if (!onPaper) tx.clearRect(0, 0, w, h);
    const jitter = (params.jitter / 100) * cell * 0.18;
    for (let gy = 0; gy < rows; gy++) {
      const py = oy + (gy + top) * cell;
      let line = '';
      // Typewriter lines drift a little as the platen advances.
      const lineDrift = jitter ? (PF.fx.hash(gy, 0, 41) - 0.5) * jitter * 1.4 : 0;
      for (let gx = 0; gx < cols; gx++) {
        const j = gy * cols + gx;
        let lum = L[j];
        if (params.invert) lum = 1 - lum;
        let idx;
        if (braille) {
          let bits = 0;
          for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 2; dx++) {
            let v = Lf[(gy * 4 + dy) * tw + gx * 2 + dx];
            if (params.invert) v = 1 - v;
            if (v > BRAILLE_T[dy][dx]) bits |= BRAILLE_BIT[dy][dx];
          }
          idx = bits;
        } else if (edgeIdx[j] >= 0) {
          idx = n + edgeIdx[j];
        } else {
          idx = Math.min(n - 1, Math.floor(lum * n));
        }
        const glyph = atlasChars[idx];
        line += glyph;
        if (glyph === ' ' || (braille && idx === 0)) continue;
        let row;
        if (mode === 'ansi 16') {
          const i = j * 4;
          // Nearest of the 16 colors, skipping black (it would vanish).
          let best = 15, bd = 1e9;
          for (let q = 1; q < 16; q++) {
            const c = ANSI16[q], dr = data[i] - c[0], dg = data[i + 1] - c[1], db = data[i + 2] - c[2];
            const dd = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
            if (dd < bd) { bd = dd; best = q; }
          }
          row = best;
        } else if (mode === 'source') {
          const i = j * 4, q = (v) => Math.min(2, Math.round(v / 127.5));
          row = q(data[i]) * 9 + q(data[i + 1]) * 3 + q(data[i + 2]);
        } else if (onPaper) {
          row = Math.floor(PF.fx.hash(gx, gy, 13) * 4);
        } else {
          row = idx >= n ? 2 : lum >= 0.7 ? 2 : lum >= 0.4 ? 1 : 0;
        }
        let px = ox + gx * cell, qy = py;
        if (jitter) {
          px += (PF.fx.hash(gx, gy, 21) - 0.5) * jitter * 2;
          qy += (PF.fx.hash(gx, gy, 22) - 0.5) * jitter + lineDrift;
          // Whole pixels: sub-pixel stamps are resampled and much slower.
          px = Math.round(px); qy = Math.round(qy);
        }
        tx.drawImage(A, idx * cell, row * cell, cell, cell, px, qy, cell, cell);
        // Typewriter art builds its darkest tones by overstriking a second
        // character on the same spot.
        if (onPaper && idx < n && idx >= n * 0.7) {
          const o2 = n - 1 - ((gx + gy) % 3);
          tx.drawImage(A, o2 * cell, ((row + 1) % 4) * cell, cell, cell, px + 1, qy, cell, cell);
        }
        // Struck twice: some typed characters get a faint doubled impression.
        if (onPaper && jitter && PF.fx.hash(gx, gy, 23) < 0.06) {
          tx.globalAlpha = 0.35;
          tx.drawImage(A, idx * cell, row * cell, cell, cell, px + Math.max(1, Math.round(jitter * 0.8)), qy, cell, cell);
          tx.globalAlpha = 1;
        }
      }
      textRows.push(line.replace(/\s+$/, ''));
    }
    lastText = textRows.join('\n') + '\n';

    // Status line and prompt with a blinking cursor.
    if (chrome) {
      const fpx = Math.max(8, Math.round(cell * 1.05));
      tx.font = `${fpx}px ${FONT}`;
      tx.textBaseline = 'middle';
      const yTop = oy + cell, yBot = oy + (lines - 1) * cell;
      const mark = mode === 'ansi 16' ? '#ffff55' : params.ink;
      if (mode === 'ansi 16') {
        // A bar across the top, like a menu header.
        tx.fillStyle = '#0000aa'; tx.fillRect(0, yTop - cell * 0.75, w, cell * 1.5);
      }
      tx.fillStyle = mark;
      const head = onPaper ? `${cols} x ${rows}` : `${cols}x${rows} CHR  MEM OK  READY`;
      tx.fillText(head, ox + cell, yTop);
      const promptText = String(params.prompt).slice(0, Math.max(0, cols - 4));
      tx.fillStyle = mode === 'ansi 16' ? '#55ffff' : params.ink;
      tx.fillText(promptText, ox + cell, yBot);
      const pw = tx.measureText(promptText + ' ').width;
      const blink = params.cursor && !onPaper ? Math.floor((timeMs || 0) / 530) % 2 === 0 : true;
      if (blink && !onPaper) tx.fillRect(ox + cell + pw, yBot - cell * 0.45, cell * 0.62, cell * 0.9);
      else if (onPaper) tx.fillRect(ox + cell + pw, yBot + cell * 0.4, cell * 0.6, Math.max(1, cell * 0.08));
    }

    // Composite text, with bloom on screens.
    if (!onPaper) {
      ctx.drawImage(text, 0, 0);
      const glowAmt = params.glow / 100;
      if (glowAmt > 0) {
        const gw = Math.max(2, Math.round(w / 4)), gh = Math.max(2, Math.round(h / 4));
        const g = PF.canvas.scratchCanvas(glowCache, gw, gh);
        const gx = g.getContext('2d');
        gx.imageSmoothingEnabled = true; gx.imageSmoothingQuality = 'high';
        gx.clearRect(0, 0, gw, gh);
        gx.drawImage(text, 0, 0, gw, gh);
        ctx.globalCompositeOperation = 'lighter';
        ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
        ctx.globalAlpha = Math.min(1, glowAmt * 1.1);
        ctx.drawImage(g, 0, 0, w, h);
        // Second, wider halo.
        ctx.globalAlpha = glowAmt * 0.6;
        ctx.drawImage(g, -cell, -cell, w + 2 * cell, h + 2 * cell);
        ctx.globalAlpha = 1;
      }
      ctx.globalCompositeOperation = 'source-over';
      if (crt) ctx.drawImage(crtOverlay(w, h, params.scanlines, true), 0, 0);
      else if (params.scanlines > 0) ctx.drawImage(crtOverlay(w, h, params.scanlines, false), 0, 0);
    }
    ctx.restore();
  }

  PF.Effects.register({
    id: 'ascii',
    name: 'Terminal',
    tagline: 'ASCII art on a glowing phosphor CRT, a color BBS screen or a typewriter page.',
    accepts: ['image', 'video'],
    // The current frame as plain text (the export menu offers copy / .txt).
    textExport: () => lastText,
    // The cursor blinks, so stills keep redrawing while it is on.
    animated: (p) => !!p.cursor && !!p.prompt && p.screen !== 'paper',
    params: [
      { key: 'screen', label: 'Screen', type: 'select', options: ['crt', 'flat', 'paper'], default: 'crt' },
      { key: 'cellSize', label: 'Character size', type: 'range', min: 6, max: 28, step: 1, default: 10 },
      { key: 'charset', label: 'Character set', type: 'select', options: ['classic', 'dense', 'blocks', 'braille', 'minimal', 'typed', 'binary', 'katakana', 'custom'], default: 'classic' },
      { key: 'customChars', label: 'Custom characters (light to dark)', type: 'text', default: ' .:-=+*#%@', maxLength: 64, showIf: (p) => p.charset === 'custom' },
      { key: 'edges', label: 'Edge characters', type: 'range', min: 0, max: 100, step: 5, default: 0, showIf: (p) => p.charset !== 'braille' },
      { key: 'colorMode', label: 'Coloring', type: 'select', options: ['mono', 'ansi 16', 'source'], default: 'mono' },
      { key: 'ink', label: 'Phosphor / ink', type: 'color', default: '#41ff6e' },
      { key: 'bg', label: 'Background', type: 'color', default: '#041008' },
      { key: 'glow', label: 'Glow', type: 'range', min: 0, max: 100, step: 5, default: 70, showIf: (p) => p.screen !== 'paper' },
      { key: 'scanlines', label: 'Scanlines', type: 'range', min: 0, max: 100, step: 5, default: 60, showIf: (p) => p.screen !== 'paper' },
      { key: 'jitter', label: 'Typed jitter', type: 'range', min: 0, max: 100, step: 5, default: 0, showIf: (p) => p.screen === 'paper' },
      { key: 'contrast', label: 'Contrast', type: 'range', min: 0, max: 100, step: 5, default: 80 },
      { key: 'invert', label: 'Invert', type: 'toggle', default: false },
      { key: 'prompt', label: 'Prompt line', type: 'text', default: '> view portrait.img' },
      { key: 'cursor', label: 'Blinking cursor', type: 'toggle', default: true, showIf: (p) => p.screen !== 'paper' && !!p.prompt },
    ],
    presets: {
      'green phosphor': { screen: 'crt', cellSize: 10, charset: 'classic', colorMode: 'mono', ink: '#41ff6e', bg: '#041008', glow: 70, scanlines: 60, jitter: 0, contrast: 80, invert: false, prompt: '> view portrait.img', cursor: true, edges: 0 },
      'amber monitor':  { screen: 'crt', cellSize: 9, charset: 'classic', colorMode: 'mono', ink: '#ffb02e', bg: '#120800', glow: 75, scanlines: 70, jitter: 0, contrast: 80, invert: false, prompt: 'A> TYPE PORTRAIT.TXT', cursor: true, edges: 0 },
      'color bbs':      { screen: 'flat', cellSize: 10, charset: 'blocks', colorMode: 'ansi 16', ink: '#aaaaaa', bg: '#000000', glow: 25, scanlines: 30, jitter: 0, contrast: 70, invert: false, prompt: 'Press [ENTER] to continue...', cursor: true, edges: 0 },
      typewriter:       { screen: 'paper', cellSize: 9, charset: 'typed', colorMode: 'mono', ink: '#1d1a24', bg: '#efe8d6', glow: 0, scanlines: 0, jitter: 60, contrast: 100, invert: true, prompt: '', cursor: false, edges: 0 },
      'line art':       { screen: 'flat', cellSize: 9, charset: 'minimal', colorMode: 'mono', ink: '#15151a', bg: '#f6f3ea', glow: 0, scanlines: 0, jitter: 0, contrast: 60, invert: true, prompt: '', cursor: false, edges: 70 },
      braille:          { screen: 'flat', cellSize: 8, charset: 'braille', colorMode: 'mono', ink: '#e9ecf2', bg: '#0d0f14', glow: 20, scanlines: 0, jitter: 0, contrast: 85, invert: false, prompt: '', cursor: false, edges: 0 },
      'katakana neon':  { screen: 'crt', cellSize: 11, charset: 'katakana', colorMode: 'source', ink: '#5cf2ff', bg: '#05040c', glow: 80, scanlines: 40, jitter: 0, contrast: 85, invert: false, prompt: '', cursor: false, edges: 0 },
    },
    apply,
  });
})();
