/**
 * effects/sketch.js
 * "Ballpoint": your picture doodled in a school notebook with a blue
 * ballpoint pen. Ruled blue lines, a red margin and punched holes on the
 * paper; outlines traced from the picture's edges; shadows built up from
 * layers of short hatching strokes that press harder or lighter, overlap
 * into glossy dark ink, and now and then leave a blob where the pen
 * paused. Other pens and papers are presets: a black fineliner on graph
 * paper, the old graphite pencil, and white chalk on a school board.
 *
 * Pipeline, one pass over a softened grayscale copy:
 *   1. Sobel edge magnitude -> outline ink (a sharp ramp, so lines read as
 *      pen lines rather than grey fuzz)
 *   2. darkness -> up to four hatching layers at different angles, each
 *      fading in at a darker tone, like a real shading build-up
 *   3. ink amounts add up; the total darkens the ink color where strokes
 *      pile up, then lands on a cached paper texture
 *
 * PROBLEM: endless, perfectly even hatch lines look printed, not drawn.
 * SOLUTION: cut every hatch line into separate strokes. Each stroke gets
 * its own start offset, pressure (weight and darkness), a slight bend and
 * tapered ends, all from a deterministic hash of its line and stroke
 * number, so the same strokes land in the same places on every video
 * frame. Only which strokes show (and how strongly) follows the picture.
 *
 * PROBLEM: building ruled lines, margins and paper tooth per pixel every
 * frame costs as much as the drawing itself.
 * SOLUTION: the paper is built once per size/sheet/color into a cached
 * RGB buffer and only blended with the ink afterwards.
 */
