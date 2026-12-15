/**
 * effects/frontpage.js
 * Puts your picture on the front page of a newspaper: masthead, date line,
 * headline, the photo printed in halftone or grey, and columns of body
 * copy. Nine languages (including right-to-left Arabic and CJK scripts),
 * and a "cut every" timer that jumps between them on a rhythm: the
 * newspaper match cut, where the same picture flashes through front pages
 * from around the world.
 *
 * PROBLEM: canvas has no text layout -- no wrapping, no columns, and CJK
 * text has no spaces to wrap on.
 * SOLUTION: a small word-wrapper that measures with ctx.measureText and
 * breaks on spaces, or on every character for scripts without spaces.
 */
(function () {
  const photoCache = {};

  const LANGS = {
    english:  { dir: 'ltr', cjk: false, head: 'Artist turns everyday photos into prints', body: 'Local artist turns everyday photos into prints. The new exhibition opens tomorrow at the town hall, and entry is free for everyone. Visitors can bring their own pictures and watch them change on the spot.', date: 'Tuesday edition' },
    español:  { dir: 'ltr', cjk: false, head: 'Artista convierte fotos cotidianas en grabados', body: 'Un artista local convierte fotos cotidianas en grabados. La nueva exposición abre mañana en el ayuntamiento y la entrada es gratuita para todos. Los visitantes pueden traer sus propias fotos.', date: 'Edición del martes' },
    français: { dir: 'ltr', cjk: false, head: 'Un artiste transforme des photos en estampes', body: 'Un artiste local transforme des photos du quotidien en estampes. La nouvelle exposition ouvre demain à la mairie et l’entrée est gratuite pour tous. Les visiteurs peuvent apporter leurs propres photos.', date: 'Édition du mardi' },
    deutsch:  { dir: 'ltr', cjk: false, head: 'Künstler verwandelt Alltagsfotos in Drucke', body: 'Ein lokaler Künstler verwandelt Alltagsfotos in Drucke. Die neue Ausstellung öffnet morgen im Rathaus, und der Eintritt ist für alle frei. Besucher können ihre eigenen Bilder mitbringen.', date: 'Dienstagsausgabe' },
    '日本語':  { dir: 'ltr', cjk: true, head: '芸術家、日常の写真を版画に', body: '地元の芸術家が日常の写真を版画に変える。新しい展覧会は明日、市役所で開幕し、入場は無料です。来場者は自分の写真を持ち込むこともできます。', date: '火曜日版' },
    '한국어':  { dir: 'ltr', cjk: false, head: '예술가, 일상 사진을 판화로', body: '지역 예술가가 일상 사진을 판화로 바꾼다. 새 전시회는 내일 시청에서 열리며 입장은 무료다. 방문객은 자신의 사진을 가져올 수 있다.', date: '화요일판' },
    'русский': { dir: 'ltr', cjk: false, head: 'Художник превращает фото в гравюры', body: 'Местный художник превращает повседневные фотографии в гравюры. Новая выставка открывается завтра в ратуше, вход свободный для всех. Посетители могут принести свои снимки.', date: 'Выпуск вторника' },
    'العربية': { dir: 'rtl', cjk: false, head: 'فنان يحوّل الصور اليومية إلى مطبوعات', body: 'فنان محلي يحوّل الصور اليومية إلى مطبوعات. يفتتح المعرض الجديد غدًا في مبنى البلدية، والدخول مجاني للجميع. يمكن للزوار إحضار صورهم الخاصة.', date: 'عدد الثلاثاء' },
    'हिन्दी':  { dir: 'ltr', cjk: false, head: 'कलाकार ने तस्वीरों को प्रिंट में बदला', body: 'स्थानीय कलाकार रोज़मर्रा की तस्वीरों को प्रिंट में बदलता है। नई प्रदर्शनी कल टाउन हॉल में खुलेगी और प्रवेश सभी के लिए निःशुल्क है।', date: 'मंगलवार संस्करण' },
  };
  const LANG_KEYS = Object.keys(LANGS);

  function wrap(ctx, text, maxW, cjk) {
    // CJK: break between ideographs, but keep Latin words (a typed
    // headline, a brand name) whole and carry their spaces along.
    const tokens = cjk
      ? (text.match(/[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]|[^\s\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]+|\s+/g) || [])
      : text.split(/\s+/);
    const lines = [];
    let line = '';
    for (const t of tokens) {
      if (cjk && !line && /^\s+$/.test(t)) continue;
      const next = line ? (cjk ? line + t : line + ' ' + t) : t;
      if (ctx.measureText(next).width > maxW && line) { lines.push(line.trimEnd()); line = /^\s+$/.test(t) ? '' : t; }
      else line = next;
    }
    if (line) lines.push(line.trimEnd());
    return lines;
  }

  function drawPhoto(ctx, source, x, y, bw, bh, mode, ink, paper) {
    const sw = source.videoWidth || source.width, sh = source.videoHeight || source.height;
    // Cover-fit the photo into its box.
    const s = Math.max(bw / sw, bh / sh);
    const cw = bw / s, ch = bh / s;
    const sx = (sw - cw) / 2, sy = (sh - ch) / 2;
    if (mode === 'color') { ctx.drawImage(source, sx, sy, cw, ch, x, y, bw, bh); return; }

    const step = mode === 'halftone' ? Math.max(3, Math.round(bw / 140)) : 1;
    const tw = Math.max(1, Math.round(bw / step)), th = Math.max(1, Math.round(bh / step));
    const tiny = PF.canvas.scratchCanvas(photoCache, tw, th);
    const tctx = tiny.getContext('2d', { willReadFrequently: true });
    tctx.imageSmoothingEnabled = true;
    tctx.drawImage(source, sx, sy, cw, ch, 0, 0, tw, th);
    const img = tctx.getImageData(0, 0, tw, th);
    const d = img.data;
    if (mode === 'grey') {
      for (let i = 0; i < d.length; i += 4) {
        const v = Math.min(255, Math.max(0, (PF.fx.lum(d, i) - 128) * 1.25 + 128));
        d[i] = d[i + 1] = d[i + 2] = v * 0.93 + 10;
      }
      tctx.putImageData(img, 0, 0);
      ctx.drawImage(tiny, x, y, bw, bh);
      return;
    }
    ctx.fillStyle = paper;
    ctx.fillRect(x, y, bw, bh);
    ctx.fillStyle = ink;
    for (let j = 0; j < th; j++) {
      for (let i = 0; i < tw; i++) {
        const dark = 1 - PF.fx.lum(d, (j * tw + i) * 4) / 255;
        const r = (step / 2) * Math.sqrt(dark) * 1.15;
        if (r < 0.35) continue;
        ctx.beginPath();
        ctx.arc(x + i * step + step / 2, y + j * step + step / 2, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function apply(ctx, source, w, h, params, timeMs) {
    let langKey = params.language;
    if (params.cutEvery > 0) {
      const start = Math.max(0, LANG_KEYS.indexOf(langKey));
      langKey = LANG_KEYS[(start + Math.floor(timeMs / (params.cutEvery * 1000))) % LANG_KEYS.length];
    }
    const L = LANGS[langKey];
    const paper = params.paper, ink = params.ink;
    const serif = "Georgia, 'Times New Roman', 'Noto Serif', 'Noto Serif CJK JP', serif";
    const m = Math.round(Math.min(w, h) * 0.045);
    const inner = w - m * 2;
    const rtl = L.dir === 'rtl';

    ctx.save();
    ctx.direction = L.dir;
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = ink;
    ctx.strokeStyle = ink;

    // Masthead.
    let y = m;
    const mastSize = Math.round(Math.min(inner / Math.max(8, params.masthead.length * 0.55), h * 0.1));
    ctx.font = `900 ${mastSize}px 'Old English Text MT', 'UnifrakturCook', ${serif}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(params.masthead || 'The Daily Page', w / 2, y, inner);
    y += mastSize * 1.1;

    // Date line between two rules.
    const small = Math.max(9, Math.round(mastSize * 0.22));
    ctx.lineWidth = Math.max(1, small * 0.12);
    ctx.beginPath(); ctx.moveTo(m, y); ctx.lineTo(w - m, y); ctx.stroke();
    ctx.font = `italic ${small}px ${serif}`;
    ctx.fillText(L.date + '   •   ' + (params.price || ''), w / 2, y + small * 0.35, inner);
    y += small * 1.7;
    ctx.beginPath(); ctx.moveTo(m, y); ctx.lineTo(w - m, y); ctx.stroke();
    ctx.lineWidth = Math.max(1, small * 0.05);
    ctx.beginPath(); ctx.moveTo(m, y + small * 0.25); ctx.lineTo(w - m, y + small * 0.25); ctx.stroke();
    y += small * 0.9;

    // Headline.
    const headText = (params.headline || '').trim() || L.head;
    const headSize = Math.round(Math.min(h * 0.075, inner / 12) * (params.headlineSize / 100));
    ctx.font = `700 ${headSize}px ${serif}`;
    const headLines = wrap(ctx, L.cjk ? headText : headText.toUpperCase(), inner, L.cjk).slice(0, 3);
    headLines.forEach((ln) => { ctx.fillText(ln, w / 2, y, inner); y += headSize * 1.08; });
    y += small * 0.6;

    // Photo + columns: landscape pages put text beside the photo, portrait below.
    const bodySize = Math.max(8, Math.round(small * 0.95));
    const landscape = w / h > 1.15;
    const remaining = h - y - m;
    let px = m, py = y, pw = inner, ph = remaining * 0.62;
    let tx = m, ty, tw = inner, tCols = 3, tH;
    if (landscape) {
      pw = inner * 0.62; ph = remaining;
      tx = rtl ? m : m + pw + m * 0.6;
      px = rtl ? w - m - pw : m;
      ty = y; tw = inner - pw - m * 0.6; tCols = 2; tH = remaining;
    } else {
      ty = y + ph + small * 1.2; tH = h - m - ty;
    }
    drawPhoto(ctx, source, px, py, pw, ph, params.photo, ink, paper);
    ctx.lineWidth = 1;
    ctx.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);
    if (!landscape) {
      ctx.font = `italic ${Math.max(8, bodySize * 0.9)}px ${serif}`;
      ctx.textAlign = rtl ? 'right' : 'left';
      ctx.fillText(L.head, rtl ? px + pw : px, py + ph + small * 0.25, pw);
    }

    // Body copy in columns, repeated to fill.
    ctx.font = `${bodySize}px ${serif}`;
    ctx.textAlign = rtl ? 'right' : 'left';
    const gutter = bodySize * 1.2;
    const colW = (tw - gutter * (tCols - 1)) / tCols;
    const lineH = bodySize * 1.3;
    const linesPerCol = Math.max(0, Math.floor(tH / lineH));
    let pool = [];
    while (pool.length < linesPerCol * tCols && linesPerCol > 0) pool = pool.concat(wrap(ctx, L.body, colW, L.cjk));
    for (let c = 0; c < tCols; c++) {
      const cx = rtl ? tx + tw - c * (colW + gutter) : tx + c * (colW + gutter);
      for (let l = 0; l < linesPerCol; l++) {
        const ln = pool[c * linesPerCol + l];
        if (ln) ctx.fillText(ln, cx, ty + l * lineH, colW);
      }
      if (c > 0) {
        const gx = rtl ? cx + gutter / 2 : cx - gutter / 2;
        ctx.globalAlpha = 0.5;
        ctx.beginPath(); ctx.moveTo(gx, ty); ctx.lineTo(gx, ty + linesPerCol * lineH); ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }

    // Newsprint: a little tooth and yellowing at the edges.
    if (params.aged) {
      const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.hypot(w, h) / 1.8);
      g.addColorStop(0, 'rgba(160,130,60,0)');
      g.addColorStop(1, 'rgba(160,130,60,0.28)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();
  }

  PF.Effects.register({
    id: 'frontpage',
    name: 'Front Page',
    tagline: 'Put your picture on a newspaper front page, in nine languages, with match cuts.',
    accepts: ['image', 'video'],
    animated: (p) => p.cutEvery > 0,
    note: 'Leave the headline empty to use each language’s own headline. Set "Cut every" above 0 to jump between languages: the newspaper match cut.',
    params: [
      { key: 'masthead', label: 'Newspaper name', type: 'text', default: 'The Sketchbook Times' },
      { key: 'headline', label: 'Headline', type: 'text', default: '' },
      { key: 'price', label: 'Price or tagline', type: 'text', default: 'No. 17' },
      { key: 'language', label: 'Language', type: 'select', options: LANG_KEYS, default: 'english' },
      { key: 'cutEvery', label: 'Cut every (seconds, 0 = off)', type: 'range', min: 0, max: 4, step: 0.25, default: 0 },
      { key: 'photo', label: 'Photo print', type: 'select', options: ['halftone', 'grey', 'color'], default: 'halftone' },
      { key: 'headlineSize', label: 'Headline size', type: 'range', min: 50, max: 160, step: 1, default: 100 },
      { key: 'ink', label: 'Ink', type: 'color', default: '#1d1c21' },
      { key: 'paper', label: 'Newsprint', type: 'color', default: '#ece8dc' },
      { key: 'aged', label: 'Aged paper', type: 'toggle', default: true },
    ],
    presets: {
      'morning edition': { language: 'english', cutEvery: 0, photo: 'halftone', headlineSize: 100, ink: '#1d1c21', paper: '#ece8dc', aged: true },
      'match cut':       { language: 'english', cutEvery: 0.5, photo: 'halftone', headlineSize: 110, ink: '#1d1c21', paper: '#ece8dc', aged: true },
      'color special':   { language: 'español', cutEvery: 0, photo: 'color', headlineSize: 90, ink: '#14141a', paper: '#f6f4ee', aged: false },
      tabloid:           { language: 'english', cutEvery: 0, photo: 'grey', headlineSize: 150, ink: '#c4161c', paper: '#ffffff', aged: false },
    },
    apply,
  });
})();
