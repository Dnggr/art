/**
 * effects/callouts.js
 * Numbered callouts: leader lines run from parts of the picture to
 * numbered labels, like a diagram in a field guide, a museum plate or a
 * product breakdown. Tap the picture to place your own points (in tap
 * order: point 1, 2, 3...) and type a name for each, or leave it empty and
 * the effect picks the most detailed spots by itself.
 *
 * PROBLEM: labels placed right next to their points pile on top of each
 * other wherever points cluster (two eyes, a mouth).
 * SOLUTION: send every label to a column at the left or right edge, sort
 * each column by height, then push labels apart until they keep a minimum
 * gap, and walk them back up if the column overflows the bottom. Lines
 * bend once ("elbow") so they leave each point cleanly and arrive level
 * with their label.
 *
 * PROBLEM: on video, re-detecting points every frame makes the numbers
 * jump around between similar-looking spots.
 * SOLUTION: re-detect every 8 frames, match each tracked point to its
 * nearest new detection, and ease toward it, so callouts glide.
 *
 * The default look is a neon HUD: the picture is graded through a
 * dark-to-accent-to-ink ramp (so the color pickers drive the grade), with
 * a small red/blue channel split, scanlines and a vignette; lines and
 * number tags glow, and points get targeting brackets.
 */
(function () {
  const smallCache = {};
  let track = null;
  let frameN = 0;

  function roman(n) {
    const map = [[10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
    let s = '';
    for (const [v, r] of map) while (n >= v) { s += r; n -= v; }
    return s;
  }
  const NUMBERING = {
    '1 2 3': (i) => String(i + 1),
    '01 02 03': (i) => String(i + 1).padStart(2, '0'),
    'A B C': (i) => String.fromCharCode(65 + (i % 26)),
    'i ii iii': (i) => roman(i + 1),
  };

  // --- Automatic points: the most detailed, colorful spots, kept apart ---------------
  function detect(source, count) {
    const sw = source.videoWidth || source.width, sh = source.videoHeight || source.height;
    const k = 96 / Math.max(sw, sh);
    const dw = Math.max(8, Math.round(sw * k)), dh = Math.max(8, Math.round(sh * k));
    const c = PF.canvas.scratchCanvas(smallCache, dw, dh);
    const cx = c.getContext('2d', { willReadFrequently: true });
    cx.imageSmoothingEnabled = true;
    cx.drawImage(source, 0, 0, dw, dh);
    const d = cx.getImageData(0, 0, dw, dh).data;
    const L = new Float32Array(dw * dh), S = new Float32Array(dw * dh);
    for (let i = 0, p = 0; i < L.length; i++, p += 4) {
      const r = d[p], g = d[p + 1], b = d[p + 2];
      L[i] = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      S[i] = mx ? (mx - mn) / mx : 0;
    }
    let score = new Float32Array(dw * dh);
    for (let y = 1; y < dh - 1; y++) {
      for (let x = 1; x < dw - 1; x++) {
        const i = y * dw + x;
        const gx = L[i + 1] - L[i - 1], gy = L[i + dw] - L[i - dw];
        // Busy detail, a little color, and a mild pull toward the middle,
        // where subjects usually are.
        const cdx = (x / dw - 0.5), cdy = (y / dh - 0.5);
        const center = 1 - Math.min(1, Math.sqrt(cdx * cdx + cdy * cdy) * 1.4);
        score[i] = (Math.sqrt(gx * gx + gy * gy) + S[i] * 0.12) * (0.55 + 0.45 * center);
      }
    }
    // Blur twice so a point lands on a detailed area, not a single noisy pixel.
    for (let pass = 0; pass < 2; pass++) {
      const out = new Float32Array(score.length);
      for (let y = 1; y < dh - 1; y++) for (let x = 1; x < dw - 1; x++) {
        let a = 0;
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) a += score[(y + j) * dw + x + i];
        out[y * dw + x] = a / 9;
      }
      score = out;
    }
    const pts = [];
    const r = Math.max(dw, dh) * 0.15;
    const margin = 3;
    for (let n = 0; n < count; n++) {
      let best = -1, bi = -1;
      for (let y = margin; y < dh - margin; y++) for (let x = margin; x < dw - margin; x++) {
        const v = score[y * dw + x];
        if (v > best) { best = v; bi = y * dw + x; }
      }
      if (bi < 0 || best <= 0) break;
      const px = bi % dw, py = (bi / dw) | 0;
      pts.push([(px + 0.5) / dw, (py + 0.5) / dh]);
      for (let y = Math.max(0, Math.floor(py - r)); y < Math.min(dh, Math.ceil(py + r)); y++) {
        for (let x = Math.max(0, Math.floor(px - r)); x < Math.min(dw, Math.ceil(px + r)); x++) {
          if ((x - px) ** 2 + (y - py) ** 2 < r * r) score[y * dw + x] = -1;
        }
      }
    }
    return pts;
  }

  function autoPoints(source, count, isStatic) {
    if (isStatic) { track = null; return detect(source, count); }
    frameN++;
    if (!track || track.length === 0 || frameN % 8 === 0) {
      const found = detect(source, count);
      if (!track || track.length !== found.length) {
        track = found.map((p) => ({ x: p[0], y: p[1], tx: p[0], ty: p[1] }));
      } else {
        const used = new Set();
        track.forEach((t) => {
          let bi = -1, bd = Infinity;
          found.forEach((p, j) => {
            if (used.has(j)) return;
            const dd = (p[0] - t.x) ** 2 + (p[1] - t.y) ** 2;
            if (dd < bd) { bd = dd; bi = j; }
          });
          if (bi >= 0) { used.add(bi); t.tx = found[bi][0]; t.ty = found[bi][1]; }
        });
      }
    }
    track.forEach((t) => { t.x += (t.tx - t.x) * 0.15; t.y += (t.ty - t.y) * 0.15; });
    return track.map((t) => [t.x, t.y]);
  }

  // --- Layout --------------------------------------------------------------------------------
  function imageRect(w, h, params) {
    const m = params.margin / 100;
    if (m <= 0) return { x: 0, y: 0, w, h };
    const mx = Math.round(w * m);
    const iw = w - mx * 2, ih = Math.round(iw * h / w);
    return { x: mx, y: Math.round((h - ih) * 0.42), w: iw, h: ih };
  }

  function fontFor(style, fs, bold) {
    if (style === 'marker') return `${bold ? 700 : 400} ${Math.round(fs * 1.15)}px Kalam, 'Patrick Hand', cursive`;
    if (style === 'neon') return `700 ${Math.round(fs * 0.95)}px ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace`;
    if (style === 'technical') return `${bold ? 700 : 400} ${Math.round(fs * 0.95)}px ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace`;
    return `${bold ? 700 : 400} ${fs}px Georgia, 'Times New Roman', serif`;
  }

  function layoutColumns(items, rect, w, h, fs, inside) {
    const left = [], right = [];
    items.forEach((it) => (it.x < rect.x + rect.w / 2 ? left : right).push(it));
    // Keep the columns roughly balanced when everything sits on one side.
    const move = (from, to, pickRight) => {
      from.sort((a, b) => a.x - b.x);
      to.push(pickRight ? from.pop() : from.shift());
    };
    while (left.length > right.length + 2) move(left, right, true);
    while (right.length > left.length + 2) move(right, left, false);
    const gap = fs * 2.3;
    const top = (inside ? rect.y : 0) + fs * 1.6, bottom = (inside ? rect.y + rect.h : h) - fs * 1.6;
    [left, right].forEach((col, side) => {
      col.sort((a, b) => a.y - b.y);
      col.forEach((it, i) => { it.ly = Math.max(it.y, i ? col[i - 1].ly + gap : top); });
      for (let i = col.length - 1; i >= 0; i--) {
        const lim = i === col.length - 1 ? bottom : col[i + 1].ly - gap;
        if (col[i].ly > lim) col[i].ly = lim;
      }
      col.forEach((it) => { it.side = side === 0 ? 'left' : 'right'; });
    });
    return { left, right };
  }

  // --- Drawing ---------------------------------------------------------------------------------
  function wobblyPath(ctx, pts, seed) {
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
      const len = Math.hypot(bx - ax, by - ay) || 1;
      const off = (PF.fx.hash(i, seed, 9) - 0.5) * Math.min(14, len * 0.12);
      const mx = (ax + bx) / 2 - ((by - ay) / len) * off, my = (ay + by) / 2 + ((bx - ax) / len) * off;
      ctx.quadraticCurveTo(mx, my, bx, by);
    }
  }

  function partial(pts, g) {
    if (g >= 1) return pts;
    const lens = [];
    let total = 0;
    for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); lens.push(l); total += l; }
    let left = total * g;
    const out = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      if (left >= lens[i - 1]) { out.push(pts[i]); left -= lens[i - 1]; continue; }
      const t = lens[i - 1] ? left / lens[i - 1] : 0;
      out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]);
      break;
    }
    return out;
  }

  // Fit a name into `room` px: full size, a bit smaller, then two lines.
  function fitName(ctx, style, name, fs, room) {
    for (const k of [1, 0.85]) {
      const size = Math.round(fs * k);
      ctx.font = fontFor(style, size, false);
      const wv = ctx.measureText(name).width;
      if (wv <= room) return { lines: [name], size, width: wv };
    }
    const size = Math.round(fs * 0.85);
    ctx.font = fontFor(style, size, false);
    const words = name.split(/\s+/);
    if (words.length < 2) return { lines: [name], size, width: room };
    let best = null;
    for (let i = 1; i < words.length; i++) {
      const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
      const wv = Math.max(ctx.measureText(a).width, ctx.measureText(b).width);
      if (!best || wv < best.width) best = { lines: [a, b], size, width: Math.min(room, wv) };
    }
    return best;
  }

  // --- Neon grade -------------------------------------------------------------------------------
  const gradeCache = {};
  function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
  function cyberGrade(ctx, source, rect, params) {
    const gw = Math.max(1, Math.round(rect.w)), gh = Math.max(1, Math.round(rect.h));
    const c = PF.canvas.scratchCanvas(gradeCache, gw, gh);
    const cx = c.getContext('2d', { willReadFrequently: true });
    cx.drawImage(source, 0, 0, gw, gh);
    const img = cx.getImageData(0, 0, gw, gh);
    const src = new Uint8ClampedArray(img.data);
    const d = img.data;
    const ink = PF.fx.hexToRgb(params.ink), acc = PF.fx.hexToRgb(params.accent), bg = PF.fx.hexToRgb(params.paper);
    // Ramp: near-black shadows, accent mids, ink highlights, white peaks.
    const lut = new Array(256);
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      lut[i] = t < 0.38 ? mix(bg, acc, Math.pow(t / 0.38, 1.3) * 0.85)
        : t < 0.78 ? mix(mix(bg, acc, 0.85), ink, (t - 0.38) / 0.4)
        : mix(ink, [255, 255, 255], (t - 0.78) / 0.22 * 0.7);
    }
    const split = Math.max(1, Math.round(gw * 0.0035));
    for (let y = 0; y < gh; y++) {
      const row = y * gw;
      for (let x = 0; x < gw; x++) {
        const p = (row + x) * 4;
        const pr = (row + Math.min(gw - 1, x + split)) * 4, pb = (row + Math.max(0, x - split)) * 4;
        const r = src[pr], g = src[p + 1], b = src[pb + 2];
        let L = r * 0.299 + g * 0.587 + b * 0.114;
        L = Math.max(0, Math.min(255, (L - 128) * 1.18 + 128)) | 0;
        const m = lut[L];
        // Mostly the ramp, a little of the original (split) color for life.
        d[p] = m[0] * 0.78 + r * 0.22;
        d[p + 1] = m[1] * 0.78 + g * 0.22;
        d[p + 2] = m[2] * 0.78 + b * 0.22;
      }
    }
    cx.putImageData(img, 0, 0);
    ctx.drawImage(c, rect.x, rect.y, rect.w, rect.h);
    // Scanlines, a faint grid and a vignette.
    ctx.save();
    ctx.beginPath(); ctx.rect(rect.x, rect.y, rect.w, rect.h); ctx.clip();
    const step = Math.max(3, Math.round(rect.h / 260));
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    for (let y = rect.y; y < rect.y + rect.h; y += step) ctx.fillRect(rect.x, y, rect.w, Math.max(1, step / 3));
    ctx.strokeStyle = params.ink; ctx.globalAlpha = 0.07; ctx.lineWidth = 1;
    const cell = rect.w / 12;
    ctx.beginPath();
    for (let x = rect.x + cell; x < rect.x + rect.w; x += cell) { ctx.moveTo(x, rect.y); ctx.lineTo(x, rect.y + rect.h); }
    for (let y = rect.y + cell; y < rect.y + rect.h; y += cell) { ctx.moveTo(rect.x, y); ctx.lineTo(rect.x + rect.w, y); }
    ctx.stroke();
    ctx.globalAlpha = 1;
    const vg = ctx.createRadialGradient(rect.x + rect.w / 2, rect.y + rect.h / 2, Math.min(rect.w, rect.h) * 0.35,
      rect.x + rect.w / 2, rect.y + rect.h / 2, Math.hypot(rect.w, rect.h) * 0.6);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = vg; ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.restore();
  }

  // Targeting brackets around the frame.
  function frameBrackets(ctx, rect, fs, color) {
    const k = fs * 1.6, m = fs * 0.7;
    ctx.save();
    ctx.strokeStyle = color; ctx.lineWidth = Math.max(1.5, fs * 0.1);
    ctx.shadowColor = color; ctx.shadowBlur = fs * 0.5;
    ctx.beginPath();
    [[rect.x + m, rect.y + m, 1, 1], [rect.x + rect.w - m, rect.y + m, -1, 1],
      [rect.x + m, rect.y + rect.h - m, 1, -1], [rect.x + rect.w - m, rect.y + rect.h - m, -1, -1]]
      .forEach(([x, y, sx, sy]) => { ctx.moveTo(x, y + sy * k); ctx.lineTo(x, y); ctx.lineTo(x + sx * k, y); });
    ctx.stroke();
    ctx.restore();
  }

  function apply(ctx, source, w, h, params, timeMs, info) {
    const isStatic = !info || info.isStatic;
    const rect = imageRect(w, h, params);
    const inside = params.margin <= 0;
    const fs = Math.max(11, Math.round(Math.min(w, h) * 0.026 * (params.textSize / 100)));
    const style = params.style;

    // Paper, then the picture with its treatment.
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.fillStyle = params.paper;
    ctx.fillRect(0, 0, w, h);
    if (params.picture === 'mono') ctx.filter = 'grayscale(1) contrast(1.08)';
    else if (params.picture === 'muted') ctx.filter = 'saturate(0.35) brightness(1.05)';
    if (params.picture === 'cyber') cyberGrade(ctx, source, rect, params);
    else ctx.drawImage(source, rect.x, rect.y, rect.w, rect.h);
    ctx.filter = 'none';
    if (params.picture === 'muted') {
      ctx.globalAlpha = 0.28; ctx.fillRect(rect.x, rect.y, rect.w, rect.h); ctx.globalAlpha = 1;
    }
    if (style === 'neon') frameBrackets(ctx, rect, fs, params.ink);
    else if (!inside) {
      ctx.strokeStyle = params.ink; ctx.lineWidth = Math.max(1, fs * 0.06);
      ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.w - 1, rect.h - 1);
    }
    ctx.restore();

    // Points: yours (in tap order), or automatic ones.
    const pins = PF.fx.parsePins(params.pins);
    const manual = pins.length > 0;
    const raw = manual ? pins : autoPoints(source, params.count, isStatic);
    const names = String(params.names || '').split(',').map((s) => s.trim());
    const fmt = NUMBERING[params.numbering] || NUMBERING['1 2 3'];
    let items = raw.map((p, i) => ({ x: rect.x + p[0] * rect.w, y: rect.y + p[1] * rect.h, order: i }));

    const { left, right } = layoutColumns(items, rect, w, h, fs, inside);
    // Auto points number in reading order (down the left, then down the
    // right); your own points keep the order you tapped them in, so the
    // names you typed line up.
    if (!manual) [...left, ...right].forEach((it, i) => { it.order = i; });
    items = [...left, ...right];

    const r = fs * 0.85;               // badge radius
    const pad = fs * 0.9;
    const neon = style === 'neon';
    const lineW = Math.max(1, fs * (style === 'marker' ? 0.13 : neon ? 0.09 : 0.075));
    const moving = params.animate || !isStatic;
    const showBeside = params.labels === 'beside' || params.labels === 'both';
    const showKey = params.labels === 'key' || params.labels === 'both';

    // Animation: callouts draw in one by one, hold, then fade, every 5 s.
    const T = 5000;
    const t = params.animate ? (timeMs % T) / 1000 : 99;
    const fade = params.animate ? Math.min(1, Math.max(0, (5 - t) / 0.5)) : 1;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.textBaseline = 'middle';
    items.sort((a, b) => a.order - b.order).forEach((it) => {
      const g = params.animate ? Math.min(1, Math.max(0, (t - 0.3 - it.order * 0.35) / 0.5)) : 1;
      if (g <= 0) return;
      const isLeft = it.side === 'left';
      const towardImage = isLeft ? 1 : -1;
      // Badge position: in the margin next to the image, or inside its edge.
      const bx = inside
        ? (isLeft ? rect.x + pad + r : rect.x + rect.w - pad - r)
        : (isLeft ? rect.x - pad - r : rect.x + rect.w + pad + r);
      let by = it.ly;
      const label = fmt(it.order);
      ctx.font = fontFor(style, fs, true);
      const bw = Math.max(r * 2, ctx.measureText(label).width + fs * 0.8);

      // Name: in the margin it sits outside the badge; on the picture it
      // sits inside, between badge and line, so the line ends at the
      // label instead of running underneath it.
      const name = showBeside ? names[it.order] : '';
      const room = inside ? rect.w * 0.38 : (isLeft ? rect.x - pad * 2 - bw : w - (rect.x + rect.w) - pad * 2 - bw);
      const nm = name && room > fs * 2 ? fitName(ctx, style, name, fs, room) : null;
      const gapN = fs * 0.5;
      const nameX = !nm ? 0 : inside
        ? bx + towardImage * (bw / 2 + gapN)
        : bx - towardImage * (bw / 2 + gapN);
      const lineEnd = inside && nm ? nameX + towardImage * (nm.width + fs * 0.45) : bx + towardImage * (bw / 2);
      const elbowX = inside
        ? lineEnd + towardImage * fs * 1.4
        : (isLeft ? rect.x + fs * 1.2 : rect.x + rect.w - fs * 1.2);
      let path;
      // A point that sits horizontally within its own label (near the
      // picture's edge) gets a short vertical line to the label's top or
      // bottom instead of a line doubling back underneath it.
      const boxL = isLeft ? bx - bw / 2 : lineEnd, boxR = isLeft ? lineEnd : bx + bw / 2;
      const under = inside && it.x >= boxL && it.x <= boxR;
      // ...and if the label would cover its own point, it steps aside.
      if (under && Math.abs(it.y - by) < r * 2.6) by = it.y + (it.y > rect.y + rect.h / 2 ? -1 : 1) * fs * 2.6;
      if (under) path = [[it.x, it.y], [it.x, it.y < by ? by - r - 2 : by + r + 2]];
      else if (params.lines === 'straight') path = [[it.x, it.y], [lineEnd, by]];
      else {
        const ex = isLeft ? Math.min(elbowX, it.x) : Math.max(elbowX, it.x);
        path = [[it.x, it.y], [ex, by], [lineEnd, by]];
      }
      const drawn = partial(path, g);
      let alpha = fade;
      // Neon tags flicker now and then on video and animated output.
      if (neon && moving && PF.fx.hash(Math.floor(timeMs / 90), it.order, 3) > 0.96) alpha *= 0.35;

      // Leader line, with a soft paper halo so it reads over busy pixels.
      ctx.setLineDash(style === 'technical' ? [fs * 0.45, fs * 0.3] : []);
      for (const pass of [0, 1]) {
        ctx.strokeStyle = pass ? params.ink : params.paper;
        ctx.lineWidth = pass ? lineW : lineW + Math.max(2, fs * 0.16);
        ctx.globalAlpha = alpha * (pass ? 1 : 0.7);
        ctx.shadowColor = params.ink;
        ctx.shadowBlur = neon && pass ? fs * 0.6 : 0;
        ctx.beginPath();
        if (style === 'marker' && g >= 1) wobblyPath(ctx, drawn, it.order + 1);
        else { ctx.moveTo(drawn[0][0], drawn[0][1]); for (let i = 1; i < drawn.length; i++) ctx.lineTo(drawn[i][0], drawn[i][1]); }
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.shadowBlur = 0;
      ctx.globalAlpha = alpha;

      // The mark on the picture.
      const mr = fs * 0.28;
      ctx.lineWidth = Math.max(1.5, fs * 0.1);
      if (params.mark === 'reticle') {
        const pulse = moving ? 1 + 0.12 * Math.sin(timeMs / 260 + it.order) : 1;
        const s = fs * 0.95 * pulse, k = s * 0.45;
        ctx.save();
        ctx.strokeStyle = params.accent; ctx.lineWidth = Math.max(1.5, fs * 0.1);
        ctx.shadowColor = params.accent; ctx.shadowBlur = fs * 0.6;
        ctx.beginPath();
        [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sy]) => {
          const x = it.x + sx * s, y = it.y + sy * s;
          ctx.moveTo(x, y - sy * k); ctx.lineTo(x, y); ctx.lineTo(x - sx * k, y);
        });
        ctx.stroke();
        ctx.restore();
      } else if (params.mark === 'ring') {
        ctx.strokeStyle = params.paper; ctx.lineWidth += 2;
        ctx.beginPath(); ctx.arc(it.x, it.y, fs * 1.1, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = params.accent; ctx.lineWidth -= 2;
        ctx.beginPath(); ctx.arc(it.x, it.y, fs * 1.1, 0, Math.PI * 2); ctx.stroke();
      } else if (params.mark === 'cross') {
        ctx.strokeStyle = params.accent;
        ctx.beginPath();
        ctx.moveTo(it.x - mr * 2, it.y); ctx.lineTo(it.x + mr * 2, it.y);
        ctx.moveTo(it.x, it.y - mr * 2); ctx.lineTo(it.x, it.y + mr * 2);
        ctx.stroke();
      }
      ctx.fillStyle = params.paper;
      ctx.beginPath(); ctx.arc(it.x, it.y, mr + Math.max(1.5, fs * 0.08), 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = neon ? params.ink : params.accent;
      if (neon) { ctx.shadowColor = params.ink; ctx.shadowBlur = fs * 0.5; }
      ctx.beginPath(); ctx.arc(it.x, it.y, neon ? mr * 0.7 : mr, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;

      // Badge and name, once the line has arrived.
      const ba = Math.min(1, Math.max(0, (g - 0.75) / 0.25)) * alpha;
      if (ba <= 0) return;
      ctx.globalAlpha = ba;
      ctx.font = fontFor(style, fs, true);
      ctx.lineWidth = Math.max(1, fs * 0.08);
      if (neon) {
        // A tag with one clipped corner, glowing in the accent color.
        const x0 = bx - bw / 2, y0 = by - r, cut = r * 0.7;
        ctx.beginPath();
        ctx.moveTo(x0 + cut, y0); ctx.lineTo(x0 + bw, y0); ctx.lineTo(x0 + bw, y0 + r * 2);
        ctx.lineTo(x0, y0 + r * 2); ctx.lineTo(x0, y0 + cut); ctx.closePath();
        ctx.fillStyle = params.paper; ctx.globalAlpha = ba * 0.85; ctx.fill();
        ctx.globalAlpha = ba;
        ctx.strokeStyle = params.accent; ctx.lineWidth = Math.max(1.5, fs * 0.1);
        ctx.shadowColor = params.accent; ctx.shadowBlur = fs * 0.7;
        ctx.stroke();
        ctx.shadowColor = params.ink; ctx.shadowBlur = fs * 0.5;
        ctx.fillStyle = params.ink;
      } else if (style === 'technical') {
        ctx.fillStyle = params.paper; ctx.strokeStyle = params.ink;
        ctx.fillRect(bx - bw / 2, by - r, bw, r * 2); ctx.strokeRect(bx - bw / 2, by - r, bw, r * 2);
        ctx.fillStyle = params.ink;
      } else if (style === 'marker') {
        ctx.fillStyle = params.paper;
        ctx.globalAlpha = ba * 0.85;
        ctx.beginPath(); ctx.ellipse(bx, by, bw / 2 + 2, r + 1, -0.12, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = ba;
        ctx.strokeStyle = params.accent;
        ctx.lineWidth = Math.max(1.5, fs * 0.11);
        ctx.beginPath(); ctx.ellipse(bx, by, bw / 2 + 2, r + 1, -0.12, 0.25, Math.PI * 2 + 0.1); ctx.stroke();
        ctx.fillStyle = params.ink;
      } else {
        ctx.fillStyle = params.accent;
        ctx.beginPath(); ctx.ellipse(bx, by, bw / 2, r, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = params.paper;
      }
      ctx.textAlign = 'center';
      ctx.fillText(label, bx, by + fs * 0.04);
      ctx.shadowBlur = 0;

      if (nm) {
        // Text runs away from the badge: right of it on the left column
        // when on the picture, left of it in the left margin.
        const alignLeft = inside ? isLeft : !isLeft;
        const lh = nm.size * 1.15;
        const top = by - (lh * nm.lines.length) / 2;
        const x0 = alignLeft ? nameX - fs * 0.25 : nameX - nm.width - fs * 0.25;
        if (inside || style === 'marker' || neon) {
          // Opaque paper backing first, so nothing shows through the text.
          ctx.fillStyle = params.paper;
          ctx.globalAlpha = ba * 0.9;
          ctx.fillRect(x0, top - nm.size * 0.15, nm.width + fs * 0.5, lh * nm.lines.length + nm.size * 0.3);
          if (style === 'marker') {
            ctx.fillStyle = params.accent;
            ctx.globalAlpha = ba * 0.25;
            ctx.fillRect(x0, top - nm.size * 0.15, nm.width + fs * 0.5, lh * nm.lines.length + nm.size * 0.3);
          }
          ctx.globalAlpha = ba;
        }
        ctx.fillStyle = params.ink;
        ctx.font = fontFor(style, nm.size, false);
        ctx.textAlign = alignLeft ? 'left' : 'right';
        nm.lines.forEach((ln, i) => ctx.fillText(ln, nameX, top + lh * (i + 0.5) + nm.size * 0.04, room));
      }
    });
    ctx.globalAlpha = fade;

    // Title, top left.
    if (params.title) {
      ctx.font = fontFor(style, Math.round(fs * 1.35), true);
      ctx.fillStyle = params.ink;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      const ty = inside ? fs * 2 : Math.max(fs * 1.6, rect.y - fs * 0.8);
      if (inside) {
        const tw = ctx.measureText(params.title).width;
        ctx.fillStyle = params.paper; ctx.globalAlpha = fade * 0.85;
        ctx.fillRect(fs * 0.6, ty - fs * 1.4, tw + fs * 0.8, fs * 1.9);
        ctx.globalAlpha = fade; ctx.fillStyle = params.ink;
      }
      ctx.fillText(params.title, inside ? fs : rect.x, ty, w - fs * 2);
    }

    // Key: "1 Eyes   2 Lips ..." under the picture (or in a box inside it).
    if (showKey) {
      const entries = items.slice().sort((a, b) => a.order - b.order)
        .map((it) => ({ n: fmt(it.order), name: names[it.order] })).filter((e) => e.name);
      if (entries.length) {
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        const kf = Math.round(fs * 0.9);
        const lineH = kf * 1.6;
        if (!inside && h - (rect.y + rect.h) > lineH * 1.4) {
          let x = rect.x, y = rect.y + rect.h + lineH * 0.9;
          entries.forEach((e) => {
            ctx.font = fontFor(style, kf, true);
            const nw = ctx.measureText(e.n).width;
            ctx.font = fontFor(style, kf, false);
            const tw = ctx.measureText(e.name).width;
            if (x + nw + tw + kf * 2 > rect.x + rect.w && x > rect.x) { x = rect.x; y += lineH; }
            ctx.font = fontFor(style, kf, true); ctx.fillStyle = params.accent; ctx.fillText(e.n, x, y);
            ctx.font = fontFor(style, kf, false); ctx.fillStyle = params.ink; ctx.fillText(e.name, x + nw + kf * 0.45, y);
            x += nw + tw + kf * 1.8;
          });
        } else {
          ctx.font = fontFor(style, kf, false);
          const bw = Math.max(...entries.map((e) => ctx.measureText(e.n + '  ' + e.name).width)) + kf * 1.6;
          const bh = entries.length * lineH + kf * 0.6;
          // Put the key in whichever corner covers the fewest points and
          // labels (the title owns the top left).
          const corners = [
            [rect.x + kf, rect.y + rect.h - bh - kf],
            [rect.x + rect.w - bw - kf, rect.y + rect.h - bh - kf],
            [rect.x + rect.w - bw - kf, rect.y + kf],
            [rect.x + kf, rect.y + kf],
          ];
          const badgeX = (it) => (it.side === 'left' ? rect.x + pad + r : rect.x + rect.w - pad - r);
          const hits = (cx, cy) => items.reduce((n, it) => {
            const inBox = (x, y) => x > cx - fs && x < cx + bw + fs && y > cy - fs && y < cy + bh + fs;
            return n + (inBox(it.x, it.y) ? 1 : 0) + (inBox(badgeX(it), it.ly) ? 1 : 0);
          }, 0);
          let pick = 0, fewest = Infinity;
          corners.forEach(([cx, cy], i) => {
            const n = hits(cx, cy) + (i === 3 && params.title ? 100 : 0);
            if (n < fewest) { fewest = n; pick = i; }
          });
          const [x0, y0] = corners[pick];
          ctx.fillStyle = params.paper; ctx.globalAlpha = fade * 0.9; ctx.fillRect(x0, y0, bw, bh); ctx.globalAlpha = fade;
          ctx.strokeStyle = params.ink; ctx.lineWidth = 1; ctx.strokeRect(x0 + 0.5, y0 + 0.5, bw, bh);
          entries.forEach((e, i) => {
            const y = y0 + kf * 0.3 + lineH * (i + 0.5);
            ctx.font = fontFor(style, kf, true); ctx.fillStyle = params.accent; ctx.fillText(e.n, x0 + kf * 0.7, y);
            const nw = ctx.measureText(e.n).width;
            ctx.font = fontFor(style, kf, false); ctx.fillStyle = params.ink; ctx.fillText(e.name, x0 + kf * 0.7 + nw + kf * 0.5, y);
          });
        }
      }
    }
    ctx.restore();
  }

  PF.Effects.register({
    id: 'callouts',
    name: 'Callouts',
    tagline: 'Glowing numbered markers on the parts of your picture, over a neon HUD grade.',
    accepts: ['image', 'video'],
    animated: (p) => p.animate,
    note: 'Tap the picture to place numbered points (tap a point again to remove it). With no points placed, the most detailed spots are picked for you. Want names too? Type them in order, separated by commas, and set Show names to beside or key.',
    // Taps on the canvas add or remove pins; the engine stores them in the
    // hidden `pins` param, so undo, share links and memory all work.
    pins: {
      key: 'pins',
      max: 12,
      map(nx, ny, w, h, params) {
        const r = imageRect(w, h, params);
        const ix = (nx * w - r.x) / r.w, iy = (ny * h - r.y) / r.h;
        return ix < 0 || ix > 1 || iy < 0 || iy > 1 ? null : [ix, iy];
      },
    },
    params: [
      { key: 'names', label: 'Names (in order, comma separated)', type: 'text', maxLength: 240, default: '' },
      { key: 'title', label: 'Title', type: 'text', maxLength: 60, default: '' },
      { key: 'count', label: 'Automatic points (when none placed)', type: 'range', min: 1, max: 10, step: 1, default: 5 },
      { key: 'style', label: 'Style', type: 'select', options: ['neon', 'editorial', 'technical', 'marker'], default: 'neon' },
      { key: 'labels', label: 'Show names', type: 'select', options: ['numbers only', 'beside', 'key', 'both'], default: 'numbers only' },
      { key: 'numbering', label: 'Numbering', type: 'select', options: Object.keys(NUMBERING), default: '01 02 03' },
      { key: 'lines', label: 'Lines', type: 'select', options: ['elbow', 'straight'], default: 'elbow' },
      { key: 'mark', label: 'Mark on the picture', type: 'select', options: ['reticle', 'dot', 'ring', 'cross'], default: 'reticle' },
      { key: 'margin', label: 'Side margins (0 = labels on the picture)', type: 'range', min: 0, max: 30, step: 1, default: 0 },
      { key: 'textSize', label: 'Text size', type: 'range', min: 60, max: 200, step: 5, default: 100 },
      { key: 'picture', label: 'Picture', type: 'select', options: ['cyber', 'original', 'muted', 'mono'], default: 'cyber' },
      { key: 'ink', label: 'Lines and numbers', type: 'color', default: '#3ef3ff' },
      { key: 'paper', label: 'Background', type: 'color', default: '#07060f' },
      { key: 'accent', label: 'Tags and marks', type: 'color', default: '#ff2bd6' },
      { key: 'animate', label: 'Draw the lines in (loops every 5 s)', type: 'toggle', default: false },
      { key: 'pins', label: 'Points', type: 'text', maxLength: 200, default: '', hidden: true },
    ],
    presets: {
      'neon hud':     { style: 'neon', margin: 0, picture: 'cyber', mark: 'reticle', lines: 'elbow', labels: 'numbers only', numbering: '01 02 03', ink: '#3ef3ff', paper: '#07060f', accent: '#ff2bd6', animate: false },
      'acid signal':  { style: 'neon', margin: 0, picture: 'cyber', mark: 'reticle', lines: 'straight', labels: 'numbers only', numbering: '01 02 03', ink: '#c6ff3d', paper: '#050806', accent: '#ff3d6e', animate: true },
      'blackout':     { style: 'neon', margin: 12, picture: 'cyber', mark: 'reticle', lines: 'elbow', labels: 'numbers only', numbering: '01 02 03', ink: '#ffe14d', paper: '#0a0a0c', accent: '#00e5ff', animate: false },
      'museum plate': { style: 'editorial', margin: 16, picture: 'original', mark: 'dot', lines: 'elbow', labels: 'beside', numbering: '1 2 3', ink: '#1f1e24', paper: '#fbf8f1', accent: '#e5483b', animate: false },
      blueprint:      { style: 'technical', margin: 0, picture: 'mono', mark: 'cross', lines: 'elbow', labels: 'both', numbering: '1 2 3', ink: '#e8f1ff', paper: '#123a6b', accent: '#ffd23f', animate: false },
      'hand notes':   { style: 'marker', margin: 0, picture: 'original', mark: 'ring', lines: 'straight', labels: 'beside', numbering: '1 2 3', ink: '#1f1e24', paper: '#fffdf4', accent: '#e5483b', animate: false },
      'reel intro':   { style: 'editorial', margin: 0, picture: 'muted', mark: 'ring', lines: 'elbow', labels: 'beside', numbering: '1 2 3', ink: '#ffffff', paper: '#111014', accent: '#ffe34a', animate: true },
    },
    // Home-page preview: points on the sample doodle's sun, cloud, roof, door and hill.
    demo: { pins: '0.720,0.300;0.180,0.200;0.230,0.560;0.300,0.780;0.640,0.640', textSize: 130 },
    apply,
  });
})();
