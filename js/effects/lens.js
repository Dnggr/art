/**
 * effects/lens.js
 * CCTV: security-camera footage. A wide, slightly fisheye lens; a small,
 * grey-green, washed-out picture scaled up soft; interlaced lines, sensor
 * noise; and the recorder's burnt-in text -- camera name, REC, date and a
 * running clock that ticks on video. A "4-up" monitor split shows four
 * camera tiles at once. Night vision, thermal and peephole (door viewer)
 * cameras keep the original Lens module's looks.
 *
 * PROBLEM: the fisheye math (a tan() per pixel) is too slow to redo for
 * every pixel of every video frame.
 * SOLUTION: the warp only depends on size, shape, field of view and zoom,
 * so it's computed ONCE into a lookup table of source-pixel indices and
 * reused until one of those changes. Each frame is then a plain gather:
 * out[i] = src[map[i]]. All four tiles of the 4-up split share one table.
 *
 * Projection: equidistant fisheye. A rectilinear (normal) photo maps a
 * ray at angle theta to radius tan(theta); a fisheye maps it to theta.
 * So for output radius r we read the source at tan(r * thetaMax) /
 * tan(thetaMax), which bulges the middle and squeezes the edges.
 *
 * PROBLEM: security footage looks low-resolution, and processing a full
 * resolution frame per pixel would be slow anyway.
 * SOLUTION: render the camera picture at a reduced size (the "Resolution"
 * slider), then scale it up with smoothing; only the text and scanlines
 * are drawn at full size, so they stay crisp like a recorder's overlay.
 */
