/**
 * effects/blobtrace.js
 * An original, simplified take on the "connected tracking points" look.
 * This is NOT real computer-vision blob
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

    // Step 3: connect each point to its nearest neighbors.
    const ui = Math.max(1, Math.min(w, h) / 600); // keep strokes/labels readable at any size
    ctx.strokeStyle = params.lineColor;
    ctx.lineWidth = 1.25 * ui;
    ctx.globalAlpha = 0.85;
    if (params.lineStyle === 'dashed') ctx.setLineDash([6 * ui, 5 * ui]);
    const drawn = new Set();
    chosen.forEach((p, pi) => {
      const nearest = chosen
        .map((o, oi) => ({ o, oi, d: (o.x - p.x) ** 2 + (o.y - p.y) ** 2 }))
        .filter((e) => e.o !== p)
        .sort((a, b) => a.d - b.d)
        .slice(0, params.links);
      nearest.forEach(({ o, oi }) => {
        const key = pi < oi ? pi + '-' + oi : oi + '-' + pi;
        if (drawn.has(key)) return;
        drawn.add(key);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        if (params.lineStyle === 'curved') {
          const mx = (p.x + o.x) / 2, my = (p.y + o.y) / 2;
          const nx = -(o.y - p.y) * 0.2, ny = (o.x - p.x) * 0.2;
          ctx.quadraticCurveTo(mx + nx, my + ny, o.x, o.y);
        } else {
          ctx.lineTo(o.x, o.y);
        }
        ctx.stroke();
      });
    });
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    ctx.strokeStyle = params.nodeColor;
    ctx.fillStyle = params.nodeColor;
    ctx.lineWidth = 1.5 * ui;
    chosen.forEach((p, i) => {
      const r = (4 + Math.min(1, p.score / 60) * 14) * ui * (params.markerSize / 100);
      ctx.beginPath();
      if (params.marker === 'box') {
        ctx.rect(p.x - r, p.y - r, r * 2, r * 2);
        ctx.stroke();
        // Corner ticks, like a tracker's bounding box.
        const t = r * 0.45;
        ctx.beginPath();
        [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sy]) => {
          ctx.moveTo(p.x + sx * (r + t), p.y + sy * r); ctx.lineTo(p.x + sx * r, p.y + sy * r);
          ctx.moveTo(p.x + sx * r, p.y + sy * (r + t)); ctx.lineTo(p.x + sx * r, p.y + sy * r);
        });
        ctx.stroke();
      } else if (params.marker === 'crosshair') {
        ctx.moveTo(p.x - r * 1.6, p.y); ctx.lineTo(p.x - r * 0.4, p.y);
        ctx.moveTo(p.x + r * 0.4, p.y); ctx.lineTo(p.x + r * 1.6, p.y);
        ctx.moveTo(p.x, p.y - r * 1.6); ctx.lineTo(p.x, p.y - r * 0.4);
        ctx.moveTo(p.x, p.y + r * 0.4); ctx.lineTo(p.x, p.y + r * 1.6);
        ctx.stroke();
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.stroke();
      } else if (params.marker === 'dot') {
        ctx.arc(p.x, p.y, r * 0.6, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath(); ctx.arc(p.x, p.y, 2 * ui, 0, Math.PI * 2);
        ctx.fill();
      }
      if (params.labels) {
        ctx.font = `${Math.round(10 * ui)}px ui-monospace, Menlo, Consolas, monospace`;
        ctx.textBaseline = 'bottom';
        ctx.textAlign = 'left';
        const id = String(i + 1).padStart(2, '0');
        ctx.fillText(`#${id} ${Math.round(p.x)},${Math.round(p.y)}`, p.x + r + 3 * ui, p.y - r * 0.4);
      }
    });
  }

  PF.Effects.register({
    id: 'blobtrace',
    name: 'BlobTrace',
    tagline: 'Detects high-contrast points and connects them into a tracking-style network.',
    accepts: ['image', 'video'],
    params: [
      { key: 'density', label: 'Grid density', type: 'range', min: 8, max: 40, step: 1, default: 20 },
      { key: 'points', label: 'Point count', type: 'range', min: 4, max: 60, step: 1, default: 12 },
      { key: 'minDistance', label: 'Min. spacing', type: 'range', min: 2, max: 20, step: 1, default: 6 },
      { key: 'links', label: 'Links per point', type: 'range', min: 0, max: 5, step: 1, default: 2 },
      { key: 'marker', label: 'Marker', type: 'select', options: ['ring', 'box', 'crosshair', 'dot'], default: 'ring' },
      { key: 'markerSize', label: 'Marker size', type: 'range', min: 30, max: 300, step: 5, default: 100 },
      { key: 'lineStyle', label: 'Lines', type: 'select', options: ['straight', 'curved', 'dashed'], default: 'straight' },
      { key: 'labels', label: 'Coordinate labels', type: 'toggle', default: false },
      { key: 'lineColor', label: 'Line color', type: 'color', default: '#4fd8c4' },
      { key: 'nodeColor', label: 'Node color', type: 'color', default: '#f2a93c' },
      { key: 'showImage', label: 'Show image', type: 'toggle', default: true },
      { key: 'imageDim', label: 'Image dimming', type: 'range', min: 0, max: 100, step: 1, default: 45 },
    ],
    presets: {
      portrait: { density: 22, points: 9, minDistance: 5, links: 2, marker: 'ring', lineStyle: 'straight', labels: false, lineColor: '#4fd8c4', nodeColor: '#f2a93c', showImage: true, imageDim: 45 },
      tracker:  { density: 30, points: 14, minDistance: 5, links: 1, marker: 'box', lineStyle: 'dashed', labels: true, lineColor: '#ffffff', nodeColor: '#ffe34a', showImage: true, imageDim: 25 },
      network:  { density: 36, points: 40, minDistance: 3, links: 3, marker: 'dot', lineStyle: 'curved', labels: false, lineColor: '#f2a93c', nodeColor: '#4fd8c4', showImage: false, imageDim: 0 },
      sparse:   { density: 16, points: 6, minDistance: 7, links: 2, marker: 'crosshair', lineStyle: 'straight', labels: false, lineColor: '#4fd8c4', nodeColor: '#4fd8c4', showImage: true, imageDim: 55 },
    },
    apply,
  });
})();
