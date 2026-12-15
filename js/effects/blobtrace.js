/**
 * effects/blobtrace.js
 * Computer-vision tracking as an art piece: the picture is dimmed and
 * tinted like a monitor feed, the most contrasty spots get labelled boxes
 * with an ID and a confidence number, a network of lines joins them, and a
 * HUD readout sits in the corner. Other looks reuse the same detector:
 *   - constellation: stars with glints joined by thin lines on a night-sky
 *     tint, with a faint field of background stars;
 *   - evidence board: red string between pushpins on a warm cork tint,
 *     with little paper tags;
 *   - minimal: thin white lines and small rings over the plain picture.
 *
 * This is NOT real computer-vision blob detection (no SIFT/DoG/optical
 * flow) -- it's a lightweight, honest approximation built from three
 * understandable steps, cheap enough to rerun on every video frame:
 *   1. Downsample to a coarse grid and score each cell by local contrast
 *      against its 4-neighbors -- a crude edge/corner detector.
 *   2. Greedily keep the highest-scoring cells, skipping any candidate too
 *      close to one already kept, so points spread across the frame.
 *   3. Connect each kept point to its nearest neighbors, which reads as a
 *      coherent network without the clutter of connecting everything.
 *
 * PROBLEM: on video, points are re-detected every frame, so IDs would
 * shuffle and boxes would jump between similar spots.
 * SOLUTION: keep last frame's tracks; each new detection takes the ID of
 * the nearest old track (if close enough), and positions are eased toward
 * the new detection, so a box glides and keeps its number.
 *
 * PROBLEM: tinting the picture per pixel at full size, every frame, costs
 * more than all the drawing combined.
 * SOLUTION: grade at half size in one ImageData pass (a 256-entry ramp
 * from the look's shadow color to its tint), then scale up with smoothing.
 */
