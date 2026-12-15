/**
 * utils/gif.js
 * A small animated-GIF encoder, so clips can be saved in the one format
 * every chat app, story and phone gallery plays. No library, no server.
 *
 *   const enc = PF.gif.encoder(w, h);
 *   enc.add(imageData) ... per frame
 *   const blob = await enc.finish(delayCentiseconds, onProgress);
 *
 * PROBLEM: GIF allows only 256 colors. A separate palette per frame makes
 * flat areas shimmer as their nearest color changes frame to frame.
 * SOLUTION: one global palette for the whole clip, built with median cut
 * from pixels sampled across every frame. Each pixel then maps to its
 * nearest palette color through a 32k-entry cache keyed by 5-bit RGB, so
 * the nearest-color search runs at most once per distinct shade.
 *
 * PROBLEM: LZW compression needs a dictionary of (prefix, byte) -> code
 * that's reset every time it fills up (4096 codes), thousands of times per
 * clip; clearing a 1M-entry table each time would dominate the run time.
 * SOLUTION: stamp each entry with a generation number and bump the
 * generation instead of clearing. Stale entries simply stop matching.
 */
window.PF = window.PF || {};

PF.gif = (function () {
  function medianCut(px, k) {
    const n = px.length / 3;
    const idx = new Uint32Array(n);
    for (let i = 0; i < n; i++) idx[i] = i * 3;
    const span = (box) => {
      let best = -1, ch = 0;
      for (let c = 0; c < 3; c++) {
        let lo = 255, hi = 0;
        for (let i = box.a; i < box.b; i++) { const v = px[idx[i] + c]; if (v < lo) lo = v; if (v > hi) hi = v; }
        if (hi - lo > best) { best = hi - lo; ch = c; }
      }
      box.range = best; box.ch = ch;
      return box;
    };
    const boxes = [span({ a: 0, b: n })];
    while (boxes.length < k) {
      let bi = -1, br = 0;
      for (let i = 0; i < boxes.length; i++) {
        const bx = boxes[i];
        const score = bx.range * Math.sqrt(bx.b - bx.a);
        if (bx.b - bx.a > 1 && bx.range > 0 && score > br) { br = score; bi = i; }
      }
      if (bi < 0) break;
      const box = boxes[bi], c = box.ch;
      const part = Array.from(idx.subarray(box.a, box.b)).sort((p, q) => px[p + c] - px[q + c]);
      idx.set(part, box.a);
      const mid = box.a + (part.length >> 1);
      boxes.splice(bi, 1, span({ a: box.a, b: mid }), span({ a: mid, b: box.b }));
    }
    return boxes.map((bx) => {
      let r = 0, g = 0, b = 0;
      for (let i = bx.a; i < bx.b; i++) { r += px[idx[i]]; g += px[idx[i] + 1]; b += px[idx[i] + 2]; }
      const m = Math.max(1, bx.b - bx.a);
      return [Math.round(r / m), Math.round(g / m), Math.round(b / m)];
    });
  }

  function lzw(indices, minCode, out) {
    const clear = 1 << minCode, eoi = clear + 1;
    let codeSize = minCode + 1, next = eoi + 1, gen = 1;
    const table = lzw.table || (lzw.table = new Int32Array(1 << 20));
    table.fill(0); // generation 0 never matches, so this is a clean start
    let cur = 0, bits = 0;
    const bytes = [];
    const emit = (code) => {
      cur |= code << bits; bits += codeSize;
      while (bits >= 8) { bytes.push(cur & 255); cur >>>= 8; bits -= 8; }
    };
    emit(clear);
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const key = (prefix << 8) | k;
      const v = table[key];
      if ((v >>> 12) === gen) { prefix = v & 4095; continue; }
      emit(prefix);
      if (next === 4096) {
        emit(clear);
        next = eoi + 1; codeSize = minCode + 1; gen++;
      } else {
        // Grow the code size just before the first code that needs it,
        // in step with how a decoder reads the stream.
        if (next >= (1 << codeSize)) codeSize++;
        table[key] = (gen << 12) | next++;
      }
      prefix = k;
    }
    emit(prefix);
    emit(eoi);
    if (bits > 0) bytes.push(cur & 255);
    out.push(minCode);
    for (let i = 0; i < bytes.length; i += 255) {
      const len = Math.min(255, bytes.length - i);
      out.push(len);
      for (let j = 0; j < len; j++) out.push(bytes[i + j]);
    }
    out.push(0);
  }

  function encoder(w, h) {
    const frames = [];
    return {
      get count() { return frames.length; },
      add(imageData) { frames.push(new Uint8ClampedArray(imageData.data)); },
      async finish(delayCs, onProgress) {
        if (!frames.length) throw new Error('No frames to save.');
        // 1. Global palette from ~60k pixels sampled across all frames.
        const per = Math.max(1, Math.floor((w * h * frames.length) / 60000));
        const sample = [];
        frames.forEach((f, fi) => {
          for (let p = ((fi * 7) % per) * 4; p < f.length; p += per * 4) sample.push(f[p], f[p + 1], f[p + 2]);
        });
        const pal = medianCut(new Uint8Array(sample), 256);
        while (pal.length < 256) pal.push([0, 0, 0]);
        const cache = new Int16Array(32768).fill(-1);
        const nearest = (r, g, b) => {
          const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
          let c = cache[key];
          if (c >= 0) return c;
          let bd = Infinity;
          for (let i = 0; i < 256; i++) {
            const q = pal[i];
            const d = (r - q[0]) * (r - q[0]) * 2 + (g - q[1]) * (g - q[1]) * 4 + (b - q[2]) * (b - q[2]) * 3;
            if (d < bd) { bd = d; c = i; }
          }
          cache[key] = c;
          return c;
        };

        // 2. Header, logical screen with the global palette, loop forever.
        // Output is kept as one typed chunk per frame: a plain array of
        // numbers would cost ~8 bytes of memory per byte of GIF.
        const parts = [];
        let out = [];
        const str = (s) => { for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i)); };
        const u16 = (v) => { out.push(v & 255, (v >> 8) & 255); };
        str('GIF89a'); u16(w); u16(h);
        out.push(0xf7, 0, 0); // global table, 8 bits per color, 256 entries
        pal.forEach((c) => out.push(c[0], c[1], c[2]));
        out.push(0x21, 0xff, 11); str('NETSCAPE2.0'); out.push(3, 1, 0, 0, 0);
        parts.push(new Uint8Array(out));

        // 3. Frames.
        const indices = new Uint8Array(w * h);
        for (let fi = 0; fi < frames.length; fi++) {
          const f = frames[fi];
          for (let i = 0, p = 0; i < indices.length; i++, p += 4) indices[i] = nearest(f[p], f[p + 1], f[p + 2]);
          out = [];
          out.push(0x21, 0xf9, 4, 0x04); u16(delayCs); out.push(0, 0); // keep previous frame, no transparency
          out.push(0x2c); u16(0); u16(0); u16(w); u16(h); out.push(0);
          lzw(indices, 8, out);
          parts.push(new Uint8Array(out));
          frames[fi] = null; // free as we go
          if (onProgress) onProgress((fi + 1) / frames.length);
          await new Promise((r) => setTimeout(r, 0)); // keep the page responsive
        }
        parts.push(new Uint8Array([0x3b]));
        return new Blob(parts, { type: 'image/gif' });
      },
    };
  }

  return { encoder };
})();
