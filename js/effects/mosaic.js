/**
 * effects/mosaic.js
 * A Roman mosaic floor. The picture is laid in small hand-cut tesserae:
 * irregular 4-6 sided stones, each turned to follow the local contour
 * (andamento: rows laid parallel to every outline, see andamento()), colored from a
 * limited box of stone, set in grout, with a little per-stone shading
 * and chipped corners. A guilloche (braided wave) border band frames it.
 *
 * Byzantine gold smalti, clean subway tile and a pebble beach floor are
 * presets.
 */
(function () {
  const cache = {}, fineCache = {};
  const palCache = {};

  const PALETTES = {
    stone:     ['#efe6d2', '#d9c7a3', '#b8946a', '#8c5b3c', '#5e3a28', '#2c2420', '#a7412f', '#6c6f5a', '#c9b48a', '#3d4a52'],
    byzantine: ['#e8c25a', '#c9962e', '#f3e6c2', '#1f3b7a', '#2e5aa8', '#0f1e45', '#8e1f2a', '#3c6e4b', '#f8f4ea', '#14120f'],
    subway:    ['#f7f7f4', '#d6d6d2', '#9a9a96', '#4c4c4a', '#151517'],
    pebble:    ['#d8d2c4', '#b3a998', '#8a8173', '#5f584e', '#3a3631', '#a39276', '#c9c0ad', '#6f6a62'],
    'source colors': null,
  };

  /*
   * Andamento, done properly: tesserae laid in rows that run parallel to
   * the shapes, the way a mosaicist works (opus vermiculatum around each
   * figure, opus tessellatum filling the background in rows echoing the
   * frame).
   *
   *   1. Label a fine grid with the nearest stone color, clean specks.
   *   2. Distance from every cell to the nearest color edge or the frame
   *      (two-pass chamfer). Rows are bands of that distance, one tile
   *      deep, so they follow every outline and step away from it.
   *   3. Place tile centres along the middle of each row, about a tile
   *      apart (greedy, with a spatial hash).
   *   4. Per pixel: the tile is the nearest centre IN THE SAME ROW. Grout
   *      is where the pixel is close to the bisector with the next centre
   *      in that row, or close to the row's edge. That cuts each row into
   *      roughly square stones whose sides follow the contour.
   */
  function andamento(img, w, h, inset, source, size, pal, params) {
    const d = img.data;
    const c = Math.max(1.5, size / 3);
    const fw = Math.max(4, Math.round(w / c)), fh = Math.max(4, Math.round(h / c));
    const cxs = w / fw, cys = h / fh;
    const data = PF.grid.pixels(fineCache, source, fw, fh);
    let lab = new Uint8Array(fw * fh);
    for (let i = 0; i < lab.length; i++) lab[i] = PF.grid.nearest(pal, data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    lab = PF.grid.modeFilter(lab, fw, fh, pal.length);

    // 2. Chamfer distance (in pixels) to edges and the frame.
    const INF = 1e9, D = new Float32Array(fw * fh);
    const ix0 = inset / cxs, iy0 = inset / cys, ix1 = (w - inset) / cxs, iy1 = (h - inset) / cys;
    for (let y = 0; y < fh; y++) {
      for (let x = 0; x < fw; x++) {
        const i = y * fw + x, k = lab[i];
        const edge = x < ix0 || y < iy0 || x + 1 > ix1 || y + 1 > iy1 ||
          (x + 1 < fw && lab[i + 1] !== k) || (y + 1 < fh && lab[i + fw] !== k);
        D[i] = edge ? 0 : INF;
      }
    }
    const a1 = c, a2 = c * 1.4142;
    for (let y = 0; y < fh; y++) {
      for (let x = 0; x < fw; x++) {
        const i = y * fw + x; let v = D[i];
        if (x > 0) v = Math.min(v, D[i - 1] + a1);
        if (y > 0) { v = Math.min(v, D[i - fw] + a1); if (x > 0) v = Math.min(v, D[i - fw - 1] + a2); if (x + 1 < fw) v = Math.min(v, D[i - fw + 1] + a2); }
        D[i] = v;
      }
    }
    for (let y = fh - 1; y >= 0; y--) {
      for (let x = fw - 1; x >= 0; x--) {
        const i = y * fw + x; let v = D[i];
        if (x + 1 < fw) v = Math.min(v, D[i + 1] + a1);
        if (y + 1 < fh) { v = Math.min(v, D[i + fw] + a1); if (x + 1 < fw) v = Math.min(v, D[i + fw + 1] + a2); if (x > 0) v = Math.min(v, D[i + fw - 1] + a2); }
        D[i] = v;
      }
    }
    const Ds = PF.grid.blur(D, fw, fh, 1); // smoother row lines
    const rowOf = (v) => Math.floor(v / size + 0.5); // row 0 straddles the edge line

    // 3. Tile centres along the middle of each row.
    const bs = size, bw = Math.ceil(w / bs) + 1, bh = Math.ceil(h / bs) + 1;
    const buckets = new Array(bw * bh);
    const cx = [], cy = [], crow = [], ccol = [];
    const minD2 = (size * 0.92) * (size * 0.92);
    const jit = params.jitter / 100;
    // Thin features (outlines, lettering) get their stones first, so a
    // dark line becomes a continuous chain of dark tesserae (a keyline)
    // instead of a few chips that happened to land on it.
    const thin = new Uint8Array(fw * fh);
    for (let y = 0; y < fh; y++) {
      for (let x = 0; x < fw; x++) {
        const k = lab[y * fw + x]; let same = 0;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const xx = Math.min(fw - 1, Math.max(0, x + dx)), yy = Math.min(fh - 1, Math.max(0, y + dy));
          if (lab[yy * fw + xx] === k) same++;
        }
        thin[y * fw + x] = same < 11 ? 1 : 0;
      }
    }
    for (let pass = 0; pass < 2; pass++)
    for (let y = 0; y < fh; y++) {
      for (let x = 0; x < fw; x++) {
        const i = y * fw + x, v = Ds[i];
        if (pass === 0 && !thin[i]) continue;
        const r = rowOf(v), mid = r * size;
        if (pass === 1 && Math.abs(v - mid) > c * 0.75) continue;
        const px = (x + 0.5) * cxs, py = (y + 0.5) * cys;
        if (px < inset || py < inset || px > w - inset || py > h - inset) continue;
        const bx = (px / bs) | 0, by = (py / bs) | 0;
        let ok = true;
        for (let yy = by - 1; yy <= by + 1 && ok; yy++) {
          for (let xx = bx - 1; xx <= bx + 1 && ok; xx++) {
            const list = yy >= 0 && xx >= 0 && yy < bh && xx < bw ? buckets[yy * bw + xx] : null;
            if (!list) continue;
            for (let q = 0; q < list.length; q++) {
              const j = list[q];
              if (crow[j] !== r) continue;
              const dx = cx[j] - px, dy = cy[j] - py;
              if (dx * dx + dy * dy < minD2) { ok = false; break; }
            }
          }
        }
        if (!ok) continue;
        const j = cx.length;
        cx.push(px); cy.push(py); crow.push(r); ccol.push(lab[i]);
        (buckets[by * bw + bx] = buckets[by * bw + bx] || []).push(j);
      }
    }
    // Per-stone shade, and a little color variety within one stone type.
    const shade = new Float32Array(cx.length);
    for (let j = 0; j < cx.length; j++) shade[j] = 0.86 + PF.fx.hash(j, ccol[j], 3) * 0.24;

    // 4. Pixels.
    const grout = PF.fx.hexToRgb(params.grout);
    const gap = Math.max(0.5, size * params.gap / 100 * 0.55);
    const wob = PF.grid.noise(64, 44, 13);
    for (let y = inset; y < h - inset; y++) {
      for (let x = inset; x < w - inset; x++) {
        // Hand-cut: wobble the lookup a little so edges aren't ruled.
        const nx = x + (PF.grid.sample(wob, 64, 44, x / w * 63 * 3 % 63, y / h * 43) - 0.5) * size * 0.25 * jit;
        const ny = y + (PF.grid.sample(wob, 64, 44, y / h * 63, x / w * 43 * 3 % 43) - 0.5) * size * 0.25 * jit;
        const gx = Math.min(fw - 1, Math.max(0, nx / cxs - 0.5)), gy = Math.min(fh - 1, Math.max(0, ny / cys - 0.5));
        const v = PF.grid.sample(Ds, fw, fh, gx, gy);
        const r = rowOf(v);
        const rowEdge = Math.min(v - (r - 0.5) * size, (r + 0.5) * size - v);
        const bx = (nx / bs) | 0, by = (ny / bs) | 0;
        let b1 = -1, b2 = -1, d1 = Infinity, d2 = Infinity, any = -1, da = Infinity;
        for (let yy = by - 1; yy <= by + 1; yy++) {
          for (let xx = bx - 1; xx <= bx + 1; xx++) {
            const list = yy >= 0 && xx >= 0 && yy < bh && xx < bw ? buckets[yy * bw + xx] : null;
            if (!list) continue;
            for (let q = 0; q < list.length; q++) {
              const j = list[q];
              const dx = cx[j] - nx, dy = cy[j] - ny, dd = dx * dx + dy * dy;
              if (dd < da) { da = dd; any = j; }
              if (crow[j] !== r) continue;
              if (dd < d1) { d2 = d1; b2 = b1; d1 = dd; b1 = j; } else if (dd < d2) { d2 = dd; b2 = j; }
            }
          }
        }
        const o = (y * w + x) * 4;
        if (b1 < 0) b1 = any;
        if (b1 < 0) { d[o] = grout[0]; d[o + 1] = grout[1]; d[o + 2] = grout[2]; d[o + 3] = 255; continue; }
        let bis = Infinity;
        if (b2 >= 0) {
          const ex = cx[b2] - cx[b1], ey = cy[b2] - cy[b1], el = Math.sqrt(ex * ex + ey * ey) || 1;
          bis = (d2 - d1) / (2 * el);
        }
        const e = Math.min(bis, rowEdge, Math.sqrt(d1) > size * 0.9 ? 0 : Infinity);
        const col = pal[ccol[b1]];
        if (e < gap * 0.5) {
          d[o] = grout[0]; d[o + 1] = grout[1]; d[o + 2] = grout[2];
        } else {
          // Slight bevel: stones darken toward their edges.
          const bev = Math.min(1, (e - gap * 0.5) / (size * 0.18));
          const f = shade[b1] * (0.82 + 0.18 * bev);
          d[o] = Math.min(255, col[0] * f); d[o + 1] = Math.min(255, col[1] * f); d[o + 2] = Math.min(255, col[2] * f);
        }
        d[o + 3] = 255;
      }
    }
  }

  function apply(ctx, source, w, h, params) {
    const s = PF.fx.frameScale(w, h);
    const size = Math.max(3, params.tile * s);
    const band = params.border && Math.min(w, h) > 120 ? Math.round(size * 5) : 0;
    ctx.fillStyle = params.grout;
    ctx.fillRect(0, 0, w, h);

    const subwayMode = params.palette === 'subway';
    // Subway tiles are 2:1 bricks.
    const gw = Math.max(2, Math.round(w / (size * (subwayMode ? 2 : 1)))), gh = Math.max(2, Math.round(h / size));
    const cw = w / gw, ch = h / gh;
    const data = PF.grid.pixels(cache, source, gw, gh);

    let pal = PALETTES[params.palette];
    pal = pal ? pal.map(PF.fx.hexToRgb) : PF.grid.stablePalette(palCache, data, 10);
    const styles = pal.map((c) => [PF.grid.rgb(c, 1.12), PF.grid.rgb(c, 1), PF.grid.rgb(c, 0.86)]);

    const pebble = params.palette === 'pebble';
    const subway = subwayMode;
    // Stone and smalti floors: lay the picture in rows along the shapes
    // (per pixel), then only the border band below uses the grid loop.
    const laid = !pebble && !subway;
    if (laid) {
      const img = ctx.getImageData(0, 0, w, h);
      andamento(img, w, h, band, source, size, pal, params);
      ctx.putImageData(img, 0, 0);
    }
    const gap = params.gap / 100;
    const jit = params.jitter / 100;
    const r0 = Math.min(cw, ch) * 0.5 * (1 - gap);

    const borderColor = (x, y) => {
      // Two-strand braid: position along the band vs. across it.
      const inset = Math.min(x, y, w - x, h - y);
      if (inset > band) return -1;
      const along = (y < band || y > h - band) ? x : y;
      const across = inset / band; // 0 outside edge .. 1 inner edge
      if (across < 0.18 || across > 0.82) return 0; // dark framing rows
      const wave = 0.5 + 0.32 * Math.sin(along / band * Math.PI * 1.2);
      const wave2 = 0.5 - 0.32 * Math.sin(along / band * Math.PI * 1.2);
      if (Math.abs(across - wave) < 0.13) return 1;
      if (Math.abs(across - wave2) < 0.13) return 2;
      return 3;
    };
    const darkest = pal.reduce((bi, c, i, a) => (c[0] + c[1] + c[2] < a[bi][0] + a[bi][1] + a[bi][2] ? i : bi), 0);
    const lightest = pal.reduce((bi, c, i, a) => (c[0] + c[1] + c[2] > a[bi][0] + a[bi][1] + a[bi][2] ? i : bi), 0);
    const accentA = pebble || subway ? darkest : Math.min(pal.length - 1, 6);
    const accentB = pebble || subway ? Math.min(pal.length - 1, 2) : Math.min(pal.length - 1, 3);

    for (let gy = 0; gy < gh; gy++) {
      // Odd subway rows are offset half a brick, so they need one extra.
      for (let gx = subway && gy % 2 ? -1 : 0; gx < gw; gx++) {
        const i = gy * gw + Math.max(0, gx);
        const h1 = PF.fx.hash(gx, gy, 1), h2 = PF.fx.hash(gx, gy, 2), h3 = PF.fx.hash(gx, gy, 3);
        let cx = (gx + 0.5) * cw, cy = (gy + 0.5) * ch;
        if (subway) { if (gy % 2) cx += cw * 0.5; } else { const spread = pebble ? 0.6 : 0.3; cx += (h1 - 0.5) * cw * spread * jit; cy += (h2 - 0.5) * ch * spread * jit; }

        let k;
        const b = band ? borderColor(cx, cy) : -1;
        if (laid && b < 0) continue;
        if (b === 0) k = darkest;
        else if (b === 1) k = accentA;
        else if (b === 2) k = accentB;
        else if (b === 3) k = lightest;
        else k = PF.grid.nearest(pal, data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);

        const shade = 0.9 + h3 * 0.2;
        const col = pal[k];
        ctx.fillStyle = shade === 1 ? styles[k][1] : PF.grid.rgb(col, shade);

        ctx.beginPath();
        if (pebble) {
          const rx = r0 * (1.0 + h1 * 0.4), ry = r0 * (0.8 + h2 * 0.35);
          ctx.ellipse(cx, cy, rx, ry, h3 * Math.PI, 0, Math.PI * 2);
          ctx.fill();
          // Rounded stone: soft highlight on top-left.
          ctx.fillStyle = 'rgba(255,255,255,0.18)';
          ctx.beginPath(); ctx.ellipse(cx - rx * 0.25, cy - ry * 0.3, rx * 0.5, ry * 0.35, h3 * Math.PI, 0, Math.PI * 2); ctx.fill();
          continue;
        }
        if (subway) {
          const hw = cw * 0.5 * (1 - gap * 0.6), hh = ch * 0.5 * (1 - gap * 0.6);
          ctx.rect(cx - hw, cy - hh, hw * 2, hh * 2);
          ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,0.25)';
          ctx.fillRect(cx - hw, cy - hh, hw * 2, Math.max(1, hh * 0.18));
          continue;
        }
        // Border band stones: square-on, slightly irregular.
        const rot = (h1 - 0.5) * 0.5 * jit;
        const sides = 4 + Math.floor(h2 * 2.2 * jit);
        for (let v = 0; v < sides; v++) {
          const a = rot + Math.PI / 4 + v / sides * Math.PI * 2 + (PF.fx.hash(gx * 7 + v, gy, 4) - 0.5) * 0.5 * jit;
          const rr = r0 * 1.3 * (0.82 + PF.fx.hash(gx, gy * 7 + v, 5) * 0.3 * jit + (1 - jit) * 0.1);
          const px = cx + Math.cos(a) * rr, py = cy + Math.sin(a) * rr;
          if (v === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
      }
    }

    // Shared light: a soft sheen across the floor and dark grout pooling.
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, 'rgba(255,255,255,0.08)');
    g.addColorStop(1, 'rgba(0,0,0,0.12)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  PF.Effects.register({
    id: 'mosaic',
    name: 'Mosaic Floor',
    tagline: 'Hand-cut stone tesserae laid along the shapes, set in grout, with a braided border.',
    accepts: ['image', 'video'],
    params: [
      { key: 'palette', label: 'Stones', type: 'select', options: Object.keys(PALETTES), default: 'stone' },
      { key: 'tile', label: 'Tile size', type: 'range', min: 4, max: 30, step: 1, default: 11 },
      { key: 'gap', label: 'Grout gap', type: 'range', min: 0, max: 40, step: 1, default: 14 },
      { key: 'jitter', label: 'Hand-cut', type: 'range', min: 0, max: 100, step: 1, default: 70 },
      { key: 'grout', label: 'Grout', type: 'color', default: '#8d8678' },
      { key: 'border', label: 'Braided border', type: 'toggle', default: true },
    ],
    presets: {
      'roman floor':    { palette: 'stone', tile: 11, gap: 14, jitter: 70, grout: '#8d8678', border: true },
      'byzantine gold': { palette: 'byzantine', tile: 9, gap: 12, jitter: 55, grout: '#3a3226', border: true },
      'subway tile':    { palette: 'subway', tile: 14, gap: 10, jitter: 0, grout: '#2a2a2c', border: false },
      'pebble beach':   { palette: 'pebble', tile: 14, gap: 4, jitter: 90, grout: '#6e6656', border: false },
    },
    apply,
  });
})();
