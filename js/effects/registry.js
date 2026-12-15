/**
 * registry.js
 * A tiny registry that every effect module (js/effects/*.js) adds itself
 * to. This has to load BEFORE any individual effect file, and the engine
 * (studio-engine.js) can load any time after -- it only reads from the
 * registry once PF.Studio.mount() actually runs, which happens from an
 * inline <script> at the very bottom of each tool page, after everything
 * else has loaded.
 *
 * This is what makes adding a 12th effect cheap: write one file that calls
 * PF.Effects.register({...}), add one ~10-line HTML page that loads it,
 * done -- no changes needed to the engine itself.
 */
window.PF = window.PF || {};

PF.Effects = {
  _list: {},

  // Fixed display order for "MOD.XX" numbering -- shared by index.html's
  // gallery cards and each tool page's transport-bar title, so the same
  // effect always shows the same number everywhere.
  ORDER: [
    'halftone', 'ascii', 'dither', 'recolor', 'blocks',
    'pointerfill', 'blur-studio', 'glitch', 'glass', 'droste', 'blobtrace',
  ],

  // Display names for every tool, available even on pages that only load
  // ONE effect module (each tool page). The editor's tool switcher reads
  // this so it can list every tool without loading all 11 modules.
  NAMES: {
    halftone: 'Halftone', ascii: 'ASCII', dither: 'Dither', recolor: 'ReColor',
    blocks: 'Blocks', pointerfill: 'PointerFill', 'blur-studio': 'Blur Studio',
    glitch: 'Glitch', glass: 'Glass', droste: 'Droste', blobtrace: 'BlobTrace',
  },

  /**
   * @param {{
   *   id: string,
   *   name: string,
   *   tagline: string,
   *   accepts: ('image'|'video')[],
   *   params: Array<{key:string, label:string, type:'range'|'select'|'toggle'|'color', min?:number, max?:number, step?:number, default:*, options?:string[]}>,
   *   presets?: Record<string, Record<string, *>>,
   *   apply: (ctx: CanvasRenderingContext2D, source: HTMLCanvasElement|HTMLVideoElement, w: number, h: number, params: object, timeMs: number) => void,
   * }} mod
   */
  register(mod) {
    this._list[mod.id] = mod;
  },

  get(id) {
    return this._list[id];
  },
};
