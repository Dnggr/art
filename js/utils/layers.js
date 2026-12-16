/**
 * layers.js
 * Layers on top of the main picture: extra pictures, stickers and text,
 * each with its own position, size, rotation, blend and (optionally) its
 * own effect from any other tool.
 *
 *   const layers = PF.Layers.create({ canvas, artboard, mainName, hasSource,
 *                                     source, isVideo, request, onAnimated });
 *   layers.section            the rail <section> (add buttons, list, editor)
 *   layers.composite(ctx, w, h, timeMs, audio)   draws every layer onto ctx
 *   layers.animated()         true when a layer's effect animates
 *   layers.count()
 *   layers.pointerDown(e)     true when the press landed on a layer (drag it)
 *
 * PROBLEM: a layer's effect can take 50-100 ms, so it can't re-run while a
 * layer is dragged around, and it shouldn't re-run on every video frame.
 * SOLUTION: each layer keeps its processed canvas, keyed on everything that
 * changes its pixels (effect, settings, size, shape, edge). Moving, rotating,
 * opacity and blend only redraw the cached canvas. While a size gesture is
 * in progress the stale canvas is stretched; it is rebuilt when it ends.
 *
 * Positions are stored as fractions of the output (x, y) and the size as a
 * percentage of its shorter side, so layers stay put when the main picture
 * is replaced by one of another size.
 */
window.PF = window.PF || {};

