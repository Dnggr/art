/**
 * effects/engraving.js
 * Intaglio printmaking: the picture cut into a copper plate and printed on
 * damp paper. Four plates, each a real process:
 *
 *   copperplate  Burin engraving. One set of parallel lines that swell
 *                where the picture is dark and taper to nothing in the
 *                lights, bent over the forms like lines on a banknote
 *                portrait; a second and third set cross them in the
 *                shadows (cross-hatching).
 *   banknote     The same cut finer, in one green ink, with the picture
 *                faded into an oval vignette.
 *   etching      Lines drawn through a wax ground with a needle: they
 *                follow the local shapes, wobble a little by hand, and
 *                the plate keeps a thin film of ink (plate tone).
 *   mezzotint    The whole plate roughened into a velvet black burr and
 *                burnished back toward the light: soft, grainy, no lines.
 *
 * Around the image: the plate mark (the copper's edge pressed into the
 * paper, a bevel with a highlight and a shadow) and a title under it.
 *
 * Why the lines bend instead of following edges exactly: a direction
 * field that turns every few pixels makes parallel lines converge into
 * moiré and wood-grain swirls. Displacing straight lines by a blurred
 * copy of the picture gives the classic engraved-portrait look (lines
 * ride over the forms) and stays steady on video. Etching bends them
 * further and adds a hand wobble.
 *
 * Lines are anti-aliased by coverage: each pixel measures its distance to
 * the nearest line centre and compares it with that line's half width.
 */
