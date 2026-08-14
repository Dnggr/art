/**
 * studio-engine.js
 *
 * ARCHITECTURE OVERVIEW
 * One generic engine drives all 11 (and counting) effect tool pages. Each
 * tool's HTML file is just a boilerplate shell that loads this file plus
 * one effect module, then calls `PF.Studio.mount('effect-id')`. Everything
 * a specific tool page needs -- the upload zone, the param controls, the
 * live preview loop, the trim timeline, export -- is built here FROM the
 * effect's registered schema (see registry.js), not hand-written per page.
 *
 * RENDER MODEL: images are event-driven (re-render only when a param
 * changes, coalesced through rafThrottle); video runs one continuous
 * requestAnimationFrame loop for the tool's whole lifetime, so param
 * controls never need to explicitly trigger a redraw in video mode -- the
 * next frame just picks up whatever the state currently is. This is the
 * same split the original photo-editor.js/video-editor.js used, just
 * generalized to work for any registered effect instead of one hardcoded
 * set of adjustments.
 */
window.PF = window.PF || {};

PF.Studio = (function () {
  const MAX_IMAGE_DIM = 1800; // images are event-driven, can afford a larger working size
  const MAX_VIDEO_DIM = 720;  // video re-runs the effect every frame, so this stays smaller

  // --- Feature detection for video export --------------------------------------------
  function pickSupportedMimeType() {
    const candidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    if (!window.MediaRecorder) return null;
    return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || null;
  }

  // --- Rendering ------------------------------------------------------------------------
  function renderOnce(mod, state, refs, timeMs) {
    if (!state.source) return;
    const ctx = refs.canvas.getContext('2d');
    const w = refs.canvas.width, h = refs.canvas.height;
    try {
      mod.apply(ctx, state.source, w, h, state.params, timeMs != null ? timeMs : performance.now());
    } catch (err) {
      // An effect throwing shouldn't be able to kill the render loop for
      // the rest of the session -- log it and just skip this one frame.
      console.error('[PixelForge] effect "' + mod.id + '" threw during apply():', err);
    }
  }

  function updateScrubUI(state, refs) {
    refs.rScrub.value = Math.round(refs.video.currentTime * 10);
    refs.vScrub.textContent = PF.dom.formatTime(refs.video.currentTime) + ' / ' + PF.dom.formatTime(state.duration);
  }

  function syncTrimReadouts(state, refs) {
    refs.vTrimStart.textContent = PF.dom.formatTime(state.trimStart);
    refs.vTrimEnd.textContent = PF.dom.formatTime(state.trimEnd);
  }

  // --- Rail: param controls, built from the effect's schema -----------------------------
  function renderControl(param, state, refs, onChange) {
    const field = document.createElement('div');
    field.className = 'param-field';

    if (param.type === 'range') {
      const row = document.createElement('div'); row.className = 'param-row';
      const label = document.createElement('label'); label.textContent = param.label;
      const readout = document.createElement('span'); readout.className = 'readout'; readout.textContent = state.params[param.key];
      row.append(label, readout);
      const input = document.createElement('input');
      input.type = 'range'; input.min = param.min; input.max = param.max; input.step = param.step || 1;
      input.value = state.params[param.key];
      input.addEventListener('input', () => {
        state.params[param.key] = Number(input.value);
        readout.textContent = input.value;
        onChange();
      });
      field.append(row, input);
      refs.controlEls[param.key] = { input, readout };

    } else if (param.type === 'toggle') {
      const row = document.createElement('div'); row.className = 'param-row';
      const label = document.createElement('label'); label.textContent = param.label;
      const toggle = document.createElement('label'); toggle.className = 'toggle';
      const input = document.createElement('input'); input.type = 'checkbox'; input.checked = !!state.params[param.key];
      const track = document.createElement('span'); track.className = 'toggle-track';
      toggle.append(input, track);
      input.addEventListener('change', () => { state.params[param.key] = input.checked; onChange(); });
      row.append(label, toggle);
      field.append(row);
      refs.controlEls[param.key] = { input };

    } else if (param.type === 'select') {
      const label = document.createElement('label'); label.textContent = param.label;
      const select = document.createElement('select');
      select.style.cssText = 'width:100%;margin-top:6px;';
      param.options.forEach((opt) => {
        const o = document.createElement('option'); o.value = opt; o.textContent = opt;
        select.appendChild(o);
      });
      select.value = state.params[param.key];
      select.addEventListener('change', () => { state.params[param.key] = select.value; onChange(); });
      field.append(label, select);
      refs.controlEls[param.key] = { input: select };

    } else if (param.type === 'color') {
      const label = document.createElement('label'); label.textContent = param.label;
      const input = document.createElement('input'); input.type = 'color'; input.value = state.params[param.key];
      input.style.cssText = 'margin-top:6px;width:100%;';
      input.addEventListener('input', () => { state.params[param.key] = input.value; onChange(); });
      field.append(label, input);
      refs.controlEls[param.key] = { input };
    }

    return field;
  }

  function buildRail(mod, state, refs, onChange) {
    refs.rail.innerHTML = '';
    refs.controlEls = {};

    if (mod.presets) {
      const section = document.createElement('div'); section.className = 'rail-section';
      const h4 = document.createElement('h4'); h4.textContent = 'Presets';
      const row = document.createElement('div'); row.className = 'preset-row';
      Object.keys(mod.presets).forEach((name) => {
        const btn = document.createElement('button');
        btn.className = 'btn'; btn.textContent = name;
        btn.addEventListener('click', () => {
          Object.assign(state.params, mod.presets[name]);
          syncControlsToParams(mod, state, refs);
          onChange();
        });
        row.appendChild(btn);
      });
      section.append(h4, row);
      refs.rail.appendChild(section);
    }

    const controls = document.createElement('div'); controls.className = 'rail-section';
    const h4 = document.createElement('h4'); h4.textContent = 'Controls';
    controls.appendChild(h4);

    // Two consecutive 'color' params (e.g. ink+paper, shadow+highlight) are
    // paired side by side instead of stacking full-width -- purely a
    // layout nicety, so this loop needs manual index control instead of a
    // plain forEach.
    let i = 0;
    while (i < mod.params.length) {
      const p = mod.params[i];
      const next = mod.params[i + 1];
      if (p.type === 'color' && next && next.type === 'color') {
        const pair = document.createElement('div'); pair.className = 'param-color-pair';
        pair.append(renderControl(p, state, refs, onChange), renderControl(next, state, refs, onChange));
        controls.appendChild(pair);
        i += 2;
      } else {
        controls.appendChild(renderControl(p, state, refs, onChange));
        i += 1;
      }
    }
    refs.rail.appendChild(controls);
  }

  function syncControlsToParams(mod, state, refs) {
    mod.params.forEach((p) => {
      const el = refs.controlEls[p.key];
      if (!el) return;
      const v = state.params[p.key];
      if (p.type === 'toggle') el.input.checked = !!v;
      else el.input.value = v;
      if (el.readout) el.readout.textContent = v;
    });
  }

  // --- Audio graph for video preview + export (see original video-editor.js
  // for the fuller write-up of why a GainNode is required just to keep the
  // element audible once createMediaElementSource takes over its output). ---
  function ensureAudioGraph(state, refs) {
    if (state.audioCtx) return;
    state.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const sourceNode = state.audioCtx.createMediaElementSource(refs.video);
    state.gainNode = state.audioCtx.createGain();
    sourceNode.connect(state.gainNode);
    state.gainNode.connect(state.audioCtx.destination);
  }

  // --- Export -----------------------------------------------------------------------------
  async function exportImage(mod, state, refs) {
    renderOnce(mod, state, refs); // make sure the canvas reflects the current params
    const blob = await PF.download.canvasToBlob(refs.canvas, 'image/png');
    PF.download.blob(blob, `pixelforge-${mod.id}.png`);
  }

  /**
   * PROBLEM: there's no server-side encoder here, so a lossless trim isn't
   * possible -- SOLUTION (same as the original video editor): play the
   * trimmed range back in real time and re-encode it live via
   * MediaRecorder. The one thing that's DIFFERENT from the original video
   * editor: because the continuous render loop (see startTicker below)
   * already redraws the canvas with the current effect applied every
   * single frame regardless of whether we're exporting, this function
   * doesn't need any special per-frame drawing logic of its own -- it just
   * has to play the video and capture whatever the already-running loop
   * puts on the canvas.
   */
  async function exportVideo(mod, state, refs) {
    if (!state.exportFeatureSupported) return;
    ensureAudioGraph(state, refs);
    if (state.audioCtx.state === 'suspended') await state.audioCtx.resume();

    state.exporting = true;
    refs.btnExport.disabled = true;
    refs.btnExport.textContent = 'Exporting…';

    const canvasStream = refs.canvas.captureStream(30);
    const destNode = state.audioCtx.createMediaStreamDestination();
    state.gainNode.connect(destNode); // fan out audio to the recorder without disturbing live monitoring

    const mixedStream = new MediaStream([...canvasStream.getVideoTracks(), ...destNode.stream.getAudioTracks()]);
    const mimeType = pickSupportedMimeType();
    const recorder = new MediaRecorder(mixedStream, { mimeType });
    const chunks = [];
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const stopped = new Promise((resolve) => { recorder.onstop = resolve; });

    refs.video.currentTime = state.trimStart;
    refs.video.muted = false;
    recorder.start();
    await refs.video.play().catch(() => {});

    function checkEnd() {
      if (refs.video.currentTime >= state.trimEnd || refs.video.ended) {
        refs.video.pause();
        recorder.stop();
      } else {
        requestAnimationFrame(checkEnd);
      }
    }
    requestAnimationFrame(checkEnd);

    await stopped;
    state.gainNode.disconnect(destNode);

    const blob = new Blob(chunks, { type: mimeType });
    PF.download.blob(blob, `pixelforge-${mod.id}.webm`);

    state.exporting = false;
    refs.btnExport.disabled = false;
    refs.btnExport.textContent = 'Export WebM';
  }

  // --- File loading -------------------------------------------------------------------------
  async function loadImage(file, state, refs) {
    const img = await PF.canvas.loadImageFile(file);
    let w = img.naturalWidth, h = img.naturalHeight;
    if (Math.max(w, h) > MAX_IMAGE_DIM) {
      const s = MAX_IMAGE_DIM / Math.max(w, h);
      w = Math.round(w * s); h = Math.round(h * s);
    }
    const src = document.createElement('canvas');
    src.width = w; src.height = h;
    src.getContext('2d').drawImage(img, 0, 0, w, h);
    state.source = src;
    refs.canvas.width = w;
    refs.canvas.height = h;
  }

  async function loadVideo(file, state, refs) {
    // Deliberately not revoking this object URL -- see the original
    // video-editor.js note: a <video> keeps reading from src as the user
    // seeks/plays, unlike an <img> which fully decodes up front.
    refs.video.src = URL.createObjectURL(file);
    await new Promise((resolve) => { refs.video.onloadedmetadata = resolve; });

    let w = refs.video.videoWidth, h = refs.video.videoHeight;
    if (Math.max(w, h) > MAX_VIDEO_DIM) {
      const s = MAX_VIDEO_DIM / Math.max(w, h);
      w = Math.round(w * s); h = Math.round(h * s);
    }
    refs.canvas.width = w;
    refs.canvas.height = h;
    state.source = refs.video;
    state.duration = refs.video.duration;
    state.trimStart = 0;
    state.trimEnd = state.duration;
    [refs.rScrub, refs.rTrimStart, refs.rTrimEnd].forEach((el) => { el.max = Math.round(state.duration * 10); });
    refs.rTrimEnd.value = Math.round(state.duration * 10);
    syncTrimReadouts(state, refs);
    refs.video.currentTime = 0;
  }

  // --- DOM shell ------------------------------------------------------------------------------
  function buildShell(mod, root) {
    const order = PF.Effects.ORDER || [];
    const modNumber = String(order.indexOf(mod.id) + 1 || 1).padStart(2, '0');
    const acceptsBoth = mod.accepts.includes('image') && mod.accepts.includes('video');
    const mediaWord = acceptsBoth ? 'an image or video' : mod.accepts.includes('video') ? 'a video' : 'an image';

    root.innerHTML = `
      <div class="editor">
        <div class="transport">
          <div class="transport-left">
            <a href="../../index.html" class="transport-back">&larr; Tools</a>
            <div class="transport-title">MOD.${modNumber} <span>${mod.name.toUpperCase()}</span></div>
          </div>
          <div class="transport-right">
            <button id="btn-play" class="btn btn-icon" style="display:none;" title="Play/Pause">&#9654;</button>
            <button id="btn-reset" class="btn" disabled>Reset</button>
            <button id="btn-export" class="btn btn-primary" disabled>Export PNG</button>
          </div>
        </div>
        <div class="editor-body">
          <div class="stage" id="stage">
            <div class="dropzone" id="dropzone" tabindex="0" role="button" aria-label="Upload ${mediaWord}">
              <div class="dz-icon">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12 16V4M12 4l-4 4M12 4l4 4"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>
              </div>
              <h3>Drop ${mediaWord} here</h3>
              <p>or click to browse. Nothing is uploaded, it stays on this device.</p>
              <span class="btn">Choose File</span>
            </div>
            <input type="file" id="file-input" class="visually-hidden" />
            <div class="stage-canvas-wrap checkerboard" id="canvas-wrap" style="display:none;">
              <canvas id="canvas"></canvas>
            </div>
            <video id="video" class="visually-hidden" playsinline muted></video>
          </div>
          <aside class="rail" id="rail" style="display:none;"></aside>
        </div>
        <div class="timeline" id="timeline" style="display:none;">
          <div class="timeline-row">
            <button class="btn btn-icon" id="btn-play-2" title="Play/Pause">&#9654;</button>
            <input type="range" id="r-scrub" min="0" max="1000" value="0" step="1" style="flex:1;" />
            <span class="timeline-readout" id="v-scrub">0:00 / 0:00</span>
          </div>
          <div class="timeline-row">
            <label for="r-trim-start">Trim in</label>
            <input type="range" id="r-trim-start" min="0" max="1000" value="0" step="1" style="flex:1;" />
            <span class="timeline-readout" id="v-trim-start">0:00</span>
          </div>
          <div class="timeline-row">
            <label for="r-trim-end">Trim out</label>
            <input type="range" id="r-trim-end" min="0" max="1000" value="1000" step="1" style="flex:1;" />
            <span class="timeline-readout" id="v-trim-end">0:00</span>
          </div>
        </div>
      </div>`;

    // The transport bar's play button is only meaningful once video is
    // loaded; the timeline has its own play button too (closer to the
    // scrubber, where you'd expect it once it's visible) -- hide the
    // transport one entirely rather than wiring two redundant controls.
    root.querySelector('#btn-play').remove();

    return {
      dropzone: root.querySelector('#dropzone'),
      fileInput: root.querySelector('#file-input'),
      canvasWrap: root.querySelector('#canvas-wrap'),
      canvas: root.querySelector('#canvas'),
      video: root.querySelector('#video'),
      rail: root.querySelector('#rail'),
      timeline: root.querySelector('#timeline'),
      btnReset: root.querySelector('#btn-reset'),
      btnExport: root.querySelector('#btn-export'),
      btnPlay: root.querySelector('#btn-play-2'),
      rScrub: root.querySelector('#r-scrub'),
      vScrub: root.querySelector('#v-scrub'),
      rTrimStart: root.querySelector('#r-trim-start'),
      vTrimStart: root.querySelector('#v-trim-start'),
      rTrimEnd: root.querySelector('#r-trim-end'),
      vTrimEnd: root.querySelector('#v-trim-end'),
      controlEls: {},
    };
  }

  // --- Mount ------------------------------------------------------------------------------------
  function mount(effectId) {
    const root = document.getElementById('app');
    const mod = PF.Effects.get(effectId);
    if (!mod) {
      root.innerHTML = `<p style="padding:40px;font-family:monospace;color:#e2555f;">Unknown effect "${effectId}" -- it never called PF.Effects.register().</p>`;
      return;
    }

    const refs = buildShell(mod, root);
    const state = {
      mediaType: null,       // 'image' | 'video'
      source: null,          // <canvas> for image, <video> element for video
      params: {},
      duration: 0, trimStart: 0, trimEnd: 0,
      exporting: false,
      audioCtx: null, gainNode: null,
      exportFeatureSupported: !!(refs.canvas.captureStream && pickSupportedMimeType()),
    };
    mod.params.forEach((p) => { state.params[p.key] = p.default; });

    const scheduleRenderImage = PF.dom.rafThrottle(() => renderOnce(mod, state, refs));
    function requestPreview() {
      // Video doesn't need to be told to redraw -- the continuous ticker
      // below already re-renders every frame. Only image mode is
      // event-driven and needs an explicit nudge.
      if (state.mediaType === 'image') scheduleRenderImage();
    }

    buildRail(mod, state, refs, requestPreview);

    // --- File loading -------------------------------------------------------------
    const acceptParts = [];
    if (mod.accepts.includes('image')) acceptParts.push('image/png', 'image/jpeg', 'image/webp');
    if (mod.accepts.includes('video')) acceptParts.push('video/mp4', 'video/webm');
    refs.fileInput.accept = acceptParts.join(',');

    async function handleFile(file) {
      const isVideo = file.type.startsWith('video/');
      const isImage = file.type.startsWith('image/');
      if (!isVideo && !isImage) { alert('Please choose an image or video file.'); return; }
      if (isVideo && !mod.accepts.includes('video')) { alert(mod.name + ' doesn\u2019t support video.'); return; }
      if (isImage && !mod.accepts.includes('image')) { alert(mod.name + ' doesn\u2019t support still images.'); return; }

      state.mediaType = isVideo ? 'video' : 'image';
      if (isVideo) await loadVideo(file, state, refs);
      else await loadImage(file, state, refs);

      refs.dropzone.style.display = 'none';
      refs.canvasWrap.style.display = '';
      refs.rail.style.display = '';
      refs.timeline.style.display = isVideo ? '' : 'none';
      refs.btnReset.disabled = false;
      refs.btnExport.disabled = isVideo ? !state.exportFeatureSupported : false;
      refs.btnExport.textContent = isVideo ? 'Export WebM' : 'Export PNG';

      renderOnce(mod, state, refs);
    }
    PF.dom.wireFileDrop(refs.dropzone, refs.fileInput, handleFile);

    // --- Reset ----------------------------------------------------------------------
    refs.btnReset.addEventListener('click', () => {
      if (!confirm('Reset all settings for this effect?')) return;
      mod.params.forEach((p) => { state.params[p.key] = p.default; });
      syncControlsToParams(mod, state, refs);
      requestPreview();
    });

    // --- Export -----------------------------------------------------------------------
    refs.btnExport.addEventListener('click', () => {
      if (state.mediaType === 'video') exportVideo(mod, state, refs);
      else exportImage(mod, state, refs);
    });

    // --- Video timeline ------------------------------------------------------------------
    refs.rScrub.addEventListener('input', () => { refs.video.currentTime = Number(refs.rScrub.value) / 10; });
    refs.rTrimStart.addEventListener('input', () => {
      const val = Math.min(Number(refs.rTrimStart.value) / 10, state.trimEnd - 0.2);
      state.trimStart = Math.max(0, val);
      refs.rTrimStart.value = Math.round(state.trimStart * 10);
      refs.video.currentTime = state.trimStart;
      syncTrimReadouts(state, refs);
    });
    refs.rTrimEnd.addEventListener('input', () => {
      const val = Math.max(Number(refs.rTrimEnd.value) / 10, state.trimStart + 0.2);
      state.trimEnd = Math.min(state.duration, val);
      refs.rTrimEnd.value = Math.round(state.trimEnd * 10);
      refs.video.currentTime = Math.max(state.trimStart, state.trimEnd - 0.05);
      syncTrimReadouts(state, refs);
    });
    refs.video.addEventListener('timeupdate', () => {
      if (!state.exporting && refs.video.currentTime >= state.trimEnd) {
        refs.video.currentTime = state.trimStart;
      }
    });
    refs.video.addEventListener('pause', () => { refs.btnPlay.textContent = '\u25B6'; });
    refs.btnPlay.addEventListener('click', async () => {
      ensureAudioGraph(state, refs);
      if (state.audioCtx.state === 'suspended') await state.audioCtx.resume();
      refs.video.muted = false;
      if (refs.video.paused) {
        if (refs.video.currentTime < state.trimStart || refs.video.currentTime >= state.trimEnd) refs.video.currentTime = state.trimStart;
        await refs.video.play().catch(() => {});
        refs.btnPlay.textContent = '\u23F8';
      } else {
        refs.video.pause();
        refs.btnPlay.textContent = '\u25B6';
      }
    });

    // --- The one continuous loop that drives video preview + export -----------------------
    function tick(now) {
      if (state.mediaType === 'video') {
        renderOnce(mod, state, refs, now);
        updateScrubUI(state, refs);
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  return { mount };
})();
