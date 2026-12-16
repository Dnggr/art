/**
 * studio-engine.js
 *
 * ARCHITECTURE OVERVIEW
 * One generic engine drives every effect tool page. Each tool's HTML file is
 * a boilerplate shell that loads this file plus one effect module, then calls
 * `PF.Studio.mount('effect-id')`. Everything a tool page needs is built here
 * FROM the effect's registered schema (see registry.js), not hand-written
 * per page:
 *
 *   - empty state: drop / browse / paste / "try the sample doodle"
 *   - control rail: one control per param, presets, per-control reset
 *   - stage: zoom (wheel, buttons, keys), pan (drag), fit / 100%
 *   - before/after split view with a draggable divider, hold B to peek
 *   - undo / redo of every settings change, randomize
 *   - settings remembered per tool (localStorage) and shareable as a link
 *   - export PNG / JPG / WebP, copy to clipboard, video MP4/WebM + frame grab
 *   - a soundtrack for beat-reactive effects (wantsAudio)
 *   - tool switcher that carries your image to the next tool
 *   - keyboard shortcuts (press ? for the list)
 *
 * RENDER MODEL: images are event-driven (re-render only when a param
 * changes, coalesced through rafThrottle); video runs one continuous
 * requestAnimationFrame loop, so param controls never need to explicitly
 * trigger a redraw in video mode -- the next frame picks up the new state.
 */
window.PF = window.PF || {};