(function () {
  const cache = {};
  const PLATES = ['copperplate', 'banknote', 'etching', 'mezzotint'];

  function coverCrop(sw, sh, tw, th) {
    const s = Math.max(tw / sw, th / sh);
    const cw = tw / s, ch = th / s;
    return [(sw - cw) / 2, (sh - ch) / 2, cw, ch];
  }

  // Source -> gw x gh RGBA, cover-cropped so the picture is never squashed.
  function readCover(source, gw, gh) {
    const c = PF.canvas.scratchCanvas(cache, gw, gh);
    const x = c.getContext('2d', { willReadFrequently: true });
    const sw = source.videoWidth || source.width, sh = source.videoHeight || source.height;
    const [sx, sy, cw, ch] = coverCrop(sw || gw, sh || gh, gw, gh);
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.clearRect(0, 0, gw, gh);
    x.drawImage(source, sx, sy, cw, ch, 0, 0, gw, gh);
    return x.getImageData(0, 0, gw, gh).data;
  }

  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

  // Coverage (0..1) of a set of parallel lines at position `across`
  // (in periods), with half width `hw` (fraction of a period) and pixel
  // period `per`: distance to the nearest centre vs. half width, 1px ramp.
  function lineCov(across, hw, per) {
    if (hw <= 0) return 0;
    const f = across - Math.floor(across);
    const dist = (f < 0.5 ? f : 1 - f) * per;
    return clamp01(hw * per - dist + 0.5);
  }

  function apply(ctx, source, w, h, params) {
    const s = PF.fx.frameScale(w, h);
    const plate = PLATES.indexOf(params.plate) < 0 ? 'copperplate' : params.plate;
    const showMark = params.platemark && w > 160 && h > 120;
    const margin = showMark ? params.margin / 100 * Math.min(w, h) : 0;
    const caption = showMark && params.title && h > 200;
    const bottom = margin + (caption ? Math.max(14, margin * 0.8) : 0);
    const ix = Math.round(margin), iy = Math.round(margin);
    const iw = Math.max(8, Math.round(w - margin * 2)), ih = Math.max(8, Math.round(h - margin - bottom));

    // Tone on a grid ~2px per cell, stretched to the full range.
    const cell = Math.max(1.5, 2 * s);
    const gw = Math.max(8, Math.round(iw / cell)), gh = Math.max(8, Math.round(ih / cell));
    const data = readCover(source, gw, gh);
    let L = PF.grid.blur(PF.grid.luminance(data, gw, gh), gw, gh, 1);
    L = PF.fx.stretchTones(L, 1);
    const con = params.contrast / 50; // 1 = as is
    for (let i = 0; i < L.length; i++) {
      let v = 0.5 + (L[i] - 0.5) * con;
      L[i] = clamp01(v);
    }
    // Forms for the lines to ride over: a broad and a closer blur.
    const broad = PF.grid.blur(L, gw, gh, Math.max(2, Math.round(gw / 40)));
    const near = PF.grid.blur(L, gw, gh, 2);

    const ink = PF.fx.hexToRgb(params.ink), paper = PF.fx.hexToRgb(params.paper);
    const fibre = PF.grid.noise(180, 130, 21), wipe = PF.grid.noise(14, 10, 4), wob = PF.grid.noise(60, 44, 9);
    const tex = params.texture / 100;
    const per = Math.max(2.2, (plate === 'banknote' ? 0.75 : 1) * params.spacing * s);
    const depth = params.depth / 100;
    const hatch = params.hatch / 100;
    const th = params.angle * Math.PI / 180;
    const ca = Math.cos(th), sa = Math.sin(th);
    const th2 = th + 1.0, ca2 = Math.cos(th2), sa2 = Math.sin(th2);
    const th3 = th - 0.85, ca3 = Math.cos(th3), sa3 = Math.sin(th3);
    const plateTone = (plate === 'etching' ? 0.09 : plate === 'mezzotint' ? 0.05 : 0.03) * tex;
    const oval = plate === 'banknote' || params.vignette;
    const etch = plate === 'etching';
    // Mezzotint burr: value noise at ~1.3px, cached per size.
    let burr = null, bw = 0, bh = 0;
    if (plate === 'mezzotint') {
      bw = Math.max(8, Math.round(iw / 1.1)); bh = Math.max(8, Math.round(ih / 1.1));
      burr = PF.grid.noise(bw, bh, 33);
    }

    const img = ctx.createImageData(w, h);
    const d = img.data;
    const pr = paper[0], pg = paper[1], pb = paper[2];

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        const fb = PF.grid.sample(fibre, 180, 130, x / w * 179, y / h * 129);
        let shade = 1 - (fb - 0.5) * 0.06 * tex; // paper fibre
        let cov = 0;
        const u = (x - ix) / iw, v = (y - iy) / ih;
        if (u >= 0 && u < 1 && v >= 0 && v < 1) {
          const gx = u * (gw - 1), gy = v * (gh - 1);
          const t = PF.grid.sample(L, gw, gh, gx, gy);
          // Oval vignette: every line tapers smoothly to nothing at the rim.
          let keepV = 1;
          if (oval) {
            const ex = (u - 0.5) / 0.47, ey = (v - 0.5) / 0.47;
            const r = Math.sqrt(ex * ex + ey * ey);
            keepV = 1 - clamp01((r - 0.8) / 0.2);
            keepV *= keepV * (3 - 2 * keepV);
          }
          const nz = PF.grid.sample(wob, 60, 44, u * 59, v * 43);

          if (plate === 'mezzotint') {
            const n = PF.grid.sample(burr, bw, bh, u * (bw - 1), v * (bh - 1));
            // Burnished lights: the darker the tone, the more burr holds ink.
            const keep = (Math.pow(1 - t, 1.05) * 1.08 - 0.04) * keepV;
            cov = clamp01((keep - n) * 3.2 + 0.5) * (0.35 + 0.65 * keepV);
          } else {
            const b = PF.grid.sample(broad, gw, gh, gx, gy), nr = PF.grid.sample(near, gw, gh, gx, gy);
            // Straight lines displaced by the forms (in periods); the
            // etching needle wanders more and wobbles by hand.
            let a1 = (-sa * x + ca * y) / per + (b - 0.5) * depth * (etch ? 11 : 7) + (nr - 0.5) * depth * (etch ? 3.5 : 2.2);
            if (etch) a1 += (nz - 0.5) * 0.9 * tex;
            const dark = 1 - t;
            // Main lines: hairline in the lights, swelling in the darks.
            const hw1 = clamp01((0.97 - t) / 0.08) * (0.04 + (etch ? 0.3 : 0.38) * Math.pow(dark, 1.2)) * (1 + (nz - 0.5) * 0.25 * tex) * keepV;
            let c1 = lineCov(a1, hw1, per);
            // Burin lines break into dots and flicks in the lightest tones.
            if (t > 0.78 && !etch) {
              const along = (ca * x + sa * y) / (per * 2.4) + Math.floor(a1) * 0.37;
              const f = along - Math.floor(along);
              if (f > 1 - (0.94 - t) * 5) c1 = 0;
            }
            let c2 = 0, c3 = 0;
            if (hatch > 0 && t < 0.55) {
              const a2 = (-sa2 * x + ca2 * y) / per + (b - 0.5) * depth * 3 + (etch ? (nz - 0.5) * 0.6 * tex : 0);
              c2 = lineCov(a2, (0.55 - t) / 0.55 * 0.34 * hatch * keepV, per);
            }
            if (hatch > 0 && t < 0.24) {
              const a3 = (-sa3 * x + ca3 * y) / (per * 0.9);
              c3 = lineCov(a3, (0.24 - t) / 0.24 * 0.3 * hatch * keepV, per * 0.9);
            }
            cov = 1 - (1 - c1) * (1 - c2) * (1 - c3);
          }
          // Plate tone: a thin, unevenly wiped film of ink over the plate.
          const wp = PF.grid.sample(wipe, 14, 10, u * 13, v * 9);
          const edge = Math.min(u, 1 - u, v, 1 - v);
          shade -= plateTone * (0.5 + wp) * (1 - clamp01(edge * 6) * 0.5);
          // Ink starves a little where the paper fibre is high.
          cov *= 1 - (fb > 0.75 ? (fb - 0.75) * 1.4 * tex : 0);
        }
        d[o] = pr * shade + (ink[0] - pr * shade) * cov;
        d[o + 1] = pg * shade + (ink[1] - pg * shade) * cov;
        d[o + 2] = pb * shade + (ink[2] - pb * shade) * cov;
        d[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    if (showMark) {
      // Plate mark: the copper's bevelled edge pressed into the paper.
      const pad = Math.max(4, Math.round(margin * 0.32));
      const px = ix - pad, py = iy - pad, pw = iw + pad * 2, ph = ih + pad * 2;
      const lw = Math.max(1, 1.4 * s);
      ctx.save();
      ctx.lineWidth = lw;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.16)';
      ctx.beginPath(); ctx.moveTo(px, py + ph); ctx.lineTo(px, py); ctx.lineTo(px + pw, py); ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.beginPath(); ctx.moveTo(px + lw, py + ph); ctx.lineTo(px + pw, py + ph); ctx.lineTo(px + pw, py + lw); ctx.stroke();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.08)';
      ctx.strokeRect(px + lw * 1.5, py + lw * 1.5, pw - lw * 3, ph - lw * 3);
      // A fine engraved border line round the image.
      ctx.strokeStyle = 'rgba(' + ink.join(',') + ', 0.85)';
      ctx.lineWidth = Math.max(0.8, 0.9 * s);
      ctx.strokeRect(ix - 0.5, iy - 0.5, iw + 1, ih + 1);
      if (caption) {
        const fs = Math.max(9, Math.round(Math.min((bottom - margin) * 0.55 + margin * 0.2, 15 * s + 3)));
        ctx.fillStyle = 'rgba(' + ink.join(',') + ', 0.88)';
        ctx.font = 'italic ' + fs + 'px "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(params.title, w / 2, Math.min(h - fs * 0.7, py + ph + (h - py - ph) / 2));
      }
      ctx.restore();
    }
  }

  PF.Effects.register({
    id: 'engraving',
    name: 'Engraving',
    tagline: 'Cut into copper and printed: swelling burin lines, cross-hatching, a plate mark on cream paper.',
    accepts: ['image', 'video'],
    params: [
      { key: 'plate', label: 'Plate', type: 'select', options: PLATES, default: 'copperplate' },
      { key: 'spacing', label: 'Line spacing', type: 'range', min: 3, max: 12, step: 0.5, default: 5.5 },
      { key: 'angle', label: 'Line angle', type: 'range', min: -60, max: 60, step: 1, default: -8 },
      { key: 'depth', label: 'Lines follow forms', type: 'range', min: 0, max: 100, step: 1, default: 55 },
      { key: 'hatch', label: 'Cross-hatching', type: 'range', min: 0, max: 100, step: 1, default: 80 },
      { key: 'contrast', label: 'Contrast', type: 'range', min: 25, max: 90, step: 1, default: 55 },
      { key: 'texture', label: 'Ink and paper', type: 'range', min: 0, max: 100, step: 1, default: 55 },
      { key: 'ink', label: 'Ink', type: 'color', default: '#1c1a19' },
      { key: 'paper', label: 'Paper', type: 'color', default: '#efe7d4' },
      { key: 'vignette', label: 'Oval vignette', type: 'toggle', default: false },
      { key: 'platemark', label: 'Plate mark', type: 'toggle', default: true },
      { key: 'margin', label: 'Paper margin', type: 'range', min: 2, max: 14, step: 0.5, default: 7 },
      { key: 'title', label: 'Title', type: 'text', default: 'A View, drawn from Nature', maxLength: 48 },
    ],
    presets: {
      copperplate: { plate: 'copperplate', ink: '#1c1a19', paper: '#efe7d4', spacing: 5.5, depth: 55, hatch: 80, angle: -8, vignette: false },
      banknote:    { plate: 'banknote', ink: '#1f4636', paper: '#e8ebdc', spacing: 5, depth: 70, hatch: 70, angle: 0, vignette: true },
      etching:     { plate: 'etching', ink: '#3a2a20', paper: '#f1e6cf', spacing: 5, hatch: 75, texture: 70, angle: 35, vignette: false },
      mezzotint:   { plate: 'mezzotint', ink: '#17151a', paper: '#ece4d2', contrast: 60, texture: 50, vignette: false },
      'red etching': { plate: 'etching', ink: '#8a3324', paper: '#f2e5cc', spacing: 6, hatch: 60, texture: 65, angle: 30, vignette: false },
    },
    apply,
  });
})();
