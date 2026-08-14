/**
 * effects/blobtrace.js
 * An original, simplified take on the "connected tracking points" look
 * (artkit's BabyTrack/ImageTrack). This is NOT real computer-vision blob
 * detection (no SIFT/DoG/optical flow) -- it's a lightweight, honest
 * approximation built from three understandable steps, cheap enough to
 * rerun on every video frame for a genuine live-tracking feel:
 *   1. Downsample to a coarse grid (native-scaler averaged, same trick as
 *      halftone.js) and score each cell by local contrast against its
 *      4-neighbors -- a crude edge/corner detector.
 *   2. Greedily keep the highest-scoring cells, skipping any candidate too
 *      close to one already kept, so points spread across the frame
 *      instead of clumping on one strong edge.
 *   3. Connect each kept point to its two nearest neighbors, which reads
 *      as a coherent network without the O(n^2) clutter of connecting
 *      everything to everything.
 */
(function () {
  const tinyCache = {};

  function apply(ctx, source, w, h, params) {
    const cols = Math.max(4, Math.round(params.density));
    const rows = Math.max(4, Math.round(params.density * (h / w)));
    const cellW = w / cols, cellH = h / rows;

    const tiny = PF.canvas.scratchCanvas(tinyCache, cols, rows);
    const tctx = tiny.getContext('2d', { willReadFrequently: true });
    tctx.imageSmoothingEnabled = true;
    tctx.clearRect(0, 0, cols, rows);
    tctx.drawImage(source, 0, 0, cols, rows);
    const data = tctx.getImageData(0, 0, cols, rows).data;

    const n = cols * rows;
    const lum = new Float32Array(n);
    for (let p = 0; p < n; p++) {
      const i = p * 4;
      lum[p] = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
    }

    // Step 1: score = average brightness difference from this cell's
    // 4-neighbors -- high where the grid crosses an edge, near zero over
    // flat regions (sky, a plain wall, etc).
    const scores = new Float32Array(n);
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const p = gy * cols + gx;
        let s = 0, c = 0;
        if (gx > 0) { s += Math.abs(lum[p] - lum[p - 1]); c++; }
        if (gx < cols - 1) { s += Math.abs(lum[p] - lum[p + 1]); c++; }
        if (gy > 0) { s += Math.abs(lum[p] - lum[p - cols]); c++; }
        if (gy < rows - 1) { s += Math.abs(lum[p] - lum[p + cols]); c++; }
        scores[p] = c ? s / c : 0;
      }
    }

    // Step 2: greedy top-K with minimum-distance suppression.
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => scores[b] - scores[a]);
    const minDist = params.minDistance;
    const chosen = [];
    for (const idx of order) {
      if (chosen.length >= params.points) break;
      if (scores[idx] <= 0.5) continue; // treat near-flat cells as "nothing here", not a point
      const gx = idx % cols, gy = Math.floor(idx / cols);
      let farEnough = true;
      for (const c of chosen) {
        const dx = c.gx - gx, dy = c.gy - gy;
        if (dx * dx + dy * dy < minDist * minDist) { farEnough = false; break; }
      }
      if (farEnough) {
        chosen.push({ gx, gy, score: scores[idx], x: gx * cellW + cellW / 2, y: gy * cellH + cellH / 2 });
      }
    }

    // Background: either the (dimmed) source image, or a plain panel color
    // for a pure network-diagram look.
    ctx.clearRect(0, 0, w, h);
    if (params.showImage) {
      ctx.drawImage(source, 0, 0, w, h);
      ctx.fillStyle = `rgba(6,7,10,${params.imageDim / 100})`;
      ctx.fillRect(0, 0, w, h);
    } else {
      ctx.fillStyle = '#0b0c10';
      ctx.fillRect(0, 0, w, h);
    }

    // Step 3: connect each point to its two nearest neighbors.
    ctx.strokeStyle = params.lineColor;
    ctx.lineWidth = 1.25;
    ctx.globalAlpha = 0.85;
    chosen.forEach((p) => {
      const nearest = chosen
        .filter((o) => o !== p)
        .map((o) => ({ o, d: (o.x - p.x) ** 2 + (o.y - p.y) ** 2 }))
        .sort((a, b) => a.d - b.d)
        .slice(0, 2);
      nearest.forEach(({ o }) => {
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(o.x, o.y); ctx.stroke();
      });
    });
    ctx.globalAlpha = 1;

    chosen.forEach((p) => {
      const r = 4 + Math.min(1, p.score / 60) * 14;
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = params.nodeColor;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.beginPath(); ctx.arc(p.x, p.y, 2, 0, Math.PI * 2);
      ctx.fillStyle = params.nodeColor;
      ctx.fill();
    });
  }

  PF.Effects.register({
    id: 'blobtrace',
    name: 'BlobTrace',
    tagline: 'Detects high-contrast points and connects them into a tracking-style network.',
    accepts: ['image', 'video'],
    params: [
      { key: 'density', label: 'Grid density', type: 'range', min: 8, max: 40, step: 1, default: 20 },
      { key: 'points', label: 'Point count', type: 'range', min: 4, max: 24, step: 1, default: 10 },
      { key: 'minDistance', label: 'Min. spacing', type: 'range', min: 2, max: 20, step: 1, default: 6 },
      { key: 'lineColor', label: 'Line color', type: 'color', default: '#4fd8c4' },
      { key: 'nodeColor', label: 'Node color', type: 'color', default: '#f2a93c' },
      { key: 'showImage', label: 'Show image', type: 'toggle', default: true },
      { key: 'imageDim', label: 'Image dimming', type: 'range', min: 0, max: 100, step: 1, default: 45 },
    ],
    presets: {
      portrait: { density: 22, points: 9, minDistance: 5, lineColor: '#4fd8c4', nodeColor: '#f2a93c', showImage: true, imageDim: 45 },
      network:  { density: 28, points: 16, minDistance: 4, lineColor: '#f2a93c', nodeColor: '#4fd8c4', showImage: false, imageDim: 0 },
      sparse:   { density: 16, points: 6, minDistance: 7, lineColor: '#4fd8c4', nodeColor: '#4fd8c4', showImage: true, imageDim: 55 },
    },
    apply,
  });
})();
