/**
 * home.js
 * Two things on the landing page, both running the REAL registered effect
 * modules (the same apply() functions the tool pages call), never a
 * look-alike copy that could drift out of sync:
 *
 *   1. The hero demo: a hand-drawn doodle with a row of effect chips.
 *      Picking a chip re-renders the doodle through that effect. Glitch is
 *      time-based, so it animates; the rest render once per pick.
 *   2. Every tool card's thumbnail: rendered once, lazily, as each card
 *      scrolls into view.
 */
(function () {
  const DEMO_EFFECTS = ['halftone', 'linocut', 'embroidery', 'sketch', 'recolor', 'blocks', 'cells', 'mosaic', 'glitch', 'gridsplit', 'patent', 'kaleidoscope'];
  const INFO = { isStatic: true, audio: { active: false, level: 0, bass: 0, mid: 0, treble: 0 } };
  const isAnimated = (mod, p) => (typeof mod.animated === 'function' ? !!mod.animated(p) : !!mod.animated);
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function defaultsFor(mod) {
    const p = {};
    mod.params.forEach((x) => { p[x.key] = x.default; });
    // Optional example settings for previews (e.g. pins placed on the doodle).
    return Object.assign(p, mod.demo || {});
  }

  // A doodle cache per size, so the hero and the cards share base pictures.
  const doodles = {};
  function doodle(w, h) {
    const key = w + 'x' + h;
    if (!doodles[key]) {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      PF.sketch.drawDoodle(c.getContext('2d'), w, h);
      doodles[key] = c;
    }
    return doodles[key];
  }

  // "Surprise me": a random tool, opened with a fresh roll on the sample.
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-surprise]');
    if (!b) return;
    const ids = PF.Effects.ORDER;
    location.href = 'tools/' + ids[Math.floor(Math.random() * ids.length)] + '/index.html#surprise';
  });

  function start() {
    // --- Hero demo -------------------------------------------------------------------
    const hero = document.getElementById('hero-canvas');
    const chips = document.getElementById('demo-chips');
    if (hero && chips) {
      const ctx = hero.getContext('2d', { willReadFrequently: true });
      const base = doodle(hero.width, hero.height);
      let current = null;
      let raf = 0;

      const select = (id) => {
        const mod = PF.Effects.get(id);
        if (!mod) return;
        current = { mod, params: defaultsFor(mod) };
        Array.from(chips.children).forEach((b) => {
          const on = b.dataset.effect === id;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-checked', on ? 'true' : 'false');
        });
        cancelAnimationFrame(raf);
        // Glitch's grain and animated effects (PulseSync) change frame to
        // frame, so they keep running; everything else is drawn once.
        const live = (id === 'glitch' || isAnimated(mod, current.params)) && !reduceMotion;
        const frame = (t) => {
          current.mod.apply(ctx, base, hero.width, hero.height, current.params, t, INFO);
          if (live) raf = requestAnimationFrame(frame);
        };
        frame(performance.now());
      };

      DEMO_EFFECTS.forEach((id) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn chip';
        b.dataset.effect = id;
        b.setAttribute('role', 'radio');
        b.textContent = PF.Effects.NAMES[id];
        b.addEventListener('click', () => select(id));
        chips.appendChild(b);
      });
      select(DEMO_EFFECTS[0]);
    }

    // --- Best of PixelForge -----------------------------------------------------------------
    // Four live previews. Beat and camera animate; the other two cycle
    // through looks every couple of seconds. Only visible cards run, and
    // reduced motion gets one still frame each.
    const SHOWS = {
      beat: { ids: ['pulsesync'], live: true },
      camera: { ids: ['lens'], live: true },
      share: { ids: ['cells'], presets: true },
      forms: { ids: ['linocut', 'embroidery', 'patent', 'mosaic'] },
    };
    const shows = Array.from(document.querySelectorAll('.highlight[data-show]')).map((card) => {
      const cfg = SHOWS[card.dataset.show];
      const canvas = card.querySelector('canvas');
      const looks = [];
      cfg.ids.forEach((id) => {
        const mod = PF.Effects.get(id);
        if (!mod) return;
        if (cfg.presets && mod.presets) Object.keys(mod.presets).forEach((n) => looks.push({ mod, name: n, params: Object.assign(defaultsFor(mod), mod.presets[n]) }));
        else looks.push({ mod, name: PF.Effects.NAMES[id], params: defaultsFor(mod) });
      });
      return { card, cfg, canvas, ctx: canvas.getContext('2d', { willReadFrequently: true }), looks, at: 0, shownAt: -1, visible: false, tag: card.querySelector('.highlight-tag') };
    }).filter((sh) => sh.looks.length);

    // A steady 120 BPM kick for PulseSync, so it pulses without a soundtrack.
    // Live previews act like video frames, so noise and clocks move.
    const LIVE_INFO = { isStatic: false, audio: INFO.audio };
    const beatInfo = (t) => {
      const ph = (t % 500) / 500;
      const kick = Math.exp(-ph * 9);
      return { isStatic: true, audio: { active: true, level: 0.3 + kick * 0.5, bass: 0.2 + kick * 0.8, mid: 0.3, treble: 0.2 } };
    };
    const drawShow = (sh, t) => {
      const look = sh.looks[sh.at % sh.looks.length];
      const src = doodle(sh.canvas.width, sh.canvas.height);
      try {
        look.mod.apply(sh.ctx, src, sh.canvas.width, sh.canvas.height, look.params, t, sh.cfg.ids[0] === 'pulsesync' ? beatInfo(t) : sh.cfg.live ? LIVE_INFO : INFO);
      } catch (err) { console.error('[PixelForge] highlight "' + look.mod.id + '" failed:', err); }
      if (sh.tag) sh.tag.textContent = look.name;
    };
    shows.forEach((sh) => drawShow(sh, 1200));

    if (!reduceMotion && shows.length) {
      let last = 0;
      const tick = (t) => {
        requestAnimationFrame(tick);
        if (t - last < 66) return; // ~15 fps is plenty for a preview
        last = t;
        shows.forEach((sh) => {
          if (!sh.visible) return;
          if (sh.cfg.live) { drawShow(sh, t); return; }
          const step = Math.floor(t / 2400);
          if (step !== sh.shownAt) { sh.shownAt = step; sh.at = step; drawShow(sh, t); }
        });
      };
      if ('IntersectionObserver' in window) {
        const io = new IntersectionObserver((entries) => entries.forEach((e) => {
          const sh = shows.find((x) => x.card === e.target);
          if (sh) sh.visible = e.isIntersecting;
        }));
        shows.forEach((sh) => io.observe(sh.card));
      } else shows.forEach((sh) => { sh.visible = true; });
      requestAnimationFrame(tick);
    }

    // --- Card thumbnails --------------------------------------------------------------------
    const cards = Array.from(document.querySelectorAll('.tool-card[data-effect]'));
    const render = (card) => {
      const mod = PF.Effects.get(card.dataset.effect);
      const canvas = card.querySelector('canvas');
      if (!mod || !canvas) return;
      const params = Object.assign(defaultsFor(mod), card.dataset.preset && mod.presets ? mod.presets[card.dataset.preset] : {});
      try {
        const c2 = canvas.getContext('2d', { willReadFrequently: true });
        const src = doodle(canvas.width, canvas.height);
        // Time-based effects (Slit-Scan's frame history) need a few frames
        // of "past" before one still frame looks like anything.
        const warmup = isAnimated(mod, params) ? 40 : 1;
        for (let k = 0; k < warmup; k++) mod.apply(c2, src, canvas.width, canvas.height, params, 1200 + k * 50, INFO);
        card.classList.add('is-drawn');
      } catch (err) {
        console.error('[PixelForge] thumbnail for "' + mod.id + '" failed:', err);
      }
    };

    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => {
        entries.forEach((e) => {
          if (!e.isIntersecting) return;
          io.unobserve(e.target);
          // Spread the work over frames so scrolling never stutters.
          requestAnimationFrame(() => render(e.target));
        });
      }, { rootMargin: '200px' });
      cards.forEach((c) => io.observe(c));
    } else {
      cards.forEach(render);
    }
  }

  // Wait for the handwriting font, so the doodle's caption is drawn in it.
  const fontReady = document.fonts && document.fonts.load
    ? document.fonts.load('700 30px Kalam').catch(() => {})
    : Promise.resolve();
  Promise.race([fontReady, new Promise((r) => setTimeout(r, 1200))]).then(start);
})();
