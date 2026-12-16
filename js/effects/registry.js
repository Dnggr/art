/**
 * registry.js
 * A tiny registry that every effect module (js/effects/*.js) adds itself
 * to. This has to load BEFORE any individual effect file, and the engine
 * (studio-engine.js) can load any time after -- it only reads from the
 * registry once PF.Studio.mount() actually runs, which happens from an
 * inline <script> at the very bottom of each tool page, after everything
 * else has loaded.
 *
 * This is what makes adding an effect cheap: write one file that calls
 * PF.Effects.register({...}), add one small HTML page that loads it, list
 * it in GROUPS + NAMES below -- no changes needed to the engine itself.
 */
window.PF = window.PF || {};

PF.Effects = {
  _list: {},

  // Tool groups, in display order. Shared by the home page sections and
  // the editor's tool switcher, so a tool always sits in the same place.
  GROUPS: [
    { name: 'Print and paper', ids: ['halftone', 'sketch', 'brushwork', 'contour', 'dither', 'ascii', 'spreadsheet', 'frontpage', 'callouts', 'pointerfill', 'recolor', 'linocut', 'engraving', 'embroidery', 'patent'] },
    { name: 'Pixels and glitches', ids: ['glitch', 'burnout', 'pixelsort', 'gridsplit', 'cells', 'blocks', 'blobtrace', 'mosaic'] },
    { name: 'Lenses, time and rhythm', ids: ['lens', 'kaleidoscope', 'droste', 'glass', 'blur-studio', 'slitscan', 'timestack', 'pulsesync'] },
  ],

  // Display names for every tool, available even on pages that only load
  // ONE effect module (each tool page). The editor's tool switcher reads
  // this so it can list every tool without loading all the modules.
  NAMES: {
    'halftone': 'Riso Print',
    'sketch': 'Ballpoint',
    'brushwork': 'Ink Wash',
    'contour': 'Trail Map',
    'dither': 'Pocket LCD',
    'ascii': 'Terminal',
    'spreadsheet': 'Spreadsheet',
    'frontpage': 'Front Page',
    'callouts': 'Callouts',
    'pointerfill': 'Cursor Art',
    'recolor': 'Cyanotype',
    'glitch': 'VHS',
    'burnout': 'Burnout',
    'pixelsort': 'Pixel Sort',
    'gridsplit': 'Contact Sheet',
    'cells': 'Stained Glass',
    'blocks': 'Cross-Stitch',
    'blobtrace': 'BlobTrace',
    'lens': 'CCTV',
    'kaleidoscope': 'Acid Poster',
    'droste': 'Droste',
    'glass': 'Fluted Glass',
    'blur-studio': 'Toy Camera',
    'slitscan': 'Slit-Scan',
    'timestack': 'Time Stack',
    'pulsesync': 'PulseSync',
    'mosaic': 'Mosaic Floor',
    'patent': 'Patent Drawing',
    'embroidery': 'Embroidery Patch',
    'linocut': 'Linocut',
    'engraving': 'Engraving',
  },

  /**
   * @param {{
   *   id: string,
   *   name: string,
   *   tagline: string,
   *   accepts: ('image'|'video')[],
   *   params: Array<{key:string, label:string, type:'range'|'select'|'toggle'|'color'|'text', min?:number, max?:number, step?:number, default:*, options?:string[]}>,
   *   presets?: Record<string, Record<string, *>>,
   *   animated?: boolean | ((params: object) => boolean),  // keep redrawing stills while true
   *   wantsAudio?: boolean,                                  // engine feeds info.audio from the video's sound
   *   apply: (ctx: CanvasRenderingContext2D, source: HTMLCanvasElement|HTMLVideoElement, w: number, h: number, params: object, timeMs: number,
   *           info?: { isStatic: boolean, audio: { active: boolean, level: number, bass: number, mid: number, treble: number } }) => void,
   * }} mod
   */
  register(mod) {
    this._list[mod.id] = mod;
  },

  get(id) {
    return this._list[id];
  },

  /** Every tool id, flattened in group order. */
  get ORDER() {
    return this.GROUPS.reduce((all, g) => all.concat(g.ids), []);
  },
};
