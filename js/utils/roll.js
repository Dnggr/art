/**
 * utils/roll.js
 * Randomize, as a pure function: PF.rollParams(mod, current, rand).
 *
 * PROBLEM: rolling every slider independently gives muddy in-between
 * settings and never leaves the current style family.
 * SOLUTION: most rolls first land on one of the tool's presets (a finished
 * look), then nudge the sliders a little around it, so every roll looks
 * deliberate and can jump to a whole different style.
 */
window.PF = window.PF || {};

// Ink + paper pairs that always have enough contrast, so a roll never
// produces "yellow dots on yellow paper".
PF.COLOR_PAIRS = [
  ['#2e2d33', '#fcfcf7'], ['#1d2b6b', '#ffe34a'], ['#e5483b', '#fff5e6'],
  ['#0e3b2e', '#c8f2d4'], ['#fcfcf7', '#2f55d4'], ['#ffe34a', '#1b1a20'],
  ['#3b1460', '#ff9fd0'], ['#122c3d', '#8fe3ff'], ['#4a2511', '#f6c48a'],
  ['#f2f2f2', '#e5483b'],
];

PF.BG_ROLE = /paper|bg|background|backdrop|wall|desktop|fabric|grout/i;

PF.rollParams = function (mod, current, rand) {
  rand = rand || Math.random;
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const names = mod.presets ? Object.keys(mod.presets) : [];
  const preset = names.length && rand() < 0.75 ? mod.presets[pick(names)] : null;

  const out = {};
  mod.params.forEach((p) => { out[p.key] = p.key in (current || {}) ? current[p.key] : p.default; });
  if (preset) Object.assign(out, preset);

  mod.params.forEach((p) => {
    const fromPreset = !!preset && p.key in preset;
    if (p.type === 'range') {
      const step = p.step || 1;
      const v = out[p.key] + (rand() * 2 - 1) * 0.15 * (p.max - p.min);
      out[p.key] = Math.min(p.max, Math.max(p.min, Math.round(v / step) * step));
      // Strip float noise from steps like 0.1.
      out[p.key] = +out[p.key].toFixed(6);
    } else if (p.type === 'select' && !fromPreset) {
      if (rand() < 0.35) out[p.key] = pick(p.options);
    } else if (p.type === 'toggle' && !fromPreset) {
      if (rand() < 0.2) out[p.key] = !out[p.key];
    }
  });

  if (!preset) {
    const pair = pick(PF.COLOR_PAIRS);
    // By role, not position: grounds (paper, background, wall...) get the
    // second color, everything drawn on them the first, so ink never
    // lands on paper of the same color.
    mod.params.filter((p) => p.type === 'color').forEach((p) => { out[p.key] = PF.BG_ROLE.test(p.key) ? pair[1] : pair[0]; });
  }
  return out;
};
