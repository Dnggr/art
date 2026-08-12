/**
 * glitch-fx.js
 *
 * ARCHITECTURE OVERVIEW
 * Every effect here re-derives its output from `state.sourceCanvas` (a
 * pristine, untouched copy of the loaded image) on every render, rather
 * than editing pixels in place. That's the opposite approach from the
 * photo editor's crop/rotate, and it's deliberate: these effects are cheap
 * enough to fully recompute, and always starting fresh means fifteen slider
 * tweaks in a row can never compound rounding error or drift from what the
 * sliders currently say.
 */
(function () {
  // --- DOM references ---------------------------------------------------------
  const dropzone = PF.dom.qs('#dropzone');
  const fileInput = PF.dom.qs('#file-input');
  const canvasWrap = PF.dom.qs('#canvas-wrap');
  const canvas = PF.dom.qs('#canvas');
  const rail = PF.dom.qs('#rail');
  const btnReset = PF.dom.qs('#btn-reset');
  const btnExport = PF.dom.qs('#btn-export');

  const rPixel = PF.dom.qs('#r-pixel');
  const vPixel = PF.dom.qs('#v-pixel');
  const rShift = PF.dom.qs('#r-shift');
  const vShift = PF.dom.qs('#v-shift');
  const rGrain = PF.dom.qs('#r-grain');
  const vGrain = PF.dom.qs('#v-grain');
  const rScanOpacity = PF.dom.qs('#r-scan-opacity');
  const vScanOpacity = PF.dom.qs('#v-scan-opacity');
  const rScanSpacing = PF.dom.qs('#r-scan-spacing');
  const vScanSpacing = PF.dom.qs('#v-scan-spacing');

  const MAX_DIMENSION = 1600; // per-pixel passes are heavier than ctx.filter, so cap smaller than the photo editor

  const DEFAULT_PARAMS = { pixelSize: 1, shift: 0, grain: 0, scanOpacity: 0, scanSpacing: 4 };
  const PRESETS = {
    clean:     { pixelSize: 1,  shift: 0,  grain: 0,  scanOpacity: 0,  scanSpacing: 4 },
    pixel:     { pixelSize: 12, shift: 0,  grain: 0,  scanOpacity: 0,  scanSpacing: 4 },
    crt:       { pixelSize: 1,  shift: 3,  grain: 8,  scanOpacity: 35, scanSpacing: 3 },
    corrupted: { pixelSize: 1,  shift: 16, grain: 20, scanOpacity: 25, scanSpacing: 3 },
  };

  const state = { sourceCanvas: null };
  let params = { ...DEFAULT_PARAMS };

  const clampInt = (v, min, max) => (v < min ? min : v > max ? max : v);

  // --- Effect passes ----------------------------------------------------------------
  /**
   * PROBLEM: a naive "average every pixel in each block" pixelation is a
   * nested-loop, O(width*height*blockSize²) operation in JS -- slow enough
   * to visibly stutter on a large photo.
   * SOLUTION: let the browser's own (native, GPU-backed) image scaler do
   * the averaging for us: draw the source down to a tiny canvas (each
   * destination pixel becomes the average of a source block, which is
   * exactly what pixelation is), then draw that back up with
   * imageSmoothingEnabled = false so the upscale stays hard-edged instead
   * of blurring back out.
   */
  function pixelate(sourceCanvas, w, h, blockSize) {
    if (blockSize <= 1) return sourceCanvas;

    const smallW = Math.max(1, Math.round(w / blockSize));
    const smallH = Math.max(1, Math.round(h / blockSize));
    const small = document.createElement('canvas');
    small.width = smallW;
    small.height = smallH;
    const sctx = small.getContext('2d');
    sctx.imageSmoothingEnabled = true; // averages each block on the way down
    sctx.drawImage(sourceCanvas, 0, 0, smallW, smallH);

    const big = document.createElement('canvas');
    big.width = w;
    big.height = h;
    const bctx = big.getContext('2d');
    bctx.imageSmoothingEnabled = false; // keeps hard block edges on the way back up
    bctx.drawImage(small, 0, 0, w, h);
    return big;
  }

  /**
   * PROBLEM: canvas has no built-in way to offset one color channel
   * independently of the others, so the only way to pull red/blue apart is
   * a manual per-pixel pass -- and doing that pixel-by-pixel via
   * ctx.getImageData()/putImageData() calls *inside* the loop would be
   * extremely slow.
   * SOLUTION: pull the pixel buffer out ONCE as a typed array, read from an
   * unmodified snapshot copy while writing into the live buffer, and fold
   * film grain into the same pass so we only walk the image once instead of
   * twice.
   */
  function applyChannelShiftAndGrain(imgData, w, h, shift, grainAmount) {
    if (shift <= 0 && grainAmount <= 0) return;
    const src = new Uint8ClampedArray(imgData.data); // read-only snapshot
    const dst = imgData.data; // write target
    const dx = Math.round(shift);

    for (let y = 0; y < h; y++) {
      const rowStart = y * w * 4;
      for (let x = 0; x < w; x++) {
        const i = rowStart + x * 4;
        // Red sampled from `dx` px left, blue from `dx` px right -- pulling
        // channels apart in opposite directions is what reads as a "torn
        // signal" rather than a simple blur.
        const rIdx = rowStart + clampInt(x - dx, 0, w - 1) * 4;
        const bIdx = rowStart + clampInt(x + dx, 0, w - 1) * 4;

        let r = src[rIdx];
        let g = src[i + 1];
        let b = src[bIdx + 2];

        if (grainAmount > 0) {
          const n = (Math.random() - 0.5) * grainAmount * 2.2;
          r += n; g += n; b += n;
        }

        dst[i] = r;
        dst[i + 1] = g;
        dst[i + 2] = b;
        // dst[i+3] (alpha) is left untouched.
      }
    }
  }

  function drawScanlines(ctx, w, h, opacityPct, spacing) {
    if (opacityPct <= 0) return;
    ctx.fillStyle = `rgba(0,0,0,${opacityPct / 100})`;
    for (let y = 0; y < h; y += spacing) ctx.fillRect(0, y, w, 1);
  }

  // --- Render (combines all three passes) --------------------------------------------
  function renderEffect() {
    if (!state.sourceCanvas) return;
    const w = canvas.width;
    const h = canvas.height;
    const ctx = canvas.getContext('2d');

    const stage1 = pixelate(state.sourceCanvas, w, h, params.pixelSize);

    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(stage1, 0, 0);

    if (params.shift > 0 || params.grain > 0) {
      const imgData = ctx.getImageData(0, 0, w, h);
      applyChannelShiftAndGrain(imgData, w, h, params.shift, params.grain);
      ctx.putImageData(imgData, 0, 0);
    }

    drawScanlines(ctx, w, h, params.scanOpacity, params.scanSpacing);
  }

  // PROBLEM: dragging a slider fires many 'input' events per second -- far
  // more than this per-pixel effect chain can redraw -- which would queue
  // up stale recomputes and make the UI feel laggy.
  // SOLUTION: PF.dom.rafThrottle collapses any number of calls between two
  // animation frames into a single recompute.
  const scheduleRender = PF.dom.rafThrottle(renderEffect);

  // --- Rail wiring ---------------------------------------------------------------------
  function syncInputs() {
    rPixel.value = params.pixelSize; vPixel.textContent = params.pixelSize;
    rShift.value = params.shift; vShift.textContent = params.shift;
    rGrain.value = params.grain; vGrain.textContent = params.grain;
    rScanOpacity.value = params.scanOpacity; vScanOpacity.textContent = params.scanOpacity;
    rScanSpacing.value = params.scanSpacing; vScanSpacing.textContent = params.scanSpacing;
  }

  rPixel.addEventListener('input', () => { params.pixelSize = Number(rPixel.value); vPixel.textContent = rPixel.value; scheduleRender(); });
  rShift.addEventListener('input', () => { params.shift = Number(rShift.value); vShift.textContent = rShift.value; scheduleRender(); });
  rGrain.addEventListener('input', () => { params.grain = Number(rGrain.value); vGrain.textContent = rGrain.value; scheduleRender(); });
  rScanOpacity.addEventListener('input', () => { params.scanOpacity = Number(rScanOpacity.value); vScanOpacity.textContent = rScanOpacity.value; scheduleRender(); });
  rScanSpacing.addEventListener('input', () => { params.scanSpacing = Number(rScanSpacing.value); vScanSpacing.textContent = rScanSpacing.value; scheduleRender(); });

  PF.dom.qsa('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      params = { ...PRESETS[btn.dataset.preset] };
      syncInputs();
      scheduleRender();
    });
  });

  btnReset.addEventListener('click', () => {
    // No confirmation dialog here (unlike the photo editor's Reset): every
    // effect always re-derives from the untouched source image, so there's
    // no accumulated work a reset could destroy -- it's just moving sliders
    // back to zero.
    params = { ...DEFAULT_PARAMS };
    syncInputs();
    scheduleRender();
  });

  btnExport.addEventListener('click', async () => {
    // Unlike the photo editor, there's no selection UI ever drawn onto this
    // canvas, so what's on screen is already exactly the export.
    const blob = await PF.download.canvasToBlob(canvas, 'image/png');
    PF.download.blob(blob, 'pixelforge-glitch.png');
  });

  // --- File loading ------------------------------------------------------------------------
  async function loadImage(file) {
    const img = await PF.canvas.loadImageFile(file);
    let w = img.naturalWidth;
    let h = img.naturalHeight;
    if (Math.max(w, h) > MAX_DIMENSION) {
      const scale = MAX_DIMENSION / Math.max(w, h);
      w = Math.round(w * scale);
      h = Math.round(h * scale);
    }

    state.sourceCanvas = document.createElement('canvas');
    state.sourceCanvas.width = w;
    state.sourceCanvas.height = h;
    state.sourceCanvas.getContext('2d').drawImage(img, 0, 0, w, h);

    canvas.width = w;
    canvas.height = h;

    dropzone.style.display = 'none';
    canvasWrap.style.display = '';
    rail.style.display = '';
    btnReset.disabled = false;
    btnExport.disabled = false;

    params = { ...DEFAULT_PARAMS };
    syncInputs();
    renderEffect();
  }

  PF.dom.wireFileDrop(dropzone, fileInput, loadImage);
})();