PF.Layers = (function () {
  const MAX_PROC = 1000;     // longest side a layer's effect runs at
  const MAX_SRC = 1400;      // longest side kept of an added picture
  const INK = '#1d1c22';
  // Tools that need motion or a timeline make no sense on a still layer.
  const NO_LAYER_FX = ['slitscan', 'timestack', 'pulsesync', 'blobtrack'];
  const BLENDS = {
    normal: 'source-over', multiply: 'multiply', screen: 'screen', overlay: 'overlay',
    'soft light': 'soft-light', difference: 'difference', lighten: 'lighten', darken: 'darken',
  };
  const FONTS = {
    marker: '700 160px Kalam, "Segoe Print", cursive',
    print: '160px "Patrick Hand", "Comic Neue", cursive',
    bold: '900 160px Impact, "Arial Black", "Helvetica Neue", sans-serif',
    serif: 'italic 700 160px Georgia, "Times New Roman", serif',
    mono: '700 160px "Courier New", ui-monospace, monospace',
  };
  const SHAPES = ['none', 'circle', 'rounded'];

  // Effect modules other than the page's own are loaded on demand from
  // the folder next to this one.
  const EFFECTS_BASE = ((document.currentScript && document.currentScript.src) || '')
    .replace(/utils\/layers\.js.*$/, 'effects/');
  const loading = {};
  function loadEffect(id) {
    const have = PF.Effects.get(id);
    if (have) return Promise.resolve(have);
    if (!loading[id]) {
      loading[id] = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = EFFECTS_BASE + id + '.js';
        s.onload = () => (PF.Effects.get(id) ? resolve(PF.Effects.get(id)) : reject(new Error('no module')));
        s.onerror = () => { delete loading[id]; reject(new Error('load failed')); };
        document.head.appendChild(s);
      });
    }
    return loading[id];
  }

  // --- Small helpers ---------------------------------------------------------------------
  function mk(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
    return c;
  }
  function el(tag, props, kids) {
    const e = document.createElement(tag);
    if (props) Object.keys(props).forEach((k) => {
      if (k === 'class') e.className = props[k];
      else if (k === 'text') e.textContent = props[k];
      else if (k === 'html') e.innerHTML = props[k];
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), props[k]);
      else e.setAttribute(k, props[k]);
    });
    (kids || []).forEach((k) => k && e.appendChild(k));
    return e;
  }
  const ic = (n) => (PF.sketch && PF.sketch.icon ? PF.sketch.icon(n) : '');
  function isTyping(t) {
    if (!t) return false;
    const tag = t.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable) return true;
    if (tag === 'INPUT') return !['range', 'checkbox', 'radio', 'button', 'color'].includes(t.type);
    return false;
  }

  // Grows a shape's silhouette by r pixels in one color and puts the shape
  // back on top: the ink outline of the stickers and the white die-cut edge.
  function outline(src, r, color) {
    const pad = Math.ceil(r) + 2;
    const out = mk(src.width + pad * 2, src.height + pad * 2);
    const sil = mk(src.width, src.height);
    const s = sil.getContext('2d');
    s.drawImage(src, 0, 0);
    s.globalCompositeOperation = 'source-in';
    s.fillStyle = color;
    s.fillRect(0, 0, sil.width, sil.height);
    const o = out.getContext('2d');
    const steps = r > 6 ? 24 : 16;
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      o.drawImage(sil, pad + Math.cos(a) * r, pad + Math.sin(a) * r);
      o.drawImage(sil, pad + Math.cos(a) * r * 0.5, pad + Math.sin(a) * r * 0.5);
    }
    o.drawImage(src, pad, pad);
    return out;
  }

  // --- Stickers: flat shapes, drawn here so they work offline ---------------------------
  function starPath(c, cx, cy, n, ro, ri, rot) {
    c.beginPath();
    for (let i = 0; i < n * 2; i++) {
      const r = i % 2 ? ri : ro, a = rot + (i * Math.PI) / n;
      c[i ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
    c.closePath();
  }
  function heartPath(c, cx, cy, s) {
    c.beginPath();
    c.moveTo(cx, cy + s * 0.9);
    c.bezierCurveTo(cx - s * 1.5, cy - s * 0.05, cx - s * 0.75, cy - s * 1.05, cx, cy - s * 0.45);
    c.bezierCurveTo(cx + s * 0.75, cy - s * 1.05, cx + s * 1.5, cy - s * 0.05, cx, cy + s * 0.9);
    c.closePath();
  }
  function shine(c, x, y, r) {
    c.fillStyle = 'rgba(255,255,255,0.75)';
    c.beginPath(); c.ellipse(x, y, r, r * 0.55, -0.6, 0, Math.PI * 2); c.fill();
  }
  function label(c, text, x, y, size, color, font) {
    c.font = font || `900 ${size}px Impact, "Arial Black", sans-serif`;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.lineJoin = 'round'; c.lineWidth = size * 0.16; c.strokeStyle = INK;
    c.strokeText(text, x, y);
    c.fillStyle = color; c.fillText(text, x, y);
  }

  const STICKERS = [
    { id: 'star', name: 'Star', draw(c) {
      starPath(c, 128, 136, 5, 112, 50, -Math.PI / 2); c.fillStyle = '#ffd23f'; c.fill();
      starPath(c, 128, 136, 5, 70, 30, -Math.PI / 2); c.fillStyle = '#ffe680'; c.fill();
      shine(c, 104, 92, 12);
    } },
    { id: 'heart', name: 'Heart', draw(c) {
      heartPath(c, 128, 132, 96); c.fillStyle = '#ff4f79'; c.fill();
      shine(c, 82, 86, 16);
    } },
    { id: 'sparkle', name: 'Sparkle', draw(c) {
      starPath(c, 120, 132, 4, 112, 24, -Math.PI / 2); c.fillStyle = '#fff3b0'; c.fill();
      starPath(c, 206, 54, 4, 40, 10, -Math.PI / 2); c.fillStyle = '#fff3b0'; c.fill();
    } },
    { id: 'flower', name: 'Flower', draw(c) {
      c.fillStyle = '#ff9ec7';
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        c.beginPath(); c.arc(128 + Math.cos(a) * 62, 128 + Math.sin(a) * 62, 50, 0, Math.PI * 2); c.fill();
      }
      c.strokeStyle = 'rgba(0,0,0,0.18)'; c.lineWidth = 4;
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
        c.beginPath(); c.moveTo(128 + Math.cos(a) * 40, 128 + Math.sin(a) * 40); c.lineTo(128 + Math.cos(a) * 92, 128 + Math.sin(a) * 92); c.stroke();
      }
      c.fillStyle = '#ffd23f'; c.beginPath(); c.arc(128, 128, 42, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#f2a516';
      for (let i = 0; i < 7; i++) { const a = i * 2.4; c.beginPath(); c.arc(128 + Math.cos(a) * 20 * Math.sqrt(i / 7), 128 + Math.sin(a) * 20 * Math.sqrt(i / 7), 4, 0, Math.PI * 2); c.fill(); }
    } },
    { id: 'smile', name: 'Smiley', draw(c) {
      c.fillStyle = '#ffd23f'; c.beginPath(); c.arc(128, 128, 110, 0, Math.PI * 2); c.fill();
      c.fillStyle = INK;
      c.beginPath(); c.ellipse(92, 102, 12, 20, 0, 0, Math.PI * 2); c.fill();
      c.beginPath(); c.ellipse(164, 102, 12, 20, 0, 0, Math.PI * 2); c.fill();
      c.strokeStyle = INK; c.lineWidth = 12; c.lineCap = 'round';
      c.beginPath(); c.arc(128, 132, 58, 0.2 * Math.PI, 0.8 * Math.PI); c.stroke();
      c.fillStyle = 'rgba(255,110,110,0.45)';
      c.beginPath(); c.arc(68, 146, 16, 0, Math.PI * 2); c.fill();
      c.beginPath(); c.arc(188, 146, 16, 0, Math.PI * 2); c.fill();
    } },
    { id: 'bolt', name: 'Bolt', draw(c) {
      c.beginPath();
      [[150, 8], [52, 140], [116, 140], [92, 248], [204, 98], [138, 98], [176, 8]].forEach(([x, y], i) => c[i ? 'lineTo' : 'moveTo'](x, y));
      c.closePath(); c.fillStyle = '#ffe14d'; c.fill();
    } },
    { id: 'sun', name: 'Sun', draw(c) {
      c.fillStyle = '#ff9f1c';
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        c.save(); c.translate(128, 128); c.rotate(a);
        c.beginPath(); c.moveTo(70, -16); c.lineTo(120, 0); c.lineTo(70, 16); c.closePath(); c.fill();
        c.restore();
      }
      c.fillStyle = '#ffd23f'; c.beginPath(); c.arc(128, 128, 72, 0, Math.PI * 2); c.fill();
      shine(c, 104, 104, 14);
    } },
    { id: 'moon', name: 'Moon', draw(c) {
      c.fillStyle = '#ffe9a8'; c.beginPath(); c.arc(124, 132, 104, 0, Math.PI * 2); c.fill();
      c.globalCompositeOperation = 'destination-out';
      c.beginPath(); c.arc(176, 96, 92, 0, Math.PI * 2); c.fill();
      c.globalCompositeOperation = 'source-atop';
      c.fillStyle = '#f2d27a';
      [[64, 150, 14], [96, 206, 10], [52, 104, 8]].forEach(([x, y, r]) => { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); });
      c.globalCompositeOperation = 'source-over';
    } },
    { id: 'cloud', name: 'Cloud', draw(c) {
      c.fillStyle = '#ffffff';
      [[84, 150, 54], [140, 120, 68], [196, 154, 48], [128, 172, 50]].forEach(([x, y, r]) => { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); });
      c.globalCompositeOperation = 'source-atop';
      c.fillStyle = '#dfe9f7'; c.fillRect(0, 176, 256, 80);
      c.globalCompositeOperation = 'source-over';
    } },
    { id: 'wow', name: 'Wow burst', draw(c) {
      starPath(c, 128, 128, 14, 122, 84, 0); c.fillStyle = '#ff4f4f'; c.fill();
      starPath(c, 128, 128, 14, 96, 70, 0.2); c.fillStyle = '#ffd23f'; c.fill();
      c.save(); c.translate(128, 132); c.rotate(-0.12); label(c, 'WOW!', 0, 0, 62, '#ffffff'); c.restore();
    } },
    { id: 'bubble', name: 'Speech bubble', draw(c) {
      c.fillStyle = '#ffffff';
      c.beginPath(); c.ellipse(128, 110, 116, 86, 0, 0, Math.PI * 2); c.fill();
      c.beginPath(); c.moveTo(70, 170); c.lineTo(40, 244); c.lineTo(122, 186); c.closePath(); c.fill();
      label(c, 'hi!', 128, 108, 84, INK, '700 92px Kalam, cursive');
    } },
    { id: 'crown', name: 'Crown', draw(c) {
      c.beginPath();
      [[24, 196], [24, 70], [78, 126], [128, 40], [178, 126], [232, 70], [232, 196]].forEach(([x, y], i) => c[i ? 'lineTo' : 'moveTo'](x, y));
      c.closePath(); c.fillStyle = '#ffc93c'; c.fill();
      c.fillStyle = '#f0a500'; c.fillRect(24, 176, 208, 26);
      [['#ff4f79', 76], ['#4aa3ff', 128], ['#3ccf91', 180]].forEach(([col, x]) => { c.fillStyle = col; c.beginPath(); c.arc(x, 152, 14, 0, Math.PI * 2); c.fill(); });
    } },
    { id: 'arrow', name: 'Arrow', draw(c) {
      c.beginPath();
      [[16, 100], [146, 100], [146, 40], [244, 128], [146, 216], [146, 156], [16, 156]].forEach(([x, y], i) => c[i ? 'lineTo' : 'moveTo'](x, y));
      c.closePath(); c.fillStyle = '#4f7cff'; c.fill();
      c.fillStyle = 'rgba(255,255,255,0.35)'; c.fillRect(22, 106, 120, 14);
    } },
    { id: 'eye', name: 'Eye', draw(c) {
      c.beginPath(); c.moveTo(10, 128); c.quadraticCurveTo(128, 8, 246, 128); c.quadraticCurveTo(128, 248, 10, 128); c.closePath();
      c.fillStyle = '#ffffff'; c.fill();
      c.save(); c.clip();
      c.fillStyle = '#3fa7ff'; c.beginPath(); c.arc(128, 128, 56, 0, Math.PI * 2); c.fill();
      c.fillStyle = INK; c.beginPath(); c.arc(128, 128, 26, 0, Math.PI * 2); c.fill();
      shine(c, 108, 106, 12);
      c.restore();
    } },
    { id: 'flame', name: 'Flame', draw(c) {
      const drop = (s, col) => {
        c.beginPath(); c.moveTo(128, 248 - 240 * s);
        c.bezierCurveTo(128 + 120 * s, 248 - 140 * s, 128 + 110 * s, 248, 128, 248);
        c.bezierCurveTo(128 - 110 * s, 248, 128 - 120 * s, 248 - 140 * s, 128, 248 - 240 * s);
        c.fillStyle = col; c.fill();
      };
      drop(1, '#ff5a2b'); drop(0.66, '#ff9f1c'); drop(0.36, '#ffe14d');
    } },
    { id: 'new', name: 'New badge', draw(c) {
      starPath(c, 128, 128, 18, 120, 104, 0); c.fillStyle = '#7c5cff'; c.fill();
      c.strokeStyle = 'rgba(255,255,255,0.7)'; c.lineWidth = 5; c.setLineDash([10, 8]);
      c.beginPath(); c.arc(128, 128, 84, 0, Math.PI * 2); c.stroke(); c.setLineDash([]);
      c.save(); c.translate(128, 130); c.rotate(-0.15); label(c, 'NEW', 0, 0, 64, '#ffffff'); c.restore();
    } },
  ];
  const EMOJI = ['😎', '🔥', '✨', '💖', '🌈', '👀', '🦋', '🍒', '💥', '🌸', '👑', '🎧'];

  const stickerCache = {};
  function stickerCanvas(id) {
    if (stickerCache[id]) return stickerCache[id];
    const def = STICKERS.find((s) => s.id === id);
    const c = mk(256, 256);
    def.draw(c.getContext('2d'));
    stickerCache[id] = outline(c, 7, INK);
    return stickerCache[id];
  }
  function emojiCanvas(ch) {
    const c = mk(240, 240), x = c.getContext('2d');
    x.font = '200px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(ch, 120, 132);
    return c;
  }
  function textCanvas(L) {
    const lines = String(L.text || ' ').split('\n').map((s) => s || ' ');
    const m = mk(8, 8).getContext('2d');
    m.font = FONTS[L.font] || FONTS.marker;
    const fs = 160, lh = fs * 1.12;
    const w = Math.max(...lines.map((s) => m.measureText(s).width)) + fs * 0.5;
    const c = mk(w, lines.length * lh + fs * 0.35), x = c.getContext('2d');
    x.font = m.font; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillStyle = L.color;
    lines.forEach((s, i) => x.fillText(s, c.width / 2, fs * 0.2 + lh * (i + 0.5)));
    return c;
  }

  // --- The layer stack ---------------------------------------------------------------------
  function create(opts) {
    const layers = [];        // bottom first
    let selected = null;
    let nextId = 1;
    const effectIds = PF.Effects.ORDER.filter((id) => !NO_LAYER_FX.includes(id));
    const names = PF.Effects.NAMES || {};
    const linfo = { isStatic: true, audio: { active: false, level: 0, bass: 0, mid: 0, treble: 0 } };

    // Selection box on the artboard, in canvas pixels (the artboard is
    // sized to the canvas and scaled by CSS, like the canvas itself).
    const box = el('div', { class: 'layer-box', hidden: '' });
    const grip = el('span', { class: 'layer-grip', title: 'Drag to resize and rotate (Shift: resize only)', 'aria-hidden': 'true' });
    const del = el('button', { class: 'layer-del', type: 'button', title: 'Remove layer (Delete)', 'aria-label': 'Remove layer', text: '×' });
    box.append(grip, del);
    opts.artboard.appendChild(box);

    // --- Geometry
    function dims(L, W, H) {
      const side = (L.size / 100) * Math.min(W, H);
      const a = L.src.width / L.src.height;
      return a >= 1 ? { dw: side, dh: side / a } : { dw: side * a, dh: side };
    }
    function toCanvas(e) {
      const r = opts.canvas.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * opts.canvas.width, y: ((e.clientY - r.top) / r.height) * opts.canvas.height };
    }
    function hit(p) {
      const W = opts.canvas.width, H = opts.canvas.height;
      for (let i = layers.length - 1; i >= 0; i--) {
        const L = layers[i];
        if (!L.visible) continue;
        const { dw, dh } = dims(L, W, H);
        const a = (-L.rot * Math.PI) / 180;
        const dx = p.x - L.x * W, dy = p.y - L.y * H;
        const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
        const pad = Math.max(6, Math.min(dw, dh) * 0.04);
        if (Math.abs(lx) <= dw / 2 + pad && Math.abs(ly) <= dh / 2 + pad) return L;
      }
      return null;
    }

    // --- Processing (cached)
    function buf(L, name, w, h) {
      const b = L.bufs[name] || (L.bufs[name] = {});
      const c = PF.canvas.scratchCanvas(b, Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
      const x = c.getContext('2d');
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
      x.clearRect(0, 0, c.width, c.height);
      return c;
    }
    function layerMod(L) { return L.effect ? PF.Effects.get(L.effect) : null; }
    function layerAnimated(L) {
      const m = layerMod(L);
      if (!m || !L.visible) return false;
      return typeof m.animated === 'function' ? !!m.animated(L.params) : !!m.animated;
    }
    function processed(L, W, H, t) {
      const { dw, dh } = dims(L, W, H);
      const m = layerMod(L);
      // A copy of the main picture follows it: every frame of a video, or
      // once when another picture is opened.
      const liveVideo = L.live && opts.isVideo();
      // Re-run every frame, so it stays near the video's own size.
      const k = Math.min(1, (liveVideo ? MAX_PROC / 2 : MAX_PROC) / Math.max(dw, dh));
      const pw = Math.max(8, Math.round(dw * k)), ph = Math.max(8, Math.round(dh * k));
      if (L.live && !L.gesture) {
        const f = opts.source();
        if (f && (liveVideo || L.srcRef !== f)) {
          const W2 = opts.canvas.width, H2 = opts.canvas.height;
          if (L.src.width !== W2 || L.src.height !== H2) { L.src.width = W2; L.src.height = H2; }
          L.src.getContext('2d').drawImage(f, 0, 0, W2, H2);
          L.srcRef = f;
          L.ver++;
        }
      }
      const anim = layerAnimated(L) || liveVideo;
      const key = [L.ver, m ? L.effect : '', m ? JSON.stringify(L.params) : '', L.mix, pw, ph, L.shape, L.edge, L.edgeColor].join('|');
      if (L.cache && (L.gesture || (L.cache.key === key && !anim))) return L.cache;

      const S = buf(L, 'shape', pw, ph), s = S.getContext('2d');
      s.drawImage(L.src, 0, 0, pw, ph);
      if (L.shape !== 'none') {
        s.globalCompositeOperation = 'destination-in';
        s.beginPath();
        if (L.shape === 'circle') s.ellipse(pw / 2, ph / 2, pw / 2, ph / 2, 0, 0, Math.PI * 2);
        else s.roundRect(0, 0, pw, ph, Math.min(pw, ph) * 0.16);
        s.fill();
        s.globalCompositeOperation = 'source-over';
      }
      let R = S;
      if (m) {
        // Effects read opaque pixels, so transparent areas become white
        // paper first, and the shape is cut back out afterwards.
        const F = buf(L, 'flat', pw, ph), f = F.getContext('2d');
        f.fillStyle = '#ffffff'; f.fillRect(0, 0, pw, ph); f.drawImage(S, 0, 0);
        const E = buf(L, 'fx', pw, ph);
        try { m.apply(E.getContext('2d'), F, pw, ph, L.params, t, linfo); }
        catch (err) { console.error('[PixelForge] layer effect "' + L.effect + '" threw:', err); }
        const M = buf(L, 'mixed', pw, ph), x = M.getContext('2d');
        x.drawImage(S, 0, 0);
        x.globalAlpha = L.mix / 100; x.drawImage(E, 0, 0); x.globalAlpha = 1;
        x.globalCompositeOperation = 'destination-in'; x.drawImage(S, 0, 0);
        x.globalCompositeOperation = 'source-over';
        R = M;
      }
      if (L.edge) R = outline(R, Math.max(3, Math.round(Math.max(pw, ph) * 0.035)), L.edgeColor || '#ffffff');
      const first = !L.cache || L.cache.key.split('|').slice(0, 4).join() !== key.split('|').slice(0, 4).join();
      L.cache = { key, canvas: R, pw };
      if (first && !anim) setTimeout(renderList, 0);
      return L.cache;
    }

    let boxKey = '';
    function placeBox() {
      const L = selected;
      if (!L || !L.visible || !opts.hasSource()) { if (!box.hidden) box.hidden = true; boxKey = ''; return; }
      const W = opts.canvas.width, H = opts.canvas.height;
      const { dw, dh } = dims(L, W, H);
      const k = [L.x, L.y, L.rot, dw, dh, W, H].join(',');
      if (k === boxKey && !box.hidden) return;
      boxKey = k;
      box.hidden = false;
      box.style.left = L.x * W + 'px';
      box.style.top = L.y * H + 'px';
      box.style.width = dw + 'px';
      box.style.height = dh + 'px';
      box.style.transform = `translate(-50%, -50%) rotate(${L.rot}deg)`;
    }

    function composite(ctx, W, H, t, audio) {
      if (audio) linfo.audio = audio;
      for (const L of layers) {
        if (!L.visible) continue;
        const c = processed(L, W, H, t);
        const { dw, dh } = dims(L, W, H);
        const k = dw / c.pw;
        const cw = c.canvas.width * k, ch = c.canvas.height * k;
        ctx.save();
        ctx.translate(L.x * W, L.y * H);
        ctx.rotate((L.rot * Math.PI) / 180);
        if (L.flip) ctx.scale(-1, 1);
        ctx.globalAlpha = L.opacity / 100;
        ctx.globalCompositeOperation = BLENDS[L.blend] || 'source-over';
        if (L.shadow) {
          const big = Math.max(dw, dh);
          ctx.shadowColor = 'rgba(20, 18, 16, 0.4)';
          ctx.shadowBlur = big * 0.05;
          ctx.shadowOffsetY = big * 0.025;
        }
        ctx.drawImage(c.canvas, -cw / 2, -ch / 2, cw, ch);
        ctx.restore();
      }
      placeBox();
    }

    // --- Changes
    function changed(rebuildEditor) {
      if (rebuildEditor) renderEditor();
      renderList();
      opts.request();
    }
    function addLayer(src, kind, name, extra) {
      if (!opts.hasSource()) { PF.sketch.toast('Open a picture first, then add layers on top.', { warn: true }); return null; }
      const n = layers.length;
      const L = Object.assign({
        id: nextId++, kind, name, src, ver: 1, bufs: {}, cache: null, gesture: false,
        x: 0.5 + ((n % 4) - 1.5) * 0.06, y: 0.5 + ((n % 3) - 1) * 0.06, size: 40, rot: 0, flip: false,
        opacity: 100, blend: 'normal', shape: 'none', edge: false, edgeColor: '#ffffff', shadow: false, visible: true,
        effect: '', params: {}, mix: 100,
        text: '', font: 'marker', color: '#ffffff',
      }, extra || {});
      layers.push(L);
      selected = L;
      changed(true);
      opts.onAnimated();
      return L;
    }
    function removeLayer(L) {
      const i = layers.indexOf(L);
      if (i < 0) return;
      layers.splice(i, 1);
      if (selected === L) selected = layers[i] || layers[i - 1] || null;
      changed(true);
      PF.sketch.toast('Removed “' + L.name + '”.');
    }
    function select(L) {
      if (selected === L) return;
      selected = L;
      changed(true);
    }
    function move(L, dir) {
      const i = layers.indexOf(L), j = i + dir;
      if (j < 0 || j >= layers.length) return;
      layers.splice(i, 1); layers.splice(j, 0, L);
      changed(false);
    }

    // --- Adding
    const fileInput = el('input', { type: 'file', accept: 'image/*', class: 'visually-hidden', tabindex: '-1' });
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (!file) return;
      if (!file.type.startsWith('image/')) { PF.sketch.toast('Layers take pictures: PNG, JPG, WebP or GIF.', { warn: true }); return; }
      try {
        const img = await PF.canvas.loadImageFile(file);
        let w = img.naturalWidth, h = img.naturalHeight;
        const s = Math.min(1, MAX_SRC / Math.max(w, h));
        const c = mk(w * s, h * s);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        addLayer(c, 'picture', file.name.length > 22 ? file.name.slice(0, 20) + '…' : file.name, { size: 45, shadow: true });
      } catch (e) {
        PF.sketch.toast('Couldn’t open that picture.', { warn: true });
      }
    });
    function addSamePhoto() {
      if (!opts.source()) { addLayer(null); return; }
      addLayer(mk(opts.canvas.width, opts.canvas.height), 'picture', opts.isVideo() ? 'Copy of the video' : 'Copy of the picture',
        { size: 45, shape: 'circle', shadow: true, edge: true, live: true, srcRef: null });
      if (selected) setEffect(selected, effectIds.find((id) => id !== opts.mainId) || '');
    }
    function addText() {
      const L = addLayer(mk(8, 8), 'text', 'Text', { size: 55, text: 'your text', color: '#ffffff', edge: true, edgeColor: INK, shadow: true });
      if (!L) return;
      refreshText(L);
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { refreshText(L); opts.request(); });
      const ta = editor.querySelector('textarea');
      if (ta) { ta.focus(); ta.select(); }
    }
    function refreshText(L) {
      L.src = textCanvas(L);
      L.ver++;
      L.name = (L.text || ' ').split('\n')[0].slice(0, 24) || 'Text';
    }

    // --- Effects on a layer
    async function setEffect(L, id) {
      if (!id) { L.effect = ''; L.params = {}; changed(true); opts.onAnimated(); return; }
      let m;
      try { m = await loadEffect(id); }
      catch (e) { PF.sketch.toast('Couldn’t load ' + (names[id] || id) + '.', { warn: true }); return; }
      L.effect = id;
      L.params = {};
      m.params.forEach((p) => { L.params[p.key] = p.default; });
      const presets = m.presets ? Object.keys(m.presets) : [];
      if (presets.length) Object.assign(L.params, m.presets[presets[0]]);
      changed(true);
      opts.onAnimated();
    }

    // --- Pointer: drag a layer, or resize/rotate it from the corner grip
    let drag = null;
    function endGesture() {
      if (!drag) return;
      drag.L.gesture = false;
      drag = null;
      document.body.classList.remove('layer-dragging');
      syncEditorValues();
      opts.request();
    }
    window.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const L = drag.L;
      if (drag.mode === 'move') {
        const p = toCanvas(e);
        L.x = Math.min(1.2, Math.max(-0.2, drag.x0 + (p.x - drag.p0.x) / opts.canvas.width));
        L.y = Math.min(1.2, Math.max(-0.2, drag.y0 + (p.y - drag.p0.y) / opts.canvas.height));
      } else {
        const dx = e.clientX - drag.cx, dy = e.clientY - drag.cy;
        const d = Math.hypot(dx, dy);
        L.size = Math.min(300, Math.max(3, drag.size0 * (d / drag.d0)));
        if (!e.shiftKey) {
          let r = drag.rot0 + ((Math.atan2(dy, dx) - drag.a0) * 180) / Math.PI;
          r = ((r + 540) % 360) - 180;
          for (const snap of [-180, -90, 0, 90, 180]) if (Math.abs(r - snap) < 4) r = snap;
          L.rot = Math.round(r);
        }
      }
      opts.request();
    });
    window.addEventListener('pointerup', endGesture);
    window.addEventListener('pointercancel', endGesture);

    grip.addEventListener('pointerdown', (e) => {
      if (!selected || e.button !== 0) return;
      e.stopPropagation(); e.preventDefault();
      const r = opts.canvas.getBoundingClientRect();
      const cx = r.left + selected.x * r.width, cy = r.top + selected.y * r.height;
      drag = {
        mode: 'scale', L: selected, id: e.pointerId, cx, cy,
        d0: Math.max(4, Math.hypot(e.clientX - cx, e.clientY - cy)), a0: Math.atan2(e.clientY - cy, e.clientX - cx),
        size0: selected.size, rot0: selected.rot,
      };
      selected.gesture = true;
      document.body.classList.add('layer-dragging');
    });
    del.addEventListener('pointerdown', (e) => e.stopPropagation());
    del.addEventListener('click', () => selected && removeLayer(selected));

    function pointerDown(e) {
      if (!layers.length || !opts.hasSource()) return false;
      const L = hit(toCanvas(e));
      if (!L) { if (selected) select(null); return false; }
      if (selected !== L) select(L);
      drag = { mode: 'move', L, id: e.pointerId, p0: toCanvas(e), x0: L.x, y0: L.y };
      document.body.classList.add('layer-dragging');
      e.preventDefault();
      return true;
    }

    document.addEventListener('keydown', (e) => {
      if (!selected || isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target.closest && e.target.closest('.timeline, .split-handle')) return;
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeLayer(selected); return; }
      if (e.key === 'Escape') { select(null); return; }
      const step = (e.shiftKey ? 10 : 1);
      const nudge = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (nudge) {
        e.preventDefault();
        selected.x += nudge[0] / opts.canvas.width;
        selected.y += nudge[1] / opts.canvas.height;
        opts.request();
      }
    });

    // --- Rail UI ------------------------------------------------------------------------------
    const section = el('section', { class: 'rail-section layers' });
    const head = el('h2', { text: 'Layers' });
    const addRow = el('div', { class: 'layer-add' }, [
      el('button', { type: 'button', class: 'btn', title: 'Add a picture from your device on top', html: ic('upload') + '<span>Picture</span>', onclick: () => opts.hasSource() ? fileInput.click() : addLayer(null) }),
      el('button', { type: 'button', class: 'btn', 'aria-expanded': 'false', title: 'Add a sticker', html: '<span aria-hidden="true">★</span><span>Sticker</span>', onclick: (e) => togglePicker(e.currentTarget) }),
      el('button', { type: 'button', class: 'btn', title: 'Add text', html: '<span aria-hidden="true" class="layer-t">T</span><span>Text</span>', onclick: addText }),
      el('button', { type: 'button', class: 'btn', title: 'Add a copy of the main picture (a frame of a video) with another effect, cut into a circle', html: ic('copy') + '<span>Copy</span>', onclick: addSamePhoto }),
    ]);
    const picker = el('div', { class: 'sticker-picker ink-box', hidden: '' });
    STICKERS.forEach((s) => {
      const b = el('button', { type: 'button', class: 'sticker-btn', title: s.name, 'aria-label': 'Add ' + s.name + ' sticker' });
      const c = stickerCanvas(s.id), t = mk(56, 56);
      t.getContext('2d').drawImage(c, 0, 0, 56, 56);
      b.appendChild(t);
      b.addEventListener('click', () => {
        addLayer(stickerCanvas(s.id), 'sticker', s.name, { size: 28, edge: true, shadow: true });
        closePicker();
      });
      picker.appendChild(b);
    });
    EMOJI.forEach((ch) => {
      const b = el('button', { type: 'button', class: 'sticker-btn sticker-emoji', title: ch, text: ch, 'aria-label': 'Add ' + ch + ' sticker' });
      b.addEventListener('click', () => {
        addLayer(emojiCanvas(ch), 'sticker', ch + ' sticker', { size: 24, edge: true, shadow: true });
        closePicker();
      });
      picker.appendChild(b);
    });
    function togglePicker(btn) {
      if (!picker.hidden) { closePicker(); return; }
      if (!opts.hasSource()) { addLayer(null); return; }
      picker.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
    }
    function closePicker() {
      picker.hidden = true;
      addRow.children[1].setAttribute('aria-expanded', 'false');
    }

    const hint = el('p', { class: 'layer-hint', text: 'Stack pictures, stickers and text on top, each with its own effect. Drag them on the picture; the corner handle resizes and turns.' });
    const list = el('ol', { class: 'layer-list', 'aria-label': 'Layers, top first' });
    const editor = el('div', { class: 'layer-editor', hidden: '' });
    section.append(head, addRow, picker, hint, list, editor, fileInput);

    function iconBtn(text, title, onclick, extra) {
      return el('button', Object.assign({ type: 'button', class: 'btn btn-ghost layer-mini', title, 'aria-label': title, text, onclick }, extra || {}));
    }
    function renderList() {
      list.innerHTML = '';
      hint.hidden = layers.length > 0;
      for (let i = layers.length - 1; i >= 0; i--) {
        const L = layers[i];
        // The processed canvas (with its effect and edge) once there is one.
        const img = (L.cache && L.cache.canvas) || L.src;
        const thumb = mk(40, 40), tx = thumb.getContext('2d');
        const s = Math.min(40 / img.width, 40 / img.height);
        tx.drawImage(img, (40 - img.width * s) / 2, (40 - img.height * s) / 2, img.width * s, img.height * s);
        const name = el('button', { type: 'button', class: 'layer-name', title: 'Select', text: L.name });
        const sub = el('span', { class: 'layer-sub', text: L.effect ? names[L.effect] || L.effect : 'no effect' });
        name.appendChild(sub);
        name.addEventListener('click', () => select(selected === L ? null : L));
        const li = el('li', { class: 'layer-item' + (L === selected ? ' is-selected' : '') + (L.visible ? '' : ' is-hidden') }, [
          thumb, name,
          iconBtn(L.visible ? '◉' : '○', L.visible ? 'Hide layer' : 'Show layer', () => { L.visible = !L.visible; changed(false); opts.onAnimated(); }, { 'aria-pressed': String(!L.visible) }),
          iconBtn('↑', 'Bring forward', () => move(L, 1), i === layers.length - 1 ? { disabled: '' } : null),
          iconBtn('↓', 'Send backward', () => move(L, -1), i === 0 ? { disabled: '' } : null),
          iconBtn('×', 'Remove layer', () => removeLayer(L)),
        ]);
        list.appendChild(li);
      }
      if (layers.length) {
        list.appendChild(el('li', { class: 'layer-item layer-base' }, [
          el('span', { class: 'layer-name', text: 'Main picture' }, [el('span', { class: 'layer-sub', text: opts.mainName })]),
        ]));
      }
    }

    // Generic controls in the rail's own style.
    const sync = [];   // functions that refresh control values from the layer
    function rangeField(lbl, min, max, step, get, set, opts2) {
      const o = opts2 || {};
      const label = el('label', { text: lbl });
      const num = el('input', { type: 'number', class: 'readout-input', min, max, step, 'aria-label': lbl + ' value' });
      const input = el('input', { type: 'range', min, max, step, 'aria-label': lbl });
      const upd = () => { input.value = get(); num.value = Math.round(get() * 100) / 100; PF.sketch.syncRange(input); };
      input.addEventListener('input', () => { set(Number(input.value), true); num.value = input.value; PF.sketch.syncRange(input); });
      input.addEventListener('change', () => set(Number(input.value), false));
      num.addEventListener('change', () => {
        const v = Math.min(max, Math.max(min, Number(num.value)));
        if (Number.isFinite(v)) set(v, false);
        upd();
      });
      label.addEventListener('dblclick', () => { if (o.reset !== undefined) { set(o.reset, false); upd(); } });
      if (o.reset !== undefined) label.title = 'Double-click to reset';
      sync.push(upd); upd();
      return el('div', { class: 'param-field param-range' }, [el('div', { class: 'param-row' }, [label, num]), input]);
    }
    function toggleField(lbl, get, set, title) {
      const input = el('input', { type: 'checkbox', 'aria-label': lbl });
      input.checked = !!get();
      input.addEventListener('change', () => set(input.checked));
      sync.push(() => { input.checked = !!get(); });
      return el('div', { class: 'param-field param-toggle', title: title || '' }, [
        el('div', { class: 'param-row' }, [el('label', { text: lbl }), el('span', { class: 'toggle' }, [input, el('span', { class: 'toggle-track' })])]),
      ]);
    }
    function chipsField(lbl, options, get, set, labelOf) {
      const row = el('div', { class: 'chip-row', role: 'radiogroup', 'aria-label': lbl });
      const chips = options.map((v) => {
        const b = el('button', { type: 'button', class: 'btn chip', role: 'radio', text: labelOf ? labelOf(v) : v });
        b.addEventListener('click', () => { set(v); upd(); });
        row.appendChild(b);
        return b;
      });
      const upd = () => chips.forEach((b, i) => { const on = options[i] === get(); b.classList.toggle('is-active', on); b.setAttribute('aria-checked', String(on)); });
      sync.push(upd); upd();
      return el('div', { class: 'param-field param-select' }, [el('label', { text: lbl }), row]);
    }
    function selectField(lbl, options, get, set) {
      const s = el('select', { 'aria-label': lbl });
      options.forEach((o) => {
        if (o.group) {
          const g = el('optgroup', { label: o.group });
          o.items.forEach((it) => g.appendChild(el('option', { value: it.value, text: it.text })));
          s.appendChild(g);
        } else s.appendChild(el('option', { value: o.value, text: o.text }));
      });
      s.value = get();
      s.addEventListener('change', () => set(s.value));
      sync.push(() => { s.value = get(); });
      return el('div', { class: 'param-field param-select' }, [el('label', { text: lbl }), s]);
    }
    function colorField(lbl, get, set) {
      const input = el('input', { type: 'color', 'aria-label': lbl });
      input.value = get();
      input.addEventListener('input', () => set(input.value));
      sync.push(() => { input.value = get(); });
      return el('div', { class: 'param-field param-color' }, [el('label', { text: lbl }), input]);
    }
    function syncEditorValues() { sync.forEach((f) => f()); }

    // The selected layer's effect settings, in a fold so the layer's own
    // controls (size, blend...) stay short.
    function effectControls(L, m) {
      const fields = [];
      const wrap = el('div', { class: 'layer-fx-params' });
      const fxChange = (live) => { if (!live) updateFxVis(); opts.request(); };
      m.params.forEach((p) => {
        if (p.hidden) return;
        const get = () => L.params[p.key];
        const setv = (v) => { L.params[p.key] = v; };
        let f = null;
        if (p.type === 'range') f = rangeField(p.label, p.min, p.max, p.step || 1, get, (v, live) => { setv(v); fxChange(live); }, { reset: p.default });
        else if (p.type === 'toggle') f = toggleField(p.label, get, (v) => { setv(v); fxChange(false); });
        else if (p.type === 'select') f = p.options.length <= 4
          ? chipsField(p.label, p.options, get, (v) => { setv(v); fxChange(false); })
          : selectField(p.label, p.options.map((o) => ({ value: o, text: o })), get, (v) => { setv(v); fxChange(false); });
        else if (p.type === 'color') f = colorField(p.label, get, (v) => { setv(v); fxChange(true); });
        else if (p.type === 'text') {
          const input = el('input', { type: 'text', maxlength: p.maxLength || 120, placeholder: p.placeholder || '' });
          input.value = get() || '';
          input.addEventListener('input', () => { setv(input.value); fxChange(true); });
          sync.push(() => { input.value = get() || ''; });
          f = el('div', { class: 'param-field param-text' }, [el('label', { text: p.label }), input]);
        }
        if (f) { fields.push([p, f]); wrap.appendChild(f); }
      });
      function updateFxVis() {
        fields.forEach(([p, f]) => { if (typeof p.showIf === 'function') f.hidden = !p.showIf(L.params); });
      }
      updateFxVis();
      return wrap;
    }

    function renderEditor() {
      sync.length = 0;
      editor.innerHTML = '';
      const L = selected;
      editor.hidden = !L;
      if (!L) return;

      editor.appendChild(el('h3', { class: 'layer-editor-title', text: L.name }));

      if (L.kind === 'text') {
        const ta = el('textarea', { rows: '2', maxlength: '140', 'aria-label': 'Text' });
        ta.value = L.text;
        ta.addEventListener('input', () => { L.text = ta.value; refreshText(L); renderList(); editor.querySelector('.layer-editor-title').textContent = L.name; opts.request(); });
        editor.append(
          el('div', { class: 'param-field param-text' }, [el('label', { text: 'Text' }), ta]),
          chipsField('Lettering', Object.keys(FONTS), () => L.font, (v) => { L.font = v; refreshText(L); opts.request(); }),
          colorField('Color', () => L.color, (v) => { L.color = v; refreshText(L); opts.request(); }),
        );
      }

      // Effect
      const groups = (PF.Effects.GROUPS || []).map((g) => ({
        group: g.name,
        items: g.ids.filter((id) => effectIds.includes(id)).map((id) => ({ value: id, text: names[id] || id })),
      })).filter((g) => g.items.length);
      editor.appendChild(selectField('Effect on this layer', [{ value: '', text: 'None (as it is)' }].concat(groups), () => L.effect, (v) => setEffect(L, v)));

      const m = layerMod(L);
      if (m) {
        if (m.presets) {
          const row = el('div', { class: 'preset-row' });
          const match = (n) => Object.keys(m.presets[n]).every((k) => L.params[k] === m.presets[n][k]);
          const btns = Object.keys(m.presets).map((n) => {
            const b = el('button', { type: 'button', class: 'btn preset', text: n });
            b.addEventListener('click', () => { Object.assign(L.params, m.presets[n]); syncEditorValues(); renderEditor(); opts.request(); opts.onAnimated(); });
            row.appendChild(b);
            return b;
          });
          sync.push(() => btns.forEach((b, i) => b.setAttribute('aria-pressed', String(match(Object.keys(m.presets)[i])))));
          const shuffle = el('button', { type: 'button', class: 'btn preset', title: 'Random settings for this layer', html: ic('dice') + '<span>Shuffle</span>' });
          shuffle.addEventListener('click', () => { Object.assign(L.params, PF.rollParams(m, L.params)); renderEditor(); opts.request(); opts.onAnimated(); });
          row.appendChild(shuffle);
          editor.appendChild(el('div', { class: 'param-field' }, [row]));
        }
        editor.appendChild(rangeField('Effect strength', 0, 100, 1, () => L.mix, (v) => { L.mix = v; opts.request(); }, { reset: 100 }));
        const det = el('details', { class: 'layer-fold' }, [el('summary', { text: names[L.effect] + ' settings' })]);
        det.addEventListener('toggle', () => { if (det.open && det.children.length === 1) det.appendChild(effectControls(L, m)); syncEditorValues(); });
        editor.appendChild(det);
      }

      // Placement and look
      editor.append(...[
        rangeField('Size', 3, 300, 1, () => Math.round(L.size), (v, live) => { L.size = v; L.gesture = live; opts.request(); }, { reset: 40 }),
        rangeField('Rotate', -180, 180, 1, () => L.rot, (v) => { L.rot = v; opts.request(); }, { reset: 0 }),
        rangeField('Opacity', 0, 100, 1, () => L.opacity, (v) => { L.opacity = v; opts.request(); }, { reset: 100 }),
        selectField('Blend', Object.keys(BLENDS).map((b) => ({ value: b, text: b })), () => L.blend, (v) => { L.blend = v; opts.request(); }),
        chipsField('Shape', SHAPES, () => L.shape, (v) => { L.shape = v; opts.request(); }, (v) => (v === 'none' ? 'as is' : v)),
        toggleField('Cut-out edge', () => L.edge, (v) => { L.edge = v; renderEditor(); opts.request(); }, 'A die-cut border around the shape, like a real sticker'),
        L.edge ? colorField('Edge color', () => L.edgeColor, (v) => { L.edgeColor = v; opts.request(); }) : null,
        toggleField('Shadow', () => L.shadow, (v) => { L.shadow = v; opts.request(); }),
        toggleField('Mirror', () => L.flip, (v) => { L.flip = v; opts.request(); }),
      ].filter(Boolean));
      const actions = el('div', { class: 'layer-actions' }, [
        el('button', { type: 'button', class: 'btn btn-ghost', text: 'Center', onclick: () => { L.x = 0.5; L.y = 0.5; opts.request(); } }),
        el('button', { type: 'button', class: 'btn btn-ghost', text: 'Duplicate', onclick: () => {
          const copy = Object.assign({}, L, { id: nextId++, bufs: {}, cache: null, params: Object.assign({}, L.params), x: L.x + 0.04, y: L.y + 0.04 });
          layers.splice(layers.indexOf(L) + 1, 0, copy);
          selected = copy;
          changed(true);
        } }),
        el('button', { type: 'button', class: 'btn btn-ghost layer-remove', text: 'Remove', onclick: () => removeLayer(L) }),
      ]);
      editor.appendChild(actions);
      syncEditorValues();
    }

    renderList();

    return {
      section,
      composite,
      count: () => layers.filter((L) => L.visible).length,
      animated: () => layers.some(layerAnimated),
      pointerDown,
      // Re-sync the selection box after the canvas changes size.
      refresh: () => { boxKey = ''; placeBox(); },
      // Exposed for tests.
      _layers: layers,
      _add: (kind) => (kind === 'text' ? addText() : kind === 'copy' ? addSamePhoto() : addLayer(stickerCanvas(kind), 'sticker', kind, { size: 28, edge: true, shadow: true })),
      _setEffect: (i, id) => setEffect(layers[i], id),
    };
  }

  return { create, STICKERS, loadEffect };
})();
