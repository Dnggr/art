/**
 * effects/pulsesync.js
 * Beat-reactive pulses: zoom punches, RGB splits, color flashes, camera
 * shake and inverts that hit on the beat of a video's own soundtrack.
 *
 * WHERE THE BEAT COMES FROM
 *   - Video with sound, while playing: the engine feeds this effect a live
 *     audio analysis every frame (info.audio: bass / mid / treble / level,
 *     each 0..1, from a Web Audio AnalyserNode). This module runs its own
 *     beat detector on the bass band.
 *   - A song added in the Soundtrack section (works on stills too):
 *     same live analysis, so a photo can pulse to music.
 *   - Nothing playing: a metronome at the
 *     chosen BPM stands in for the music, so the effect still previews,
 *     and can be recorded as a looping clip.
 *
 * PROBLEM: a fixed loudness threshold either fires constantly on loud
 * tracks or never on quiet ones.
 * SOLUTION: compare the current bass energy against its own slow-moving
 * average (an exponential moving average). A beat is a sudden jump ABOVE
 * the recent norm, scaled by the Sensitivity slider, with a short refractory
 * window so one kick drum can't trigger twice.
 */
(function () {
  const det = { avg: 0, lastBeat: -1e9, lastT: 0 };

  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  /** Returns the pulse envelope 0..1 for this frame (1 = right on the beat). */
  function envelope(params, timeMs, audio) {
    const decay = Math.max(30, params.decay);
    if (audio && audio.active) {
      const bass = audio.bass;
      // Slow average of recent bass energy.
      det.avg = det.avg === 0 ? bass : det.avg * 0.94 + bass * 0.06;
      const ratio = 1.6 - (params.sensitivity / 100) * 0.55; // 1.05 (very sensitive) .. 1.6
      if (bass > det.avg * ratio && bass > 0.12 && timeMs - det.lastBeat > 170) det.lastBeat = timeMs;
      // Also breathe a little with the overall level, so quiet bars aren't dead.
      const since = timeMs - det.lastBeat;
      return Math.min(1, Math.exp(-since / decay) + audio.level * 0.15);
    }
    // Metronome fallback.
    const interval = 60000 / Math.max(30, params.bpm);
    const since = ((timeMs % interval) + interval) % interval;
    return Math.exp(-since / decay);
  }

  function rgbSplit(ctx, w, h, px) {
    if (px < 1) return;
    const img = ctx.getImageData(0, 0, w, h);
    const s = new Uint8ClampedArray(img.data);
    const d = img.data;
    const dx = Math.round(px);
    for (let y = 0; y < h; y++) {
      const row = y * w * 4;
      for (let x = 0; x < w; x++) {
        const i = row + x * 4;
        const ri = row + PF.canvas.clampInt(x - dx, 0, w - 1) * 4;
        const bi = row + PF.canvas.clampInt(x + dx, 0, w - 1) * 4;
        d[i] = s[ri];
        d[i + 2] = s[bi + 2];
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  function apply(ctx, source, w, h, params, timeMs, info) {
    const env = envelope(params, timeMs, info && info.audio);

    // Zoom punch + shake.
    const z = 1 + (params.zoom / 100) * env;
    const shake = (params.shake / 100) * Math.min(w, h) * 0.04 * env;
    const sx = (Math.random() - 0.5) * 2 * shake, sy = (Math.random() - 0.5) * 2 * shake;
    ctx.save();
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    ctx.translate(w / 2 + sx, h / 2 + sy);
    ctx.scale(z, z);
    ctx.drawImage(source, -w / 2, -h / 2, w, h);
    ctx.restore();

    // RGB split, only when it's actually visible (it's the costly part).
    const split = (params.rgbSplit / 100) * w * 0.03 * env;
    if (split >= 1) rgbSplit(ctx, w, h, split);

    // Invert on the hardest hits.
    if (params.invert && env > 0.75) {
      ctx.save();
      ctx.globalCompositeOperation = 'difference';
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    // Color flash.
    const fa = (params.flash / 100) * env * env;
    if (fa > 0.01) {
      const [r, g, b] = hexToRgb(params.flashColor);
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = `rgba(${r},${g},${b},${fa.toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
  }

  PF.Effects.register({
    id: 'pulsesync',
    name: 'PulseSync',
    tagline: 'Zoom punches, flashes and color splits that hit on the beat of your video’s soundtrack.',
    accepts: ['image', 'video'],
    animated: true,
    wantsAudio: true,
    note: 'Pulses follow the beat of whatever is playing: your video\u2019s own sound, or a song you add below. With nothing playing, they follow the tempo setting. Save a clip from the export menu.',
    params: [
      { key: 'zoom', label: 'Zoom punch', type: 'range', min: 0, max: 40, step: 1, default: 12 },
      { key: 'rgbSplit', label: 'Color split', type: 'range', min: 0, max: 100, step: 1, default: 40 },
      { key: 'shake', label: 'Shake', type: 'range', min: 0, max: 100, step: 1, default: 20 },
      { key: 'flash', label: 'Flash', type: 'range', min: 0, max: 100, step: 1, default: 35 },
      { key: 'flashColor', label: 'Flash color', type: 'color', default: '#ffe34a' },
      { key: 'decay', label: 'Pulse length (ms)', type: 'range', min: 40, max: 800, step: 10, default: 220 },
      { key: 'sensitivity', label: 'Beat sensitivity', type: 'range', min: 0, max: 100, step: 1, default: 55 },
      { key: 'bpm', label: 'Tempo without sound (BPM)', type: 'range', min: 60, max: 180, step: 1, default: 120 },
      { key: 'invert', label: 'Invert on big hits', type: 'toggle', default: false },
    ],
    presets: {
      club:   { zoom: 14, rgbSplit: 55, shake: 15, flash: 40, flashColor: '#ff4fd8', decay: 200, sensitivity: 55, bpm: 124, invert: false },
      punch:  { zoom: 28, rgbSplit: 10, shake: 45, flash: 0, flashColor: '#ffffff', decay: 160, sensitivity: 60, bpm: 100, invert: false },
      strobe: { zoom: 0, rgbSplit: 0, shake: 0, flash: 90, flashColor: '#ffffff', decay: 90, sensitivity: 70, bpm: 140, invert: true },
      dreamy: { zoom: 8, rgbSplit: 25, shake: 0, flash: 30, flashColor: '#8fe3ff', decay: 600, sensitivity: 40, bpm: 80, invert: false },
    },
    apply,
  });
})();
