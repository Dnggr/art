/**
 * sketch.js
 * Shared helpers for the hand-drawn "sketchbook" UI, used by the home page
 * and every tool page:
 *
 *   PF.sketch.installFilters()  injects the SVG roughen filter that CSS
 *                               references as url(#pf-rough)
 *   PF.sketch.toast(msg, opts)  sticky-note notification (replaces alert())
 *   PF.sketch.drawDoodle(ctx,w,h)
 *                               paints a deterministic, colorful sample
 *                               picture, so you can try any effect without
 *                               your own file, and the home page has
 *                               something to run effects on
 *   PF.sketch.syncRange(input)  keeps a range input's highlighter fill in step
 *   PF.sketch.icon(name)        small hand-drawn SVG icons
 */
window.PF = window.PF || {};

PF.sketch = (function () {
  /**
   * PROBLEM: CSS `filter: url(#id)` only resolves against an SVG <filter>
   * that lives in the same document, and we don't want to paste the same
   * SVG into 13 HTML files.
   * SOLUTION: inject it once from JS at load. baseFrequency/scale are tuned
   * so a 2px border wobbles visibly but never breaks apart.
   */
  function installFilters() {
    if (document.getElementById('pf-sketch-defs')) return;
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.id = 'pf-sketch-defs';
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.style.position = 'absolute';
    svg.innerHTML =
      '<defs>' +
        '<filter id="pf-rough" x="-5%" y="-10%" width="110%" height="120%">' +
          '<feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="3" result="n"/>' +
          '<feDisplacementMap in="SourceGraphic" in2="n" scale="2.6" xChannelSelector="R" yChannelSelector="G"/>' +
        '</filter>' +
        '<filter id="pf-rough-strong" x="-5%" y="-10%" width="110%" height="120%">' +
          '<feTurbulence type="fractalNoise" baseFrequency="0.05" numOctaves="2" seed="8" result="n"/>' +
          '<feDisplacementMap in="SourceGraphic" in2="n" scale="4" xChannelSelector="R" yChannelSelector="G"/>' +
        '</filter>' +
      '</defs>';
    (document.body || document.documentElement).appendChild(svg);
  }

  // --- Toasts ------------------------------------------------------------------------
  let stack = null;
  function toast(message, opts) {
    opts = opts || {};
    if (!stack) {
      stack = document.createElement('div');
      stack.className = 'toast-stack';
      stack.setAttribute('role', 'status');
      stack.setAttribute('aria-live', 'polite');
      document.body.appendChild(stack);
    }
    const note = document.createElement('div');
    note.className = 'toast' + (opts.warn ? ' warn' : '');
    note.style.setProperty('--tilt', (Math.random() * 3 - 2).toFixed(2) + 'deg');
    note.textContent = message;
    stack.appendChild(note);
    // Keep at most 3 notes on screen.
    while (stack.children.length > 3) stack.firstChild.remove();
    setTimeout(() => {
      note.classList.add('leaving');
      setTimeout(() => note.remove(), 260);
    }, opts.duration || 2600);
  }

  // --- Range fill ----------------------------------------------------------------------
  function syncRange(input) {
    const min = Number(input.min || 0), max = Number(input.max || 100);
    const pct = max === min ? 0 : ((Number(input.value) - min) / (max - min)) * 100;
    input.style.setProperty('--pct', pct + '%');
  }

  // --- Sample doodle ----------------------------------------------------------------------
  /**
   * A deterministic little landscape: gradient sky, sun with rays, layered
   * hills, a house, and a hand-lettered word. It has smooth gradients (for
   * halftone/dither/recolor), hard edges (for blocks/ASCII/pointerfill),
   * and bright spots (for blobtrace), so every effect has something to bite.
   * Drawn with a seeded jitter so lines look hand-drawn but come out
   * identical every time.
   */
  function drawDoodle(ctx, w, h) {
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const j = (amt) => (rnd() - 0.5) * amt;
    const s = Math.min(w, h) / 360; // design units

    // Sky
    const sky = ctx.createLinearGradient(0, 0, 0, h * 0.75);
    sky.addColorStop(0, '#3a5bd9');
    sky.addColorStop(0.55, '#9ec3f2');
    sky.addColorStop(1, '#ffe7b8');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // Sun with a soft glow and wobbly rays
    const sx = w * 0.72, sy = h * 0.3, sr = 46 * s;
    const glow = ctx.createRadialGradient(sx, sy, sr * 0.4, sx, sy, sr * 3);
    glow.addColorStop(0, 'rgba(255, 236, 120, 0.85)');
    glow.addColorStop(1, 'rgba(255, 236, 120, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ffd23a';
    ctx.beginPath();
    for (let a = 0; a <= Math.PI * 2 + 0.01; a += Math.PI / 18) {
      const r = sr + j(4 * s);
      ctx.lineTo(sx + Math.cos(a) * r, sy + Math.sin(a) * r);
    }
    ctx.fill();
    ctx.strokeStyle = '#2e2d33';
    ctx.lineWidth = 3 * s;
    ctx.lineCap = 'round';
    ctx.stroke();
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.2;
      ctx.beginPath();
      ctx.moveTo(sx + Math.cos(a) * (sr + 12 * s), sy + Math.sin(a) * (sr + 12 * s));
      ctx.lineTo(sx + Math.cos(a + j(0.1)) * (sr + 30 * s), sy + Math.sin(a + j(0.1)) * (sr + 30 * s));
      ctx.stroke();
    }

    // Hills, back to front
    const hills = [
      { y: 0.58, amp: 34, color: '#5f9a6b' },
      { y: 0.68, amp: 26, color: '#3f7a55' },
      { y: 0.8, amp: 18, color: '#2f5d45' },
    ];
    hills.forEach((hl, k) => {
      ctx.fillStyle = hl.color;
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let x = 0; x <= w + 10; x += 10) {
        const y = h * hl.y + Math.sin(x / (70 * s) + k * 1.7) * hl.amp * s + j(2 * s);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = 2.5 * s;
      ctx.stroke();
    });

    // House
    const hx = w * 0.18, hy = h * 0.6, hw = 84 * s, hh = 64 * s;
    ctx.fillStyle = '#fcfcf7';
    ctx.fillRect(hx, hy, hw, hh);
    ctx.strokeRect(hx + j(2), hy + j(2), hw, hh);
    ctx.fillStyle = '#e5483b';
    ctx.beginPath();
    ctx.moveTo(hx - 10 * s, hy + j(2));
    ctx.lineTo(hx + hw / 2 + j(3), hy - 44 * s);
    ctx.lineTo(hx + hw + 10 * s, hy + j(2));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#2f55d4';
    ctx.fillRect(hx + hw * 0.58, hy + hh * 0.38, hw * 0.26, hh * 0.62);
    ctx.strokeRect(hx + hw * 0.58, hy + hh * 0.38, hw * 0.26, hh * 0.62);
    ctx.fillStyle = '#ffe34a';
    ctx.fillRect(hx + hw * 0.14, hy + hh * 0.22, hw * 0.28, hh * 0.3);
    ctx.strokeRect(hx + hw * 0.14, hy + hh * 0.22, hw * 0.28, hh * 0.3);

    // Clouds
    ctx.fillStyle = '#ffffff';
    [[0.2, 0.18, 1], [0.44, 0.1, 0.7]].forEach(([cx, cy, k]) => {
      ctx.beginPath();
      [[0, 0, 22], [24, -8, 26], [50, 0, 20], [24, 8, 20]].forEach(([dx, dy, r]) => {
        ctx.moveTo(w * cx + dx * s * k + r * s * k, h * cy + dy * s * k);
        ctx.arc(w * cx + dx * s * k, h * cy + dy * s * k, r * s * k, 0, Math.PI * 2);
      });
      ctx.fill();
    });

    // Hand-lettered caption
    ctx.fillStyle = '#fcfcf7';
    ctx.font = `700 ${Math.round(30 * s)}px Kalam, 'Comic Neue', cursive`;
    ctx.textBaseline = 'alphabetic';
    ctx.save();
    ctx.translate(w * 0.56, h * 0.93);
    ctx.rotate(-0.05);
    ctx.fillText('hello!', 0, 0);
    ctx.restore();
  }

  // --- Icons ---------------------------------------------------------------------------------
  // Single-stroke paths with slight irregularity, so they sit with the
  // handwriting rather than looking like a stock icon set.
  const ICONS = {
    undo: '<path d="M8.5 6.5 4 10.8l4.6 4.1"/><path d="M4.4 10.9c5-.4 9.3-.6 12 1.3 2.6 1.9 3.3 4.8 2.6 7.3"/>',
    redo: '<path d="M15.5 6.5 20 10.8l-4.6 4.1"/><path d="M19.6 10.9c-5-.4-9.3-.6-12 1.3-2.6 1.9-3.3 4.8-2.6 7.3"/>',
    dice: '<path d="M5 4.6c4.6-.5 9.4-.4 14.3.2.5 4.8.5 9.7-.2 14.6-4.8.4-9.6.5-14.4 0-.4-5-.4-9.9.3-14.8Z"/><circle cx="8.6" cy="8.4" r=".9"/><circle cx="15.3" cy="15.6" r=".9"/><circle cx="12" cy="12" r=".9"/><circle cx="15.4" cy="8.3" r=".9"/><circle cx="8.5" cy="15.5" r=".9"/>',
    split: '<path d="M4.4 5c5.1-.4 10.2-.4 15.2.1.3 4.7.3 9.4-.1 14.1-5 .4-10.1.4-15.1-.1-.3-4.7-.3-9.4 0-14.1Z"/><path d="M12.1 2.8c-.3 6.2-.2 12.4.1 18.6"/><path d="M5 18.8 11.8 6"/>',
    zoomIn: '<circle cx="10.5" cy="10.5" r="6.2"/><path d="m15.2 15.4 5 5"/><path d="M10.5 7.6v5.9M7.6 10.6h5.9"/>',
    zoomOut: '<circle cx="10.5" cy="10.5" r="6.2"/><path d="m15.2 15.4 5 5"/><path d="M7.6 10.6h5.9"/>',
    fit: '<path d="M4 9V4.4h4.7M20 9V4.4h-4.7M4 15v4.6h4.7M20 15v4.6h-4.7"/>',
    upload: '<path d="M12.1 15.6c-.2-3.8-.1-7.5.1-11.2"/><path d="M8.1 8.3c1.4-1.4 2.7-2.8 4-4 1.3 1.3 2.6 2.6 3.9 4.1"/><path d="M4.4 14.6c-.2 1.7-.1 3.4.2 5 5 .4 10 .4 14.9-.1.3-1.6.4-3.3.2-4.9"/>',
    download: '<path d="M12.1 4.2c-.2 3.7-.1 7.4.1 11.2"/><path d="M8.1 11.5c1.4 1.4 2.7 2.8 4 4 1.3-1.3 2.6-2.6 3.9-4.1"/><path d="M4.4 14.6c-.2 1.7-.1 3.4.2 5 5 .4 10 .4 14.9-.1.3-1.6.4-3.3.2-4.9"/>',
    play: '<path d="M7.2 4.8c4.4 2.2 8.3 4.6 11.8 7.3-3.6 2.6-7.5 5-11.8 7.1-.4-4.8-.4-9.6 0-14.4Z"/>',
    pause: '<path d="M8 5.2c-.2 4.6-.2 9.1.1 13.6M15.9 5.1c.2 4.6.2 9.2-.1 13.8"/>',
    link: '<path d="M10.2 13.8c1.6 1.7 3.9 1.6 5.4 0l3-3c1.4-1.5 1.4-3.7-.1-5.1-1.4-1.4-3.6-1.5-5 0l-1.3 1.2"/><path d="M13.8 10.2c-1.6-1.7-3.9-1.6-5.4 0l-3 3c-1.4 1.5-1.4 3.7.1 5.1 1.4 1.4 3.6 1.5 5 0l1.3-1.2"/>',
    reset: '<path d="M5.2 12.2c-.3-4 3-7.4 7-7.3 3.9.1 6.8 3.2 6.9 7 .1 4-3.1 7.2-7 7.2-2.3 0-4.2-1-5.5-2.7"/><path d="M3.3 9.1c.6 1.1 1.2 2.2 1.9 3.2 1.1-.6 2.1-1.3 3.2-1.8"/>',
    camera: '<path d="M4.2 8.1c5.2-.4 10.4-.4 15.6 0 .3 3.8.3 7.6-.1 11.3-5.1.4-10.2.4-15.3 0-.4-3.8-.4-7.5-.2-11.3Z"/><path d="M8.6 7.9c.5-1.2 1-2.2 1.7-3.2h3.6c.6 1 1.1 2 1.6 3.2"/><circle cx="12" cy="13.6" r="3.2"/>',
    keyboard: '<path d="M3.6 7c5.6-.4 11.2-.4 16.8 0 .3 3.4.3 6.7-.1 10.1-5.5.4-11.1.4-16.6 0-.4-3.4-.4-6.8-.1-10.1Z"/><path d="M7 10.3h.1M10.3 10.3h.1M13.6 10.3h.1M17 10.3h.1M8.2 14h7.7"/>',
    swap: '<path d="M5 8.2c4.4-.2 9-.2 13.6 0M15.4 5l3.4 3.2-3.4 3.2"/><path d="M19 15.8c-4.4.2-9 .2-13.6 0M8.6 12.6l-3.4 3.2 3.4 3.2"/>',
    chevron: '<path d="M7 9.8c1.7 1.5 3.4 3.1 5.1 4.7 1.7-1.6 3.4-3.2 4.9-4.9"/>',
    copy: '<path d="M8.4 8.2c3.8-.3 7.6-.3 11.4.1.3 3.8.3 7.6-.1 11.4-3.8.3-7.6.3-11.4-.1-.3-3.8-.3-7.6.1-11.4Z"/><path d="M15.6 5.8c0-.6 0-1.1-.1-1.6-3.7-.3-7.4-.3-11.1 0-.3 3.7-.3 7.4.1 11.1h1.6"/>',
    arrowLeft: '<path d="M19.5 12.3c-4.9-.3-9.8-.3-14.7 0"/><path d="M9.6 7.4c-1.7 1.6-3.3 3.3-4.9 4.9 1.6 1.6 3.3 3.2 5 4.8"/>',
  };
  function icon(name) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';
  }

  // Install the filter as soon as the body exists.
  if (document.body) installFilters();
  else document.addEventListener('DOMContentLoaded', installFilters);

  return { installFilters, toast, syncRange, drawDoodle, icon };
})();