(function () {
  const softSmall = {}, softBig = {}, washSmall = {}, washBig = {};
  let gray = null, grayLen = 0;
  let paperBuf = null, paperKey = '';

  /*
   * PROBLEM: PF.fx.hash multiplies in floating point before truncating,
   * which V8 handles on a slow path; this effect calls a hash several
   * times per pixel per hatch layer.
   * SOLUTION: the same kind of integer hash done with Math.imul.
   */
  function hash(x, y, seed) {
    let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }

  function smooth(e0, e1, x) {
    const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  }

  // Bilinear value noise on a coarse hash grid: soft blotches for chalk
  // smudges and paper mottling.
  function vnoise(x, y, cell, seed) {
    const gx = x / cell, gy = y / cell;
    const x0 = Math.floor(gx), y0 = Math.floor(gy);
    const fx = gx - x0, fy = gy - y0;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = hash(x0, y0, seed), b = hash(x0 + 1, y0, seed);
    const c = hash(x0, y0 + 1, seed), d = hash(x0 + 1, y0 + 1, seed);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  }

  // Pen behaviour per tool: stroke half-width (px at 900px), how much the
  // pressure varies, bend, stroke length (in hatch spacings), and whether
  // the marks are light-on-dark (chalk draws highlights, not shadows).
  const TOOLS = {
    ballpoint: { hw: 0.62, press: 1, bend: 1.4, len: 9, gap: 0.05, light: false, angles: [0.95, -0.62, 0.2, 1.35] },
    fineliner: { hw: 0.55, press: 0.15, bend: 0, len: 40, gap: 0, light: false, angles: [0.785, -0.785, 0, 1.571] },
    pencil:    { hw: 1.05, press: 0.6, bend: 1.6, len: 60, gap: 0, light: false, angles: [0.785, -0.785, 0, 1.571] },
    chalk:     { hw: 1.5, press: 0.8, bend: 1.2, len: 7, gap: 0.08, light: true, angles: [0.9, -0.7, 0.15, 1.3] },
  };

  // --- Paper -------------------------------------------------------------------------------
  function buildPaper(w, h, sheet, paperHex, grain) {
    const key = w + 'x' + h + ':' + sheet + ':' + paperHex + ':' + grain;
    if (paperBuf && paperKey === key) return paperBuf;
    const buf = new Uint8ClampedArray(w * h * 4);
    const [pr, pg, pb] = PF.fx.hexToRgb(paperHex);
    const s = PF.fx.frameScale(w, h);
    const m = Math.min(w, h);
    // Ruled notebook geometry.
    const rule = Math.max(10, Math.round(h / 31));
    const top = Math.round(rule * 2.6);
    const marginX = Math.round(w * 0.135);
    // Graph paper geometry: a 5 mm-ish grid with every 5th line darker.
    const cell = Math.max(6, Math.round(m / 52));
    const board = sheet === 'chalkboard';
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = pr, g = pg, b = pb;
        if (board) {
          // Old chalk dust wiped across the board in big soft arcs.
          const dust = vnoise(x + Math.sin(y * 0.004) * 60, y, 160 * s + 40, 21) * 0.6 + vnoise(x, y, 40 * s + 10, 22) * 0.4;
          const k = Math.max(0, dust - 0.45) * 0.5;
          r += (235 - r) * k; g += (240 - g) * k; b += (232 - b) * k;
        } else {
          const mott = (vnoise(x, y, 90 * s + 20, 5) - 0.5) * 7;
          r += mott; g += mott; b += mott * 1.3;
        }
        if (sheet === 'ruled notebook') {
          if (y > top) {
            const dy = (y - top) % rule;
            const a = dy === 0 ? 0.7 : dy === 1 ? 0.3 : 0;
            if (a) { r += (120 - r) * a; g += (165 - g) * a; b += (215 - b) * a; }
          }
          const mx = x - marginX;
          if (mx === 0 || mx === 1 || mx === 4) { const a = mx === 4 ? 0.35 : 0.6; r += (225 - r) * a; g += (95 - g) * a; b += (105 - b) * a; }
        } else if (sheet === 'graph paper') {
          const cx = x % cell, cy = y % cell;
          const major = (cx === 0 && (x / cell) % 5 === 0) || (cy === 0 && (y / cell) % 5 === 0);
          const a = major ? 0.42 : (cx === 0 || cy === 0) ? 0.2 : 0;
          if (a) { r += (95 - r) * a; g += (175 - g) * a; b += (165 - b) * a; }
        }
        if (grain) {
          const gr = (hash(x * 3, y * 7, 1) - 0.5) * (board ? 16 : 10);
          r += gr; g += gr; b += gr;
        }
        // Gentle darkening toward the corners, like a page lit from above.
        const ux = x / w - 0.5, uy = y / h - 0.5;
        const v = 1 - (ux * ux + uy * uy) * (board ? 0.55 : 0.18);
        const i = (y * w + x) * 4;
        buf[i] = r * v; buf[i + 1] = g * v; buf[i + 2] = b * v;
        // Alpha slot holds the paper's tooth, for chalk and pencil.
        buf[i + 3] = hash(x, y, 7) * 256;
      }
    }
    paperBuf = buf; paperKey = key;
    return buf;
  }

  // Things that sit on top of the drawing: punched holes, the board frame.
  function decorate(ctx, w, h, sheet) {
    const m = Math.min(w, h);
    if (sheet === 'ruled notebook') {
      const r = m * 0.022;
      const x = w * 0.055;
      [0.16, 0.5, 0.84].forEach((fy) => {
        const y = h * fy;
        ctx.fillStyle = '#3a3631';
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        // A darker crescent where the page edge casts a little shadow.
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.beginPath(); ctx.arc(x, y, r, Math.PI * 0.9, Math.PI * 1.9); ctx.arc(x + r * 0.2, y + r * 0.25, r * 0.95, Math.PI * 1.9, Math.PI * 0.9, true); ctx.fill();
      });
    } else if (sheet === 'chalkboard') {
      const t = Math.round(m * 0.035);
      ctx.save();
      ctx.lineWidth = t;
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#8a5a32'); grad.addColorStop(0.5, '#a06a3c'); grad.addColorStop(1, '#73482a');
      ctx.strokeStyle = grad;
      ctx.strokeRect(t / 2, t / 2, w - t, h - t);
      // Wood grain streaks along the frame.
      ctx.globalAlpha = 0.25;
      ctx.lineWidth = Math.max(1, t * 0.08);
      ctx.strokeStyle = '#3e2614';
      for (let k = 1; k < 4; k++) ctx.strokeRect(t * k / 4, t * k / 4, w - t * k / 2, h - t * k / 2);
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = Math.max(1, t * 0.12);
      ctx.strokeStyle = '#000';
      ctx.strokeRect(t, t, w - t * 2, h - t * 2);
      ctx.restore();
    }
  }

  // --- Hatching texture ----------------------------------------------------------------------
  /*
   * PROBLEM: working out every stroke (bend, pressure, taper, blobs) for
   * four layers per pixel per frame took ~280 ms on a 900x1200 photo.
   * SOLUTION: none of that depends on the picture, only on the pen and
   * spacing. Build it once into four Uint16 maps: low byte = ink amount at
   * that pixel, high byte = the stroke's reveal rank (strokes appear in
   * rank order as the tone darkens). Per frame, a layer is then one lookup
   * and one compare.
   */
  const INK_UNIT = 1.5 / 255;
  // Ink amount -> coverage, 1 - e^(-1.7 ink), tabulated over 0..6.
  const EXP = new Float32Array(512);
  for (let i = 0; i < 512; i++) EXP[i] = 1 - Math.exp(-(i / 85) * 1.7);
  let outImg = null;
  let hatch = null, hatchKey = '';
  function buildHatch(w, h, toolName, tool, sp, hw, press, blobP) {
    const key = w + 'x' + h + ':' + toolName + ':' + sp + ':' + hw + ':' + press + ':' + blobP;
    if (hatch && hatchKey === key) return hatch;
    const L = tool.len * sp;
    const out = [];
    for (let li = 0; li < 4; li++) {
      const map = new Uint16Array(w * h);
      const ca = Math.cos(tool.angles[li]), sa = Math.sin(tool.angles[li]);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const u0 = x * ca + y * sa;
          const v = -x * sa + y * ca;
          const u = u0 + tool.bend * Math.sin(v * 0.021 + u0 * 0.003 + li) + li * sp * 0.37;
          const k = Math.floor(u / sp);
          const d = Math.abs(u - (k + 0.5) * sp);
          const sv = (v + hash(k, li, 3) * L) / L;
          const s = Math.floor(sv), t = sv - s;
          const rank = hash(k, s, 11 + li);
          const pw = hash(s, k, 17 + li);
          const width = hw * (1 - press * 0.45 + press * 0.9 * pw);
          let a = Math.min(1, Math.max(0, width + 0.5 - d));
          // A blob where the pen paused at the start of a stroke.
          if (blobP && pw < blobP) {
            const br = hw * 2.6, along = t * L - br * 1.2;
            if (d * d + along * along < br * br) a = 1.45;
          }
          if (a > 0 && a < 1.4) {
            if (tool.gap) a *= smooth(0, tool.gap, t) * smooth(1, 1 - tool.gap, t);
            a *= 1 - press * 0.5 + press * 0.5 * pw;
          }
          map[y * w + x] = Math.min(255, Math.round(a / INK_UNIT)) | (Math.min(255, Math.floor(rank * 256)) << 8);
        }
      }
      out.push(map);
    }
    hatch = out; hatchKey = key;
    return out;
  }

  // --- Drawing -----------------------------------------------------------------------------
  function apply(ctx, source, w, h, params, timeMs) {
    const tool = TOOLS[params.tool] || TOOLS.ballpoint;
    const fsc = PF.fx.frameScale(w, h);
    const soft = PF.fx.softRead(softSmall, softBig, source, w, h, 1.7).data;

    let wash = null;
    const washAmt = params.wash / 100;
    if (washAmt > 0) wash = PF.fx.softRead(washSmall, washBig, source, w, h, 12).data;

    const n = w * h;
    if (grayLen !== n) { gray = new Float32Array(n); grayLen = n; }
    for (let i = 0, p = 0; i < n; i++, p += 4) gray[i] = (soft[p] * 0.299 + soft[p + 1] * 0.587 + soft[p + 2] * 0.114) / 255;
    PF.fx.stretchTones(gray, 0.6);

    const paper = buildPaper(w, h, params.sheet, params.paper, params.grain);
    const [ir, ig, ib] = PF.fx.hexToRgb(params.ink);
    const lineK = params.lineStrength / 100;
    const thresh = 0.035 + (1 - params.detail / 100) * 0.3;
    const shade = params.hatching / 100;
    const sp = Math.max(2.5, params.spacing * fsc);
    const hw = tool.hw * Math.max(0.75, fsc);
    const press = tool.press * (params.pressure / 100);
    const blobP = (params.blobs / 100) * 0.06;
    const light = tool.light;
    const isChalk = params.tool === 'chalk';
    const isPencil = params.tool === 'pencil';

    const layers = buildHatch(w, h, params.tool, tool, sp, hw, press, blobP);

    if (!outImg || outImg.width !== w || outImg.height !== h) outImg = ctx.createImageData(w, h);
    const img = outImg, d = img.data;
    const L0 = layers[0], L1 = layers[1], L2 = layers[2], L3 = layers[3];
    const t2 = thresh * thresh, eRange = 1 / 0.09;
    const toothLo = isChalk ? 0.35 : isPencil ? 0.75 : 1, toothK = isChalk ? 0.75 / 255 : isPencil ? 0.3 / 255 : 0;
    const shade255 = shade * 255 * 4.5;

    for (let y = 0; y < h; y++) {
      const rm = (y > 0 ? y - 1 : 0) * w, r0 = y * w, rp = (y < h - 1 ? y + 1 : y) * w;
      for (let x = 0; x < w; x++) {
        const xm = x > 0 ? x - 1 : 0, xp = x < w - 1 ? x + 1 : x;
        const a = gray[rm + xm], b = gray[rm + x], c = gray[rm + xp];
        const g = gray[rp + xm], hh = gray[rp + x], kk = gray[rp + xp];
        const gx = (c + 2 * gray[r0 + xp] + kk) - (a + 2 * gray[r0 + xm] + g);
        const gy = (g + 2 * hh + kk) - (a + 2 * b + c);
        const m2 = gx * gx + gy * gy;
        const i = r0 + x;

        let ink = 0;
        if (m2 > t2) {
          let e = (Math.sqrt(m2) - thresh) * eRange;
          if (e > 1) e = 1;
          ink = e * e * (3 - 2 * e) * lineK;
        }
        const tone = light ? gray[i] : 1 - gray[i];
        if (shade > 0 && tone >= 0.22) {
          // Each layer reveals more of its strokes as the tone darkens.
          let cell = L0[i];
          if ((cell >> 8) <= (tone - 0.22) * shade255) ink += (cell & 255) * (INK_UNIT * 0.8);
          if (tone >= 0.42) {
            cell = L1[i];
            if ((cell >> 8) <= (tone - 0.42) * shade255) ink += (cell & 255) * (INK_UNIT * 0.87);
            if (tone >= 0.6) {
              cell = L2[i];
              if ((cell >> 8) <= (tone - 0.6) * shade255) ink += (cell & 255) * (INK_UNIT * 0.94);
              if (tone >= 0.76) {
                cell = L3[i];
                if ((cell >> 8) <= (tone - 0.76) * shade255) ink += (cell & 255) * INK_UNIT;
              }
            }
          }
          // Pencil: graphite smudge in the deepest shadows (the old look).
          if (isPencil && tone > 0.7) ink = Math.max(ink, (tone - 0.7) / 0.3 * 0.55 * shade);
        }

        const p = i * 4;
        let r = paper[p], gg = paper[p + 1], bb = paper[p + 2];
        if (wash) {
          r += (wash[p] - r) * washAmt * 0.7;
          gg += (wash[p + 1] - gg) * washAmt * 0.7;
          bb += (wash[p + 2] - bb) * washAmt * 0.7;
        }
        if (ink > 0) {
          // Chalk and pencil skip over the paper's tooth.
          if (toothK) ink *= toothLo + toothK * paper[p + 3];
          // Graphite is grey and soft even pressed hard.
          if (isPencil) ink *= 0.72;
          const I = EXP[ink >= 6 ? 511 : (ink * 85) | 0];
          // Where strokes pile up, ballpoint ink goes deep and glossy.
          const deep = light || ink <= 1 ? 1 : 1 - Math.min(0.45, (ink - 1) * 0.3);
          r += (ir * deep - r) * I;
          gg += (ig * deep - gg) * I;
          bb += (ib * deep - bb) * I;
        }
        d[p] = r; d[p + 1] = gg; d[p + 2] = bb; d[p + 3] = 255;
      }
    }

    ctx.clearRect(0, 0, w, h);
    ctx.putImageData(img, 0, 0);
    decorate(ctx, w, h, params.sheet);
  }

  PF.Effects.register({
    id: 'sketch',
    name: 'Ballpoint',
    tagline: 'A blue ballpoint doodle in a school notebook: ruled lines, hatching, ink blobs.',
    accepts: ['image', 'video'],
    params: [
      { key: 'tool', label: 'Pen', type: 'select', options: ['ballpoint', 'fineliner', 'pencil', 'chalk'], default: 'ballpoint' },
      { key: 'sheet', label: 'Paper', type: 'select', options: ['ruled notebook', 'graph paper', 'plain paper', 'chalkboard'], default: 'ruled notebook' },
      { key: 'lineStrength', label: 'Outline strength', type: 'range', min: 0, max: 100, step: 1, default: 80 },
      { key: 'detail', label: 'Detail', type: 'range', min: 0, max: 100, step: 1, default: 62 },
      { key: 'hatching', label: 'Shading', type: 'range', min: 0, max: 100, step: 1, default: 72 },
      { key: 'spacing', label: 'Hatch spacing', type: 'range', min: 3, max: 14, step: 1, default: 5 },
      { key: 'pressure', label: 'Pressure variation', type: 'range', min: 0, max: 100, step: 1, default: 70 },
      { key: 'blobs', label: 'Ink blobs', type: 'range', min: 0, max: 100, step: 1, default: 35 },
      { key: 'wash', label: 'Watercolor wash', type: 'range', min: 0, max: 100, step: 1, default: 0 },
      { key: 'ink', label: 'Ink', type: 'color', default: '#1f3aa6' },
      { key: 'paper', label: 'Paper color', type: 'color', default: '#fbfaf3' },
      { key: 'grain', label: 'Paper grain', type: 'toggle', default: true },
    ],
    presets: {
      'notebook ballpoint':    { tool: 'ballpoint', sheet: 'ruled notebook', lineStrength: 80, detail: 62, hatching: 72, spacing: 5, pressure: 70, blobs: 35, wash: 0, ink: '#1f3aa6', paper: '#fbfaf3', grain: true },
      'graph paper fineliner': { tool: 'fineliner', sheet: 'graph paper', lineStrength: 90, detail: 66, hatching: 80, spacing: 5, pressure: 10, blobs: 0, wash: 0, ink: '#16161b', paper: '#f6f8f2', grain: false },
      pencil:                  { tool: 'pencil', sheet: 'plain paper', lineStrength: 70, detail: 60, hatching: 60, spacing: 6, pressure: 40, blobs: 0, wash: 0, ink: '#2e2d33', paper: '#fcfcf7', grain: true },
      chalkboard:              { tool: 'chalk', sheet: 'chalkboard', lineStrength: 85, detail: 62, hatching: 75, spacing: 6, pressure: 60, blobs: 0, wash: 0, ink: '#f1f1e8', paper: '#2a3d33', grain: true },
    },
    apply,
  });
})();
