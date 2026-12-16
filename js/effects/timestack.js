/**
 * effects/timestack.js
 * Stacks recent frames one behind the other, each nudged a little further
 * back, so the video becomes a block of time you look at from an angle:
 * the front face is "now", and the top and side faces show how the edges
 * of the picture moved over the last second or two. Slice mode thins the
 * stack into separate floating sheets; trail mode fades them like ghosts.
 *
 * PROBLEM: drawing a true 3D volume would need WebGL.
 * SOLUTION: an oblique projection is enough for the look -- draw the
 * frames back to front, each offset along one screen direction and
 * slightly shaded with depth. The faces of the "cube" are just the edges
 * of the frames peeking out behind each other.
 */
(function () {
  const history = new PF.fx.FrameHistory(120);

  function apply(ctx, source, w, h, params, timeMs, info) {
    history.push(source, w, h, !!(info && info.isStatic), timeMs, params.motion);

    const layers = params.layers;
    const every = params.spacing;
    const ang = (params.angle * Math.PI) / 180;
    const step = (params.offset / 100) * Math.min(w, h) * 0.02;
    const dx = Math.cos(ang) * step, dy = -Math.sin(ang) * step;
    const totalX = Math.abs(dx * (layers - 1)), totalY = Math.abs(dy * (layers - 1));
    // Shrink the frames so the whole stack fits the canvas.
    const s = Math.min((w - totalX) / w, (h - totalY) / h) * 0.94;
    const fw = w * s, fh = h * s;
    const x0 = (w - fw - totalX) / 2 + (dx < 0 ? totalX : 0);
    const y0 = (h - fh - totalY) / 2 + (dy < 0 ? totalY : 0);

    ctx.fillStyle = params.background;
    ctx.fillRect(0, 0, w, h);

    for (let k = layers - 1; k >= 0; k--) {
      const frame = history.ago(k * every);
      if (!frame) continue;
      const x = x0 + dx * k, y = y0 + dy * k;
      const depth = k / Math.max(1, layers - 1);
      if (params.style === 'slices' && k % 3 !== 0 && k !== 0) continue;
      ctx.globalAlpha = params.style === 'trails' ? Math.max(0.08, 1 - depth) * (k === 0 ? 1 : 0.55) : 1;
      ctx.drawImage(frame, x, y, fw, fh);
      // Shade deeper layers so the block reads as solid.
      if (params.shade > 0 && k > 0) {
        ctx.globalAlpha = (params.shade / 100) * depth * 0.8;
        ctx.fillStyle = '#000';
        ctx.fillRect(x, y, fw, fh);
      }
      ctx.globalAlpha = 1;
      if (params.edges) {
        ctx.strokeStyle = params.edgeColor;
        ctx.lineWidth = k === 0 ? 2 : 1;
        ctx.globalAlpha = k === 0 ? 1 : 0.5;
        ctx.strokeRect(x + 0.5, y + 0.5, fw - 1, fh - 1);
        ctx.globalAlpha = 1;
      }
    }
  }

  PF.Effects.register({
    id: 'timestack',
    name: 'Time Stack',
    tagline: 'Turn a clip into a block of time: now in front, the last few seconds stacked behind.',
    accepts: ['image', 'video'],
    animated: true,
    note: 'Made for video with movement. Still images get a gentle drift so the stack has something to show.',
    params: [
      { key: 'layers', label: 'Layers', type: 'range', min: 3, max: 60, step: 1, default: 28 },
      { key: 'spacing', label: 'Frames between layers', type: 'range', min: 1, max: 4, step: 1, default: 2 },
      { key: 'angle', label: 'Viewing angle', type: 'range', min: 0, max: 360, step: 1, default: 40 },
      { key: 'offset', label: 'Depth', type: 'range', min: 2, max: 100, step: 1, default: 40 },
      { key: 'style', label: 'Style', type: 'select', options: ['solid', 'slices', 'trails'], default: 'solid' },
      { key: 'shade', label: 'Depth shading', type: 'range', min: 0, max: 100, step: 1, default: 45 },
      { key: 'background', label: 'Background', type: 'color', default: '#15141a' },
      { key: 'edgeColor', label: 'Edges', type: 'color', default: '#fcfcf7', showIf: (p) => !!p.edges },
      { key: 'edges', label: 'Draw edges', type: 'toggle', default: true },
      { key: 'motion', label: 'Motion for still images', type: 'range', min: 0, max: 100, step: 1, default: 50 },
    ],
    presets: {
      cube:   { layers: 28, spacing: 2, angle: 40, offset: 40, style: 'solid', shade: 45, background: '#15141a', edgeColor: '#fcfcf7', edges: true },
      sheets: { layers: 45, spacing: 1, angle: 25, offset: 70, style: 'slices', shade: 20, background: '#f3f4ee', edgeColor: '#2e2d33', edges: true },
      ghosts: { layers: 20, spacing: 3, angle: 300, offset: 25, style: 'trails', shade: 0, background: '#000000', edgeColor: '#ffffff', edges: false },
    },
    apply,
  });
})();
