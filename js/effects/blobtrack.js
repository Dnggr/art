/**
 * effects/blobtrack.js
 * Blob Track: the picture as seen by a computer-vision tracker. The
 * brightest, darkest, most detailed or moving regions are found, each one
 * gets a target box with an ID and its coordinates, the targets are linked
 * by thin lines, and on video every target keeps its ID from frame to
 * frame and drags a short trail behind it. The backdrop can stay as it is
 * or go monochrome, dim or thermal, with the targets left in full color.
 *
 * PROBLEM: finding regions on a full-size frame every frame is slow.
 * SOLUTION: detection runs on a small grid (one cell per ~6 px at 900 px
 * wide): brightness / detail / motion maps, a threshold, one dilation to
 * close gaps, then connected components with a flat stack (no recursion).
 * Only the boxes come back up to full size.
 *
 * PROBLEM: 'detail' regions on a busy photo merge into one huge blob, so
 * you get one box around everything.
 * SOLUTION: in detail mode targets are FEATURE POINTS instead: local maxima
 * of local contrast, thinned so no two are closer than a minimum spacing
 * (strongest first), each boxed at a size that grows with its strength.
 *
 * PROBLEM: on video, IDs would be re-dealt every frame and jump around.
 * SOLUTION: each new target takes the ID of the nearest target from the
 * previous frame (within a radius, each old ID used once); unmatched ones
 * get fresh IDs. Stills always number targets from 1, left to right.
 */