(function () {
  const viewCache = {};
  const workCache = {};
  let map = null, mapKey = '';
  const NIGHT = PF.fx.ramp(['#000500', '#0b3b12', '#2fb54a', '#b6ffb0', '#f2fff0']);

  function buildMap(w, h, shape, fov, zoom) {
    const key = [w, h, shape, fov, zoom].join('|');
    if (key === mapKey) return map;
    map = new Int32Array(w * h);
    const cx = w / 2, cy = h / 2;
    const R = shape === 'circle' ? Math.min(w, h) / 2 : Math.hypot(w, h) / 2;
    const thetaMax = Math.min(89, fov / 2) * Math.PI / 180;
    const norm = Math.tan(thetaMax);
    const z = zoom / 100;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = (x - cx) / R, dy = (y - cy) / R;
        const r = Math.sqrt(dx * dx + dy * dy);
        if (shape === 'circle' && r > 1) { map[y * w + x] = -1; continue; }
        const rs = r === 0 ? 0 : Math.tan(r * thetaMax) / norm / z;
        const k = r === 0 ? 0 : rs / r;
        const sx = Math.round(cx + dx * k * R), sy = Math.round(cy + dy * k * R);
        map[y * w + x] = sx < 0 || sy < 0 || sx >= w || sy >= h ? -1 : sy * w + sx;
      }
    }
    mapKey = key;
    return map;
  }

  /**
   * Draws a crop of the source into a view-sized canvas and returns its
   * pixels. view = { zx, zy, z, flip }: a zoom z centered on (zx, zy).
   */
  function readView(source, vw, vh, view) {
    const sw = source.videoWidth || source.width, sh = source.videoHeight || source.height;
    const c = PF.canvas.scratchCanvas(viewCache, vw, vh);
    const cx = c.getContext('2d', { willReadFrequently: true });
    // Cover-crop to the view's aspect, then zoom.
    const k = Math.max(vw / sw, vh / sh) * view.z;
    const cw = vw / k, ch = vh / k;
    const x0 = Math.max(0, Math.min(sw - cw, view.zx * sw - cw / 2));
    const y0 = Math.max(0, Math.min(sh - ch, view.zy * sh - ch / 2));
    cx.save();
    cx.imageSmoothingEnabled = true;
    if (view.flip) { cx.translate(vw, 0); cx.scale(-1, 1); }
    cx.drawImage(source, x0, y0, cw, ch, 0, 0, vw, vh);
    cx.restore();
    return cx.getImageData(0, 0, vw, vh);
  }

  /** One camera picture into `out` (work-size ImageData) at (ox, oy). */
  function renderView(out, ow, src, vw, vh, ox, oy, params, seed) {
    const s = src.data, d = out.data;
    const m = params.fov > 0 ? buildMap(vw, vh, params.shape, params.fov, params.zoom) : null;
    const mode = params.mode;
    const grain = params.grain / 100;
    const scan = params.scanlines / 100;
    const vig = params.vignette / 100;
    const cx = vw / 2, cy = vh / 2, inv = 1 / (cx * cx + cy * cy);
    const L = mode === 'thermal' ? PF.fx.THERMAL : NIGHT;
    const cctv = mode === 'cctv';
    const comb = cctv ? 1 : 0; // interlace: odd rows sit one pixel over

    for (let y = 0; y < vh; y++) {
      const odd = y & 1;
      const line = odd ? 1 - scan * 0.35 : 1;
      const dy2 = (y - cy) * (y - cy);
      // A faint rolling brightness band, like a cheap camera's flicker.
      const roll = cctv ? 1 + Math.sin(y * 0.02 + seed * 0.07) * 0.025 : 1;
      for (let x = 0; x < vw; x++) {
        const o = ((oy + y) * ow + ox + x) * 4;
        const xs = odd && comb ? Math.min(vw - 1, x + comb) : x;
        const i = y * vw + xs;
        const si = m ? m[i] : i;
        if (si < 0) { d[o] = d[o + 1] = d[o + 2] = 0; d[o + 3] = 255; continue; }
        const p = si * 4;
        let r = s[p], g = s[p + 1], b = s[p + 2];
        if (cctv) {
          // Washed-out sensor: crushed blacks, nearly no color, grey-green cast.
          let v = r * 0.299 + g * 0.587 + b * 0.114;
          v = (v - 18) * 1.15;
          r = v + (r - v) * 0.16; g = v + (g - v) * 0.16; b = v + (b - v) * 0.16;
          r = r * 0.86 + 6; g = g * 0.97 + 12; b = b * 0.84 + 10;
        } else if (mode !== 'normal') {
          let v = r * 0.299 + g * 0.587 + b * 0.114;
          if (mode === 'night vision') v = Math.min(255, v * 1.5 + 12);
          v = Math.max(0, Math.min(255, v | 0));
          r = L[v * 3]; g = L[v * 3 + 1]; b = L[v * 3 + 2];
        }
        let k = line * roll;
        if (grain > 0) k *= 1 + (PF.fx.hash(x, y + oy, seed) - 0.5) * grain * 0.9;
        if (vig > 0) {
          const t2 = ((x - cx) * (x - cx) + dy2) * inv;
          k *= 1 - vig * t2 * 1.1;
        }
        d[o] = r * k; d[o + 1] = g * k; d[o + 2] = b * k; d[o + 3] = 255;
      }
    }
  }

  // --- Recorder overlay ---------------------------------------------------------------
  function camLabel(name, i) {
    if (i === 0) return name;
    const mm = String(name).match(/^(.*?)(\d+)(\D*)$/);
    if (!mm) return `${name} ${i + 1}`;
    return mm[1] + String(Number(mm[2]) + i).padStart(mm[2].length, '0') + mm[3];
  }

  function overlayText(ctx, s, x, y, fs, align, color) {
    ctx.textAlign = align;
    ctx.lineWidth = Math.max(2, fs * 0.16);
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.strokeText(s, x, y);
    ctx.fillStyle = color || '#f2f2ea';
    ctx.fillText(s, x, y);
  }

  function drawOverlay(ctx, w, h, params, tiles, timeMs, still) {
    const fsBase = Math.max(11, Math.round(Math.min(w, h) * 0.034));
    const sec = still ? 0 : Math.floor(timeMs / 1000);
    const total = 2 * 3600 + 47 * 60 + 13 + sec;
    const clock = [Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60].map((n) => String(n).padStart(2, '0')).join(':');
    const blink = still || Math.floor(timeMs / 500) % 2 === 0;
    ctx.save();
    ctx.textBaseline = 'top';
    tiles.forEach((t, i) => {
      const fs = tiles.length > 1 ? Math.round(fsBase * 0.75) : fsBase;
      ctx.font = `700 ${fs}px ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace`;
      const m = fs * 0.8;
      overlayText(ctx, camLabel(params.camName || 'CAM', i), t.x + m, t.y + m, fs, 'left');
      if (tiles.length === 1 || i === 0) {
        if (blink) {
          ctx.fillStyle = '#ff2b22';
          ctx.beginPath(); ctx.arc(t.x + t.w - m - fs * 2.6, t.y + m + fs * 0.5, fs * 0.36, 0, Math.PI * 2); ctx.fill();
        }
        overlayText(ctx, 'REC', t.x + t.w - m, t.y + m, fs, 'right');
      }
    });
    // One date + clock line for the whole recorder.
    const fs = fsBase;
    ctx.font = `700 ${fs}px ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace`;
    ctx.textBaseline = 'bottom';
    const m = fs * 0.8;
    if (tiles.length > 1) {
      overlayText(ctx, `${params.stamp}  ${clock}`, w / 2, h - m, fs, 'center');
    } else {
      overlayText(ctx, params.stamp, m, h - m, fs, 'left');
      overlayText(ctx, clock, w - m, h - m, fs, 'right');
    }
    // A temperature scale for the thermal camera.
    if (params.mode === 'thermal') {
      const bw = fs * 0.7, bh = h * 0.35, bx = w - m - bw, by = h * 0.3;
      const g = ctx.createLinearGradient(0, by + bh, 0, by);
      ['#000010', '#1a0a6b', '#7b12a1', '#d1325b', '#f7801c', '#ffd23a', '#ffffff'].forEach((c, i, a) => g.addColorStop(i / (a.length - 1), c));
      ctx.fillStyle = g; ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 1; ctx.strokeRect(bx, by, bw, bh);
      ctx.font = `700 ${Math.round(fs * 0.7)}px ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace`;
      ctx.textBaseline = 'middle';
      overlayText(ctx, '38°', bx - fs * 0.3, by, fs * 0.7, 'right');
      overlayText(ctx, '18°', bx - fs * 0.3, by + bh, fs * 0.7, 'right');
    }
    ctx.restore();
  }

  /** Door-viewer / lens housing ring around a circular picture. */
  function lensRing(ctx, cx, cy, r) {
    ctx.save();
    const g = ctx.createRadialGradient(cx, cy, r * 0.9, cx, cy, r * 1.04);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.75, 'rgba(0,0,0,0.75)');
    g.addColorStop(0.9, 'rgba(120,110,95,0.5)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, r * 1.05, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function apply(ctx, source, w, h, params, timeMs, info) {
    const still = !info || info.isStatic;
    const seed = still ? 5 : Math.floor(timeMs / 40);
    const scale = Math.max(0.15, 1 - params.resolution * 0.0085);
    const pw = Math.max(16, Math.round(w * scale)), ph = Math.max(16, Math.round(h * scale));
    const work = PF.canvas.scratchCanvas(workCache, pw, ph);
    const wctx = work.getContext('2d', { willReadFrequently: true });
    const out = wctx.createImageData(pw, ph);

    const quad = params.split === '4-up';
    // Tile rectangles in work pixels, plus a view (crop) per tile.
    const gap = quad ? Math.max(1, Math.round(pw * 0.006)) : 0;
    const tw = quad ? Math.floor((pw - gap) / 2) : pw, th = quad ? Math.floor((ph - gap) / 2) : ph;
    const views = quad
      ? [{ zx: 0.5, zy: 0.46, z: 1 }, { zx: 0.55, zy: 0.36, z: 1.35 }, { zx: 0.4, zy: 0.55, z: 1.05, flip: true }, { zx: 0.4, zy: 0.72, z: 1.5 }]
      : [{ zx: 0.5, zy: 0.46, z: 1 }];
    const tiles = [];
    views.forEach((v, i) => {
      const ox = quad ? (i % 2) * (tw + gap) : 0, oy = quad ? Math.floor(i / 2) * (th + gap) : 0;
      const src = readView(source, tw, th, v);
      renderView(out, pw, src, tw, th, ox, oy, params, seed + i * 101);
      tiles.push({ x: (ox / pw) * w, y: (oy / ph) * h, w: (tw / pw) * w, h: (th / ph) * h });
    });
    wctx.putImageData(out, 0, 0);

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'low';
    ctx.drawImage(work, 0, 0, w, h);
    ctx.restore();

    // Full-size scanlines over the soft picture.
    if (params.scanlines > 0) {
      const step = Math.max(2, Math.round(3 * PF.fx.frameScale(w, h)));
      ctx.fillStyle = `rgba(0,0,0,${params.scanlines / 100 * 0.35})`;
      for (let y = 0; y < h; y += step) ctx.fillRect(0, y, w, 1);
    }

    if (params.shape === 'circle' && params.fov > 0) {
      tiles.forEach((t) => lensRing(ctx, t.x + t.w / 2, t.y + t.h / 2, Math.min(t.w, t.h) / 2));
    }

    // A thin reticle for the night-vision look.
    if (params.mode === 'night vision' && params.reticle) {
      const cx = w / 2, cy = h / 2;
      ctx.save();
      ctx.strokeStyle = 'rgba(180,255,180,0.55)';
      ctx.lineWidth = Math.max(1, w / 600);
      const r = Math.min(w, h) * 0.06;
      ctx.beginPath();
      ctx.moveTo(cx - r * 2, cy); ctx.lineTo(cx - r * 0.5, cy);
      ctx.moveTo(cx + r * 0.5, cy); ctx.lineTo(cx + r * 2, cy);
      ctx.moveTo(cx, cy - r * 2); ctx.lineTo(cx, cy - r * 0.5);
      ctx.moveTo(cx, cy + r * 0.5); ctx.lineTo(cx, cy + r * 2);
      ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }

    if (params.overlay) drawOverlay(ctx, w, h, params, tiles, timeMs, still);
  }

  PF.Effects.register({
    id: 'lens',
    name: 'CCTV',
    tagline: 'Security-camera footage: wide lens, grey-green low-res picture, REC and a running timestamp.',
    accepts: ['image', 'video'],
    params: [
      { key: 'mode', label: 'Camera', type: 'select', options: ['cctv', 'night vision', 'thermal', 'normal'], default: 'cctv' },
      { key: 'split', label: 'Monitor', type: 'select', options: ['single', '4-up'], default: 'single' },
      { key: 'shape', label: 'Lens', type: 'select', options: ['full frame', 'circle'], default: 'full frame' },
      { key: 'fov', label: 'Field of view (0 = no fisheye)', type: 'range', min: 0, max: 178, step: 1, default: 125 },
      { key: 'zoom', label: 'Zoom', type: 'range', min: 50, max: 200, step: 1, default: 112 },
      { key: 'resolution', label: 'Low resolution', type: 'range', min: 0, max: 100, step: 1, default: 55 },
      { key: 'grain', label: 'Sensor noise', type: 'range', min: 0, max: 100, step: 1, default: 30 },
      { key: 'scanlines', label: 'Scanlines', type: 'range', min: 0, max: 100, step: 1, default: 35 },
      { key: 'vignette', label: 'Vignette', type: 'range', min: 0, max: 100, step: 1, default: 35 },
      { key: 'overlay', label: 'Recorder text', type: 'toggle', default: true },
      { key: 'camName', label: 'Camera name', type: 'text', default: 'CAM 03', showIf: (p) => !!p.overlay },
      { key: 'stamp', label: 'Date', type: 'text', default: '03-14-2003', showIf: (p) => !!p.overlay },
      { key: 'reticle', label: 'Crosshair (night vision)', type: 'toggle', default: true, showIf: (p) => p.mode === 'night vision' },
    ],
    presets: {
      cctv:           { mode: 'cctv', split: 'single', shape: 'full frame', fov: 125, zoom: 112, resolution: 55, grain: 30, scanlines: 35, vignette: 35, overlay: true, camName: 'CAM 03' },
      'night vision': { mode: 'night vision', split: 'single', shape: 'circle', fov: 110, zoom: 100, resolution: 40, grain: 55, scanlines: 40, vignette: 60, overlay: true, camName: 'IR 02', reticle: true },
      thermal:        { mode: 'thermal', split: 'single', shape: 'full frame', fov: 0, zoom: 100, resolution: 70, grain: 20, scanlines: 15, vignette: 20, overlay: true, camName: 'THERM 1' },
      'peephole':     { mode: 'normal', split: 'single', shape: 'circle', fov: 155, zoom: 100, resolution: 0, grain: 8, scanlines: 0, vignette: 45, overlay: false, camName: 'CAM 03' },
    },
    apply,
  });
})();