(function () {
  const tinyCache = {}, gradeCache = {}, texCache = {};
  let tracks = [];
  let nextId = 1;
  let frameN = 0;

  const LOOKS = {
    tracker: { shadow: '#020806', ramp: 0.9 },
    constellation: { shadow: '#01030c', ramp: 0.7 },
    evidence: { shadow: '#2a1608', ramp: 0.55 },
    minimal: { shadow: '#000000', ramp: 0 },
  };
  const GREEK = ['α', 'β', 'γ', 'δ', 'ε', 'ζ', 'η', 'θ', 'ι', 'κ', 'λ', 'μ', 'ν', 'ξ', 'ο', 'π', 'ρ', 'σ', 'τ', 'υ', 'φ', 'χ', 'ψ', 'ω'];

  // --- Detection ----------------------------------------------------------------------
  function detect(source, w, h, params) {
    const cols = Math.max(4, Math.round(params.density));
    const rows = Math.max(4, Math.round(params.density * (h / w)));
    const cellW = w / cols, cellH = h / rows;
    const tiny = PF.canvas.scratchCanvas(tinyCache, cols, rows);
    const tctx = tiny.getContext('2d', { willReadFrequently: true });
    tctx.imageSmoothingEnabled = true;
    tctx.clearRect(0, 0, cols, rows);
    tctx.drawImage(source, 0, 0, cols, rows);
    const data = tctx.getImageData(0, 0, cols, rows).data;
    const n = cols * rows;
    const lum = new Float32Array(n);
    for (let p = 0; p < n; p++) {
      const i = p * 4;
      lum[p] = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
    }
    const scores = new Float32Array(n);
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const p = gy * cols + gx;
        let s = 0, c = 0;
        if (gx > 0) { s += Math.abs(lum[p] - lum[p - 1]); c++; }
        if (gx < cols - 1) { s += Math.abs(lum[p] - lum[p + 1]); c++; }
        if (gy > 0) { s += Math.abs(lum[p] - lum[p - cols]); c++; }
        if (gy < rows - 1) { s += Math.abs(lum[p] - lum[p + cols]); c++; }
        scores[p] = c ? s / c : 0;
      }
    }
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => scores[b] - scores[a]);
    const minDist = params.minDistance;
    const chosen = [];
    const top = scores[order[0]] || 1;
    for (const idx of order) {
      if (chosen.length >= params.points) break;
      if (scores[idx] <= 0.5) continue;
      const gx = idx % cols, gy = Math.floor(idx / cols);
      let farEnough = true;
      for (const c of chosen) {
        const dx = c.gx - gx, dy = c.gy - gy;
        if (dx * dx + dy * dy < minDist * minDist) { farEnough = false; break; }
      }
      if (farEnough) {
        chosen.push({ gx, gy, score: scores[idx], conf: 0.55 + 0.44 * Math.min(1, scores[idx] / top), x: gx * cellW + cellW / 2, y: gy * cellH + cellH / 2 });
      }
    }
    return chosen;
  }

  /** Gives detections stable IDs and eased positions on video. */
  function track(found, isStatic, w, h) {
    if (isStatic) {
      tracks = [];
      nextId = 1;
      return found.map((p, i) => Object.assign(p, { id: i + 1 }));
    }
    const reach = Math.min(w, h) * 0.12;
    const used = new Set();
    const next = [];
    found.forEach((p) => {
      let best = -1, bd = reach * reach;
      tracks.forEach((t, j) => {
        if (used.has(j)) return;
        const d = (t.x - p.x) ** 2 + (t.y - p.y) ** 2;
        if (d < bd) { bd = d; best = j; }
      });
      if (best >= 0) {
        used.add(best);
        const t = tracks[best];
        next.push(Object.assign(p, { id: t.id, x: t.x + (p.x - t.x) * 0.35, y: t.y + (p.y - t.y) * 0.35, conf: t.conf + (p.conf - t.conf) * 0.2 }));
      } else {
        next.push(Object.assign(p, { id: nextId++ }));
      }
    });
    if (nextId > 999) nextId = 1;
    tracks = next.map((p) => ({ id: p.id, x: p.x, y: p.y, conf: p.conf }));
    return next;
  }

  // --- Background grade ---------------------------------------------------------------
  function drawGraded(ctx, source, w, h, params) {
    const look = LOOKS[params.look] || LOOKS.tracker;
    if (!params.showImage) {
      ctx.fillStyle = look.shadow === '#000000' ? '#0b0c10' : look.shadow;
      ctx.fillRect(0, 0, w, h);
      return;
    }
    const gw = Math.max(2, Math.round(w / 2)), gh = Math.max(2, Math.round(h / 2));
    const c = PF.canvas.scratchCanvas(gradeCache, gw, gh);
    const cx = c.getContext('2d', { willReadFrequently: true });
    cx.drawImage(source, 0, 0, gw, gh);
    const img = cx.getImageData(0, 0, gw, gh);
    const d = img.data;
    const sh = PF.fx.hexToRgb(look.shadow), ti = PF.fx.hexToRgb(params.tint);
    const dim = 1 - params.imageDim / 100;
    const amt = look.ramp;
    const lut = new Float32Array(768);
    for (let i = 0; i < 256; i++) {
      const t = Math.pow(i / 255, 1.15);
      for (let k = 0; k < 3; k++) lut[i * 3 + k] = sh[k] + (Math.min(255, ti[k] * 1.25) - sh[k]) * t;
    }
    for (let p = 0; p < d.length; p += 4) {
      const r = d[p], g = d[p + 1], b = d[p + 2];
      let L = (r * 77 + g * 150 + b * 29) >> 8;
      L = L < 0 ? 0 : L > 255 ? 255 : L;
      const li = L * 3;
      d[p] = (lut[li] * amt + r * (1 - amt)) * dim;
      d[p + 1] = (lut[li + 1] * amt + g * (1 - amt)) * dim;
      d[p + 2] = (lut[li + 2] * amt + b * (1 - amt)) * dim;
    }
    cx.putImageData(img, 0, 0);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(c, 0, 0, w, h);
    ctx.restore();
  }

  // Static textures (scanlines, star field, cork grain), cached per size + look.
  function texture(w, h, look, ui) {
    const c = PF.canvas.scratchCanvas(texCache, w, h);
    const key = look + '|' + w + 'x' + h;
    if (texCache.key === key) return c;
    texCache.key = key;
    const cx = c.getContext('2d');
    cx.clearRect(0, 0, w, h);
    if (look === 'tracker') {
      cx.fillStyle = 'rgba(0,0,0,0.28)';
      const step = Math.max(2, Math.round(3 * ui));
      for (let y = 0; y < h; y += step) cx.fillRect(0, y, w, Math.max(1, step / 3));
      cx.strokeStyle = 'rgba(120,255,200,0.06)';
      cx.lineWidth = 1;
      const cell = Math.round(Math.min(w, h) / 10);
      cx.beginPath();
      for (let x = cell; x < w; x += cell) { cx.moveTo(x + 0.5, 0); cx.lineTo(x + 0.5, h); }
      for (let y = cell; y < h; y += cell) { cx.moveTo(0, y + 0.5); cx.lineTo(w, y + 0.5); }
      cx.stroke();
    } else if (look === 'constellation') {
      const rnd = PF.fx.rng(4242);
      const count = Math.round(w * h / 1800);
      for (let i = 0; i < count; i++) {
        const x = rnd() * w, y = rnd() * h, m = rnd();
        cx.fillStyle = `rgba(255,255,255,${0.15 + m * m * 0.7})`;
        const r = (0.3 + m * m * 1.1) * ui;
        cx.beginPath(); cx.arc(x, y, r, 0, 6.283); cx.fill();
      }
    } else if (look === 'evidence') {
      const img = cx.createImageData(w, h);
      const d = img.data;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const a = PF.fx.hash(x, y, 9), b = PF.fx.hash(x >> 2, y >> 2, 10);
          // Dark and light cork granules over a warm base.
          const dark = a < 0.07 || b < 0.05;
          d[i] = dark ? 70 : 190; d[i + 1] = dark ? 40 : 140; d[i + 2] = dark ? 18 : 80;
          d[i + 3] = dark ? 70 : (a > 0.93 ? 45 : 0);
        }
      }
      cx.putImageData(img, 0, 0);
    }
    return c;
  }

  // --- Drawing pieces -----------------------------------------------------------------
  function linkPairs(chosen, links) {
    const pairs = [];
    const drawn = new Set();
    chosen.forEach((p, pi) => {
      const nearest = chosen
        .map((o, oi) => ({ o, oi, d: (o.x - p.x) ** 2 + (o.y - p.y) ** 2 }))
        .filter((e) => e.o !== p)
        .sort((a, b) => a.d - b.d)
        .slice(0, links);
      nearest.forEach(({ o, oi }) => {
        const key = pi < oi ? pi + '-' + oi : oi + '-' + pi;
        if (drawn.has(key)) return;
        drawn.add(key);
        pairs.push([p, o]);
      });
    });
    return pairs;
  }

  function drawLines(ctx, pairs, params, ui) {
    const style = params.lineStyle;
    ctx.save();
    ctx.strokeStyle = params.lineColor;
    ctx.lineCap = 'round';
    const look = params.look;
    ctx.lineWidth = (look === 'evidence' ? 2.2 : look === 'constellation' ? 0.9 : look === 'minimal' ? 1 : 1.25) * ui;
    ctx.globalAlpha = look === 'constellation' ? 0.55 : 0.85;
    if (style === 'dashed') ctx.setLineDash([6 * ui, 5 * ui]);
    if (look === 'evidence') {
      ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 3 * ui; ctx.shadowOffsetX = 2 * ui; ctx.shadowOffsetY = 3 * ui;
    } else if (look === 'tracker') {
      ctx.shadowColor = params.lineColor; ctx.shadowBlur = 6 * ui;
    }
    pairs.forEach(([p, o]) => {
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      if (style === 'curved') {
        const mx = (p.x + o.x) / 2, my = (p.y + o.y) / 2;
        ctx.quadraticCurveTo(mx - (o.y - p.y) * 0.2, my + (o.x - p.x) * 0.2, o.x, o.y);
      } else if (style === 'string') {
        // String sags under its own weight.
        const mx = (p.x + o.x) / 2, my = (p.y + o.y) / 2;
        const sag = Math.hypot(o.x - p.x, o.y - p.y) * 0.08;
        ctx.quadraticCurveTo(mx, my + sag, o.x, o.y);
      } else {
        ctx.lineTo(o.x, o.y);
      }
      ctx.stroke();
    });
    ctx.restore();
  }

  function labelText(p, i, params) {
    const id = String(p.id).padStart(2, '0');
    const conf = p.conf.toFixed(2);
    if (params.labels === 'none') return '';
    if (params.labels === 'coordinates') return `${Math.round(p.x)},${Math.round(p.y)}`;
    if (params.look === 'constellation') return GREEK[(p.id - 1) % GREEK.length] + (p.id > GREEK.length ? Math.ceil(p.id / GREEK.length) : '');
    if (params.look === 'evidence') return '#' + p.id;
    if (params.labels === 'id') return 'ID ' + id;
    return `ID ${id}  ${conf}`;
  }

  function drawTrackerBox(ctx, p, r, params, ui, label) {
    const c = params.nodeColor;
    ctx.save();
    ctx.strokeStyle = c; ctx.fillStyle = c;
    ctx.shadowColor = c; ctx.shadowBlur = 6 * ui;
    ctx.lineWidth = 1.4 * ui;
    // Thin full box plus heavier corner brackets.
    ctx.globalAlpha = 0.45;
    ctx.strokeRect(p.x - r, p.y - r, r * 2, r * 2);
    ctx.globalAlpha = 1;
    ctx.lineWidth = 2.4 * ui;
    const t = r * 0.45;
    ctx.beginPath();
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sy]) => {
      ctx.moveTo(p.x + sx * r, p.y + sy * (r - t)); ctx.lineTo(p.x + sx * r, p.y + sy * r); ctx.lineTo(p.x + sx * (r - t), p.y + sy * r);
    });
    ctx.stroke();
    ctx.beginPath(); ctx.arc(p.x, p.y, 1.8 * ui, 0, 6.283); ctx.fill();
    if (label) {
      const fs = Math.round(10.5 * ui);
      ctx.font = `700 ${fs}px ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace`;
      const tw = ctx.measureText(label).width;
      // Keep the tag on screen: clamp sideways, flip below the box at the top edge.
      const cw = ctx.canvas.width;
      const lx = Math.max(2 * ui, Math.min(cw - tw - fs, p.x - r));
      let ly = p.y - r - fs * 1.45;
      if (ly < 2 * ui) ly = p.y + r + 7 * ui;
      ctx.shadowBlur = 0;
      ctx.fillRect(lx - 0.7 * ui, ly, tw + fs * 0.8, fs * 1.35);
      ctx.fillStyle = '#041008';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, lx + fs * 0.35, ly + fs * 0.7);
      // Confidence bar under the box.
      ctx.fillStyle = c;
      ctx.globalAlpha = 0.8;
      ctx.fillRect(p.x - r, p.y + r + 3 * ui, r * 2 * p.conf, 2 * ui);
    }
    ctx.restore();
  }

  function drawStar(ctx, p, r, params, ui, label) {
    const c = params.nodeColor;
    ctx.save();
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 2.2);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.18, c);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(p.x, p.y, r * 2.2, 0, 6.283); ctx.fill();
    // Four-point glint.
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 0.9 * ui;
    const s = r * (1.6 + p.conf * 1.6);
    ctx.beginPath();
    ctx.moveTo(p.x - s, p.y); ctx.lineTo(p.x + s, p.y);
    ctx.moveTo(p.x, p.y - s); ctx.lineTo(p.x, p.y + s);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(1.2, r * 0.28), 0, 6.283); ctx.fill();
    if (label) {
      ctx.globalAlpha = 0.85;
      ctx.font = `italic ${Math.round(13 * ui)}px Georgia, 'Times New Roman', serif`;
      ctx.fillStyle = params.lineColor;
      ctx.textBaseline = 'bottom';
      ctx.fillText(label, p.x + r * 0.9, p.y - r * 0.6);
    }
    ctx.restore();
  }

  function drawPin(ctx, p, r, params, ui, label, i) {
    const c = params.nodeColor;
    ctx.save();
    // Paper tag first (under the pin), slightly rotated.
    if (label) {
      const fs = Math.round(13 * ui);
      ctx.font = `700 ${fs}px Kalam, 'Patrick Hand', cursive`;
      const tw = ctx.measureText(label).width;
      const rot = (PF.fx.hash(p.id, 0, 5) - 0.5) * 0.25;
      ctx.save();
      const tagW = tw + fs * 0.9;
      const tx = p.x + r * 0.6 + tagW > ctx.canvas.width ? p.x - r * 0.6 - tagW : p.x + r * 0.6;
      const ty = p.y + r * 0.6 + fs * 1.6 > ctx.canvas.height ? p.y - r * 0.6 - fs * 1.6 : p.y + r * 0.6;
      ctx.translate(tx, ty);
      ctx.rotate(rot);
      ctx.shadowColor = 'rgba(0,0,0,0.4)'; ctx.shadowBlur = 4 * ui; ctx.shadowOffsetY = 2 * ui;
      ctx.fillStyle = '#f4ecd6';
      ctx.fillRect(0, 0, tw + fs * 0.9, fs * 1.5);
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = '#2a2320';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, fs * 0.45, fs * 0.78);
      ctx.restore();
    }
    // Pin: shadow, head with a highlight.
    const pr = Math.max(3, r * 0.55);
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath(); ctx.ellipse(p.x + pr * 0.7, p.y + pr * 0.9, pr, pr * 0.8, 0, 0, 6.283); ctx.fill();
    const g = ctx.createRadialGradient(p.x - pr * 0.35, p.y - pr * 0.35, pr * 0.1, p.x, p.y, pr);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.25, c); g.addColorStop(1, '#3a0505');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(p.x, p.y, pr, 0, 6.283); ctx.fill();
    ctx.restore();
  }

  function drawMinimal(ctx, p, r, params, ui, label) {
    ctx.save();
    ctx.strokeStyle = params.nodeColor; ctx.fillStyle = params.nodeColor;
    ctx.lineWidth = 1 * ui;
    ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.7, 0, 6.283); ctx.stroke();
    ctx.beginPath(); ctx.arc(p.x, p.y, 1.5 * ui, 0, 6.283); ctx.fill();
    if (label) {
      ctx.font = `${Math.round(9.5 * ui)}px 'Helvetica Neue', Helvetica, Arial, sans-serif`;
      ctx.textBaseline = 'middle';
      ctx.fillText(label, p.x + r * 0.7 + 4 * ui, p.y);
    }
    ctx.restore();
  }

  // --- Corner readouts ----------------------------------------------------------------
  function hud(ctx, w, h, params, chosen, ui, timeMs, isStatic) {
    const fs = Math.round(11 * ui);
    const m = Math.round(16 * ui);
    const c = params.nodeColor;
    ctx.save();
    ctx.font = `600 ${fs}px ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace`;
    ctx.fillStyle = c; ctx.strokeStyle = c;
    ctx.shadowColor = c; ctx.shadowBlur = 5 * ui;
    ctx.textBaseline = 'top';
    const avg = chosen.length ? chosen.reduce((a, p) => a + p.conf, 0) / chosen.length : 0;
    const frame = isStatic ? 1 : frameN;
    const blink = isStatic || Math.floor(timeMs / 500) % 2 === 0;
    const lines = [
      (blink ? '● ' : '  ') + 'TRACKING // LIVE',
      'OBJ    ' + String(chosen.length).padStart(3, '0'),
      'CONF   ' + avg.toFixed(3),
      'FRAME  ' + String(frame).padStart(6, '0'),
      'GRID   ' + Math.round(params.density) + 'x' + Math.round(params.density * h / w),
    ];
    lines.forEach((t, i) => ctx.fillText(t, m, m + i * fs * 1.35));
    // Corner brackets around the whole frame.
    const k = fs * 2.2;
    ctx.lineWidth = 1.5 * ui;
    ctx.beginPath();
    [[m * 0.5, m * 0.5, 1, 1], [w - m * 0.5, m * 0.5, -1, 1], [m * 0.5, h - m * 0.5, 1, -1], [w - m * 0.5, h - m * 0.5, -1, -1]]
      .forEach(([x, y, sx, sy]) => { ctx.moveTo(x, y + sy * k); ctx.lineTo(x, y); ctx.lineTo(x + sx * k, y); });
    ctx.stroke();
    // Bottom-right: a coordinate strip.
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.globalAlpha = 0.8;
    ctx.fillText(`${w}x${h}  CAM-01  MODE: CONTRAST`, w - m, h - m);
    ctx.restore();
  }

  function caption(ctx, w, h, params, chosen, ui) {
    const fs = Math.round(12 * ui);
    const m = Math.round(18 * ui);
    ctx.save();
    if (params.look === 'constellation') {
      ctx.font = `${fs}px Georgia, 'Times New Roman', serif`;
      ctx.fillStyle = 'rgba(220,230,255,0.8)';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`CONSTELLATION  ·  ${chosen.length} STARS`, m, h - m);
    } else if (params.look === 'evidence') {
      // A torn-paper case card pinned top-left.
      ctx.font = `700 ${Math.round(fs * 1.3)}px Kalam, 'Patrick Hand', cursive`;
      const t = `CASE FILE — ${chosen.length} LEADS`;
      const tw = ctx.measureText(t).width;
      ctx.translate(m, m);
      ctx.rotate(-0.03);
      ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 6 * ui; ctx.shadowOffsetY = 3 * ui;
      ctx.fillStyle = '#f6f0dc';
      ctx.fillRect(0, 0, tw + fs * 1.6, fs * 2.6);
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = '#2a2320';
      ctx.textBaseline = 'middle';
      ctx.fillText(t, fs * 0.8, fs * 1.35);
    }
    ctx.restore();
  }

  function apply(ctx, source, w, h, params, timeMs, info) {
    const isStatic = !info || info.isStatic;
    if (!isStatic) frameN++;
    const ui = Math.max(1, Math.min(w, h) / 600);
    const look = params.look;
    const chosen = track(detect(source, w, h, params), isStatic, w, h);

    ctx.save();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, w, h);
    drawGraded(ctx, source, w, h, params);
    if (look !== 'minimal') ctx.drawImage(texture(w, h, look, ui), 0, 0);
    if (look === 'tracker' || look === 'constellation') {
      const vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.hypot(w, h) * 0.6);
      vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.6)');
      ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();

    drawLines(ctx, linkPairs(chosen, params.links), params, ui);

    chosen.forEach((p, i) => {
      const r = (6 + Math.min(1, p.score / 60) * 14) * ui * (params.markerSize / 100);
      const label = labelText(p, i, params);
      if (look === 'constellation') drawStar(ctx, p, r * 0.6, params, ui, label);
      else if (look === 'evidence') drawPin(ctx, p, r, params, ui, label, i);
      else if (look === 'minimal') drawMinimal(ctx, p, r, params, ui, label);
      else drawTrackerBox(ctx, p, r * 1.4, params, ui, label);
    });

    if (params.hud && look === 'tracker') hud(ctx, w, h, params, chosen, ui, timeMs || 0, isStatic);
    else if (params.hud) caption(ctx, w, h, params, chosen, ui);
  }

  PF.Effects.register({
    id: 'blobtrace',
    name: 'BlobTrace',
    tagline: 'Sci-fi tracking art: labelled target boxes, a linked network and a HUD readout.',
    accepts: ['image', 'video'],
    params: [
      { key: 'look', label: 'Look', type: 'select', options: ['tracker', 'constellation', 'evidence', 'minimal'], default: 'tracker' },
      { key: 'density', label: 'Grid density', type: 'range', min: 8, max: 40, step: 1, default: 26 },
      { key: 'points', label: 'Point count', type: 'range', min: 4, max: 60, step: 1, default: 14 },
      { key: 'minDistance', label: 'Min. spacing', type: 'range', min: 2, max: 20, step: 1, default: 5 },
      { key: 'links', label: 'Links per point', type: 'range', min: 0, max: 5, step: 1, default: 2 },
      { key: 'markerSize', label: 'Marker size', type: 'range', min: 30, max: 300, step: 5, default: 100 },
      { key: 'lineStyle', label: 'Lines', type: 'select', options: ['straight', 'curved', 'dashed', 'string'], default: 'straight' },
      { key: 'labels', label: 'Labels', type: 'select', options: ['id + confidence', 'id', 'coordinates', 'none'], default: 'id + confidence' },
      { key: 'hud', label: 'Corner readout', type: 'toggle', default: true },
      { key: 'lineColor', label: 'Line color', type: 'color', default: '#38ffb0' },
      { key: 'nodeColor', label: 'Marker color', type: 'color', default: '#7dffcf' },
      { key: 'tint', label: 'Image tint', type: 'color', default: '#2fd38f' },
      { key: 'showImage', label: 'Show image', type: 'toggle', default: true },
      { key: 'imageDim', label: 'Image dimming', type: 'range', min: 0, max: 100, step: 1, default: 35 },
    ],
    presets: {
      tracker:         { look: 'tracker', density: 26, points: 14, minDistance: 5, links: 2, markerSize: 100, lineStyle: 'straight', labels: 'id + confidence', hud: true, lineColor: '#38ffb0', nodeColor: '#7dffcf', tint: '#2fd38f', showImage: true, imageDim: 35 },
      constellation:   { look: 'constellation', density: 34, points: 22, minDistance: 4, links: 2, markerSize: 100, lineStyle: 'straight', labels: 'id', hud: true, lineColor: '#cfe0ff', nodeColor: '#9fc4ff', tint: '#3d5fae', showImage: true, imageDim: 45 },
      'evidence board': { look: 'evidence', density: 22, points: 9, minDistance: 6, links: 2, markerSize: 110, lineStyle: 'string', labels: 'id', hud: true, lineColor: '#c8121c', nodeColor: '#e3262f', tint: '#c9935a', showImage: true, imageDim: 12 },
      minimal:         { look: 'minimal', density: 24, points: 12, minDistance: 5, links: 2, markerSize: 80, lineStyle: 'straight', labels: 'none', hud: false, lineColor: '#ffffff', nodeColor: '#ffffff', tint: '#ffffff', showImage: true, imageDim: 15 },
    },
    apply,
  });
})();
