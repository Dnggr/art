/**
 * photo-editor.js
 *
 * ARCHITECTURE OVERVIEW
 * This tool mixes two different editing models on purpose:
 *   - Color adjustments (brightness/contrast/etc.) are NON-DESTRUCTIVE: they
 *     live in `state.adjustments` and are re-applied via ctx.filter on every
 *     render. The original pixels are never touched.
 *   - Crop / rotate / flip are DESTRUCTIVE: there is no "layer" to hold them
 *     non-destructively without a lot more code, so each op bakes straight
 *     into `state.baseCanvas` (replacing it with a freshly drawn canvas).
 *
 * PROBLEM: with two different editing models, what does a single undo step
 * even mean?
 * SOLUTION: history.js doesn't care about the distinction -- every commit
 * snapshots BOTH the current base pixels (as a PNG data URL) and the
 * current adjustments/text layers as one bundle. It costs a bit of extra
 * memory per snapshot, but it means undo/redo "just works" the same way
 * regardless of which kind of edit happened, and the History stack already
 * caps how many snapshots we keep (see history.js).
 */
(function () {
  // --- DOM references --------------------------------------------------------
  const dropzone = PF.dom.qs('#dropzone');
  const fileInput = PF.dom.qs('#file-input');
  const canvasWrap = PF.dom.qs('#canvas-wrap');
  const canvas = PF.dom.qs('#canvas');
  const rail = PF.dom.qs('#rail');
  const cropBox = PF.dom.qs('#crop-box');

  const btnUndo = PF.dom.qs('#btn-undo');
  const btnRedo = PF.dom.qs('#btn-redo');
  const btnReset = PF.dom.qs('#btn-reset');
  const btnExportPng = PF.dom.qs('#btn-export-png');
  const btnExportJpg = PF.dom.qs('#btn-export-jpg');

  const btnRotateCw = PF.dom.qs('#btn-rotate-cw');
  const btnRotateCcw = PF.dom.qs('#btn-rotate-ccw');
  const btnFlipH = PF.dom.qs('#btn-flip-h');
  const btnFlipV = PF.dom.qs('#btn-flip-v');
  const btnCropStart = PF.dom.qs('#btn-crop-start');
  const btnCropApply = PF.dom.qs('#btn-crop-apply');
  const btnCropCancel = PF.dom.qs('#btn-crop-cancel');

  const btnAddText = PF.dom.qs('#btn-add-text');
  const btnDeleteText = PF.dom.qs('#btn-delete-text');
  const layerList = PF.dom.qs('#layer-list');
  const textFields = PF.dom.qs('#text-fields');
  const tContent = PF.dom.qs('#t-content');
  const tSize = PF.dom.qs('#t-size');
  const tColor = PF.dom.qs('#t-color');

  // --- Constants ---------------------------------------------------------------
  // PROBLEM: modern phone photos (12MP+) make every live-filter redraw
  // noticeably slow, since ctx.filter reprocesses the full pixel grid each
  // time a slider moves. SOLUTION: cap the working resolution on import.
  // Exports are still plenty large for web/social use; a note in the README
  // covers this tradeoff for anyone who needs print-resolution output.
  const MAX_DIMENSION = 2400;

  const ADJUST_KEYS = ['brightness', 'contrast', 'saturation', 'hue', 'blur', 'grayscale', 'sepia'];

  const PRESETS = {
    none:    { brightness: 100, contrast: 100, saturation: 100, hue: 0,    blur: 0, grayscale: 0,   sepia: 0,  invert: 0 },
    mono:    { brightness: 105, contrast: 110, saturation: 100, hue: 0,    blur: 0, grayscale: 100, sepia: 0,  invert: 0 },
    vintage: { brightness: 105, contrast: 92,  saturation: 85,  hue: -6,   blur: 0, grayscale: 0,   sepia: 35, invert: 0 },
    cold:    { brightness: 102, contrast: 108, saturation: 115, hue: 190,  blur: 0, grayscale: 0,   sepia: 0,  invert: 0 },
    punch:   { brightness: 104, contrast: 122, saturation: 132, hue: 0,    blur: 0, grayscale: 0,   sepia: 0,  invert: 0 },
    invert:  { brightness: 100, contrast: 100, saturation: 100, hue: 180,  blur: 0, grayscale: 0,   sepia: 0,  invert: 100 },
  };

  // --- State ---------------------------------------------------------------------
  const state = {
    baseCanvas: null,       // offscreen canvas holding current pixels (post crop/rotate/flip)
    adjustments: PF.canvas.defaultAdjustments(),
    textLayers: [],          // [{id, text, x, y, size, color}]
    selectedLayerId: null,
  };
  const history = new PF.History(25);

  let cropping = false;
  let cropDrag = null;
  let textDrag = null;

  // --- Small helpers ---------------------------------------------------------------
  const clamp = (v, min, max) => Math.min(Math.max(v, min), max);

  /**
   * PROBLEM: canvas's internal pixel grid (canvas.width/height) is usually
   * larger than its displayed CSS box (it's scaled down to fit the stage),
   * so raw event.clientX/Y would place drags/crops in the wrong spot.
   * SOLUTION: scale pointer coordinates by the ratio of backing-buffer size
   * to the on-screen CSS size before using them for hit-testing or drawing.
   */
  function clientToCanvasPoint(evt) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (evt.clientX - rect.left) * (canvas.width / rect.width),
      y: (evt.clientY - rect.top) * (canvas.height / rect.height),
    };
  }

  // --- Render pipeline ---------------------------------------------------------------
  /**
   * Draws base pixels -> filter -> text layers, in that order. `interactive`
   * controls whether we draw the selection outline; export always renders
   * with interactive:false first so UI chrome never ends up baked into a
   * downloaded file.
   */
  function render({ interactive = true } = {}) {
    if (!state.baseCanvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.filter = PF.canvas.buildFilterString(state.adjustments);
    ctx.drawImage(state.baseCanvas, 0, 0);
    ctx.filter = 'none'; // reset BEFORE text so captions stay crisp regardless of photo filter
    drawTextLayers(ctx, interactive);
  }

  function drawTextLayers(ctx, interactive) {
    state.textLayers.forEach((layer) => {
      ctx.font = `600 ${layer.size}px 'Space Grotesk', sans-serif`;
      ctx.fillStyle = layer.color;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      ctx.fillText(layer.text, layer.x, layer.y);

      if (interactive && layer.id === state.selectedLayerId) {
        const w = ctx.measureText(layer.text).width;
        const h = layer.size;
        ctx.save();
        ctx.strokeStyle = 'rgba(79, 216, 196, 0.9)';
        ctx.setLineDash([6, 4]);
        ctx.lineWidth = 2;
        ctx.strokeRect(layer.x - w / 2 - 8, layer.y - h / 2 - 6, w + 16, h + 12);
        ctx.restore();
      }
    });
  }

  function hitTestLayer(x, y) {
    const ctx = canvas.getContext('2d');
    for (let i = state.textLayers.length - 1; i >= 0; i--) {
      const l = state.textLayers[i];
      ctx.font = `600 ${l.size}px 'Space Grotesk', sans-serif`;
      const w = ctx.measureText(l.text).width;
      const h = l.size;
      if (x >= l.x - w / 2 - 10 && x <= l.x + w / 2 + 10 && y >= l.y - h / 2 - 8 && y <= l.y + h / 2 + 8) {
        return l;
      }
    }
    return null;
  }

  // --- History -----------------------------------------------------------------------
  function snapshotState() {
    return {
      baseDataURL: state.baseCanvas.toDataURL('image/png'),
      adjustments: { ...state.adjustments },
      textLayers: state.textLayers.map((l) => ({ ...l })),
    };
  }

  function commitHistory() {
    history.push(snapshotState());
    updateHistoryButtons();
  }

  function loadDataURL(dataURL) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.src = dataURL;
    });
  }

  async function restoreState(entry) {
    const img = await loadDataURL(entry.baseDataURL);
    state.baseCanvas = document.createElement('canvas');
    state.baseCanvas.width = img.naturalWidth;
    state.baseCanvas.height = img.naturalHeight;
    state.baseCanvas.getContext('2d').drawImage(img, 0, 0);

    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;

    state.adjustments = { ...entry.adjustments };
    state.textLayers = entry.textLayers.map((l) => ({ ...l }));
    // Selection isn't preserved across undo/redo -- a minor, deliberate
    // simplification rather than serializing "what was selected" too.
    state.selectedLayerId = null;

    syncAdjustmentInputs();
    renderLayerList();
    hideTextFields();
    render();
    updateHistoryButtons();
  }

  function updateHistoryButtons() {
    btnUndo.disabled = !history.canUndo();
    btnRedo.disabled = !history.canRedo();
  }

  // --- Adjustment rail -----------------------------------------------------------------
  function syncAdjustmentInputs() {
    ADJUST_KEYS.forEach((key) => {
      const slider = PF.dom.qs('#r-' + key);
      const readout = PF.dom.qs('#v-' + key);
      slider.value = state.adjustments[key];
      readout.textContent = state.adjustments[key];
    });
  }

  ADJUST_KEYS.forEach((key) => {
    const slider = PF.dom.qs('#r-' + key);
    const readout = PF.dom.qs('#v-' + key);
    // 'input' fires continuously while dragging -> cheap live preview only.
    slider.addEventListener('input', () => {
      state.adjustments[key] = Number(slider.value);
      readout.textContent = slider.value;
      render();
    });
    // 'change' fires once, on release -> this is when we commit to history.
    slider.addEventListener('change', () => commitHistory());
  });

  PF.dom.qsa('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.adjustments = { ...PRESETS[btn.dataset.preset] };
      syncAdjustmentInputs();
      render();
      commitHistory();
    });
  });

  // --- Transform: rotate / flip -----------------------------------------------------------
  function rotateBase(dir) {
    // dir: 1 = clockwise, -1 = counter-clockwise
    const src = state.baseCanvas;
    const out = document.createElement('canvas');
    out.width = src.height;
    out.height = src.width;
    const octx = out.getContext('2d');
    octx.translate(out.width / 2, out.height / 2);
    octx.rotate((dir * Math.PI) / 2);
    octx.drawImage(src, -src.width / 2, -src.height / 2);
    state.baseCanvas = out;
    canvas.width = out.width;
    canvas.height = out.height;

    // Text layers keep their reading orientation (captions shouldn't end up
    // sideways just because the photo rotated) -- only their position needs
    // to move to the equivalent spot in the new frame.
    state.textLayers.forEach((l) => {
      const cx = l.x - src.width / 2;
      const cy = l.y - src.height / 2;
      const [rx, ry] = dir === 1 ? [-cy, cx] : [cy, -cx];
      l.x = rx + out.width / 2;
      l.y = ry + out.height / 2;
    });
  }

  function flipBase(axis) {
    const src = state.baseCanvas;
    const out = document.createElement('canvas');
    out.width = src.width;
    out.height = src.height;
    const octx = out.getContext('2d');
    if (axis === 'h') { octx.translate(src.width, 0); octx.scale(-1, 1); }
    else { octx.translate(0, src.height); octx.scale(1, -1); }
    octx.drawImage(src, 0, 0);
    state.baseCanvas = out;
    canvas.width = out.width;
    canvas.height = out.height;

    state.textLayers.forEach((l) => {
      if (axis === 'h') l.x = src.width - l.x;
      else l.y = src.height - l.y;
    });
  }

  btnRotateCw.addEventListener('click', () => { rotateBase(1); render(); commitHistory(); });
  btnRotateCcw.addEventListener('click', () => { rotateBase(-1); render(); commitHistory(); });
  btnFlipH.addEventListener('click', () => { flipBase('h'); render(); commitHistory(); });
  btnFlipV.addEventListener('click', () => { flipBase('v'); render(); commitHistory(); });

  // --- Transform: crop -----------------------------------------------------------------------
  // PROBLEM: doing crop hit-testing/resize-handles directly in canvas pixel
  // space is fiddly and blocks native cursor affordances (nwse-resize etc).
  // SOLUTION: the crop box is a plain, absolutely-positioned DOM <div>
  // (#crop-box) layered on top of the canvas via .stage-canvas-wrap. We only
  // convert its CSS position back into canvas pixel coordinates once, when
  // the user clicks "Apply Crop".
  function startCrop() {
    cropping = true;
    btnCropStart.style.display = 'none';
    btnCropApply.style.display = '';
    btnCropCancel.style.display = '';
    deselectTextLayer();

    const wrapRect = canvasWrap.getBoundingClientRect();
    const w = wrapRect.width * 0.7;
    const h = wrapRect.height * 0.7;
    Object.assign(cropBox.style, {
      left: (wrapRect.width - w) / 2 + 'px',
      top: (wrapRect.height - h) / 2 + 'px',
      width: w + 'px',
      height: h + 'px',
    });
    cropBox.style.display = '';
  }

  function cancelCrop() {
    cropping = false;
    cropBox.style.display = 'none';
    btnCropStart.style.display = '';
    btnCropApply.style.display = 'none';
    btnCropCancel.style.display = 'none';
  }

  function applyCrop() {
    const wrapRect = canvasWrap.getBoundingClientRect();
    const boxRect = cropBox.getBoundingClientRect();
    const scaleX = canvas.width / wrapRect.width;
    const scaleY = canvas.height / wrapRect.height;

    const cropX = clamp(Math.round((boxRect.left - wrapRect.left) * scaleX), 0, canvas.width);
    const cropY = clamp(Math.round((boxRect.top - wrapRect.top) * scaleY), 0, canvas.height);
    const cropW = Math.min(canvas.width - cropX, Math.round(boxRect.width * scaleX));
    const cropH = Math.min(canvas.height - cropY, Math.round(boxRect.height * scaleY));

    if (cropW < 4 || cropH < 4) { cancelCrop(); return; }

    const out = document.createElement('canvas');
    out.width = cropW;
    out.height = cropH;
    out.getContext('2d').drawImage(state.baseCanvas, -cropX, -cropY);
    state.baseCanvas = out;
    canvas.width = cropW;
    canvas.height = cropH;

    state.textLayers.forEach((l) => { l.x -= cropX; l.y -= cropY; });

    cancelCrop();
    render();
    commitHistory();
  }

  btnCropStart.addEventListener('click', startCrop);
  btnCropCancel.addEventListener('click', cancelCrop);
  btnCropApply.addEventListener('click', applyCrop);

  function beginCropDrag(e, mode) {
    e.preventDefault();
    cropBox.setPointerCapture(e.pointerId);
    const wrapRect = canvasWrap.getBoundingClientRect();
    cropDrag = {
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startLeft: cropBox.offsetLeft,
      startTop: cropBox.offsetTop,
      startWidth: cropBox.offsetWidth,
      startHeight: cropBox.offsetHeight,
      wrapWidth: wrapRect.width,
      wrapHeight: wrapRect.height,
    };
  }

  cropBox.addEventListener('pointerdown', (e) => {
    if (e.target.classList.contains('crop-handle')) return; // handles wire themselves below
    beginCropDrag(e, 'move');
  });
  PF.dom.qsa('.crop-handle', cropBox).forEach((handle) => {
    handle.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      const mode = ['nw', 'ne', 'sw', 'se'].find((c) => handle.classList.contains(c));
      beginCropDrag(e, mode);
    });
  });
  cropBox.addEventListener('pointermove', (e) => {
    if (!cropDrag) return;
    const dx = e.clientX - cropDrag.startClientX;
    const dy = e.clientY - cropDrag.startClientY;
    let { startLeft: left, startTop: top, startWidth: w, startHeight: h, wrapWidth, wrapHeight, mode } = cropDrag;

    if (mode === 'move') {
      left = clamp(left + dx, 0, wrapWidth - w);
      top = clamp(top + dy, 0, wrapHeight - h);
    } else {
      if (mode.includes('e')) w = clamp(w + dx, 20, wrapWidth - left);
      if (mode.includes('s')) h = clamp(h + dy, 20, wrapHeight - top);
      if (mode.includes('w')) { const newW = clamp(w - dx, 20, left + w); left = left + w - newW; w = newW; }
      if (mode.includes('n')) { const newH = clamp(h - dy, 20, top + h); top = top + h - newH; h = newH; }
    }
    Object.assign(cropBox.style, { left: left + 'px', top: top + 'px', width: w + 'px', height: h + 'px' });
  });
  cropBox.addEventListener('pointerup', (e) => {
    if (cropDrag) cropBox.releasePointerCapture(e.pointerId);
    cropDrag = null;
  });

  // --- Text layers ------------------------------------------------------------------------------
  function renderLayerList() {
    layerList.innerHTML = '';
    state.textLayers.forEach((l) => {
      const row = document.createElement('div');
      row.className = 'layer-row' + (l.id === state.selectedLayerId ? ' active' : '');
      const label = document.createElement('span');
      label.textContent = l.text.slice(0, 18) || '(empty)';
      row.appendChild(label);
      row.addEventListener('click', () => selectLayer(l.id));
      layerList.appendChild(row);
    });
  }

  function selectLayer(id) {
    state.selectedLayerId = id;
    const layer = state.textLayers.find((l) => l.id === id);
    renderLayerList();
    if (layer) {
      textFields.style.display = '';
      tContent.value = layer.text;
      tSize.value = layer.size;
      tColor.value = layer.color;
    }
    render();
  }

  function deselectTextLayer() {
    state.selectedLayerId = null;
    renderLayerList();
    hideTextFields();
    render();
  }

  function hideTextFields() { textFields.style.display = 'none'; }

  function updateSelectedLayer(key, value) {
    const layer = state.textLayers.find((l) => l.id === state.selectedLayerId);
    if (!layer) return;
    layer[key] = value;
    render();
  }

  btnAddText.addEventListener('click', () => {
    if (!state.baseCanvas) return;
    const layer = {
      id: 'txt-' + Math.random().toString(36).slice(2, 9),
      text: 'Your text here',
      x: state.baseCanvas.width / 2,
      y: state.baseCanvas.height / 2,
      size: Math.max(24, Math.round(state.baseCanvas.width * 0.07)),
      color: '#edeff6',
    };
    state.textLayers.push(layer);
    selectLayer(layer.id);
    commitHistory();
  });

  btnDeleteText.addEventListener('click', () => {
    state.textLayers = state.textLayers.filter((l) => l.id !== state.selectedLayerId);
    deselectTextLayer();
    commitHistory();
  });

  tContent.addEventListener('input', () => updateSelectedLayer('text', tContent.value));
  tContent.addEventListener('change', () => { renderLayerList(); commitHistory(); });
  tSize.addEventListener('input', () => updateSelectedLayer('size', Number(tSize.value)));
  tSize.addEventListener('change', () => commitHistory());
  tColor.addEventListener('input', () => updateSelectedLayer('color', tColor.value));
  tColor.addEventListener('change', () => commitHistory());

  // Click-to-select / drag-to-move text layers directly on the canvas.
  canvas.addEventListener('pointerdown', (e) => {
    if (cropping) return;
    const pt = clientToCanvasPoint(e);
    const hit = hitTestLayer(pt.x, pt.y);
    if (hit) {
      selectLayer(hit.id);
      canvas.setPointerCapture(e.pointerId);
      textDrag = { id: hit.id, offsetX: pt.x - hit.x, offsetY: pt.y - hit.y, moved: false };
    } else if (state.selectedLayerId) {
      deselectTextLayer();
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!textDrag) return;
    const pt = clientToCanvasPoint(e);
    const layer = state.textLayers.find((l) => l.id === textDrag.id);
    if (!layer) return;
    layer.x = pt.x - textDrag.offsetX;
    layer.y = pt.y - textDrag.offsetY;
    textDrag.moved = true;
    render();
  });
  canvas.addEventListener('pointerup', (e) => {
    if (textDrag) {
      canvas.releasePointerCapture(e.pointerId);
      if (textDrag.moved) commitHistory();
      textDrag = null;
    }
  });

  // --- Undo / redo / reset ------------------------------------------------------------------------
  btnUndo.addEventListener('click', async () => { const e = history.undo(); if (e) await restoreState(e); });
  btnRedo.addEventListener('click', async () => { const e = history.redo(); if (e) await restoreState(e); });
  btnReset.addEventListener('click', async () => {
    if (!history.stack.length) return;
    if (!confirm('Reset all edits on this photo? This cannot be undone.')) return;
    history.index = 0;
    await restoreState(history.stack[0]);
  });

  // --- Export ------------------------------------------------------------------------------------------
  async function exportAs(mime, filename) {
    render({ interactive: false }); // strip selection outline before export
    const blob = await PF.download.canvasToBlob(canvas, mime, 0.92);
    PF.download.blob(blob, filename);
    render(); // restore interactive view
  }
  btnExportPng.addEventListener('click', () => exportAs('image/png', 'pixelforge-photo.png'));
  // KNOWN LIMITATION: JPEG has no alpha channel, so any transparent area in
  // a source PNG will be flattened to black on export -- a browser/format
  // behavior, not something we can special-case away.
  btnExportJpg.addEventListener('click', () => exportAs('image/jpeg', 'pixelforge-photo.jpg'));

  // --- File loading --------------------------------------------------------------------------------------
  async function loadImage(file) {
    const img = await PF.canvas.loadImageFile(file);
    let w = img.naturalWidth;
    let h = img.naturalHeight;
    if (Math.max(w, h) > MAX_DIMENSION) {
      const scale = MAX_DIMENSION / Math.max(w, h);
      w = Math.round(w * scale);
      h = Math.round(h * scale);
    }

    state.baseCanvas = document.createElement('canvas');
    state.baseCanvas.width = w;
    state.baseCanvas.height = h;
    state.baseCanvas.getContext('2d').drawImage(img, 0, 0, w, h);

    canvas.width = w;
    canvas.height = h;
    state.adjustments = PF.canvas.defaultAdjustments();
    state.textLayers = [];
    state.selectedLayerId = null;

    dropzone.style.display = 'none';
    canvasWrap.style.display = '';
    rail.style.display = '';
    [btnReset, btnExportPng, btnExportJpg].forEach((b) => (b.disabled = false));

    syncAdjustmentInputs();
    renderLayerList();
    render();
    history.clear(snapshotState());
    updateHistoryButtons();
  }

  PF.dom.wireFileDrop(dropzone, fileInput, loadImage);
})();
