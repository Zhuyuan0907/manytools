/* maimai 剪輯's pictures laid over the films, drawn here on the page (its fonts are loaded here) as ImageBitmaps the
   export worker places frame by frame: the song card at the top left (jacket, title, artist, difficulty, level), a
   film's running total at the top right (each song's jacket and achievement), the "+97.1567%" that pops in when a
   song's result shows, the digits the total counts up with, and the title and closing cards.
   Sizes are for an output H pixels high (s = H / 1080).
     MaiOverlay.badge(song, H, { track, of }) → Promise<{ bmp, x, y }>
     MaiOverlay.hud(entries, k, H, W) → Promise<{ before, after, x, y, nx, ny, nh, px, py }>
     MaiOverlay.plus(value, H) → Promise<ImageBitmap>          MaiOverlay.atlas() → Promise<{ bmp, h, glyphs }>
     MaiOverlay.intro({ title, sub, entries }, W, H) · MaiOverlay.outro({ title, entries, total }, W, H) → Promise<{ bmp, … }>
   entries: [{ title, artist, jacket (URL), diff, level, type, ach }] */
const MaiOverlay = (() => {
  'use strict';
  const FONT = '"Noto Sans TC Web", "PingFang TC", "Hiragino Sans", "Noto Sans CJK TC", "Noto Sans JP", system-ui, sans-serif';
  const NUM = '"Avenir Next", "Segoe UI", "Helvetica Neue", Arial, system-ui, sans-serif';
  const DIFF = { basic: ['BASIC', '#22bb5b'], advanced: ['ADVANCED', '#f39a1c'], expert: ['EXPERT', '#f0475e'], master: ['MASTER', '#9e45e2'], remaster: ['Re:MASTER', '#b882ee'] };
  const ACCENT = '#ff5b8a';

  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; };
  const bitmap = (c) => createImageBitmap(c);
  function rr(g, x, y, w, h, r) { r = Math.min(r, w / 2, h / 2); g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  const imgCache = new Map();
  function img(url) {
    if (!url) return Promise.resolve(null);
    if (!imgCache.has(url)) imgCache.set(url, new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = url; }));
    return imgCache.get(url);
  }
  async function fonts(px, text) {
    try { await Promise.all([document.fonts.load(`700 ${px}px "Noto Sans TC Web"`, text), document.fonts.load(`400 ${px}px "Noto Sans TC Web"`, text)]); } catch {}
  }
  // text cut to fit w (an ellipsis at the end)
  function fit(g, text, w) {
    if (g.measureText(text).width <= w) return text;
    let t = text;
    while (t.length > 1 && g.measureText(t + '…').width > w) t = t.slice(0, -1);
    return t + '…';
  }
  function jacket(g, im, x, y, size, r) {
    g.save();
    rr(g, x, y, size, size, r); g.clip();
    if (im) g.drawImage(im, x, y, size, size); else { g.fillStyle = '#2a2f3a'; g.fillRect(x, y, size, size); }
    g.restore();
    g.strokeStyle = 'rgba(255,255,255,.22)'; g.lineWidth = Math.max(1, size / 90);
    rr(g, x + 0.5, y + 0.5, size - 1, size - 1, r); g.stroke();
  }
  // a difficulty pill, its width
  function pill(g, diff, x, y, h, s) {
    const [label, color] = DIFF[diff] || ['', '#666'];
    if (!label) return 0;
    g.font = `800 ${Math.round(h * 0.62)}px ${NUM}`;
    const w = g.measureText(label).width + h * 0.9;
    g.fillStyle = color; rr(g, x, y, w, h, h / 2); g.fill();
    g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(label, x + h * 0.45, y + h / 2 + s);
    return w;
  }

  // ---------- the song card ----------
  async function badge(e, H, o = {}) {
    const s = H / 1080, J = Math.round(128 * s), pad = Math.round(16 * s), gap = Math.round(20 * s);
    const title = e.title || '', artist = e.artist || '';
    await fonts(40 * s, title + artist + 'TRACK');
    const meas = canvas(10, 10).getContext('2d');
    meas.font = `700 ${Math.round(38 * s)}px ${FONT}`;
    const maxText = Math.round(640 * s);
    const tw = Math.min(maxText, Math.max(meas.measureText(title).width, 300 * s));
    const W = pad + J + gap + tw + pad * 1.6, Hh = J + pad * 2;
    const c = canvas(W, Hh), g = c.getContext('2d');
    // a dark glass panel
    g.fillStyle = 'rgba(14,16,22,.74)'; rr(g, 0, 0, W, Hh, 20 * s); g.fill();
    g.strokeStyle = 'rgba(255,255,255,.10)'; g.lineWidth = Math.max(1, 1.5 * s); rr(g, 0.5, 0.5, W - 1, Hh - 1, 20 * s); g.stroke();
    jacket(g, await img(e.jacket), pad, pad, J, 12 * s);
    const tx = pad + J + gap;
    let y = pad + 2 * s;
    g.textBaseline = 'top';
    if (o.track) {
      g.font = `800 ${Math.round(18 * s)}px ${NUM}`; g.fillStyle = ACCENT;
      g.fillText(`TRACK ${o.track}${o.of ? ` / ${o.of}` : ''}`, tx, y);
      y += 24 * s;
    } else y += 4 * s;
    g.font = `700 ${Math.round(38 * s)}px ${FONT}`; g.fillStyle = '#fff';
    g.fillText(fit(g, title, tw), tx, y);
    y += 48 * s;
    g.font = `400 ${Math.round(22 * s)}px ${FONT}`; g.fillStyle = 'rgba(255,255,255,.72)';
    g.fillText(fit(g, artist, tw), tx, y);
    // the chart: difficulty, level, でらっくす / スタンダード
    const ph = Math.round(28 * s), py = pad + J - ph;
    let x = tx + pill(g, e.diff, tx, py, ph, s) + 10 * s;
    if (e.level) {
      g.font = `800 ${Math.round(24 * s)}px ${NUM}`; g.fillStyle = '#fff'; g.textBaseline = 'middle';
      const lv = `Lv ${e.level}`;
      g.fillText(lv, x, py + ph / 2 + s);
      x += g.measureText(lv).width + 12 * s;
    }
    if (e.type === 'dx' || e.type === 'std') {
      g.font = `800 ${Math.round(16 * s)}px ${NUM}`;
      const label = e.type === 'dx' ? 'DX' : 'STD', w = g.measureText(label).width + 16 * s;
      g.strokeStyle = e.type === 'dx' ? '#ffb43c' : '#5ab4ff'; g.lineWidth = 2 * s;
      rr(g, x, py + 3 * s, w, ph - 6 * s, 6 * s); g.stroke();
      g.fillStyle = g.strokeStyle; g.textBaseline = 'middle'; g.fillText(label, x + 8 * s, py + ph / 2 + s);
    }
    return { bmp: await bitmap(c), x: Math.round(36 * s), y: Math.round(36 * s), w: c.width, h: c.height };
  }

  // ---------- a film's running total (top right) ----------
  // the panel before song k's result (the songs before it filled in, it highlighted) and after (it filled in too)
  async function hud(entries, k, H, Wout) {
    const s = H / 1080, n = entries.length, J = Math.round(54 * s), gap = Math.round(14 * s), pad = Math.round(18 * s);
    const W = Math.max(Math.round(360 * s), pad * 2 + n * J + (n - 1) * gap), Hh = Math.round(176 * s);
    await fonts(20 * s, '總分TOTAL');
    const jk = await Promise.all(entries.map((e) => img(e.jacket)));
    const draw = async (done) => {
      const c = canvas(W, Hh), g = c.getContext('2d');
      g.fillStyle = 'rgba(14,16,22,.74)'; rr(g, 0, 0, W, Hh, 20 * s); g.fill();
      g.strokeStyle = 'rgba(255,255,255,.10)'; g.lineWidth = Math.max(1, 1.5 * s); rr(g, 0.5, 0.5, W - 1, Hh - 1, 20 * s); g.stroke();
      g.textBaseline = 'top'; g.font = `800 ${Math.round(18 * s)}px ${NUM}`; g.fillStyle = ACCENT;
      g.fillText('TOTAL', pad, pad);
      g.font = `700 ${Math.round(16 * s)}px ${FONT}`; g.fillStyle = 'rgba(255,255,255,.6)';
      g.fillText('總分', pad + 64 * s, pad + 1 * s);
      const y = Hh - pad - J - 20 * s;
      entries.forEach((e, i) => {
        const x = W - pad - (n - i) * J - (n - 1 - i) * gap;
        const state = i < k || (i === k && done) ? 'done' : i === k ? 'now' : 'later';
        g.globalAlpha = state === 'later' ? 0.35 : 1;
        jacket(g, jk[i], x, y, J, 8 * s);
        if (state === 'now') { g.strokeStyle = ACCENT; g.lineWidth = 3 * s; rr(g, x - 3 * s, y - 3 * s, J + 6 * s, J + 6 * s, 10 * s); g.stroke(); }
        g.globalAlpha = 1;
        g.font = `700 ${Math.round(15 * s)}px ${NUM}`; g.textBaseline = 'top'; g.textAlign = 'center';
        g.fillStyle = state === 'done' ? '#fff' : 'rgba(255,255,255,.45)';
        g.fillText(state === 'done' && e.ach != null ? e.ach.toFixed(4) : '—', x + J / 2, y + J + 5 * s);
        g.textAlign = 'start';
      });
      return bitmap(c);
    };
    const x = Wout - Math.round(36 * s) - W, y0 = Math.round(36 * s);
    return { before: await draw(false), after: await draw(true), x, y: y0, w: W, h: Hh,
      // where the worker draws the total (its right edge) and the "+…" under the panel
      nx: x + W - pad, ny: y0 + pad + 26 * s, nh: Math.round(48 * s), px: x + W, py: y0 + Hh + 10 * s };
  }
  async function plus(value, H) {
    const s = H / 1080, text = `+${value.toFixed(4)}%`;
    const c = canvas(420 * s, 64 * s), g = c.getContext('2d');
    g.font = `800 ${Math.round(42 * s)}px ${NUM}`; g.textBaseline = 'middle'; g.textAlign = 'right';
    g.lineJoin = 'round'; g.lineWidth = 8 * s; g.strokeStyle = 'rgba(10,12,18,.85)';
    g.strokeText(text, c.width - 6 * s, c.height / 2);
    g.fillStyle = '#ffd34d'; g.fillText(text, c.width - 6 * s, c.height / 2);
    return bitmap(c);
  }
  // the digits the total is drawn with: white, 120 px high, a dark rim
  let atlasP = null;
  function atlas() {
    if (atlasP) return atlasP;
    atlasP = (async () => {
      const h = 120, chars = '0123456789.%+', c = canvas(chars.length * 90, h), g = c.getContext('2d');
      g.font = `800 ${Math.round(h * 0.82)}px ${NUM}`; g.textBaseline = 'middle';
      const glyphs = {};
      let x = 0;
      for (const ch of chars) {
        const w = Math.ceil(g.measureText(ch).width + h * 0.12);
        g.lineJoin = 'round'; g.lineWidth = h * 0.08; g.strokeStyle = 'rgba(10,12,18,.9)';
        g.strokeText(ch, x + h * 0.06, h / 2); g.fillStyle = '#fff'; g.fillText(ch, x + h * 0.06, h / 2);
        glyphs[ch] = [x, w]; x += w + 2;
      }
      return { bmp: await bitmap(c), h, glyphs };
    })();
    return atlasP;
  }

  // ---------- the title and closing cards ----------
  function backdrop(g, W, H, s) {
    const gr = g.createLinearGradient(0, 0, W, H);
    gr.addColorStop(0, '#16101f'); gr.addColorStop(0.55, '#1d1430'); gr.addColorStop(1, '#2a1026');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    // soft light from the corners
    for (const [x, y, r, col] of [[W * 0.15, H * 0.1, H * 0.7, 'rgba(255,91,138,.20)'], [W * 0.9, H * 0.95, H * 0.8, 'rgba(120,90,255,.18)']]) {
      const rg = g.createRadialGradient(x, y, 0, x, y, r); rg.addColorStop(0, col); rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg; g.fillRect(0, 0, W, H);
    }
  }
  // a song on a card: its jacket J px, the words scaled to it; right: the rank, with the achievement, at the far end
  function songRow(g, e, im, x, y, w, J, s, right) {
    jacket(g, im, x, y, J, J * 0.09);
    const tx = x + J + J * 0.18, tw = w - J - J * 0.18 - (right ? J * 2.3 : 0);
    g.textBaseline = 'top'; g.font = `700 ${Math.round(J * 0.25)}px ${FONT}`; g.fillStyle = '#fff';
    g.fillText(fit(g, e.title || '', tw), tx, y + J * 0.02);
    g.font = `400 ${Math.round(J * 0.15)}px ${FONT}`; g.fillStyle = 'rgba(255,255,255,.7)';
    g.fillText(fit(g, e.artist || '', tw), tx, y + J * 0.36);
    const ph = Math.round(J * 0.19);
    const px = tx + pill(g, e.diff, tx, y + J - ph - J * 0.02, ph, s) + J * 0.07;
    if (e.level) { g.font = `800 ${Math.round(J * 0.16)}px ${NUM}`; g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(`Lv ${e.level}`, px, y + J - ph / 2 - J * 0.02); }
    if (right) {
      g.textAlign = 'right'; g.textBaseline = 'middle';
      g.font = `800 ${Math.round(J * 0.34)}px ${NUM}`; g.fillStyle = '#fff';
      g.fillText(e.ach != null ? `${e.ach.toFixed(4)}%` : '—', x + w, y + J * 0.36);
      g.font = `800 ${Math.round(J * 0.2)}px ${NUM}`; g.fillStyle = '#ffd34d';
      g.fillText(right, x + w, y + J * 0.8);
      g.textAlign = 'start';
    }
  }
  async function intro(d, W, H) {
    const s = H / 1080, c = canvas(W, H), g = c.getContext('2d');
    await fonts(88 * s, (d.title || '') + (d.sub || '') + d.entries.map((e) => e.title + e.artist).join(''));
    backdrop(g, W, H, s);
    const n = d.entries.length, J = Math.round(Math.min(176, 620 / Math.max(1, n)) * s), rowH = J + 36 * s, maxW = Math.min(W * 0.7, 1320 * s);
    // (the rows as one block, centred: as wide as the longest title or artist needs)
    g.font = `700 ${Math.round(J * 0.25)}px ${FONT}`;
    let tw = 0; for (const e of d.entries) tw = Math.max(tw, g.measureText(e.title || '').width);
    g.font = `400 ${Math.round(J * 0.15)}px ${FONT}`;
    for (const e of d.entries) tw = Math.max(tw, g.measureText(e.artist || '').width);
    const w = Math.min(maxW, J * 1.18 + Math.max(tw, J * 1.6) + 8 * s);
    const head = 230 * s, top = Math.max(head + 40 * s, (H - n * rowH + head) / 2), x = (W - w) / 2;
    g.textAlign = 'center'; g.textBaseline = 'top';
    g.font = `800 ${Math.round(88 * s)}px ${FONT}`; g.fillStyle = '#fff';
    g.fillText(fit(g, d.title || '', W * 0.86), W / 2, top - head);
    if (d.sub) { g.font = `500 ${Math.round(30 * s)}px ${FONT}`; g.fillStyle = 'rgba(255,255,255,.72)'; g.fillText(d.sub, W / 2, top - head + 116 * s); }
    g.textAlign = 'start';
    const ims = await Promise.all(d.entries.map((e) => img(e.jacket)));
    d.entries.forEach((e, i) => {
      g.font = `800 ${Math.round(J * 0.2)}px ${NUM}`; g.fillStyle = ACCENT; g.textBaseline = 'middle'; g.textAlign = 'right';
      g.fillText(`${i + 1}`, x - J * 0.16, top + i * rowH + J / 2);
      g.textAlign = 'start';
      songRow(g, e, ims[i], x, top + i * rowH, w, J, s, null);
    });
    return { bmp: await bitmap(c) };
  }
  async function outro(d, W, H, rank) {
    const s = H / 1080, c = canvas(W, H), g = c.getContext('2d');
    await fonts(60 * s, (d.title || '') + d.entries.map((e) => e.title + e.artist).join('') + '總分平均');
    backdrop(g, W, H, s);
    g.textAlign = 'center'; g.textBaseline = 'top';
    g.font = `800 ${Math.round(28 * s)}px ${NUM}`; g.fillStyle = ACCENT;
    g.fillText('TOTAL', W / 2, 84 * s);
    g.font = `600 ${Math.round(26 * s)}px ${FONT}`; g.fillStyle = 'rgba(255,255,255,.72)';
    g.fillText(d.title ? `${d.title}・總分` : '總分', W / 2, 122 * s);
    const n = d.entries.length;
    if (n) {
      const avg = d.entries.reduce((a, e) => a + (e.ach || 0), 0) / n;
      g.font = `600 ${Math.round(26 * s)}px ${FONT}`; g.fillStyle = 'rgba(255,255,255,.72)';
      g.fillText(`平均 ${avg.toFixed(4)}%`, W / 2, 330 * s);
    }
    g.textAlign = 'start';
    const J = Math.round(Math.min(132, 520 / Math.max(1, n)) * s), rowH = J + 28 * s, w = Math.min(W * 0.68, 1280 * s);
    const top = Math.max(400 * s, H - 70 * s - n * rowH), x = (W - w) / 2;
    const ims = await Promise.all(d.entries.map((e) => img(e.jacket)));
    d.entries.forEach((e, i) => songRow(g, e, ims[i], x, top + i * rowH, w, J, s, e.ach != null ? rank(e.ach) : '—'));
    // (the big number is counted up by the worker, centred here)
    return { bmp: await bitmap(c), number: { x: W / 2, y: 166 * s, h: Math.round(140 * s) } };
  }

  return { badge, hud, plus, atlas, intro, outro, img };
})();
self.MaiOverlay = MaiOverlay;
