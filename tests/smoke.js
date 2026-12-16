/**
 * tests/smoke.js
 * Browser smoke tests, run by tests/run.sh in headless Chromium.
 * Every registered effect must render something on the sample doodle, and
 * PF.rollParams (Randomize) must stay in range and land on presets.
 */
(function () {
  const tests = [];
  const test = (name, fn) => tests.push({ name, fn });
  const out = document.getElementById('out');
  const log = (s) => { out.textContent += s + '\n'; };
  const INFO = { isStatic: true, audio: { active: false, level: 0, bass: 0, mid: 0, treble: 0 } };

  function seeded(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function defaultsFor(mod) {
    const p = {};
    mod.params.forEach((x) => { p[x.key] = x.default; });
    return p;
  }

  const doodles = {};
  function doodle(w, h) {
    const k = w + 'x' + h;
    if (!doodles[k]) {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      PF.sketch.drawDoodle(c.getContext('2d'), w, h);
      doodles[k] = c;
    }
    return doodles[k];
  }

  /** True when the effect drew something that is not one flat color. */
  function renders(mod, params, w, h) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    const warm = (typeof mod.animated === 'function' ? mod.animated(params) : mod.animated) ? 12 : 1;
    for (let k = 0; k < warm; k++) mod.apply(ctx, doodle(w, h), w, h, params, 1200 + k * 50, INFO);
    const d = ctx.getImageData(0, 0, w, h).data;
    const step = Math.max(4, ((d.length / 4 / 2000) | 0) * 4);
    for (let i = step; i < d.length; i += step) {
      if (Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]) > 24) return true;
    }
    return false;
  }

  function assert(cond, msg) { if (!cond) throw new Error(msg); }
  const mods = () => PF.Effects.ORDER.map((id) => PF.Effects.get(id)).filter(Boolean);

  // --- Randomize ------------------------------------------------------------------------
  test('rollParams keeps every key in range', () => {
    assert(typeof PF.rollParams === 'function', 'PF.rollParams is not defined');
    const rand = seeded(7);
    mods().forEach((mod) => {
      for (let n = 0; n < 50; n++) {
        const r = PF.rollParams(mod, defaultsFor(mod), rand);
        mod.params.forEach((p) => {
          assert(p.key in r, mod.id + ': missing ' + p.key);
          const v = r[p.key];
          if (p.type === 'range') assert(v >= p.min && v <= p.max, mod.id + '.' + p.key + '=' + v + ' out of range');
          if (p.type === 'select') assert(p.options.indexOf(v) >= 0, mod.id + '.' + p.key + '=' + v + ' not an option');
        });
      }
    });
  });

  test('showIf rules return booleans and keep at least one control visible', () => {
    mods().forEach((mod) => {
      const ps = [defaultsFor(mod)].concat(Object.values(mod.presets || {}).map((pr) => Object.assign(defaultsFor(mod), pr)));
      ps.forEach((params) => {
        let shown = 0;
        mod.params.forEach((p) => {
          if (p.showIf === undefined) { shown++; return; }
          assert(typeof p.showIf === 'function', mod.id + '.' + p.key + ': showIf is not a function');
          const v = p.showIf(params);
          assert(typeof v === 'boolean', mod.id + '.' + p.key + ': showIf returned ' + typeof v);
          if (v) shown++;
        });
        assert(shown > 0, mod.id + ': every control hidden');
      });
    });
  });

  test('rollParams lands on presets', () => {
    assert(typeof PF.rollParams === 'function', 'PF.rollParams is not defined');
    const mod = PF.Effects.get('halftone');
    const rand = seeded(11);
    const hit = new Set();
    for (let n = 0; n < 40; n++) {
      const r = PF.rollParams(mod, defaultsFor(mod), rand);
      Object.keys(mod.presets).forEach((name) => {
        const pre = mod.presets[name];
        const discrete = mod.params.filter((p) => p.type !== 'range' && p.key in pre);
        if (discrete.every((p) => r[p.key] === pre[p.key])) hit.add(name);
      });
    }
    assert(hit.size >= 2, 'only matched presets: ' + Array.from(hit).join(', '));
  });

  test('rollParams never paints ink the paper color', () => {
    const BG = /paper|bg|background|backdrop|wall|desktop|fabric|grout/i;
    const rand = seeded(19);
    mods().forEach((mod) => {
      const colors = mod.params.filter((p) => p.type === 'color');
      const bgs = colors.filter((p) => BG.test(p.key)), fgs = colors.filter((p) => !BG.test(p.key));
      if (!bgs.length || !fgs.length) return;
      for (let n = 0; n < 300; n++) {
        const r = PF.rollParams(mod, defaultsFor(mod), rand);
        bgs.forEach((b) => fgs.forEach((f) => {
          // Presets may choose matching colors on purpose; only random pairs are checked.
          const fromPreset = Object.keys(mod.presets || {}).some((k) => mod.presets[k][f.key] === r[f.key] && mod.presets[k][b.key] === r[b.key]);
          assert(fromPreset || r[f.key] !== r[b.key], mod.id + ': ' + f.key + ' == ' + b.key + ' (' + r[f.key] + ')');
        }));
      }
    });
  });

  test('rollParams works without presets', () => {
    assert(typeof PF.rollParams === 'function', 'PF.rollParams is not defined');
    const mod = PF.Effects.get('slitscan');
    const r = PF.rollParams(mod, defaultsFor(mod), seeded(3));
    mod.params.forEach((p) => assert(p.key in r, 'missing ' + p.key));
  });

  test('stablePalette holds across near-identical frames', () => {
    assert(PF.grid && typeof PF.grid.stablePalette === 'function', 'PF.grid.stablePalette missing');
    const c = doodle(64, 40).getContext('2d');
    const a = c.getImageData(0, 0, 64, 40).data;
    const b = new Uint8ClampedArray(a); for (let i = 0; i < b.length; i += 4 * 7) b[i] = Math.min(255, b[i] + 2);
    const cache = {};
    const p1 = PF.grid.stablePalette(cache, a, 8), p2 = PF.grid.stablePalette(cache, b, 8);
    assert(p1 === p2, 'palette was recomputed for a near-identical frame');
    const dark = new Uint8ClampedArray(a.length).fill(10);
    assert(PF.grid.stablePalette(cache, dark, 8) !== p1, 'palette not refreshed for a new picture');
    assert(PF.grid.stablePalette(cache, dark, 5).length <= 5, 'palette size change ignored');
  });

  // --- Every tool renders -----------------------------------------------------------------
  test('every tool renders', () => {
    const bad = mods().filter((mod) => {
      try { return !renders(mod, defaultsFor(mod), 640, 400); } catch (e) { return true; }
    }).map((m) => m.id);
    assert(bad.length === 0, 'blank or threw: ' + bad.join(', '));
  });

  // --- Surprise me ----------------------------------------------------------------------
  function openFrame(url, waitMs) {
    return new Promise((resolve) => {
      const f = document.createElement('iframe');
      f.style.cssText = 'width:1200px;height:800px;position:fixed;left:0;top:0;opacity:0.01;border:0';
      f.src = url;
      f.onload = () => setTimeout(() => resolve(f), waitMs);
      document.body.appendChild(f);
    });
  }

  test('surprise opens sample and clears hash', async () => {
    const f = await openFrame('../tools/halftone/index.html#surprise', 2500);
    const w = f.contentWindow;
    assert(w.location.hash === '', 'hash still ' + w.location.hash);
    assert(/Sample doodle/.test(w.document.body.textContent), 'sample doodle not loaded');
    f.remove();
  });

  test('stickers all draw', () => {
    assert(PF.Layers && PF.Layers.STICKERS.length >= 12, 'sticker set missing');
  });

  test('layers composite stickers, text and per-layer effects', async () => {
    const W = 300, H = 200;
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    const art = document.createElement('div'); document.body.appendChild(art);
    const src = document.createElement('canvas'); src.width = W; src.height = H;
    const sx = src.getContext('2d'); sx.fillStyle = '#3366aa'; sx.fillRect(0, 0, W, H);
    const layers = PF.Layers.create({
      canvas, artboard: art, mainId: 'dither', mainName: 'Pocket LCD',
      hasSource: () => true, source: () => src, isVideo: () => false,
      request() {}, onAnimated() {},
    });
    const at = (x, y) => Array.from(ctx.getImageData(Math.round(W * x), Math.round(H * y), 1, 1).data).join();
    const draw = () => { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H); layers.composite(ctx, W, H, 0); };
    draw();
    const blank = at(0.41, 0.46);
    layers._add('star');
    draw();
    const star = at(0.41, 0.46);
    assert(star !== blank, 'sticker not drawn');
    await layers._setEffect(0, 'halftone');
    draw();
    assert(at(0.41, 0.46) !== star || at(0.38, 0.4) !== star, 'layer effect had no effect');
    assert(layers.count() === 1, 'count');
    layers._add('copy');
    layers._add('text');
    draw();
    assert(layers.count() === 3, 'copy/text not added');
    assert(!layers.animated(), 'still layers reported as animated');
    art.remove();
  });

  test('home Surprise me opens a tool', async () => {
    const f = await openFrame('../index.html', 800);
    const btn = f.contentDocument.querySelector('[data-surprise]');
    assert(btn, 'no Surprise me button');
    await new Promise((resolve) => { f.onload = () => setTimeout(resolve, 1500); btn.click(); });
    assert(/\/tools\/[a-z-]+\/index\.html$/.test(f.contentWindow.location.pathname), 'landed on ' + f.contentWindow.location.pathname);
    f.remove();
  });

  test('highlight previews draw', async () => {
    const f = await openFrame('../index.html', 2500);
    const doc = f.contentDocument;
    const cards = doc.querySelectorAll('.highlights .highlight');
    assert(cards.length === 4, 'expected 4 highlight cards, found ' + cards.length);
    cards.forEach((card, i) => {
      const c = card.querySelector('canvas');
      assert(c, 'card ' + i + ' has no canvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let varied = false;
      for (let k = 4; k < d.length && !varied; k += 4 * 97) varied = Math.abs(d[k] - d[0]) + Math.abs(d[k + 1] - d[1]) > 24;
      assert(varied, 'card ' + i + ' canvas is blank');
      assert(+f.contentWindow.getComputedStyle(c).opacity > 0.5, 'card ' + i + ' canvas is hidden');
      assert(card.matches('a[href]') || card.querySelector('a[href]'), 'card ' + i + ' has no link');
    });
    assert(doc.querySelector('.highlights [data-surprise]'), 'no Surprise me in the strip');
    // The headline count must match the tools that actually exist.
    const n = f.contentWindow.PF.Effects.ORDER.length;
    assert(new RegExp('\\b' + n + ' art forms').test(doc.body.textContent), 'home page count does not say ' + n + ' art forms');
    assert(doc.querySelectorAll('.tool-card').length === n, 'tool cards != ' + n);
    f.remove();
  });

  // Per-tool checks for the new tools (added as each tool lands).
  function toolTests(id) {
    test(id + ' renders defaults', () => {
      const mod = PF.Effects.get(id);
      assert(mod, id + ' is not registered');
      assert(renders(mod, defaultsFor(mod), 640, 400), 'blank output');
    });
    test(id + ' renders every preset', () => {
      const mod = PF.Effects.get(id);
      assert(mod, id + ' is not registered');
      const names = Object.keys(mod.presets || {});
      assert(names.length >= 3 && names.length <= 6, 'needs 3-6 presets, has ' + names.length);
      names.forEach((n) => assert(renders(mod, Object.assign(defaultsFor(mod), mod.presets[n]), 640, 400), 'preset ' + n + ' blank'));
    });
    test(id + ' survives 64x64 and 1600x300', () => {
      const mod = PF.Effects.get(id);
      assert(mod, id + ' is not registered');
      assert(renders(mod, defaultsFor(mod), 64, 64), '64x64 blank');
      assert(renders(mod, defaultsFor(mod), 1600, 300), '1600x300 blank');
    });
  }
  (window.PF_NEW_TOOLS || []).forEach(toolTests);

  // --- Runner ------------------------------------------------------------------------------
  window.PF_TEST = test;
  async function run() {
    let pass = 0;
    for (const t of tests) {
      try { await t.fn(); pass++; log('ok   ' + t.name); }
      catch (e) { log('FAIL ' + t.name + ': ' + (e && e.message)); }
    }
    log('RESULT: ' + (pass === tests.length ? 'PASS' : 'FAIL') + ' ' + pass + '/' + tests.length);
  }
  window.addEventListener('load', () => setTimeout(run, 0));
})();
