/**
 * tests/load-effects.js
 * Load right after js/effects/registry.js: writes one <script> per tool in
 * PF.Effects.GROUPS, so test pages always cover every registered tool and
 * never need editing when a tool is added or retired. (document.write of
 * synchronous scripts runs them in order, before the rest of the page.)
 */
(function () {
  const base = document.currentScript.src.replace(/tests\/load-effects\.js.*$/, 'js/effects/');
  PF.Effects.ORDER.forEach((id) => document.write('<script src="' + base + id + '.js"><\/script>'));
})();
