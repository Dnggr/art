/**
 * video-editor.js
 *
 * ARCHITECTURE OVERVIEW
 * A hidden <video> element is only ever used as a decode source -- the user
 * never looks at it directly. A visible <canvas> mirrors it every animation
 * frame with filters and a caption drawn on top, and that canvas is also
 * exactly what gets exported. Running one continuous requestAnimationFrame
 * loop for the whole tool's lifetime means adjustment sliders and the
 * caption fields don't need to call a render() function at all -- they just
 * mutate plain state, and the next frame picks it up automatically.
 *
 * NOTE: unlike the photo editor, this tool has no undo/redo stack. Almost
 * everything here (filters, caption, trim points) is a live playback
 * parameter rather than a destructive edit, so "undo" would mostly mean
 * "move a slider back" -- not worth the complexity of re-encoding video
 * snapshots for history the way photo-editor.js snapshots pixels. Reset
 * (below) covers the "start over" case instead.
 */
(function () {
  // --- DOM references ------------------------------------------------------------
  const dropzone = PF.dom.qs('#dropzone');
  const fileInput = PF.dom.qs('#file-input');
  const canvasWrap = PF.dom.qs('#canvas-wrap');
  const canvas = PF.dom.qs('#canvas');
  const video = PF.dom.qs('#video');
  const rail = PF.dom.qs('#rail');
  const timeline = PF.dom.qs('#timeline');

  const btnReset = PF.dom.qs('#btn-reset');
  const btnExport = PF.dom.qs('#btn-export');
  const exportSupportEl = PF.dom.qs('#export-support');

  const btnPlay = PF.dom.qs('#btn-play');
  const rScrub = PF.dom.qs('#r-scrub');
  const vScrub = PF.dom.qs('#v-scrub');
  const rTrimStart = PF.dom.qs('#r-trim-start');
  const vTrimStart = PF.dom.qs('#v-trim-start');
  const rTrimEnd = PF.dom.qs('#r-trim-end');
  const vTrimEnd = PF.dom.qs('#v-trim-end');

  const cText = PF.dom.qs('#c-text');
  const cPosition = PF.dom.qs('#c-position');
  const cColor = PF.dom.qs('#c-color');
  const pSpeed = PF.dom.qs('#p-speed');
  const pVolume = PF.dom.qs('#p-volume');
  const vVolume = PF.dom.qs('#v-volume');

  const ADJUST_KEYS = ['brightness', 'contrast', 'saturation', 'grayscale', 'sepia'];
  const MAX_DIMENSION = 1280; // keep real-time filter + encode cost reasonable

  // --- State ------------------------------------------------------------------------
  let adjustments = PF.canvas.defaultAdjustments();
  let caption = { text: '', position: 'bottom', color: '#edeff6' };
  let duration = 0;
  let trimStart = 0;
  let trimEnd = 0;
  let videoReady = false;
  let exporting = false;

  // Web Audio graph, created lazily on first Play/Export click (both are
  // user gestures, which browsers require before audio can start).
  let audioCtx = null, sourceNode = null, gainNode = null;

  // --- Feature detection ------------------------------------------------------------
  /**
   * PROBLEM: MediaRecorder's supported container/codec combos vary by
   * browser (and Safari historically has patchy support), so hard-coding
   * one mimeType breaks silently in some browsers.
   * SOLUTION: probe a short list of candidates with
   * MediaRecorder.isTypeSupported() and use the first that works; if none
   * do, we disable Export and say so plainly instead of failing silently.
   */
  function pickSupportedMimeType() {
    const candidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    if (!window.MediaRecorder) return null;
    return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || null;
  }
  const exportFeatureSupported = !!(canvas.captureStream && pickSupportedMimeType());
  exportSupportEl.textContent = exportFeatureSupported
    ? 'Exports as WebM (VP8/VP9 + Opus) with audio. Works best in Chrome, Edge, and Firefox.'
    : 'This browser can\u2019t export video in-page \u2014 try the latest Chrome, Edge, or Firefox. Preview still works.';
  exportSupportEl.classList.toggle('warn', !exportFeatureSupported);

  // --- Audio graph -------------------------------------------------------------------
  /**
   * PROBLEM: once you call createMediaElementSource() on a <video>, its
   * audio stops going directly to the speakers and only plays through
   * whatever the Web Audio graph is connected to -- so we need a GainNode
   * wired to audioCtx.destination just to keep the video audible at all,
   * even before we care about exporting anything.
   * SOLUTION: build that graph once, lazily, on the first user gesture
   * (Play or Export), and reuse it for both live monitoring and, later,
   * for feeding a second destination (a MediaStreamAudioDestinationNode)
   * that MediaRecorder can actually capture from.
   */
  function ensureAudioGraph() {
    if (audioCtx) return;
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    sourceNode = audioCtx.createMediaElementSource(video);
    gainNode = audioCtx.createGain();
    gainNode.gain.value = Number(pVolume.value) / 100;
    sourceNode.connect(gainNode);
    gainNode.connect(audioCtx.destination);
  }

  // --- Render loop ---------------------------------------------------------------------
  function drawCaption(ctx) {
    if (!caption.text) return;
    const fontSize = Math.round(canvas.height * 0.06);
    ctx.font = `600 ${fontSize}px 'Space Grotesk', sans-serif`;
    ctx.textAlign = 'center';
    ctx.lineWidth = fontSize * 0.12;
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.fillStyle = caption.color;
    let y;
    if (caption.position === 'top') { y = fontSize * 1.4; ctx.textBaseline = 'top'; }
    else if (caption.position === 'center') { y = canvas.height / 2; ctx.textBaseline = 'middle'; }
    else { y = canvas.height - fontSize * 1.1; ctx.textBaseline = 'alphabetic'; }
    // Stroke behind fill gives legible captions over any footage, the same
    // trick real caption burn-in tools use instead of a solid background bar.
    ctx.strokeText(caption.text, canvas.width / 2, y);
    ctx.fillText(caption.text, canvas.width / 2, y);
  }

  function drawFrame() {
    if (videoReady) {
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.filter = PF.canvas.buildFilterString(adjustments);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      ctx.filter = 'none'; // reset before caption so it isn't blurred/tinted too
      drawCaption(ctx);
    }
    requestAnimationFrame(drawFrame);
  }
  requestAnimationFrame(drawFrame);

  // --- Adjustment rail -------------------------------------------------------------------
  function syncAdjustmentInputs() {
    ADJUST_KEYS.forEach((key) => {
      PF.dom.qs('#r-' + key).value = adjustments[key];
      PF.dom.qs('#v-' + key).textContent = adjustments[key];
    });
  }
  ADJUST_KEYS.forEach((key) => {
    const slider = PF.dom.qs('#r-' + key);
    const readout = PF.dom.qs('#v-' + key);
    slider.addEventListener('input', () => {
      adjustments[key] = Number(slider.value);
      readout.textContent = slider.value;
      // No render() call needed here -- see architecture note up top.
    });
  });

  cText.addEventListener('input', () => { caption.text = cText.value; });
  cPosition.addEventListener('change', () => { caption.position = cPosition.value; });
  cColor.addEventListener('input', () => { caption.color = cColor.value; });

  pSpeed.addEventListener('change', () => { video.playbackRate = Number(pSpeed.value); });
  pVolume.addEventListener('input', () => {
    const v = Number(pVolume.value) / 100;
    vVolume.textContent = pVolume.value;
    if (gainNode) gainNode.gain.value = v; else video.volume = v;
  });

  // --- Timeline: scrub + trim -------------------------------------------------------------
  function syncTrimReadouts() {
    vTrimStart.textContent = PF.dom.formatTime(trimStart);
    vTrimEnd.textContent = PF.dom.formatTime(trimEnd);
  }

  rScrub.addEventListener('input', () => { video.currentTime = Number(rScrub.value) / 10; });

  rTrimStart.addEventListener('input', () => {
    const val = Math.min(Number(rTrimStart.value) / 10, trimEnd - 0.2);
    trimStart = Math.max(0, val);
    rTrimStart.value = Math.round(trimStart * 10);
    video.currentTime = trimStart; // jump preview to the new in-point
    syncTrimReadouts();
  });
  rTrimEnd.addEventListener('input', () => {
    const val = Math.max(Number(rTrimEnd.value) / 10, trimStart + 0.2);
    trimEnd = Math.min(duration, val);
    rTrimEnd.value = Math.round(trimEnd * 10);
    video.currentTime = Math.max(trimStart, trimEnd - 0.05); // preview the out-point
    syncTrimReadouts();
  });

  video.addEventListener('timeupdate', () => {
    // Normal playback always stays inside the trimmed range -- once it
    // reaches the out-point it loops back to the in-point, so "Play" always
    // previews exactly the clip that Export would produce. We skip this
    // during an active export so it doesn't fight with exportVideo()'s own
    // end-of-clip detection below.
    if (!exporting && video.currentTime >= trimEnd) {
      video.currentTime = trimStart;
    }
    rScrub.value = Math.round(video.currentTime * 10);
    vScrub.textContent = `${PF.dom.formatTime(video.currentTime)} / ${PF.dom.formatTime(duration)}`;
  });
  video.addEventListener('pause', () => { btnPlay.textContent = '▶'; });

  btnPlay.addEventListener('click', async () => {
    ensureAudioGraph();
    if (audioCtx.state === 'suspended') await audioCtx.resume();
    video.muted = false;

    if (video.paused) {
      if (video.currentTime < trimStart || video.currentTime >= trimEnd) video.currentTime = trimStart;
      await video.play().catch(() => {});
      btnPlay.textContent = '⏸';
    } else {
      video.pause();
      btnPlay.textContent = '▶';
    }
  });

  // --- Export -------------------------------------------------------------------------------
  /**
   * PROBLEM: there's no ffmpeg here -- this app has no server and doesn't
   * ship a WASM encoder -- so a lossless "just cut the file" trim isn't
   * possible. SOLUTION: play the trimmed range back in real time and
   * re-encode it live via MediaRecorder. That means export takes as long as
   * the trimmed clip's duration and re-compresses to WebM (so it won't be
   * bit-identical to the source), which is a real, documented limitation --
   * but it needs nothing beyond what the browser already ships.
   */
  async function exportVideo() {
    if (!exportFeatureSupported) return;
    ensureAudioGraph();
    if (audioCtx.state === 'suspended') await audioCtx.resume();

    exporting = true;
    btnExport.disabled = true;
    btnExport.textContent = 'Exporting…';

    const canvasStream = canvas.captureStream(30);
    const destNode = audioCtx.createMediaStreamDestination();
    // A Web Audio node can fan its output out to more than one destination,
    // so this adds a second, recording-only path without disturbing the
    // existing gainNode -> speakers path used for live monitoring.
    gainNode.connect(destNode);

    const mixedStream = new MediaStream([
      ...canvasStream.getVideoTracks(),
      ...destNode.stream.getAudioTracks(),
    ]);

    const mimeType = pickSupportedMimeType();
    const recorder = new MediaRecorder(mixedStream, { mimeType });
    const chunks = [];
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const stopped = new Promise((resolve) => { recorder.onstop = resolve; });

    video.currentTime = trimStart;
    video.muted = false;
    recorder.start();
    await video.play().catch(() => {});

    // Poll for the trimmed clip's out-point on each frame rather than
    // relying solely on 'timeupdate', since we want export to stop as soon
    // as possible after crossing trimEnd, not on the next event tick.
    function checkEnd() {
      if (video.currentTime >= trimEnd || video.ended) {
        video.pause();
        recorder.stop();
      } else {
        requestAnimationFrame(checkEnd);
      }
    }
    requestAnimationFrame(checkEnd);

    await stopped;
    gainNode.disconnect(destNode); // stop feeding the recorder graph; keep monitoring intact

    const blob = new Blob(chunks, { type: mimeType });
    PF.download.blob(blob, 'pixelforge-video.webm');

    exporting = false;
    btnExport.disabled = false;
    btnExport.textContent = 'Export WebM';
  }
  btnExport.addEventListener('click', exportVideo);

  // --- Reset ------------------------------------------------------------------------------------
  btnReset.addEventListener('click', () => {
    if (!videoReady) return;
    if (!confirm('Reset all edits on this video?')) return;
    adjustments = PF.canvas.defaultAdjustments();
    syncAdjustmentInputs();
    caption = { text: '', position: 'bottom', color: '#edeff6' };
    cText.value = ''; cPosition.value = 'bottom'; cColor.value = '#edeff6';
    pSpeed.value = '1'; video.playbackRate = 1;
    pVolume.value = '100'; vVolume.textContent = '100';
    if (gainNode) gainNode.gain.value = 1; else video.volume = 1;
    trimStart = 0; trimEnd = duration;
    rTrimStart.value = 0; rTrimEnd.value = Math.round(duration * 10);
    syncTrimReadouts();
    video.currentTime = 0;
  });

  // --- File loading -------------------------------------------------------------------------------
  async function loadVideo(file) {
    // NOTE: unlike the photo editor's loadImageFile(), we deliberately do
    // NOT revoke this object URL after metadata loads. A <video> keeps
    // reading from its src as the user seeks/plays (it isn't fully decoded
    // up front like an <img>), so revoking early would break playback
    // partway through editing. The browser releases it automatically when
    // this page is closed or another file is loaded.
    video.src = URL.createObjectURL(file);
    await new Promise((resolve) => { video.onloadedmetadata = resolve; });

    let w = video.videoWidth;
    let h = video.videoHeight;
    if (Math.max(w, h) > MAX_DIMENSION) {
      const scale = MAX_DIMENSION / Math.max(w, h);
      w = Math.round(w * scale);
      h = Math.round(h * scale);
    }
    canvas.width = w;
    canvas.height = h;

    duration = video.duration;
    trimStart = 0;
    trimEnd = duration;
    [rScrub, rTrimStart, rTrimEnd].forEach((el) => { el.max = Math.round(duration * 10); });
    rTrimEnd.value = Math.round(duration * 10);
    syncTrimReadouts();

    dropzone.style.display = 'none';
    canvasWrap.style.display = '';
    rail.style.display = '';
    timeline.style.display = '';
    btnReset.disabled = false;
    btnExport.disabled = !exportFeatureSupported;

    video.currentTime = 0;
    videoReady = true;
  }

  PF.dom.wireFileDrop(dropzone, fileInput, loadVideo);
})();
