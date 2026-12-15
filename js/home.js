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
  const DEMO_EFFECTS = ['halftone', 'dither', 'ascii', 'glitch', 'recolor', 'blocks'];
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function defaultsFor(mod) {
    const p = {};
    mod.params.forEach((x) => { p[x.key] = x.default; });
    return p;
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
        const frame = (t) => {
          current.mod.apply(ctx, base, hero.width, hero.height, current.params, t);
          // Only Glitch changes frame to frame; everything else is a still.
          if (id === 'glitch' && !reduceMotion) raf = requestAnimationFrame(frame);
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

    // --- Card thumbnails --------------------------------------------------------------------
    const cards = Array.from(document.querySelectorAll('.tool-card[data-effect]'));
    const render = (card) => {
      const mod = PF.Effects.get(card.dataset.effect);
      const canvas = card.querySelector('canvas');
      if (!mod || !canvas) return;
      const params = Object.assign(defaultsFor(mod), card.dataset.preset && mod.presets ? mod.presets[card.dataset.preset] : {});
      try {
        mod.apply(canvas.getContext('2d', { willReadFrequently: true }), doodle(canvas.width, canvas.height), canvas.width, canvas.height, params, 1200);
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