PF.Studio = (function () {
  const MAX_IMAGE_DIM = 1800; // images are event-driven, can afford a larger working size
  const MAX_VIDEO_DIM = 720;  // video re-runs the effect every frame, so this stays smaller
  const HANDOFF_KEY = 'pf:handoff';

  /*
   * Hard limits, all in one place. Everything runs on the visitor's own
   * device, so these protect their browser (memory, tab crashes, exports
   * that run for ages in real time), not a server. Each one is enforced
   * with a message that says what to do instead, and the start screen
   * lists them.
   */
  const LIMITS = {
    imageMB: 50,           // file size
    imageMegapixels: 100,  // decoded size; a 100 MP photo is ~400 MB of pixels
    videoMB: 500,
    videoMinutes: 10,      // longest clip that opens
    exportSeconds: 180,    // longest range exported at once (export runs in real time)
    recordSeconds: 60,     // camera recordings and song clips
    gifSeconds: 10,
    songMB: 50,
  };
  // Imported video: playback speeds, clip-length chips (output seconds) and
  // the clip a new video starts with.
  const SPEEDS = [0.25, 0.5, 1, 2];
  const LENGTHS = [1, 2, 3, 4, 5];
  const CLIP_DEFAULT = 5;
  const ic = (n) => PF.sketch.icon(n);

  const FORMATS = {
    png: { mime: 'image/png', ext: 'png', label: 'PNG' },
    jpeg: { mime: 'image/jpeg', ext: 'jpg', label: 'JPG' },
    webp: { mime: 'image/webp', ext: 'webp', label: 'WebP' },
  };

  // --- Feature detection ----------------------------------------------------------------
  // MP4 first where the browser can record it (recent Chrome/Edge/Safari),
  // since it plays everywhere; WebM otherwise.
  function pickSupportedMimeType() {
    const candidates = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,opus', 'video/mp4',
      'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm',
    ];
    if (!window.MediaRecorder) return null;
    return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || null;
  }
  function videoExt() {
    const m = pickSupportedMimeType() || '';
    return m.startsWith('video/mp4') ? 'mp4' : 'webm';
  }
  const canCopyImage = !!(navigator.clipboard && window.ClipboardItem);

  function isTypingTarget(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'TEXTAREA' || tag === 'SELECT' ||
      (tag === 'INPUT' && !['range', 'checkbox', 'color', 'button'].includes(el.type)) ||
      el.isContentEditable;
  }

  // --- Param (de)serialization: localStorage + share links ---------------------------------
  function coerce(param, raw) {
    if (raw == null) return undefined;
    if (param.type === 'range') {
      const n = Number(raw);
      if (!isFinite(n)) return undefined;
      return Math.min(param.max, Math.max(param.min, n));
    }
    if (param.type === 'toggle') return raw === true || raw === 'true' || raw === '1' || raw === 1;
    if (param.type === 'select') return param.options.includes(raw) ? raw : undefined;
    if (param.type === 'color') return /^#[0-9a-f]{6}$/i.test(raw) ? raw.toLowerCase() : undefined;
    if (param.type === 'text') return String(raw).slice(0, param.maxLength || 120);
    return undefined;
  }

  function readHashParams(mod) {
    const hash = location.hash.replace(/^#/, '');
    if (!hash) return null;
    const q = new URLSearchParams(hash);
    const out = {};
    let any = false;
    mod.params.forEach((p) => {
      const v = coerce(p, q.get(p.key));
      if (v !== undefined) { out[p.key] = v; any = true; }
    });
    return any ? out : null;
  }

  function buildShareUrl(mod, params) {
    const q = new URLSearchParams();
    mod.params.forEach((p) => q.set(p.key, String(params[p.key])));
    return location.href.split('#')[0] + '#' + q.toString();
  }

  function loadSaved(mod) {
    try {
      const raw = JSON.parse(localStorage.getItem('pf:params:' + mod.id) || 'null');
      if (!raw) return null;
      const out = {};
      mod.params.forEach((p) => { const v = coerce(p, raw[p.key]); if (v !== undefined) out[p.key] = v; });
      return out;
    } catch (e) { return null; }
  }
  function save(mod, params) {
    try { localStorage.setItem('pf:params:' + mod.id, JSON.stringify(params)); } catch (e) { /* private mode: fine */ }
  }

  // --- DOM shell ------------------------------------------------------------------------------
  function buildShell(mod, root) {
    const order = PF.Effects.ORDER || [];
    const names = PF.Effects.NAMES || {};
    const acceptsBoth = mod.accepts.includes('image') && mod.accepts.includes('video');
    const mediaWord = acceptsBoth ? 'an image or video' : mod.accepts.includes('video') ? 'a video' : 'an image';
    const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    const mod1 = isMac ? '⌘' : 'Ctrl';

    const opt = (id) => `<option value="${id}"${id === mod.id ? ' selected' : ''}>${names[id] || id}</option>`;
    const toolOptions = PF.Effects.GROUPS
      ? PF.Effects.GROUPS.map((g) => `<optgroup label="${g.name}">${g.ids.map(opt).join('')}</optgroup>`).join('')
      : order.map(opt).join('');

    root.innerHTML = `
      <div class="editor">
        <header class="topbar">
          <div class="topbar-left">
            <a href="../../index.html" class="btn btn-ghost btn-icon" title="All tools" aria-label="Back to all tools">${ic('arrowLeft')}</a>
            <label class="visually-hidden" for="tool-switch">Switch tool</label>
            <select id="tool-switch" class="tool-switch" title="Switch tool (keeps your image)">${toolOptions}</select>
          </div>

          <div class="topbar-tools" id="edit-tools">
            <button class="btn btn-ghost btn-icon" id="btn-undo" title="Undo (${mod1} Z)" aria-label="Undo" disabled>${ic('undo')}</button>
            <button class="btn btn-ghost btn-icon" id="btn-redo" title="Redo (${mod1} Shift Z)" aria-label="Redo" disabled>${ic('redo')}</button>
            <span class="tool-sep" aria-hidden="true"></span>
            <button class="btn btn-ghost" id="btn-random" title="Randomize settings (R)">${ic('dice')}<span class="lbl">Randomize</span></button>
            <button class="btn btn-ghost" id="btn-split" aria-pressed="false" title="Before / after split (S)" disabled>${ic('split')}<span class="lbl">Compare</span></button>
          </div>

          <div class="topbar-right">
            <button class="btn btn-ghost btn-icon" id="btn-share" title="Copy a link to these settings" aria-label="Copy a link to these settings">${ic('link')}</button>
            <button class="btn btn-ghost btn-icon" id="btn-open" title="Open another file (${mod1} O)" aria-label="Open another file">${ic('upload')}</button>
            <div class="export-group">
              <button id="btn-export" class="btn btn-primary" disabled>${ic('download')}<span id="export-label">Export PNG</span></button>
              <button id="btn-export-menu" class="btn btn-primary btn-icon" aria-label="Export options" aria-haspopup="true" aria-expanded="false" disabled>${ic('chevron')}</button>
              <div class="export-menu ink-box" id="export-menu" hidden></div>
            </div>
          </div>
        </header>

        <div class="editor-body">
          <main class="stage" id="stage">
            <section class="empty" id="empty">
              <h1 class="empty-title">${mod.name}</h1>
              <p class="empty-tagline">${mod.tagline}</p>
              <div class="dropzone ink-box" id="dropzone" tabindex="0" role="button" aria-label="Open ${mediaWord}">
                <span class="dz-icon">${ic('upload')}</span>
                <span class="dz-title">${matchMedia('(pointer: coarse)').matches ? 'Tap to choose ' + mediaWord : 'Drop ' + mediaWord + ' here'}</span>
                <span class="dz-sub">${matchMedia('(pointer: coarse)').matches ? 'From your photos or files.' : 'or click to browse.'} Nothing is uploaded, it stays on this device.</span>
              </div>
              <div class="empty-actions">
                <button class="btn" id="btn-camera" hidden>${ic('camera')}<span>Use camera</span></button>
                <button class="btn" id="btn-sample">Try the sample doodle</button>
                <span class="empty-hint">or paste with <kbd>${mod1}</kbd> <kbd>V</kbd></span>
              </div>
              <p class="limits-note">Limits: images up to ${LIMITS.imageMB} MB${mod.accepts.includes('video') ? `, videos up to ${LIMITS.videoMB} MB and ${LIMITS.videoMinutes} minutes. Video exports up to ${LIMITS.exportSeconds / 60} minutes at a time, GIFs up to ${LIMITS.gifSeconds} seconds` : ''}.</p>
            </section>

            <div class="viewport" id="viewport" hidden>
              <div class="artboard taped" id="artboard">
                <canvas id="canvas"></canvas>
                <canvas id="orig" class="orig" hidden></canvas>
                <div class="split-handle" id="split-handle" hidden role="slider" tabindex="0"
                     aria-label="Before and after divider" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50">
                  <span class="split-knob">${ic('swap')}</span>
                </div>
                <span class="split-tag before" id="tag-before" hidden>before</span>
                <span class="split-tag after" id="tag-after" hidden>after</span>
              </div>
            </div>

            <div class="hud" id="hud" hidden>
              <button class="btn btn-ghost btn-icon" id="btn-zoom-out" aria-label="Zoom out" title="Zoom out (-)">${ic('zoomOut')}</button>
              <button class="btn btn-ghost hud-zoom" id="btn-zoom-reset" title="Toggle fit / 100% (F, 1)">100%</button>
              <button class="btn btn-ghost btn-icon" id="btn-zoom-in" aria-label="Zoom in" title="Zoom in (+)">${ic('zoomIn')}</button>
              <button class="btn btn-ghost btn-icon" id="btn-fit" aria-label="Fit to screen" title="Fit to screen (F)">${ic('fit')}</button>
              <span class="hud-info" id="hud-info"></span>
            </div>

            <div class="drop-veil" id="drop-veil" hidden><span>Drop to replace</span></div>
            <input type="file" id="file-input" class="visually-hidden" tabindex="-1" />
            <video id="video" class="visually-hidden" playsinline muted></video>
          </main>

          <aside class="rail" id="rail" aria-label="${mod.name} settings"></aside>
        </div>

        <div class="timeline" id="timeline" hidden>
          <div class="timeline-row">
            <button class="btn btn-icon" id="btn-play" title="Play / pause (Space)" aria-label="Play">${ic('play')}</button>
            <input type="range" id="r-scrub" min="0" max="1000" value="0" step="1" aria-label="Playhead" />
            <span class="timeline-readout" id="v-scrub">0:00 / 0:00</span>
          </div>
          <div class="timeline-row clip-row">
            <span class="clip-label" id="speed-label">Speed</span>
            <div class="chip-row" id="speed-chips" role="group" aria-labelledby="speed-label"></div>
            <span class="clip-label" id="len-label">Clip</span>
            <div class="chip-row" id="len-chips" role="group" aria-labelledby="len-label"></div>
            <span class="timeline-readout" id="v-clip">0:00.0 – 0:00.0</span>
          </div>
          <div class="trimmer" id="trimmer" title="Drag the window to choose the part of the video to use; drag its edges to fine-tune">
            <canvas class="filmstrip" id="filmstrip" aria-hidden="true"></canvas>
            <div class="trim-shade" id="trim-shade-l"></div>
            <div class="trim-shade" id="trim-shade-r"></div>
            <div class="trim-window" id="trim-window" role="slider" tabindex="0" aria-label="Clip position (arrow keys move it)">
              <span class="trim-grip trim-grip-l" id="trim-grip-l" aria-hidden="true"></span>
              <span class="trim-grip trim-grip-r" id="trim-grip-r" aria-hidden="true"></span>
            </div>
            <div class="trim-head" id="trim-head" aria-hidden="true"></div>
          </div>
        </div>

        <div class="livebar" id="livebar" hidden>
          <span class="live-dot" aria-hidden="true"></span>
          <span class="live-label" id="live-label" aria-live="polite">Live camera</span>
          <button class="btn btn-ghost" id="btn-flip" title="Switch between front and back camera">${ic('swap')}<span>Flip</span></button>
          <button class="btn btn-ghost" id="btn-cam-stop">Stop camera</button>
        </div>

        <dialog class="shortcuts card" id="shortcuts">
          <h2>Keyboard shortcuts</h2>
          <dl>
            <dt><kbd>${mod1}</kbd> <kbd>Z</kbd></dt><dd>Undo</dd>
            <dt><kbd>${mod1}</kbd> <kbd>Shift</kbd> <kbd>Z</kbd></dt><dd>Redo</dd>
            <dt><kbd>R</kbd></dt><dd>Randomize settings</dd>
            <dt><kbd>S</kbd></dt><dd>Toggle before / after split</dd>
            <dt>hold <kbd>B</kbd></dt><dd>Peek at the original</dd>
            <dt><kbd>F</kbd> / <kbd>1</kbd></dt><dd>Fit to screen / actual pixels</dd>
            <dt><kbd>+</kbd> <kbd>-</kbd></dt><dd>Zoom in / out (or scroll)</dd>
            <dt>drag</dt><dd>Pan around when zoomed in</dd>
            <dt><kbd>Space</kbd></dt><dd>Play / pause video</dd>
            <dt><kbd>←</kbd> / <kbd>→</kbd></dt><dd>Move the video clip window (when it has focus; Shift for whole seconds)</dd>
            <dt><kbd>${mod1}</kbd> <kbd>S</kbd></dt><dd>Export</dd>
            <dt><kbd>${mod1}</kbd> <kbd>O</kbd></dt><dd>Open a file</dd>
            <dt><kbd>${mod1}</kbd> <kbd>V</kbd></dt><dd>Paste an image</dd>
            <dt>double-click a label</dt><dd>Reset that one control</dd>
          </dl>
          <form method="dialog"><button class="btn">Got it</button></form>
        </dialog>
      </div>`;

    const q = (s) => root.querySelector(s);
    return {
      stage: q('#stage'), empty: q('#empty'), dropzone: q('#dropzone'), fileInput: q('#file-input'),
      viewport: q('#viewport'), artboard: q('#artboard'), canvas: q('#canvas'), orig: q('#orig'),
      splitHandle: q('#split-handle'), tagBefore: q('#tag-before'), tagAfter: q('#tag-after'),
      hud: q('#hud'), hudInfo: q('#hud-info'), zoomReset: q('#btn-zoom-reset'),
      zoomIn: q('#btn-zoom-in'), zoomOut: q('#btn-zoom-out'), fit: q('#btn-fit'),
      dropVeil: q('#drop-veil'), video: q('#video'), rail: q('#rail'), timeline: q('#timeline'),
      toolSwitch: q('#tool-switch'), btnUndo: q('#btn-undo'), btnRedo: q('#btn-redo'),
      btnRandom: q('#btn-random'), btnSplit: q('#btn-split'), btnShare: q('#btn-share'),
      btnOpen: q('#btn-open'), btnSample: q('#btn-sample'), btnExport: q('#btn-export'),
      exportLabel: q('#export-label'), btnExportMenu: q('#btn-export-menu'), exportMenu: q('#export-menu'),
      btnPlay: q('#btn-play'), rScrub: q('#r-scrub'), vScrub: q('#v-scrub'),
      speedChips: q('#speed-chips'), lenChips: q('#len-chips'), vClip: q('#v-clip'),
      trimmer: q('#trimmer'), filmstrip: q('#filmstrip'), trimWindow: q('#trim-window'),
      trimShadeL: q('#trim-shade-l'), trimShadeR: q('#trim-shade-r'),
      trimGripL: q('#trim-grip-l'), trimGripR: q('#trim-grip-r'), trimHead: q('#trim-head'),
      shortcuts: q('#shortcuts'),
      btnCamera: q('#btn-camera'), livebar: q('#livebar'), liveLabel: q('#live-label'),
      btnFlip: q('#btn-flip'), btnCamStop: q('#btn-cam-stop'),
      controlEls: {},
    };
  }

  // --- Mount ------------------------------------------------------------------------------------
  function mount(effectId) {
    const root = document.getElementById('app');
    const mod = PF.Effects.get(effectId);
    if (!mod) {
      root.innerHTML = `<p style="padding:40px;color:#e5483b;">Unknown effect "${effectId}": it never called PF.Effects.register().</p>`;
      return;
    }

    const refs = buildShell(mod, root);
    const defaults = {};
    mod.params.forEach((p) => { defaults[p.key] = p.default; });

    const state = {
      mediaType: null,       // 'image' | 'video'
      source: null,          // <canvas> for image, <video> element for video
      params: Object.assign({}, defaults, loadSaved(mod) || {}),
      duration: 0, trimStart: 0, trimEnd: 0,
      speed: 1,              // playback speed of the imported video (0.25 - 2)
      exporting: false,
      audioCtx: null, gainNode: null, analyser: null,
      exportFeatureSupported: !!(refs.canvas.captureStream && pickSupportedMimeType()),
      format: 'png',
      zoom: 1, fitMode: true, panX: 0, panY: 0,
      split: false, splitPos: 50, peek: false,
    };

    // "Surprise me" from the home page: a fresh roll on the sample doodle.
    // Any real share params in the hash take precedence and skip the roll.
    const surprise = location.hash === '#surprise';
    if (surprise) {
      Object.assign(state.params, PF.rollParams(mod, defaults));
      history.replaceState(null, '', location.pathname + location.search);
    }

    // A share link overrides remembered settings, once.
    const fromHash = surprise ? null : readHashParams(mod);
    if (fromHash) {
      Object.assign(state.params, fromHash);
      history.replaceState(null, '', location.pathname + location.search);
      setTimeout(() => PF.sketch.toast('Loaded the settings from your link.'), 300);
    }

    const hist = new PF.History(60);
    hist.clear(Object.assign({}, state.params));

    // --- Rendering -------------------------------------------------------------------
    // `info` is the optional 7th argument to apply(): whether the source is
    // a still image, plus live audio analysis for effects that want it.
    const info = { isStatic: true, audio: { active: false, level: 0, bass: 0, mid: 0, treble: 0 } };
    let freqData = null;

    function analyseAudio() {
      const a = info.audio;
      const videoPlaying = state.mediaType === 'video' && !refs.video.paused && !refs.video.muted;
      const musicPlaying = state.music && !state.music.paused;
      if (!state.analyser || (!videoPlaying && !musicPlaying)) { a.active = false; return; }
      if (!freqData) freqData = new Uint8Array(state.analyser.frequencyBinCount);
      state.analyser.getByteFrequencyData(freqData);
      // Bin width = sampleRate / fftSize (about 47 Hz at 48 kHz / 1024).
      const hz = state.audioCtx.sampleRate / (state.analyser.frequencyBinCount * 2);
      const band = (lo, hi) => {
        const i0 = Math.max(1, Math.floor(lo / hz)), i1 = Math.min(freqData.length - 1, Math.ceil(hi / hz));
        let sum = 0;
        for (let i = i0; i <= i1; i++) sum += freqData[i];
        return sum / ((i1 - i0 + 1) * 255);
      };
      a.bass = band(30, 160);
      a.mid = band(160, 2000);
      a.treble = band(2000, 10000);
      a.level = (a.bass + a.mid + a.treble) / 3;
      a.active = true;
    }

    function isAnimated() {
      return isMainAnimated() || !!(layers && layers.animated());
    }
    function isMainAnimated() {
      return typeof mod.animated === 'function' ? !!mod.animated(state.params) : !!mod.animated;
    }

    // Auto light runs before every effect (see PF.fx.AutoLight). It is a
    // per-device setting shared by all tools, not part of an effect's
    // params, so it stays out of undo, presets and randomize.
    const autoLight = new PF.fx.AutoLight();
    state.light = (() => {
      const v = Number(localStorage.getItem('pf:light'));
      return localStorage.getItem('pf:light') === null || !Number.isFinite(v) ? 60 : Math.min(100, Math.max(0, v));
    })();

    // PROBLEM: dragging a sticker shouldn't re-run a 100 ms effect on the
    // picture underneath on every pointer move.
    // SOLUTION: with layers present, the effect's output on a still is
    // kept in `base`; a layers-only redraw copies it back and composites.
    const base = {};
    let baseValid = false;
    let layers = null;

    function renderOnce(timeMs, layersOnly) {
      if (!state.source) return;
      const ctx = refs.canvas.getContext('2d');
      const w = refs.canvas.width, h = refs.canvas.height;
      const t = timeMs != null ? timeMs : performance.now();
      const withLayers = !!(layers && layers.count());
      const still = state.mediaType === 'image' && !isMainAnimated();
      if (layersOnly && withLayers && still && baseValid && base.w === w && base.h === h) {
        ctx.drawImage(base.canvas, 0, 0);
      } else {
        info.isStatic = state.mediaType === 'image';
        try {
          const src = autoLight.apply(state.source, w, h, state.light / 100, state.mediaType === 'video', '');
          mod.apply(ctx, src, w, h, state.params, t, info);
        } catch (err) {
          // An effect throwing shouldn't kill the render loop for the session.
          console.error('[PixelForge] effect "' + mod.id + '" threw during apply():', err);
        }
        baseValid = false;
        if (withLayers && still) {
          const b = PF.canvas.scratchCanvas(base, w, h).getContext('2d');
          b.clearRect(0, 0, w, h);
          b.drawImage(refs.canvas, 0, 0);
          baseValid = true;
        }
      }
      if (layers) {
        ctx.save();
        try { layers.composite(ctx, w, h, t, info.audio); }
        catch (err) { console.error('[PixelForge] layers threw:', err); }
        ctx.restore();
      }
    }
    let needFull = true;
    const scheduleRenderImage = PF.dom.rafThrottle(() => {
      const full = needFull;
      needFull = false;
      renderOnce(undefined, !full);
    });
    function requestPreview() {
      needFull = true;
      if (state.mediaType === 'image') scheduleRenderImage();
    }
    // Layer changes: on a still, only the layers are redrawn; video and
    // animated stills redraw every frame anyway.
    function requestLayers() {
      if (state.mediaType === 'image' && !isAnimated()) scheduleRenderImage();
    }

    // --- Rail: controls built from the schema ------------------------------------------
    function setParam(key, value) {
      state.params[key] = value;
      requestPreview();
      updateVisibility();
    }

    /*
     * PROBLEM: some controls only do something in one mode (custom
     * characters when the set is 'custom', the wave frequency only for the
     * wave blur), and showing them all the time makes people wonder why a
     * slider does nothing.
     * SOLUTION: a param may carry showIf(params) -> boolean; its field is
     * hidden while that is false and comes back as soon as it applies.
     */
    function updateVisibility() {
      if (!refs.fieldEls) return;
      mod.params.forEach((p) => {
        const f = refs.fieldEls[p.key];
        if (f && typeof p.showIf === 'function') f.hidden = !p.showIf(state.params);
      });
      // A side-by-side color pair hides when both of its swatches do.
      refs.rail.querySelectorAll('.param-color-pair').forEach((pair) => {
        pair.hidden = [...pair.children].every((c) => c.hidden);
      });
    }

    // Commit = one undoable step. Called when a gesture ENDS (slider
    // released, preset clicked), never on every 'input' tick -- see the
    // PROBLEM/SOLUTION note in utils/history.js.
    function commit() {
      const cur = hist.current();
      const changed = !cur || mod.params.some((p) => cur[p.key] !== state.params[p.key]);
      if (changed) hist.push(Object.assign({}, state.params));
      save(mod, state.params);
      updateHistoryButtons();
      markActivePreset();
    }

    function updateHistoryButtons() {
      refs.btnUndo.disabled = !hist.canUndo();
      refs.btnRedo.disabled = !hist.canRedo();
    }

    function restore(snapshot, message) {
      if (!snapshot) return;
      Object.assign(state.params, snapshot);
      syncControls();
      requestPreview();
      save(mod, state.params);
      updateHistoryButtons();
      markActivePreset();
      if (message) PF.sketch.toast(message);
    }

    function renderControl(param) {
      const field = document.createElement('div');
      field.className = 'param-field param-' + param.type;
      const id = 'p-' + param.key;

      const label = document.createElement('label');
      label.htmlFor = id;
      label.textContent = param.label;
      label.title = 'Double-click to reset';
      label.addEventListener('dblclick', (e) => {
        e.preventDefault();
        setParam(param.key, param.default);
        syncControls();
        commit();
        PF.sketch.toast(param.label + ' is back to its default.');
      });

      if (param.type === 'range') {
        const row = document.createElement('div'); row.className = 'param-row';
        const num = document.createElement('input');
        num.type = 'number'; num.className = 'readout-input';
        num.min = param.min; num.max = param.max; num.step = param.step || 1;
        num.setAttribute('aria-label', param.label + ' value');
        row.append(label, num);
        const input = document.createElement('input');
        input.type = 'range'; input.id = id;
        input.min = param.min; input.max = param.max; input.step = param.step || 1;
        input.addEventListener('input', () => {
          setParam(param.key, Number(input.value));
          num.value = input.value;
          PF.sketch.syncRange(input);
        });
        input.addEventListener('change', commit);
        num.addEventListener('change', () => {
          const v = coerce(param, num.value);
          if (v === undefined) { num.value = state.params[param.key]; return; }
          setParam(param.key, v);
          syncControls();
          commit();
        });
        field.append(row, input);
        refs.controlEls[param.key] = { input, readout: num };

      } else if (param.type === 'toggle') {
        const row = document.createElement('div'); row.className = 'param-row';
        const box = document.createElement('span'); box.className = 'toggle';
        const input = document.createElement('input'); input.type = 'checkbox'; input.id = id;
        const track = document.createElement('span'); track.className = 'toggle-track';
        box.append(input, track);
        input.addEventListener('change', () => { setParam(param.key, input.checked); commit(); });
        row.append(label, box);
        field.append(row);
        refs.controlEls[param.key] = { input };

      } else if (param.type === 'select') {
        // Few options read better as a row of chips than a dropdown:
        // every choice is visible and one click away.
        if (param.options.length <= 4) {
          const group = document.createElement('div');
          group.className = 'chip-row';
          group.setAttribute('role', 'radiogroup');
          group.setAttribute('aria-label', param.label);
          label.removeAttribute('for');
          label.id = id + '-label';
          group.setAttribute('aria-labelledby', label.id);
          const chips = param.options.map((opt) => {
            const b = document.createElement('button');
            b.type = 'button'; b.className = 'btn chip'; b.textContent = opt;
            b.setAttribute('role', 'radio');
            b.addEventListener('click', () => { setParam(param.key, opt); syncControls(); commit(); });
            group.appendChild(b);
            return b;
          });
          field.append(label, group);
          refs.controlEls[param.key] = { chips, options: param.options };
        } else {
          const select = document.createElement('select'); select.id = id;
          param.options.forEach((opt) => {
            const o = document.createElement('option'); o.value = opt; o.textContent = opt;
            select.appendChild(o);
          });
          select.addEventListener('change', () => { setParam(param.key, select.value); commit(); });
          field.append(label, select);
          refs.controlEls[param.key] = { input: select };
        }

      } else if (param.type === 'text') {
        const input = document.createElement('input');
        input.type = 'text'; input.id = id;
        input.maxLength = param.maxLength || 120;
        input.placeholder = param.placeholder || '';
        input.addEventListener('input', () => setParam(param.key, input.value));
        input.addEventListener('change', commit);
        field.append(label, input);
        refs.controlEls[param.key] = { input };

      } else if (param.type === 'color') {
        const input = document.createElement('input'); input.type = 'color'; input.id = id;
        input.addEventListener('input', () => setParam(param.key, input.value));
        input.addEventListener('change', commit);
        field.append(label, input);
        refs.controlEls[param.key] = { input };
      }
      refs.fieldEls[param.key] = field;
      return field;
    }

    function syncControls() {
      updateVisibility();
      if (mod.pins) updatePinsRow();
      mod.params.forEach((p) => {
        const el = refs.controlEls[p.key];
        if (!el) return;
        const v = state.params[p.key];
        if (el.chips) {
          el.chips.forEach((c, i) => {
            const on = el.options[i] === v;
            c.classList.toggle('is-active', on);
            c.setAttribute('aria-checked', on ? 'true' : 'false');
          });
          return;
        }
        if (p.type === 'toggle') el.input.checked = !!v;
        else el.input.value = v;
        if (el.readout) el.readout.value = v;
        if (p.type === 'range') PF.sketch.syncRange(el.input);
      });
    }

    const presetButtons = {};
    function markActivePreset() {
      Object.keys(presetButtons).forEach((name) => {
        const preset = mod.presets[name];
        const on = Object.keys(preset).every((k) => state.params[k] === preset[k]);
        presetButtons[name].setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }

    // --- Soundtrack (effects with wantsAudio) -------------------------------------------------
    // Lets a song drive beat-reactive effects on stills, or replace/mix
    // with a video's own sound. The song loops, plays alongside the video,
    // and is recorded into every export through the shared gain node.
    const musicUI = {};
    function setMusicIcon(playing) {
      if (!musicUI.play) return;
      musicUI.play.innerHTML = ic(playing ? 'pause' : 'play');
      musicUI.play.setAttribute('aria-label', playing ? 'Pause the song' : 'Play the song');
    }
    function buildMusicSection() {
      const section = document.createElement('section');
      section.className = 'rail-section music';
      const h = document.createElement('h2'); h.textContent = 'Soundtrack';
      const input = document.createElement('input');
      input.type = 'file'; input.accept = 'audio/*'; input.className = 'visually-hidden'; input.tabIndex = -1;
      const add = document.createElement('button');
      add.type = 'button'; add.className = 'btn'; add.innerHTML = ic('upload') + '<span>Add a song</span>';
      const row = document.createElement('div'); row.className = 'music-row'; row.hidden = true;
      const play = document.createElement('button');
      play.type = 'button'; play.className = 'btn btn-icon'; play.innerHTML = ic('play'); play.setAttribute('aria-label', 'Play the song');
      const name = document.createElement('span'); name.className = 'music-name';
      const remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'btn btn-ghost'; remove.textContent = 'Remove';
      row.append(play, name, remove);
      const hint = document.createElement('p'); hint.className = 'music-hint';
      hint.textContent = 'MP3, WAV, OGG or M4A. It stays on this device.';
      section.append(h, add, input, row, hint);
      musicUI.play = play;

      add.addEventListener('click', () => input.click());
      input.addEventListener('change', async () => {
        const f = input.files && input.files[0];
        input.value = '';
        if (!f) return;
        if (f.size > LIMITS.songMB * 1048576) { PF.sketch.toast(`That song is over ${LIMITS.songMB} MB. Use an MP3 instead.`, { warn: true }); return; }
        if (!state.music) {
          state.music = new Audio();
          state.music.loop = true;
          state.music.addEventListener('pause', () => setMusicIcon(false));
          state.music.addEventListener('play', () => setMusicIcon(true));
        }
        if (state.music.src.startsWith('blob:')) URL.revokeObjectURL(state.music.src);
        state.music.src = URL.createObjectURL(f);
        name.textContent = f.name;
        row.hidden = false;
        add.querySelector('span').textContent = 'Change song';
        ensureMusicNode();
        if (state.audioCtx.state === 'suspended') await state.audioCtx.resume();
        await state.music.play().catch(() => {
          PF.sketch.toast('Your browser couldn\u2019t play that file. Try an MP3 or WAV.', { warn: true });
        });
      });
      play.addEventListener('click', async () => {
        if (!state.music) return;
        ensureMusicNode();
        if (state.audioCtx.state === 'suspended') await state.audioCtx.resume();
        if (state.music.paused) await state.music.play().catch(() => {}); else state.music.pause();
      });
      remove.addEventListener('click', () => {
        if (!state.music) return;
        state.music.pause();
        URL.revokeObjectURL(state.music.src);
        state.music.removeAttribute('src');
        state.music.load();
        state.music = null;
        // The element's audio node can't be reused for a new element, so
        // forget it; a new song gets a fresh node.
        if (state.musicNode) { state.musicNode.disconnect(); state.musicNode = null; }
        row.hidden = true;
        add.querySelector('span').textContent = 'Add a song';
        input.value = '';
      });
      return section;
    }

    // --- Auto light ---------------------------------------------------------------------
    function buildLightSection() {
      const section = document.createElement('section'); section.className = 'rail-section light';
      const field = document.createElement('div'); field.className = 'param-field param-range';
      const row = document.createElement('div'); row.className = 'param-row';
      const label = document.createElement('label'); label.htmlFor = 'p-autolight'; label.textContent = 'Auto light';
      label.title = 'Double-click to reset';
      const num = document.createElement('input');
      num.type = 'number'; num.className = 'readout-input'; num.min = 0; num.max = 100; num.step = 5;
      num.setAttribute('aria-label', 'Auto light value');
      const input = document.createElement('input');
      input.type = 'range'; input.id = 'p-autolight'; input.min = 0; input.max = 100; input.step = 5;
      const hint = document.createElement('p'); hint.className = 'music-hint';
      hint.textContent = 'Brightens dark or flat shots before the effect, so night clips and dim selfies keep their detail. 0 turns it off.';
      const set = (v, save) => {
        v = Math.min(100, Math.max(0, Math.round(Number(v) || 0)));
        state.light = v; input.value = v; num.value = v; PF.sketch.syncRange(input);
        if (save) localStorage.setItem('pf:light', String(v));
        requestPreview();
      };
      input.addEventListener('input', () => set(input.value, false));
      input.addEventListener('change', () => set(input.value, true));
      num.addEventListener('change', () => set(num.value, true));
      label.addEventListener('dblclick', (e) => { e.preventDefault(); set(60, true); });
      row.append(label, num);
      field.append(row, input, hint);
      section.appendChild(field);
      set(state.light, false);
      return section;
    }

    // --- Pins: tap the picture to place points (any effect with mod.pins) -------------------------
    const pinsUI = {};
    function pinList() { return PF.fx.parsePins(state.params[mod.pins.key]); }
    function updatePinsRow() {
      if (!pinsUI.count) return;
      const n = pinList().length;
      pinsUI.count.textContent = n ? `${n} point${n === 1 ? '' : 's'} placed (up to ${mod.pins.max})` : 'No points placed: automatic';
      pinsUI.clear.disabled = !n;
    }
    function buildPinsRow() {
      const section = document.createElement('section'); section.className = 'rail-section pins-row';
      const count = document.createElement('span'); count.className = 'pins-count';
      const undoLast = document.createElement('button');
      undoLast.type = 'button'; undoLast.className = 'btn btn-ghost'; undoLast.textContent = 'Remove last';
      const clear = document.createElement('button');
      clear.type = 'button'; clear.className = 'btn btn-ghost'; clear.textContent = 'Clear points';
      undoLast.addEventListener('click', () => { const l = pinList(); l.pop(); setPins(l); });
      clear.addEventListener('click', () => setPins([]));
      section.append(count, undoLast, clear);
      Object.assign(pinsUI, { count, clear, undoLast });
      updatePinsRow();
      return section;
    }
    function setPins(list) {
      setParam(mod.pins.key, PF.fx.formatPins(list));
      commit();
      updatePinsRow();
    }
    function handlePinTap(e) {
      const r = refs.canvas.getBoundingClientRect();
      const nx = (e.clientX - r.left) / r.width, ny = (e.clientY - r.top) / r.height;
      if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return;
      const w = refs.canvas.width, h = refs.canvas.height;
      const m = mod.pins.map(nx, ny, w, h, state.params);
      if (!m) { PF.sketch.toast('Tap on the picture itself to place a point.'); return; }
      const list = pinList();
      // Tapping an existing point removes it (within ~4% of the frame).
      const hit = list.findIndex((p) => Math.hypot((p[0] - m[0]) * w, (p[1] - m[1]) * h) < Math.max(w, h) * 0.04);
      if (hit >= 0) { list.splice(hit, 1); setPins(list); PF.sketch.toast(`Point ${hit + 1} removed.`); return; }
      if (list.length >= mod.pins.max) { PF.sketch.toast(`Up to ${mod.pins.max} points. Tap one to remove it first.`, { warn: true }); return; }
      list.push(m);
      setPins(list);
      PF.sketch.toast(`Point ${list.length} placed. Tap it again to remove it.`);
    }

    function buildRail() {
      refs.rail.innerHTML = '';
      refs.controlEls = {};
      refs.fieldEls = {};

      // Optional how-to note from the effect, written on a sticky note.
      if (mod.note) {
        const note = document.createElement('p');
        note.className = 'rail-note';
        note.textContent = mod.note;
        refs.rail.appendChild(note);
      }
      if (mod.wantsAudio) refs.rail.appendChild(buildMusicSection());
      refs.rail.appendChild(buildLightSection());

      if (mod.presets) {
        const section = document.createElement('section'); section.className = 'rail-section';
        const h = document.createElement('h2'); h.textContent = 'Presets';
        const row = document.createElement('div'); row.className = 'preset-row';
        Object.keys(mod.presets).forEach((name) => {
          const btn = document.createElement('button');
          btn.type = 'button'; btn.className = 'btn preset'; btn.textContent = name;
          btn.setAttribute('aria-pressed', 'false');
          btn.addEventListener('click', () => {
            Object.assign(state.params, mod.presets[name]);
            syncControls();
            requestPreview();
            commit();
          });
          presetButtons[name] = btn;
          row.appendChild(btn);
        });
        section.append(h, row);
        refs.rail.appendChild(section);
      }

      const controls = document.createElement('section'); controls.className = 'rail-section';
      const h = document.createElement('h2'); h.textContent = 'Settings';
      controls.appendChild(h);

      // Two consecutive 'color' params (ink+paper, shadow+highlight) sit
      // side by side, like two paint swatches.
      let i = 0;
      while (i < mod.params.length) {
        const p = mod.params[i];
        const next = mod.params[i + 1];
        if (p.hidden) { i += 1; continue; }
        if (p.type === 'color' && next && next.type === 'color') {
          const pair = document.createElement('div'); pair.className = 'param-color-pair';
          pair.append(renderControl(p), renderControl(next));
          controls.appendChild(pair);
          i += 2;
        } else {
          controls.appendChild(renderControl(p));
          i += 1;
        }
      }
      refs.rail.appendChild(controls);

      if (mod.pins) refs.rail.insertBefore(buildPinsRow(), controls);
      if (layers) refs.rail.insertBefore(layers.section, controls);

      const foot = document.createElement('div'); foot.className = 'rail-foot';
      const reset = document.createElement('button');
      reset.type = 'button'; reset.className = 'btn btn-ghost'; reset.innerHTML = ic('reset') + '<span>Reset all</span>';
      reset.addEventListener('click', () => {
        Object.assign(state.params, defaults);
        syncControls();
        requestPreview();
        commit();
        PF.sketch.toast('All settings reset. Undo brings them back.');
      });
      const keys = document.createElement('button');
      keys.type = 'button'; keys.className = 'btn btn-ghost'; keys.innerHTML = ic('keyboard') + '<span>Shortcuts</span>';
      keys.addEventListener('click', openShortcuts);
      foot.append(reset, keys);
      refs.rail.appendChild(foot);

      syncControls();
      markActivePreset();
    }

    function randomize() {
      // Usually lands on a preset, then nudges the sliders (js/utils/roll.js).
      Object.assign(state.params, PF.rollParams(mod, state.params));
      syncControls();
      markActivePreset();
      requestPreview();
      commit();
    }

    // --- Stage: zoom + pan ---------------------------------------------------------------
    function fitZoom() {
      const vw = refs.viewport.clientWidth - 64, vh = refs.viewport.clientHeight - 64;
      const cw = refs.canvas.width || 1, ch = refs.canvas.height || 1;
      return Math.max(0.05, Math.min(vw / cw, vh / ch, 2));
    }
    function applyTransform() {
      if (state.fitMode) { state.zoom = fitZoom(); state.panX = 0; state.panY = 0; }
      refs.artboard.style.width = refs.canvas.width + 'px';
      refs.artboard.style.height = refs.canvas.height + 'px';
      refs.artboard.style.transform =
        `translate(-50%, -50%) translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
      // Keep the tape strip and outline a constant on-screen size.
      refs.artboard.style.setProperty('--inv-zoom', String(1 / state.zoom));
      refs.artboard.classList.toggle('pixelated', state.zoom >= 2);
      refs.zoomReset.textContent = Math.round(state.zoom * 100) + '%';
    }
    function setZoom(z, cx, cy) {
      const vr = refs.viewport.getBoundingClientRect();
      const oldZ = state.zoom;
      z = Math.max(0.05, Math.min(16, z));
      // Zoom around a point (cursor or viewport center) so it stays put.
      const px = (cx != null ? cx : vr.left + vr.width / 2) - (vr.left + vr.width / 2);
      const py = (cy != null ? cy : vr.top + vr.height / 2) - (vr.top + vr.height / 2);
      state.panX = px - (px - state.panX) * (z / oldZ);
      state.panY = py - (py - state.panY) * (z / oldZ);
      state.zoom = z;
      state.fitMode = false;
      applyTransform();
    }
    function zoomStep(dir) { setZoom(state.zoom * (dir > 0 ? 1.25 : 0.8)); }
    function toggleFitActual() {
      if (state.fitMode) { state.fitMode = false; state.zoom = 1; state.panX = 0; state.panY = 0; applyTransform(); }
      else { state.fitMode = true; applyTransform(); }
    }

    refs.zoomIn.addEventListener('click', () => zoomStep(1));
    refs.zoomOut.addEventListener('click', () => zoomStep(-1));
    refs.fit.addEventListener('click', () => { state.fitMode = true; applyTransform(); });
    refs.zoomReset.addEventListener('click', toggleFitActual);
    window.addEventListener('resize', () => { if (state.source && state.fitMode) applyTransform(); });

    refs.viewport.addEventListener('wheel', (e) => {
      if (!state.source) return;
      e.preventDefault();
      // Trackpad pinch arrives as ctrl+wheel with small deltas; mouse wheel
      // gives big ones. exp() makes both feel proportional.
      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018));
      setZoom(state.zoom * factor, e.clientX, e.clientY);
    }, { passive: false });

    let pan = null;
    refs.viewport.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('.split-handle')) return;
      if (layers && layers.pointerDown(e)) return;
      pan = { x: e.clientX, y: e.clientY, px: state.panX, py: state.panY, moved: false };
      refs.viewport.setPointerCapture(e.pointerId);
    });
    refs.viewport.addEventListener('pointermove', (e) => {
      if (!pan) return;
      const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
      if (!pan.moved && Math.hypot(dx, dy) < 3) return;
      pan.moved = true;
      refs.viewport.classList.add('panning');
      state.fitMode = false;
      state.panX = pan.px + dx;
      state.panY = pan.py + dy;
      applyTransform();
    });
    const endPan = (e) => {
      const tap = pan && !pan.moved;
      pan = null;
      refs.viewport.classList.remove('panning');
      if (tap && e && e.type === 'pointerup' && mod.pins && state.source && !state.split) handlePinTap(e);
    };
    refs.viewport.addEventListener('pointerup', endPan);
    refs.viewport.addEventListener('pointercancel', endPan);

    // --- Before / after split ----------------------------------------------------------------
    function drawOriginal() {
      if (!state.source) return;
      const o = refs.orig;
      if (o.width !== refs.canvas.width || o.height !== refs.canvas.height) {
        o.width = refs.canvas.width; o.height = refs.canvas.height;
      }
      o.getContext('2d').drawImage(state.source, 0, 0, o.width, o.height);
    }
    function applySplit() {
      const showOrig = state.split || state.peek;
      const pos = state.peek ? 100 : state.splitPos;
      refs.orig.hidden = !showOrig;
      refs.splitHandle.hidden = !state.split || state.peek;
      refs.tagBefore.hidden = !showOrig;
      refs.tagAfter.hidden = !state.split || state.peek;
      refs.orig.style.clipPath = `inset(0 ${100 - pos}% 0 0)`;
      refs.splitHandle.style.left = pos + '%';
      refs.splitHandle.setAttribute('aria-valuenow', String(Math.round(pos)));
      refs.btnSplit.setAttribute('aria-pressed', state.split ? 'true' : 'false');
      if (showOrig) drawOriginal();
    }
    function toggleSplit() {
      if (!state.source) return;
      state.split = !state.split;
      applySplit();
    }
    refs.btnSplit.addEventListener('click', toggleSplit);

    let splitDrag = false;
    refs.splitHandle.addEventListener('pointerdown', (e) => {
      splitDrag = true;
      refs.splitHandle.setPointerCapture(e.pointerId);
      e.stopPropagation();
    });
    refs.splitHandle.addEventListener('pointermove', (e) => {
      if (!splitDrag) return;
      const r = refs.artboard.getBoundingClientRect();
      state.splitPos = Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100));
      applySplit();
    });
    refs.splitHandle.addEventListener('pointerup', () => { splitDrag = false; });
    refs.splitHandle.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        state.splitPos = Math.max(0, Math.min(100, state.splitPos + (e.key === 'ArrowLeft' ? -5 : 5)));
        applySplit();
      }
    });

    // --- Audio graph for video preview + export --------------------------------------------
    // PROBLEM: once createMediaElementSource() takes over a <video>'s
    // output, the element goes silent unless that node is routed back to
    // the speakers. SOLUTION: source -> gain -> destination for monitoring,
    // and the same gain node fans out to a MediaStreamDestination at export.
    //
    // Both the video and an optional song feed the SAME gain node, so the
    // analyser hears the mix and every export records it.
    // createMediaElementSource() may only be called once per element,
    // hence the "node exists yet?" guards.
    function ensureAudioCore() {
      if (state.audioCtx) return;
      state.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      state.gainNode = state.audioCtx.createGain();
      state.gainNode.connect(state.audioCtx.destination);
      if (mod.wantsAudio) {
        state.analyser = state.audioCtx.createAnalyser();
        state.analyser.fftSize = 1024;
        state.analyser.smoothingTimeConstant = 0.55;
        state.gainNode.connect(state.analyser);
      }
    }
    function ensureAudioGraph() {
      ensureAudioCore();
      if (!state.videoNode) {
        state.videoNode = state.audioCtx.createMediaElementSource(refs.video);
        state.videoNode.connect(state.gainNode);
      }
    }
    function ensureMusicNode() {
      ensureAudioCore();
      if (!state.musicNode && state.music) {
        state.musicNode = state.audioCtx.createMediaElementSource(state.music);
        state.musicNode.connect(state.gainNode);
      }
    }

    // --- Export ----------------------------------------------------------------------------------
    function fileBase() { return 'pixelforge-' + mod.id; }

    function updateExportLabel() {
      if (state.live) refs.exportLabel.textContent = 'Record ' + videoExt().toUpperCase();
      else if (state.mediaType === 'video') refs.exportLabel.textContent = 'Export ' + videoExt().toUpperCase();
      else refs.exportLabel.textContent = 'Export ' + FORMATS[state.format].label;
    }

    async function exportImage() {
      renderOnce();
      const f = FORMATS[state.format];
      const blob = await PF.download.canvasToBlob(refs.canvas, f.mime, 0.92);
      PF.download.blob(blob, `${fileBase()}.${f.ext}`);
      PF.sketch.toast('Saved ' + fileBase() + '.' + f.ext);
    }

    async function copyImage() {
      if (!canCopyImage) { PF.sketch.toast('This browser can’t copy images. Use Export instead.', { warn: true }); return; }
      if (state.mediaType === 'image') renderOnce();
      try {
        // Passing a Promise keeps Safari's "user gesture" requirement happy.
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': PF.download.canvasToBlob(refs.canvas, 'image/png') })]);
        PF.sketch.toast('Copied. Paste it anywhere.');
      } catch (e) {
        PF.sketch.toast('Couldn’t copy. Your browser blocked clipboard access.', { warn: true });
      }
    }

    async function saveFrame() {
      const blob = await PF.download.canvasToBlob(refs.canvas, 'image/png');
      const t = refs.video.currentTime.toFixed(1).replace('.', '_');
      PF.download.blob(blob, `${fileBase()}-frame-${t}s.png`);
      PF.sketch.toast('Saved this frame as PNG.');
    }

    /**
     * PROBLEM: there's no server-side encoder here, so a lossless trim isn't
     * possible. SOLUTION: play the trimmed range back in real time and
     * re-encode it live via MediaRecorder. The continuous render loop
     * already redraws the effected frame onto the canvas every frame, so
     * export only has to play the video and capture the canvas stream.
     */
    async function exportVideo() {
      if (!state.exportFeatureSupported || state.exporting) return;
      ensureAudioGraph();
      if (state.audioCtx.state === 'suspended') await state.audioCtx.resume();

      state.exporting = true;
      refs.btnExport.disabled = true;
      refs.btnExportMenu.disabled = true;

      const canvasStream = refs.canvas.captureStream(30);
      const destNode = state.audioCtx.createMediaStreamDestination();
      state.gainNode.connect(destNode);

      const mixed = new MediaStream([...canvasStream.getVideoTracks(), ...destNode.stream.getAudioTracks()]);
      const mimeType = pickSupportedMimeType();
      const recorder = new MediaRecorder(mixed, { mimeType });
      const chunks = [];
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      const stopped = new Promise((resolve) => { recorder.onstop = resolve; });

      refs.video.currentTime = state.trimStart;
      refs.video.playbackRate = state.speed;
      refs.video.muted = false;
      recorder.start();
      await refs.video.play().catch(() => {});
      setPlayIcon(true);

      const span = Math.max(0.1, state.trimEnd - state.trimStart);
      (function checkEnd() {
        const pct = Math.min(100, Math.round(((refs.video.currentTime - state.trimStart) / span) * 100));
        refs.exportLabel.textContent = `Recording ${pct}%`;
        if (refs.video.currentTime >= state.trimEnd || refs.video.ended) {
          refs.video.pause();
          recorder.stop();
        } else {
          requestAnimationFrame(checkEnd);
        }
      })();

      await stopped;
      state.gainNode.disconnect(destNode);
      PF.download.blob(new Blob(chunks, { type: mimeType }), `${fileBase()}.${videoExt()}`);
      PF.sketch.toast('Saved ' + fileBase() + '.' + videoExt());

      state.exporting = false;
      refs.btnExport.disabled = false;
      refs.btnExportMenu.disabled = false;
      updateExportLabel();
    }

    /**
     * Animated effects on a still image (PulseSync, Slit-Scan, spinning
     * Kaleidoscope...) can be saved as a short silent WebM clip: the
     * continuous loop is already redrawing the canvas, so this only has to
     * capture its stream for a fixed time.
     */
    async function recordClip(seconds, withMusic) {
      if (!state.exportFeatureSupported || state.exporting) return;
      state.exporting = true;
      refs.btnExport.disabled = true;
      refs.btnExportMenu.disabled = true;
      const mimeType = pickSupportedMimeType();
      const tracks = [...refs.canvas.captureStream(30).getVideoTracks()];
      let destNode = null;
      if (withMusic && state.music) {
        ensureMusicNode();
        if (state.audioCtx.state === 'suspended') await state.audioCtx.resume();
        destNode = state.audioCtx.createMediaStreamDestination();
        state.gainNode.connect(destNode);
        tracks.push(...destNode.stream.getAudioTracks());
        state.music.currentTime = 0;
        await state.music.play().catch(() => {});
        setMusicIcon(true);
      }
      const recorder = new MediaRecorder(new MediaStream(tracks), { mimeType });
      const chunks = [];
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
      const t0 = performance.now();
      recorder.start();
      (function progress() {
        const pct = Math.min(100, Math.round(((performance.now() - t0) / (seconds * 1000)) * 100));
        refs.exportLabel.textContent = `Recording ${pct}%`;
        if (pct >= 100) recorder.stop(); else requestAnimationFrame(progress);
      })();
      await stopped;
      if (destNode) state.gainNode.disconnect(destNode);
      PF.download.blob(new Blob(chunks, { type: mimeType }), `${fileBase()}-clip.${videoExt()}`);
      PF.sketch.toast(`Saved a ${seconds}-second clip.`);
      state.exporting = false;
      refs.btnExport.disabled = false;
      refs.btnExportMenu.disabled = false;
      updateExportLabel();
    }

    // --- Live camera ------------------------------------------------------------------------
    /*
     * The camera feed is copied into its own canvas every frame (mirrored
     * for the front camera, like a selfie preview), and that canvas becomes
     * the source. Every effect, Auto light and Compare work on it as on any
     * video. The microphone is never opened: routing it to the speakers
     * would feed back, and PulseSync can follow a song instead.
     */
    const canCamera = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && mod.accepts.includes('video');
    refs.btnCamera.hidden = !canCamera;
    const liveCanvas = document.createElement('canvas');
    state.live = false; state.stream = null; state.facing = 'user'; state.mirror = true; state.liveRec = null;

    function drawLive() {
      const v = refs.video;
      if (!v.videoWidth) return;
      const c = liveCanvas.getContext('2d');
      c.save();
      if (state.mirror) { c.translate(liveCanvas.width, 0); c.scale(-1, 1); }
      c.drawImage(v, 0, 0, liveCanvas.width, liveCanvas.height);
      c.restore();
    }

    function stopCamera() {
      if (state.liveRec) state.liveRec.stop();
      if (state.stream) { state.stream.getTracks().forEach((t) => t.stop()); state.stream = null; }
      if (state.live) {
        refs.video.srcObject = null;
        state.live = false;
        refs.livebar.hidden = true;
      }
    }

    async function startCamera(facing) {
      // Phones can only hold one camera open: release the old one first.
      if (state.stream) { state.stream.getTracks().forEach((t) => t.stop()); state.stream = null; }
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false,
        });
      } catch (err) {
        const blocked = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
        PF.sketch.toast(blocked
          ? 'Camera access is blocked. Allow it in your browser’s site settings, then try again.'
          : 'No camera found, or another app is using it.', { warn: true });
        if (state.live) showEmpty();
        return;
      }
      if (refs.video.src && refs.video.src.startsWith('blob:')) URL.revokeObjectURL(refs.video.src);
      refs.video.removeAttribute('src');
      refs.video.muted = true;
      refs.video.playsInline = true;
      refs.video.defaultPlaybackRate = 1;
      refs.video.playbackRate = 1;
      refs.video.srcObject = stream;
      if (!refs.video.videoWidth) await new Promise((r) => { refs.video.onloadedmetadata = r; });
      await refs.video.play().catch(() => {});
      let w = refs.video.videoWidth, h = refs.video.videoHeight;
      if (Math.max(w, h) > MAX_VIDEO_DIM) {
        const k = MAX_VIDEO_DIM / Math.max(w, h);
        w = Math.round(w * k); h = Math.round(h * k);
      }
      const track = stream.getVideoTracks()[0];
      const fm = track && track.getSettings ? track.getSettings().facingMode : undefined;
      state.stream = stream;
      state.facing = facing;
      state.mirror = fm ? fm === 'user' : facing === 'user';
      liveCanvas.width = w; liveCanvas.height = h;
      refs.canvas.width = w; refs.canvas.height = h;
      state.live = true;
      state.mediaType = 'video';
      state.source = liveCanvas;
      drawLive();
      refs.liveLabel.textContent = 'Live camera';
      showWorkspace(state.mirror ? 'Front camera' : 'Camera');
    }

    function showEmpty() {
      stopCamera();
      state.source = null;
      state.mediaType = null;
      refs.empty.hidden = false;
      refs.viewport.hidden = true;
      refs.hud.hidden = true;
      refs.timeline.hidden = true;
      refs.livebar.hidden = true;
      refs.btnSplit.disabled = true;
      refs.btnExport.disabled = true;
      refs.btnExportMenu.disabled = true;
    }

    function toggleLiveRecord() {
      if (state.liveRec) { state.liveRec.stop(); return; }
      if (!state.exportFeatureSupported) return;
      const mimeType = pickSupportedMimeType();
      const tracks = [...refs.canvas.captureStream(30).getVideoTracks()];
      // A playing song (PulseSync) goes into the recording too.
      let destNode = null;
      if (state.music && !state.music.paused) {
        ensureMusicNode();
        destNode = state.audioCtx.createMediaStreamDestination();
        state.gainNode.connect(destNode);
        tracks.push(...destNode.stream.getAudioTracks());
      }
      const rec = new MediaRecorder(new MediaStream(tracks), { mimeType });
      const chunks = [];
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      const t0 = performance.now();
      const timer = setInterval(() => {
        const secs = (performance.now() - t0) / 1000;
        refs.exportLabel.textContent = 'Stop ' + PF.dom.formatTime(secs);
        refs.liveLabel.textContent = 'Recording ' + PF.dom.formatTime(secs) + ' / ' + PF.dom.formatTime(LIMITS.recordSeconds);
        if (secs >= LIMITS.recordSeconds && rec.state === 'recording') rec.stop();
      }, 250);
      rec.onstop = () => {
        clearInterval(timer);
        if (destNode) state.gainNode.disconnect(destNode);
        state.liveRec = null;
        refs.livebar.classList.remove('is-recording');
        refs.btnExport.classList.remove('is-recording');
        refs.btnExportMenu.disabled = false;
        refs.liveLabel.textContent = state.live ? 'Live camera' : '';
        updateExportLabel();
        if (chunks.length) {
          PF.download.blob(new Blob(chunks, { type: mimeType }), `${fileBase()}-camera.${videoExt()}`);
          PF.sketch.toast('Saved ' + fileBase() + '-camera.' + videoExt());
        }
      };
      rec.start(500);
      state.liveRec = rec;
      refs.livebar.classList.add('is-recording');
      refs.btnExport.classList.add('is-recording');
      refs.btnExportMenu.disabled = true;
      refs.exportLabel.textContent = 'Stop 0:00';
    }

    refs.btnCamera.addEventListener('click', () => startCamera('user'));
    refs.btnFlip.addEventListener('click', () => { if (!state.liveRec) startCamera(state.facing === 'user' ? 'environment' : 'user'); });
    refs.btnCamStop.addEventListener('click', showEmpty);
    window.addEventListener('pagehide', stopCamera);

    // --- GIF ----------------------------------------------------------------------------------
    /*
     * GIF is the format every chat app and story plays, so clips can be
     * saved as one too: capture the live canvas at 10 fps at up to 400px,
     * then encode with PF.gif (one shared palette, see utils/gif.js).
     * Video plays its trimmed range (up to 10 s); animated stills and the
     * live camera record for a fixed time.
     */
    async function exportGif(seconds) {
      if (state.exporting || !state.source) return;
      state.exporting = true;
      refs.btnExport.disabled = true;
      refs.btnExportMenu.disabled = true;
      // 10 fps at up to 400px keeps a 10-second clip under the size limits
      // most chat apps put on GIFs, even for grainy footage.
      const fps = 10;
      const k = Math.min(1, 400 / Math.max(refs.canvas.width, refs.canvas.height));
      const gw = Math.max(2, Math.round(refs.canvas.width * k)), gh = Math.max(2, Math.round(refs.canvas.height * k));
      const small = document.createElement('canvas'); small.width = gw; small.height = gh;
      const sctx = small.getContext('2d', { willReadFrequently: true });
      sctx.imageSmoothingQuality = 'high';
      const enc = PF.gif.encoder(gw, gh);
      const fromVideo = state.mediaType === 'video' && !state.live;
      let span = seconds;
      if (fromVideo) {
        // The clip plays at the chosen speed, so its real length is the
        // source span divided by the speed.
        span = Math.min(LIMITS.gifSeconds, Math.max(0.2, (state.trimEnd - state.trimStart) / state.speed));
        refs.video.currentTime = state.trimStart;
        await refs.video.play().catch(() => {});
        setPlayIcon(true);
      }
      const frames = Math.max(2, Math.round(span * fps));
      await new Promise((resolve) => {
        let n = 0;
        const timer = setInterval(() => {
          sctx.drawImage(refs.canvas, 0, 0, gw, gh);
          enc.add(sctx.getImageData(0, 0, gw, gh));
          n++;
          refs.exportLabel.textContent = `GIF frames ${Math.round((n / frames) * 100)}%`;
          if (n >= frames || (fromVideo && (refs.video.ended || refs.video.currentTime >= state.trimEnd))) { clearInterval(timer); resolve(); }
        }, 1000 / fps);
      });
      if (fromVideo) refs.video.pause();
      try {
        const blob = await enc.finish(Math.round(100 / fps), (p) => { refs.exportLabel.textContent = `Making GIF ${Math.round(p * 100)}%`; });
        PF.download.blob(blob, `${fileBase()}.gif`);
        PF.sketch.toast(`Saved ${fileBase()}.gif (${(blob.size / 1048576).toFixed(1)} MB)`);
      } catch (err) {
        PF.sketch.toast('Couldn’t make the GIF: ' + ((err && err.message) || 'unknown error'), { warn: true });
      }
      state.exporting = false;
      refs.btnExport.disabled = false;
      refs.btnExportMenu.disabled = false;
      updateExportLabel();
    }

    function doExport() {
      if (!state.source || refs.btnExport.disabled) return;
      closeExportMenu();
      if (state.live) toggleLiveRecord();
      else if (state.mediaType === 'video') exportVideo();
      else exportImage();
    }
    refs.btnExport.addEventListener('click', doExport);

    // Export options menu
    function buildExportMenu() {
      const m = refs.exportMenu;
      m.innerHTML = '';
      const item = (html, onClick, extra) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'menu-item'; b.innerHTML = html;
        if (extra) Object.entries(extra).forEach(([k, v]) => b.setAttribute(k, v));
        b.addEventListener('click', () => { onClick(); });
        m.appendChild(b);
        return b;
      };
      // Effects that draw text (Terminal) can hand over the frame as text.
      function textItems() {
        if (typeof mod.textExport !== 'function') return;
        const get = () => { const t = mod.textExport(); if (!t || !t.trim()) { PF.sketch.toast('No text in this frame yet.', { warn: true }); return null; } return t; };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          item(ic('copy') + '<span>Copy as text</span>', () => {
            closeExportMenu();
            const t = get(); if (!t) return;
            navigator.clipboard.writeText(t).then(() => PF.sketch.toast('Copied the text art.'), () => PF.sketch.toast('Couldn’t copy: the browser blocked it.', { warn: true }));
          });
        }
        item(ic('download') + '<span>Save as .txt</span>', () => {
          closeExportMenu();
          const t = get(); if (!t) return;
          PF.download.blob(new Blob([t], { type: 'text/plain;charset=utf-8' }), `${fileBase()}.txt`);
          PF.sketch.toast(`Saved ${fileBase()}.txt`);
        });
      }
      if (state.mediaType === 'video') {
        if (state.live) item(ic('download') + '<span>Record 5 seconds as GIF</span>', () => { closeExportMenu(); exportGif(5); });
        else item(ic('download') + `<span>Save as GIF (up to ${LIMITS.gifSeconds} s of the trim)</span>`, () => { closeExportMenu(); exportGif(LIMITS.gifSeconds); });
        item(ic('camera') + '<span>Save this frame as PNG</span>', () => { closeExportMenu(); saveFrame(); });
        if (canCopyImage) item(ic('copy') + '<span>Copy this frame</span>', () => { closeExportMenu(); copyImage(); });
        textItems();
        if (!state.exportFeatureSupported) {
          const note = document.createElement('p'); note.className = 'menu-note';
          note.textContent = 'This browser can’t record video, so video export is off. Frames still work.';
          m.appendChild(note);
        }
      } else {
        const head = document.createElement('p'); head.className = 'menu-note'; head.textContent = 'Save as';
        m.appendChild(head);
        Object.keys(FORMATS).forEach((k) => {
          item(`<span class="menu-check">${state.format === k ? '✓' : ''}</span><span>${FORMATS[k].label}</span>`, () => {
            state.format = k;
            updateExportLabel();
            buildExportMenu();
          }, { role: 'menuitemradio', 'aria-checked': state.format === k ? 'true' : 'false' });
        });
        const hr = document.createElement('hr'); m.appendChild(hr);
        if (canCopyImage) item(ic('copy') + '<span>Copy to clipboard</span>', () => { closeExportMenu(); copyImage(); });
        textItems();
        if (isAnimated() && state.exportFeatureSupported) {
          const ext = videoExt().toUpperCase();
          if (state.music && isFinite(state.music.duration)) {
            const secs = Math.max(1, Math.min(LIMITS.recordSeconds, Math.round(state.music.duration)));
            item(ic('camera') + `<span>Record ${secs} s with the song as ${ext}</span>`, () => { closeExportMenu(); recordClip(secs, true); });
          }
          item(ic('camera') + `<span>Record 6 seconds as ${ext}</span>`, () => { closeExportMenu(); recordClip(6, false); });
          item(ic('download') + '<span>Record 4 seconds as GIF</span>', () => { closeExportMenu(); exportGif(4); });
        }
      }
    }
    function openExportMenu() {
      buildExportMenu();
      refs.exportMenu.hidden = false;
      refs.btnExportMenu.setAttribute('aria-expanded', 'true');
      const first = refs.exportMenu.querySelector('button');
      if (first) first.focus();
    }
    function closeExportMenu() {
      refs.exportMenu.hidden = true;
      refs.btnExportMenu.setAttribute('aria-expanded', 'false');
    }
    refs.btnExportMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      if (refs.exportMenu.hidden) openExportMenu(); else closeExportMenu();
    });
    document.addEventListener('click', (e) => {
      if (!refs.exportMenu.hidden && !e.target.closest('.export-group')) closeExportMenu();
    });

    // --- File loading ---------------------------------------------------------------------------
    const acceptParts = [];
    if (mod.accepts.includes('image')) acceptParts.push('image/png', 'image/jpeg', 'image/webp', 'image/gif');
    if (mod.accepts.includes('video')) acceptParts.push('video/mp4', 'video/webm', 'video/quicktime');
    refs.fileInput.accept = acceptParts.join(',');

    function setImageSource(drawable, w, h) {
      if (Math.max(w, h) > MAX_IMAGE_DIM) {
        const s = MAX_IMAGE_DIM / Math.max(w, h);
        w = Math.round(w * s); h = Math.round(h * s);
      }
      const src = document.createElement('canvas');
      src.width = w; src.height = h;
      src.getContext('2d').drawImage(drawable, 0, 0, w, h);
      stopCamera();
      if (!refs.video.paused) refs.video.pause();
      state.source = src;
      state.mediaType = 'image';
      refs.canvas.width = w;
      refs.canvas.height = h;
    }

    async function loadVideo(file) {
      // Deliberately not revoking the old object URL until a new one
      // replaces it: a <video> keeps reading from src while it plays/seeks.
      stopCamera();
      if (refs.video.src && refs.video.src.startsWith('blob:')) URL.revokeObjectURL(refs.video.src);
      refs.video.src = URL.createObjectURL(file);
      // A new src resets playbackRate to the default, so the chosen speed
      // is kept as the default too.
      refs.video.defaultPlaybackRate = state.speed;
      refs.video.playbackRate = state.speed;
      await new Promise((resolve, reject) => {
        refs.video.onloadedmetadata = resolve;
        refs.video.onerror = () => reject(new Error('This video format can’t be decoded by your browser.'));
      });
      let w = refs.video.videoWidth, h = refs.video.videoHeight;
      if (Math.max(w, h) > MAX_VIDEO_DIM) {
        const s = MAX_VIDEO_DIM / Math.max(w, h);
        w = Math.round(w * s); h = Math.round(h * s);
      }
      refs.canvas.width = w;
      refs.canvas.height = h;
      state.source = refs.video;
      state.mediaType = 'video';
      state.duration = refs.video.duration;
      if (!isFinite(state.duration) || state.duration > LIMITS.videoMinutes * 60) {
        refs.video.removeAttribute('src');
        throw new Error(isFinite(state.duration)
          ? `That video is ${Math.round(state.duration / 60)} minutes long. The limit is ${LIMITS.videoMinutes}: trim it first.`
          : 'That video has no fixed length, so it can’t be opened.');
      }
      // Short clips are the point: start with a 5-second clip (or the whole
      // video if it is shorter) that can be dragged along the filmstrip.
      state.trimStart = 0;
      state.trimEnd = Math.min(state.duration, CLIP_DEFAULT * state.speed);
      if (state.duration > state.trimEnd + 0.05) {
        PF.sketch.toast(`Using a ${CLIP_DEFAULT}-second clip. Drag the window on the filmstrip to pick the part, or choose another length.`);
      }
      refs.rScrub.max = Math.round(state.duration * 10);
      syncTrimReadouts();
      refs.video.currentTime = 0;
      // After the workspace (and so the timeline) is shown, so the strip
      // knows its real width.
      const stripUrl = refs.video.src;
      setTimeout(() => buildFilmstrip(stripUrl), 60);
    }

    function showWorkspace(label) {
      const isVideo = state.mediaType === 'video';
      // Points placed on a previous picture would land in the wrong spots.
      // Clearing is one undoable step, so Undo brings them back if wanted.
      if (mod.pins && PF.fx.parsePins(state.params[mod.pins.key]).length) {
        state.params[mod.pins.key] = '';
        commit();
        updatePinsRow();
      }
      refs.empty.hidden = true;
      refs.viewport.hidden = false;
      refs.hud.hidden = false;
      refs.timeline.hidden = !isVideo || state.live;
      refs.livebar.hidden = !state.live;
      refs.btnSplit.disabled = false;
      refs.btnExport.disabled = isVideo ? !state.exportFeatureSupported : false;
      refs.btnExportMenu.disabled = false;
      refs.hudInfo.textContent = `${label}, ${refs.canvas.width} × ${refs.canvas.height} px`;
      updateExportLabel();
      state.fitMode = true;
      applyTransform();
      applySplit();
      renderOnce();
      refs.btnExport.focus({ preventScroll: true });
    }

    async function handleFile(file) {
      if (!file) return;
      const isVideo = file.type.startsWith('video/');
      const isImage = file.type.startsWith('image/');
      if (!isVideo && !isImage) { PF.sketch.toast('That file isn’t an image or video. Try a PNG, JPG, WebP, MP4 or WebM.', { warn: true }); return; }
      if (isVideo && !mod.accepts.includes('video')) { PF.sketch.toast(mod.name + ' works on still images only.', { warn: true }); return; }
      if (isImage && !mod.accepts.includes('image')) { PF.sketch.toast(mod.name + ' works on video only.', { warn: true }); return; }
      const mb = file.size / 1048576;
      if (isImage && mb > LIMITS.imageMB) { PF.sketch.toast(`That image is ${mb.toFixed(0)} MB. The limit is ${LIMITS.imageMB} MB: save a smaller copy or a JPG and try again.`, { warn: true }); return; }
      if (isVideo && mb > LIMITS.videoMB) { PF.sketch.toast(`That video is ${mb.toFixed(0)} MB. The limit is ${LIMITS.videoMB} MB: trim or compress it first.`, { warn: true }); return; }
      try {
        if (isVideo) {
          await loadVideo(file);
        } else {
          const img = await PF.canvas.loadImageFile(file);
          if (img.naturalWidth * img.naturalHeight > LIMITS.imageMegapixels * 1e6) {
            throw new Error(`That image is ${Math.round(img.naturalWidth * img.naturalHeight / 1e6)} megapixels. The limit is ${LIMITS.imageMegapixels}: resize it first.`);
          }
          setImageSource(img, img.naturalWidth, img.naturalHeight);
        }
        showWorkspace(file.name.length > 28 ? file.name.slice(0, 25) + '…' : file.name);
      } catch (err) {
        PF.sketch.toast((err && err.message) || 'Couldn’t open that file.', { warn: true });
      }
    }

    async function loadSample() {
      // Wait for the handwriting font so the doodle's caption renders in it.
      if (document.fonts && document.fonts.load) {
        try { await document.fonts.load('700 30px Kalam'); } catch (e) { /* fall back silently */ }
      }
      const c = document.createElement('canvas');
      c.width = 1200; c.height = 900;
      PF.sketch.drawDoodle(c.getContext('2d'), c.width, c.height);
      setImageSource(c, c.width, c.height);
      showWorkspace('Sample doodle');
    }

    PF.dom.wireFileDrop(refs.dropzone, refs.fileInput, handleFile);
    refs.btnSample.addEventListener('click', loadSample);
    if (surprise) loadSample();
    refs.btnOpen.addEventListener('click', () => refs.fileInput.click());

    // Drop a new file anywhere on the stage, even once something is loaded.
    let dragDepth = 0;
    refs.stage.addEventListener('dragenter', (e) => {
      if (!state.source || !e.dataTransfer || !Array.from(e.dataTransfer.types).includes('Files')) return;
      dragDepth++;
      refs.dropVeil.hidden = false;
    });
    refs.stage.addEventListener('dragleave', () => {
      if (--dragDepth <= 0) { dragDepth = 0; refs.dropVeil.hidden = true; }
    });
    refs.stage.addEventListener('dragover', (e) => { if (state.source) e.preventDefault(); });
    refs.stage.addEventListener('drop', (e) => {
      if (!state.source) return;
      e.preventDefault();
      dragDepth = 0;
      refs.dropVeil.hidden = true;
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleFile(f);
    });

    // Paste an image from the clipboard (screenshots, copied images).
    window.addEventListener('paste', (e) => {
      if (isTypingTarget(document.activeElement)) return;
      const items = (e.clipboardData && e.clipboardData.files) || [];
      const f = Array.from(items).find((x) => x.type.startsWith('image/') || x.type.startsWith('video/'));
      if (f) { e.preventDefault(); handleFile(f); }
    });

    // --- Tool switcher: carry the image to the next tool --------------------------------------
    /**
     * PROBLEM: each tool is its own page, so navigating would normally
     * drop the user's image and make them pick the file again.
     * SOLUTION: stash the working-resolution source in sessionStorage as a
     * data URL right before navigating, and pick it up on the next page's
     * mount. PNG first (lossless); if that busts the ~5 MB storage quota,
     * fall back to a high-quality JPEG. Video can't be handed off this way
     * (its object URL dies with the page), so it simply isn't carried over.
     */
    refs.toolSwitch.addEventListener('change', () => {
      const next = refs.toolSwitch.value;
      // A live camera reopens on the next tool (the browser remembers the
      // permission for this site, so usually without asking again).
      if (state.live) { try { sessionStorage.setItem('pf:camera', state.facing); } catch (e) { /* ignore */ } }
      if (state.mediaType === 'image' && state.source) {
        try {
          sessionStorage.setItem(HANDOFF_KEY, state.source.toDataURL('image/png'));
        } catch (e) {
          try { sessionStorage.setItem(HANDOFF_KEY, state.source.toDataURL('image/jpeg', 0.92)); } catch (e2) { /* too big: skip */ }
        }
      }
      location.href = '../' + next + '/index.html';
    });

    function pickUpHandoff() {
      let cam = null;
      try { cam = sessionStorage.getItem('pf:camera'); sessionStorage.removeItem('pf:camera'); } catch (e) { /* ignore */ }
      if (cam && canCamera) { startCamera(cam); return; }
      let data = null;
      try { data = sessionStorage.getItem(HANDOFF_KEY); sessionStorage.removeItem(HANDOFF_KEY); } catch (e) { return; }
      if (!data || !mod.accepts.includes('image')) return;
      const img = new Image();
      img.onload = () => { setImageSource(img, img.naturalWidth, img.naturalHeight); showWorkspace('Carried over'); };
      img.src = data;
    }

    // --- Header actions ----------------------------------------------------------------------------
    refs.btnUndo.addEventListener('click', () => restore(hist.undo()));
    refs.btnRedo.addEventListener('click', () => restore(hist.redo()));
    refs.btnRandom.addEventListener('click', randomize);
    refs.btnShare.addEventListener('click', async () => {
      const url = buildShareUrl(mod, state.params);
      try {
        await navigator.clipboard.writeText(url);
        PF.sketch.toast('Link copied. It opens ' + mod.name + ' with these exact settings.');
      } catch (e) {
        window.prompt('Copy this link:', url);
      }
    });

    function openShortcuts() {
      if (refs.shortcuts.showModal) refs.shortcuts.showModal();
      else refs.shortcuts.setAttribute('open', '');
    }

    // --- Video timeline --------------------------------------------------------------------------------
    /*
     * PROBLEM: two "trim in / trim out" sliders are fiddly for the short
     * clips people actually make, and give no idea of what is in the video.
     * SOLUTION: a filmstrip of thumbnails with a clip WINDOW on it. Length
     * chips (1-5 s, or Full) size the window in output seconds, the speed
     * chips (0.25x-2x) set the playback rate, and the window is dragged
     * along the strip to pick the part; its edges fine-tune it. At 2x a
     * 5-second clip covers 10 seconds of the video, at 0.25x just 1.25.
     */
    const fmtClip = (t) => {
      if (!isFinite(t) || t < 0) t = 0;
      const m = Math.floor(t / 60), sec = t - m * 60;
      return m + ':' + (sec < 10 ? '0' : '') + sec.toFixed(1);
    };
    const outLength = () => (state.trimEnd - state.trimStart) / state.speed;
    function makeChips(host, items, label, onPick) {
      return items.map((v) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'btn chip'; b.textContent = label(v);
        b.addEventListener('click', () => onPick(v));
        host.appendChild(b);
        return b;
      });
    }
    const speedBtns = makeChips(refs.speedChips, SPEEDS, (v) => (v < 1 ? String(v).replace(/^0/, '') : v) + '×', setSpeed);
    const lenBtns = makeChips(refs.lenChips, [...LENGTHS, 0], (v) => (v ? v + 's' : 'Full'), setClipLength);
    speedBtns.forEach((b, i) => { b.title = SPEEDS[i] < 1 ? 'Slow motion' : SPEEDS[i] > 1 ? 'Fast forward' : 'Normal speed'; });
    lenBtns[lenBtns.length - 1].title = `The whole video (up to ${LIMITS.exportSeconds / 60} minutes of output)`;

    // Moves/resizes the clip window, keeping it inside the video and within
    // the export limit (measured in output seconds).
    function setWindow(start, end) {
      const d = state.duration;
      const minSpan = Math.min(d, 0.2 * state.speed), maxSpan = Math.min(d, LIMITS.exportSeconds * state.speed);
      let span = Math.max(minSpan, Math.min(maxSpan, end - start));
      start = Math.max(0, Math.min(d - span, start));
      state.trimStart = start;
      state.trimEnd = Math.min(d, start + span);
      syncTrimReadouts();
    }
    function setClipLength(n) {
      if (state.mediaType !== 'video' || state.exporting) return;
      if (!n) setWindow(0, state.duration);
      else setWindow(state.trimStart, state.trimStart + n * state.speed);
      refs.video.currentTime = state.trimStart;
    }
    function setSpeed(v) {
      // Changing speed mid-export would change the recording's timing.
      if (state.exporting) { PF.sketch.toast('Wait for the export to finish before changing speed.'); return; }
      const keep = outLength();
      state.speed = v;
      refs.video.defaultPlaybackRate = v;
      refs.video.playbackRate = v;
      if (state.mediaType === 'video' && state.duration) {
        // Keep the clip the same length in output seconds.
        setWindow(state.trimStart, state.trimStart + keep * v);
      } else syncTrimReadouts();
    }
    function syncTrimReadouts() {
      const out = outLength();
      refs.vClip.textContent = `${fmtClip(state.trimStart)} – ${fmtClip(state.trimEnd)} · ${out.toFixed(1)} s`;
      speedBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(SPEEDS[i] === state.speed)));
      const full = state.trimStart <= 0.01 && state.trimEnd >= state.duration - 0.01 && out > LENGTHS[LENGTHS.length - 1] + 0.05;
      lenBtns.forEach((b, i) => {
        const n = i < LENGTHS.length ? LENGTHS[i] : 0;
        b.setAttribute('aria-pressed', String(n ? Math.abs(out - n) < 0.05 : full));
      });
      const d = state.duration || 1;
      const l = (state.trimStart / d) * 100, r = (state.trimEnd / d) * 100;
      refs.trimWindow.style.left = l + '%';
      refs.trimWindow.style.width = (r - l) + '%';
      refs.trimShadeL.style.width = l + '%';
      refs.trimShadeR.style.left = r + '%';
      refs.trimWindow.setAttribute('aria-valuemin', '0');
      refs.trimWindow.setAttribute('aria-valuemax', String(Math.round(d * 10) / 10));
      refs.trimWindow.setAttribute('aria-valuenow', String(Math.round(state.trimStart * 10) / 10));
      refs.trimWindow.setAttribute('aria-valuetext', `${fmtClip(state.trimStart)} to ${fmtClip(state.trimEnd)}`);
    }

    // Filmstrip thumbnails come from a second, hidden <video> on the same
    // file, so building them never moves the main playhead.
    let stripToken = 0;
    async function buildFilmstrip(url) {
      const token = ++stripToken;
      const c = refs.filmstrip;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = Math.max(60, refs.trimmer.clientWidth || 600), H = 44;
      c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
      const x = c.getContext('2d');
      x.fillStyle = '#1b1a18'; x.fillRect(0, 0, c.width, c.height);
      const v = document.createElement('video');
      v.muted = true; v.preload = 'auto'; v.playsInline = true; v.src = url;
      try {
        await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = rej; });
      } catch (e) { return; }
      const ar = (v.videoWidth / v.videoHeight) || 1.6;
      const tw = H * dpr * ar;
      const n = Math.max(1, Math.ceil(c.width / tw));
      for (let i = 0; i < n; i++) {
        if (token !== stripToken) return;
        const t = Math.min(state.duration - 0.05, ((i + 0.5) / n) * state.duration);
        await new Promise((res) => {
          const done = () => { v.removeEventListener('seeked', done); res(); };
          v.addEventListener('seeked', done);
          v.currentTime = Math.max(0, t);
          setTimeout(done, 1500);
        });
        if (token !== stripToken) return;
        x.drawImage(v, i * tw, 0, tw, c.height);
      }
      v.removeAttribute('src'); v.load();
    }

    // Dragging: the window body moves the clip, the grips move one edge.
    let drag = null;
    refs.trimmer.addEventListener('pointerdown', (e) => {
      if (state.mediaType !== 'video' || state.exporting) return;
      const rect = refs.trimmer.getBoundingClientRect();
      const tAt = (cx) => ((cx - rect.left) / rect.width) * state.duration;
      const mode = e.target === refs.trimGripL ? 'l' : e.target === refs.trimGripR ? 'r'
        : e.target === refs.trimWindow ? 'move' : 'jump';
      if (mode === 'jump') {
        // Clicking the strip outside the window centers the window there.
        const span = state.trimEnd - state.trimStart;
        setWindow(tAt(e.clientX) - span / 2, tAt(e.clientX) + span / 2);
        refs.video.currentTime = state.trimStart;
      }
      drag = { mode: mode === 'jump' ? 'move' : mode, t0: tAt(e.clientX), s0: state.trimStart, e0: state.trimEnd, tAt };
      refs.trimmer.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    refs.trimmer.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dt = drag.tAt(e.clientX) - drag.t0;
      if (drag.mode === 'move') setWindow(drag.s0 + dt, drag.e0 + dt);
      else if (drag.mode === 'l') setWindow(Math.min(drag.s0 + dt, drag.e0 - 0.2 * state.speed), drag.e0);
      else setWindow(drag.s0, drag.e0 + dt);
      refs.video.currentTime = drag.mode === 'r' ? Math.max(state.trimStart, state.trimEnd - 0.05) : state.trimStart;
    });
    const endDrag = () => { drag = null; };
    refs.trimmer.addEventListener('pointerup', endDrag);
    refs.trimmer.addEventListener('pointercancel', endDrag);
    refs.trimWindow.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (state.exporting) return;
      const step = (e.shiftKey ? 1 : 0.1) * (e.key === 'ArrowLeft' ? -1 : 1);
      setWindow(state.trimStart + step, state.trimEnd + step);
      refs.video.currentTime = state.trimStart;
      e.preventDefault();
      e.stopPropagation();
    });
    let stripTimer = 0;
    window.addEventListener('resize', () => {
      clearTimeout(stripTimer);
      stripTimer = setTimeout(() => {
        if (state.mediaType === 'video' && !state.live && refs.video.src) buildFilmstrip(refs.video.src);
      }, 300);
    });

    function updateScrubUI() {
      refs.rScrub.value = Math.round(refs.video.currentTime * 10);
      PF.sketch.syncRange(refs.rScrub);
      refs.vScrub.textContent = PF.dom.formatTime(refs.video.currentTime) + ' / ' + PF.dom.formatTime(state.duration);
      refs.trimHead.style.left = ((refs.video.currentTime / (state.duration || 1)) * 100) + '%';
    }
    function setPlayIcon(playing) {
      refs.btnPlay.innerHTML = ic(playing ? 'pause' : 'play');
      refs.btnPlay.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    }
    async function togglePlay() {
      if (state.mediaType !== 'video' || state.exporting || state.live) return;
      ensureAudioGraph();
      if (state.audioCtx.state === 'suspended') await state.audioCtx.resume();
      refs.video.muted = false;
      if (refs.video.paused) {
        if (refs.video.currentTime < state.trimStart || refs.video.currentTime >= state.trimEnd) refs.video.currentTime = state.trimStart;
        await refs.video.play().catch(() => {});
        setPlayIcon(true);
        if (state.music) { ensureMusicNode(); state.music.play().catch(() => {}); setMusicIcon(true); }
      } else {
        refs.video.pause();
        if (state.music) { state.music.pause(); setMusicIcon(false); }
      }
    }

    refs.rScrub.addEventListener('input', () => { refs.video.currentTime = Number(refs.rScrub.value) / 10; });
    refs.video.addEventListener('timeupdate', () => {
      if (!state.exporting && refs.video.currentTime >= state.trimEnd) refs.video.currentTime = state.trimStart;
    });
    refs.video.addEventListener('pause', () => setPlayIcon(false));
    refs.btnPlay.addEventListener('click', togglePlay);

    // --- Keyboard shortcuts ------------------------------------------------------------------------------
    document.addEventListener('keydown', (e) => {
      const mod1 = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();

      if (mod1 && k === 's') { e.preventDefault(); doExport(); return; }
      if (mod1 && k === 'o') { e.preventDefault(); refs.fileInput.click(); return; }
      if (isTypingTarget(e.target)) return;
      if (mod1 && k === 'z') { e.preventDefault(); restore(e.shiftKey ? hist.redo() : hist.undo()); return; }
      if (mod1 && k === 'y') { e.preventDefault(); restore(hist.redo()); return; }
      if (mod1 || e.altKey) return;

      if (e.key === 'Escape') {
        // Closing the menu is all Escape does then (it doesn't also drop
        // the selected layer).
        if (!refs.exportMenu.hidden) e.stopImmediatePropagation();
        closeExportMenu();
        return;
      }
      if (e.key === '?') { openShortcuts(); return; }
      if (k === 'r') { randomize(); return; }
      if (!state.source) return;
      if (k === 's') { toggleSplit(); return; }
      if (k === 'b' && !e.repeat) { state.peek = true; applySplit(); return; }
      if (k === 'f') { state.fitMode = true; applyTransform(); return; }
      if (k === '1') { state.fitMode = false; state.zoom = 1; state.panX = 0; state.panY = 0; applyTransform(); return; }
      if (e.key === '+' || e.key === '=') { zoomStep(1); return; }
      if (e.key === '-' || e.key === '_') { zoomStep(-1); return; }
      if (e.key === ' ' && state.mediaType === 'video' && e.target.tagName !== 'BUTTON') { e.preventDefault(); togglePlay(); }
    });
    document.addEventListener('keyup', (e) => {
      if (e.key.toLowerCase() === 'b' && state.peek) { state.peek = false; applySplit(); }
    });

    // --- The one continuous loop that drives video preview + export --------------------------------------
    function tick(now) {
      if (state.mediaType === 'image' && isAnimated()) {
        analyseAudio(); // a song can drive beat-reactive effects on stills
        renderOnce(now); // the original is a still, so the split overlay needs no redraw
      } else if (state.mediaType === 'video') {
        if (state.live) drawLive();
        analyseAudio();
        renderOnce(now);
        if (state.split || state.peek) drawOriginal();
        if (!state.live) updateScrubUI();
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);

    // Layers: pictures, stickers and text on top, each with its own effect
    // (js/utils/layers.js). Exports read the canvas, so they include them.
    if (PF.Layers) {
      layers = PF.Layers.create({
        canvas: refs.canvas, artboard: refs.artboard,
        mainId: mod.id, mainName: mod.name,
        hasSource: () => !!state.source,
        source: () => state.source,
        isVideo: () => state.mediaType === 'video',
        request: requestLayers,
        // A layer's effect may start or stop animating: the export menu
        // offers video/GIF for animated stills, so it is rebuilt.
        onAnimated: () => { updateExportLabel(); requestPreview(); },
      });
    }

    // Image mode: the original only needs redrawing when the source
    // changes, which applySplit() already handles.
    buildRail();
    if (mod.pins) refs.viewport.classList.add('pins-mode');
    updateHistoryButtons();
    pickUpHandoff();
  }

  return { mount };
})();