(function () {
  const gridCache = {}, fullCache = {};
  let prevGrid = null, prevKey = '';
  let tracks = [];          // [{ id, x, y, trail: [[x, y], ...] }]
  let nextId = 1;
  let frameNo = 0;

  const THERMAL = ['#05001a', '#2a0a6b', '#8a0f8f', '#e0244a', '#ff7a1a', '#ffd93a', '#ffffe0'];

  // --- Detection -----------------------------------------------------------------------------
  function components(mask, gw, gh, minArea) {
    const seen = new Uint8Array(mask.length), stack = new Int32Array(mask.length);
    const out = [];
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i] || seen[i]) continue;
      let sp = 0, area = 0, x0 = gw, y0 = gh, x1 = 0, y1 = 0, sx = 0, sy = 0;
      stack[sp++] = i; seen[i] = 1;
      while (sp) {
        const j = stack[--sp], x = j % gw, y = (j / gw) | 0;
        area++; sx += x; sy += y;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && mask[j - 1] && !seen[j - 1]) { seen[j - 1] = 1; stack[sp++] = j - 1; }
        if (x < gw - 1 && mask[j + 1] && !seen[j + 1]) { seen[j + 1] = 1; stack[sp++] = j + 1; }
        if (y > 0 && mask[j - gw] && !seen[j - gw]) { seen[j - gw] = 1; stack[sp++] = j - gw; }
        if (y < gh - 1 && mask[j + gw] && !seen[j + gw]) { seen[j + gw] = 1; stack[sp++] = j + gw; }
      }
      if (area >= minArea) out.push({ x0, y0, x1: x1 + 1, y1: y1 + 1, cx: sx / area + 0.5, cy: sy / area + 0.5, area });
    }
    return out;
  }

  function dilate(mask, gw, gh) {
    const out = new Uint8Array(mask.length);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      out[i] = mask[i] || (x > 0 && mask[i - 1]) || (x < gw - 1 && mask[i + 1]) || (y > 0 && mask[i - gw]) || (y < gh - 1 && mask[i + gw]) ? 1 : 0;
    }
    return out;
  }

  function featurePoints(C, gw, gh, sens, maxN, spacing) {
    const cand = [];
    const floor = 0.02 + (1 - sens) * 0.14;
    for (let y = 1; y < gh - 1; y++) for (let x = 1; x < gw - 1; x++) {
      const i = y * gw + x, v = C[i];
      if (v < floor) continue;
      if (v >= C[i - 1] && v >= C[i + 1] && v >= C[i - gw] && v >= C[i + gw]) cand.push(i);
    }
    cand.sort((a, b) => C[b] - C[a]);
    const picked = [], s2 = spacing * spacing;
    for (let k = 0; k < cand.length && picked.length < maxN; k++) {
      const i = cand[k], x = i % gw, y = (i / gw) | 0;
      let ok = true;
      for (const p of picked) { const dx = p.cx - x, dy = p.cy - y; if (dx * dx + dy * dy < s2) { ok = false; break; } }
      if (!ok) continue;
      const r = 1.5 + Math.min(1, C[i] * 4) * spacing * 0.45;
      picked.push({ cx: x + 0.5, cy: y + 0.5, x0: x + 0.5 - r, y0: y + 0.5 - r, x1: x + 0.5 + r, y1: y + 0.5 + r, area: C[i] });
    }
    return picked;
  }

  function detect(source, w, h, params, isStatic) {
    const G = Math.max(3, Math.round(6 * PF.fx.frameScale(w, h)));
    const gw = Math.max(8, Math.round(w / G)), gh = Math.max(8, Math.round(h / G));
    const data = PF.grid.pixels(gridCache, source, gw, gh);
    const L = PF.grid.blur(PF.grid.luminance(data, gw, gh), gw, gh, 1);
    const sens = params.sensitivity / 100;
    const maxN = Math.round(params.maxTargets);
    let mode = params.detect;
    const key = gw + 'x' + gh;
    let motion = null;
    if (mode === 'motion') {
      if (!isStatic && prevGrid && prevKey === key) {
        motion = new Float32Array(L.length);
        for (let i = 0; i < L.length; i++) motion[i] = Math.abs(L[i] - prevGrid[i]);
      } else mode = 'detail';   // a still (or the first frame) has no motion yet
      prevGrid = L; prevKey = key;
    }

    let blobs;
    if (mode === 'detail') {
      const B = PF.grid.blur(L, gw, gh, 3);
      const C = new Float32Array(L.length);
      for (let i = 0; i < L.length; i++) C[i] = Math.abs(L[i] - B[i]);
      const Cs = PF.grid.blur(C, gw, gh, 1);
      blobs = featurePoints(Cs, gw, gh, sens, maxN, Math.max(3, Math.min(gw, gh) * 0.09));
    } else {
      const mask = new Uint8Array(L.length);
      if (mode === 'motion') {
        const t = 0.02 + (1 - sens) * 0.12;
        for (let i = 0; i < L.length; i++) mask[i] = motion[i] > t ? 1 : 0;
      } else {
        // Thresholds follow the picture's own range, so a dim photo still
        // has bright spots and a pale one still has dark ones.
        let lo = 1, hi = 0;
        for (let i = 0; i < L.length; i++) { if (L[i] < lo) lo = L[i]; if (L[i] > hi) hi = L[i]; }
        const span = Math.max(0.05, hi - lo);
        const cut = 0.55 + (1 - sens) * 0.4;
        for (let i = 0; i < L.length; i++) {
          const n = (L[i] - lo) / span;
          mask[i] = (mode === 'bright' ? n > cut : n < 1 - cut) ? 1 : 0;
        }
      }
      const minArea = Math.max(2, Math.round(gw * gh * 0.0006 * (1 + params.minSize / 25)));
      blobs = components(dilate(mask, gw, gh), gw, gh, minArea);
      blobs.sort((a, b) => b.area - a.area);
      blobs = blobs.slice(0, maxN);
    }
    // Back to full-size pixels.
    const kx = w / gw, ky = h / gh;
    return blobs.map((b) => ({
      x: b.cx * kx, y: b.cy * ky,
      x0: Math.max(0, b.x0 * kx), y0: Math.max(0, b.y0 * ky),
      x1: Math.min(w, b.x1 * kx), y1: Math.min(h, b.y1 * ky),
    }));
  }

  // --- Tracking ------------------------------------------------------------------------------
  function assignIds(blobs, w, h, isStatic, trailLen) {
    if (isStatic) {
      blobs.sort((a, b) => a.x - b.x);
      blobs.forEach((b, i) => { b.id = i + 1; b.trail = null; });
      tracks = []; nextId = 1;
      return;
    }
    const R = Math.min(w, h) * 0.16, R2 = R * R;
    const used = new Set();
    const next = [];
    for (const b of blobs) {
      let best = null, bd = R2;
      for (const t of tracks) {
        if (used.has(t.id)) continue;
        const dx = t.x - b.x, dy = t.y - b.y, d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = t; }
      }
      if (best) {
        // Ease toward the new spot so boxes glide instead of jittering.
        const k = 0.55;
        const nx = best.x + (b.x - best.x) * k, ny = best.y + (b.y - best.y) * k;
        const ox = nx - b.x, oy = ny - b.y;
        b.x = nx; b.y = ny; b.x0 += ox; b.x1 += ox; b.y0 += oy; b.y1 += oy;
        used.add(best.id);
      }
      const trail = best ? best.trail.slice(-(trailLen - 1)) : [];
      trail.push([b.x, b.y]);
      b.id = best ? best.id : nextId++;
      b.trail = trail;
      next.push({ id: b.id, x: b.x, y: b.y, trail, miss: 0 });
    }
    // A target missed for a frame or two (a flicker in detection) keeps its
    // ID for a few frames, so it can be picked up again under the same ID.
    for (const t of tracks) {
      if (!used.has(t.id) && t.miss < 8) next.push({ id: t.id, x: t.x, y: t.y, trail: t.trail, miss: t.miss + 1 });
    }
    if (nextId > 999) nextId = 1;
    tracks = next;
  }

  // --- Drawing -------------------------------------------------------------------------------
  function backdrop(ctx, source, w, h, params, boxes) {
    const kind = params.backdrop;
    ctx.drawImage(source, 0, 0, w, h);
    if (kind === 'original') return;
    const img = ctx.getImageData(0, 0, w, h), d = img.data;
    const keep = params.targetsInColor ? boxes : [];
    const inBox = (x, y) => { for (const b of keep) if (x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1) return true; return false; };
    const ramp = kind === 'thermal' ? PF.fx.ramp(THERMAL) : null;
    // Rows that no target touches skip the box test entirely.
    const rowHas = new Uint8Array(h);
    for (const b of keep) for (let y = Math.floor(b.y0); y < Math.min(h, Math.ceil(b.y1)); y++) rowHas[y] = 1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (rowHas[y] && inBox(x, y)) continue;
        const p = (y * w + x) * 4;
        const l = d[p] * 0.299 + d[p + 1] * 0.587 + d[p + 2] * 0.114;
        if (ramp) {
          const k = Math.max(0, Math.min(255, Math.round(l))) * 3;
          d[p] = ramp[k]; d[p + 1] = ramp[k + 1]; d[p + 2] = ramp[k + 2];
        } else if (kind === 'mono') {
          const v = Math.max(0, Math.min(255, (l - 128) * 1.25 + 128));
          d[p] = d[p + 1] = d[p + 2] = v;
        } else if (kind === 'night') {
          const v = Math.pow(l / 255, 0.8) * 255;
          d[p] = v * 0.25; d[p + 1] = v * 0.95; d[p + 2] = v * 0.35;
        } else { // dim
          d[p] *= 0.32; d[p + 1] *= 0.32; d[p + 2] *= 0.32;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  function drawTarget(ctx, b, style, lw) {
    const w = b.x1 - b.x0, h = b.y1 - b.y0;
    if (style === 'circle') {
      ctx.beginPath(); ctx.arc(b.x, b.y, Math.max(w, h) / 2, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(b.x, b.y, lw * 1.5, 0, Math.PI * 2); ctx.fill();
    } else if (style === 'box') {
      ctx.strokeRect(b.x0, b.y0, w, h);
    } else if (style === 'crosshair') {
      const r = Math.max(w, h) / 2;
      ctx.beginPath();
      ctx.moveTo(b.x - r, b.y); ctx.lineTo(b.x - r * 0.35, b.y);
      ctx.moveTo(b.x + r * 0.35, b.y); ctx.lineTo(b.x + r, b.y);
      ctx.moveTo(b.x, b.y - r); ctx.lineTo(b.x, b.y - r * 0.35);
      ctx.moveTo(b.x, b.y + r * 0.35); ctx.lineTo(b.x, b.y + r);
      ctx.stroke();
      ctx.beginPath(); ctx.arc(b.x, b.y, r * 0.35, 0, Math.PI * 2); ctx.stroke();
    } else {
      // Corner brackets.
      const c = Math.max(4, Math.min(w, h) * 0.28);
      ctx.beginPath();
      ctx.moveTo(b.x0, b.y0 + c); ctx.lineTo(b.x0, b.y0); ctx.lineTo(b.x0 + c, b.y0);
      ctx.moveTo(b.x1 - c, b.y0); ctx.lineTo(b.x1, b.y0); ctx.lineTo(b.x1, b.y0 + c);
      ctx.moveTo(b.x1, b.y1 - c); ctx.lineTo(b.x1, b.y1); ctx.lineTo(b.x1 - c, b.y1);
      ctx.moveTo(b.x0 + c, b.y1); ctx.lineTo(b.x0, b.y1); ctx.lineTo(b.x0, b.y1 - c);
      ctx.stroke();
      ctx.fillRect(b.x - lw, b.y - lw, lw * 2, lw * 2);
    }
  }

  function apply(ctx, source, w, h, params, timeMs, info) {
    const isStatic = !info || info.isStatic;
    const fs = PF.fx.frameScale(w, h);
    if (!isStatic) frameNo++;
    const boxes = detect(source, w, h, params, isStatic);
    // Pad tiny boxes so every target reads as a target.
    const minBox = 14 * fs;
    for (const b of boxes) {
      if (b.x1 - b.x0 < minBox) { b.x0 = b.x - minBox / 2; b.x1 = b.x + minBox / 2; }
      if (b.y1 - b.y0 < minBox) { b.y0 = b.y - minBox / 2; b.y1 = b.y + minBox / 2; }
    }
    assignIds(boxes, w, h, isStatic, 24);

    ctx.save();
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    backdrop(ctx, source, w, h, params, boxes);

    const col = params.color;
    const lw = Math.max(1, 1.6 * fs);
    ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = lw;
    ctx.lineCap = 'square'; ctx.lineJoin = 'miter';

    // Links between targets.
    if (params.links !== 'none' && boxes.length > 1) {
      ctx.save();
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = Math.max(1, lw * 0.6);
      ctx.beginPath();
      if (params.links === 'web') {
        const maxD = Math.min(w, h) * 0.45;
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i], b = boxes[j];
          if (Math.hypot(a.x - b.x, a.y - b.y) < maxD) { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
        }
      } else {
        // Chain: each target to its nearest neighbour (a sparse, readable graph).
        for (let i = 0; i < boxes.length; i++) {
          let best = -1, bd = Infinity;
          for (let j = 0; j < boxes.length; j++) {
            if (i === j) continue;
            const d = Math.hypot(boxes[i].x - boxes[j].x, boxes[i].y - boxes[j].y);
            if (d < bd) { bd = d; best = j; }
          }
          ctx.moveTo(boxes[i].x, boxes[i].y); ctx.lineTo(boxes[best].x, boxes[best].y);
        }
      }
      ctx.setLineDash(params.links === 'web' ? [] : [4 * fs, 3 * fs]);
      ctx.stroke();
      ctx.restore();
    }

    // Trails (video only).
    if (params.trails) {
      ctx.save();
      ctx.lineWidth = Math.max(1, lw * 0.8);
      for (const b of boxes) {
        if (!b.trail || b.trail.length < 2) continue;
        for (let k = 1; k < b.trail.length; k++) {
          ctx.globalAlpha = (k / b.trail.length) * 0.8;
          ctx.beginPath(); ctx.moveTo(b.trail[k - 1][0], b.trail[k - 1][1]); ctx.lineTo(b.trail[k][0], b.trail[k][1]); ctx.stroke();
        }
      }
      ctx.restore();
    }

    for (const b of boxes) drawTarget(ctx, b, params.marker, lw);

    // Labels: ID, and normalised coordinates like a tracker readout.
    const fsz = Math.max(9, Math.round(11 * fs));
    ctx.font = `600 ${fsz}px ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace`;
    ctx.textBaseline = 'bottom';
    if (params.labels !== 'none') {
      for (const b of boxes) {
        const id = 'ID ' + String(b.id).padStart(2, '0');
        const txt = params.labels === 'id + position' ? `${id}  ${(b.x / w).toFixed(2)},${(b.y / h).toFixed(2)}` : id;
        const tw = ctx.measureText(txt).width;
        let tx = b.x0, ty = b.y0 - lw * 2;
        if (ty - fsz < 0) ty = b.y1 + fsz + lw * 2;
        if (tx + tw + 6 > w) tx = w - tw - 6;
        ctx.save();
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(tx - 2, ty - fsz - 1, tw + 5, fsz + 3);
        ctx.restore();
        ctx.fillText(txt, tx, ty);
      }
    }

    // HUD: target count and frame number in the corner.
    if (params.hud) {
      const pad = 10 * fs;
      ctx.textBaseline = 'top';
      const mode = params.detect.toUpperCase();
      const lines = [`TRACKING · ${mode}`, `TARGETS ${String(boxes.length).padStart(2, '0')}`, `FRAME ${String(isStatic ? 1 : frameNo).padStart(5, '0')}`];
      lines.forEach((t, i) => {
        const tw = ctx.measureText(t).width;
        ctx.save(); ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(pad - 3, pad + i * (fsz + 4) - 2, tw + 6, fsz + 4); ctx.restore();
        ctx.fillText(t, pad, pad + i * (fsz + 4));
      });
    }
    ctx.restore();
  }

  PF.Effects.register({
    id: 'blobtrack',
    name: 'Blob Track',
    tagline: 'Computer-vision tracking: target boxes with IDs and coordinates, linked by lines, with trails on video.',
    accepts: ['image', 'video'],
    params: [
      { key: 'detect', label: 'Track', type: 'select', options: ['detail', 'bright', 'dark', 'motion'], default: 'detail' },
      { key: 'sensitivity', label: 'Sensitivity', type: 'range', min: 0, max: 100, step: 1, default: 60 },
      { key: 'maxTargets', label: 'Most targets', type: 'range', min: 1, max: 40, step: 1, default: 14 },
      { key: 'minSize', label: 'Ignore small blobs', type: 'range', min: 0, max: 100, step: 1, default: 30 },
      { key: 'marker', label: 'Marker', type: 'select', options: ['brackets', 'box', 'circle', 'crosshair'], default: 'brackets' },
      { key: 'links', label: 'Links', type: 'select', options: ['chain', 'web', 'none'], default: 'chain' },
      { key: 'labels', label: 'Labels', type: 'select', options: ['id + position', 'id', 'none'], default: 'id + position' },
      { key: 'backdrop', label: 'Backdrop', type: 'select', options: ['mono', 'original', 'dim', 'thermal', 'night'], default: 'mono' },
      { key: 'targetsInColor', label: 'Targets in color', type: 'toggle', default: true, showIf: (p) => p.backdrop !== 'original' },
      { key: 'trails', label: 'Trails (video)', type: 'toggle', default: true },
      { key: 'hud', label: 'Readout', type: 'toggle', default: true },
      { key: 'color', label: 'Marker color', type: 'color', default: '#f4f4f0' },
    ],
    presets: {
      tracker:        { detect: 'detail', sensitivity: 60, maxTargets: 14, minSize: 30, marker: 'brackets', links: 'chain', labels: 'id + position', backdrop: 'mono', targetsInColor: true, trails: true, hud: true, color: '#f4f4f0' },
      'heat seeker':  { detect: 'bright', sensitivity: 55, maxTargets: 8, minSize: 20, marker: 'box', links: 'none', labels: 'id + position', backdrop: 'thermal', targetsInColor: false, trails: true, hud: true, color: '#ffffff' },
      'night watch':  { detect: 'detail', sensitivity: 50, maxTargets: 10, minSize: 30, marker: 'crosshair', links: 'chain', labels: 'id', backdrop: 'night', targetsInColor: false, trails: true, hud: true, color: '#b8ff9a' },
      constellation:  { detect: 'detail', sensitivity: 80, maxTargets: 28, minSize: 10, marker: 'circle', links: 'web', labels: 'none', backdrop: 'dim', targetsInColor: true, trails: false, hud: false, color: '#ffe34a' },
      'motion lab':   { detect: 'motion', sensitivity: 65, maxTargets: 12, minSize: 25, marker: 'brackets', links: 'chain', labels: 'id + position', backdrop: 'original', targetsInColor: true, trails: true, hud: true, color: '#ff3b30' },
    },
    apply,
  });
})();
