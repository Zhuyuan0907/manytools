/* maimai 剪輯's pictures laid over the films, drawn here on the page (its fonts are loaded here) as ImageBitmaps the
   export worker places frame by frame: the song card at the top left (jacket, title, artist, difficulty, level), a
   KOP film's total at the top right (each song's jacket and best achievement), the "+97.1567%" that pops in when a
   song's result shows, the digits the total counts up with, and the closing card.
   Sizes are for an output H pixels high (s = H / 1080). Type: M PLUS Rounded 1c (self-hosted, /fonts).
     MaiOverlay.badge(song, H, { label }) → Promise<{ bmp, x, y, w, h }>
     MaiOverlay.hud(slots, cur, before, after, H, W) → Promise<{ before, after, x, y, w, h, nx, ny, nh, px, py }>
     MaiOverlay.plus(value, H, again) → Promise<ImageBitmap>       MaiOverlay.note(text, H) → Promise<ImageBitmap>
     MaiOverlay.atlas() → Promise<{ bmp, h, glyphs }>
     MaiOverlay.outro({ title, entries, total }, W, H, rank) → Promise<{ bmp, number }>
   song / slot / entry: { title, artist, jacket (URL), diff, level, type, ach, plays } */
const MaiOverlay = (() => {
  'use strict';
  const FAMILY = '"M PLUS Rounded 1c Web"';
  const FONT = `${FAMILY}, "Noto Sans TC Web", "PingFang TC", "Hiragino Sans", "Noto Sans CJK TC", system-ui, sans-serif`;
  const DIFF = { basic: ['BASIC', '#22bb5b'], advanced: ['ADVANCED', '#f39a1c'], expert: ['EXPERT', '#f0475e'], master: ['MASTER', '#9e45e2'], remaster: ['Re:MASTER', '#b882ee'] };
  // gold for labels, the song being played and the gains; white for the numbers
  const GOLD = '#ffd25e', PANEL = 'rgba(12,14,20,.76)', EDGE = 'rgba(255,255,255,.12)';

  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; };
  const bitmap = (c) => createImageBitmap(c);
  function rr(g, x, y, w, h, r) { r = Math.min(r, w / 2, h / 2); g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  const imgCache = new Map();
  function img(url) {
    if (!url) return Promise.resolve(null);
    if (!imgCache.has(url)) imgCache.set(url, new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = url; }));
    return imgCache.get(url);
  }
  // (the slices of the font these words need, both weights)
  async function fonts(px, text) {
    try { await Promise.all([document.fonts.load(`800 ${px}px ${FAMILY}`, text), document.fonts.load(`500 ${px}px ${FAMILY}`, text)]); } catch {}
  }
  const font = (g, w, px) => { g.font = `${w} ${Math.round(px)}px ${FONT}`; };
  // letters spaced apart (labels), where the canvas can
  const spaced = (g, px) => { if ('letterSpacing' in g) g.letterSpacing = `${(px * 0.08).toFixed(1)}px`; };
  const unspaced = (g) => { if ('letterSpacing' in g) g.letterSpacing = '0px'; };
  // text cut to fit w (an ellipsis at the end)
  function fit(g, text, w) {
    if (g.measureText(text).width <= w) return text;
    let t = text;
    while (t.length > 1 && g.measureText(t + '…').width > w) t = t.slice(0, -1);
    return t + '…';
  }
  function panel(g, w, h, s) {
    g.fillStyle = PANEL; rr(g, 0, 0, w, h, 22 * s); g.fill();
    g.strokeStyle = EDGE; g.lineWidth = Math.max(1, 1.5 * s); rr(g, 0.5, 0.5, w - 1, h - 1, 22 * s); g.stroke();
  }
  function jacket(g, im, x, y, size, r) {
    g.save();
    rr(g, x, y, size, size, r); g.clip();
    if (im) g.drawImage(im, x, y, size, size); else { g.fillStyle = '#2a2f3a'; g.fillRect(x, y, size, size); }
    g.restore();
    g.strokeStyle = 'rgba(255,255,255,.22)'; g.lineWidth = Math.max(1, size / 90);
    rr(g, x + 0.5, y + 0.5, size - 1, size - 1, r); g.stroke();
  }
  // a difficulty pill (its text centred on y + h/2), its width
  function pill(g, diff, x, y, h) {
    const [label, color] = DIFF[diff] || ['', '#666'];
    if (!label) return 0;
    font(g, 800, h * 0.6); spaced(g, h * 0.6);
    const w = g.measureText(label).width + h * 0.95;
    g.fillStyle = color; rr(g, x, y, w, h, h / 2); g.fill();
    g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(label, x + h * 0.47, y + h * 0.53);
    unspaced(g);
    return w;
  }
  // Lv and the chart's type after a pill
  function chart(g, e, x, y, h, s) {
    x += pill(g, e.diff, x, y, h) + 10 * s;
    if (e.level) {
      font(g, 800, h * 0.86); g.fillStyle = '#fff'; g.textBaseline = 'middle';
      const lv = `Lv ${e.level}`;
      g.fillText(lv, x, y + h * 0.53);
      x += g.measureText(lv).width + 12 * s;
    }
    if (e.type === 'dx' || e.type === 'std') {
      font(g, 800, h * 0.56);
      const label = e.type === 'dx' ? 'DX' : 'STD', w = g.measureText(label).width + h * 0.6;
      g.strokeStyle = e.type === 'dx' ? '#ffb43c' : '#5ab4ff'; g.lineWidth = 2 * s;
      rr(g, x, y + h * 0.1, w, h * 0.8, 6 * s); g.stroke();
      g.fillStyle = g.strokeStyle; g.textBaseline = 'middle'; g.fillText(label, x + h * 0.3, y + h * 0.53);
    }
  }

  // ---------- the song card ----------
  async function badge(e, H, o = {}) {
    const s = H / 1080, J = Math.round(128 * s), pad = Math.round(16 * s), gap = Math.round(20 * s);
    const title = e.title || '', artist = e.artist || '', label = o.label || '';
    await fonts(40 * s, title + artist + label + 'MASTERLv0123456789+DXSTD');
    const meas = canvas(10, 10).getContext('2d');
    font(meas, 800, 38 * s);
    const maxText = Math.round(640 * s);
    const tw = Math.min(maxText, Math.max(meas.measureText(title).width, 300 * s));
    const W = pad + J + gap + tw + pad * 1.6, Hh = J + pad * 2;
    const c = canvas(W, Hh), g = c.getContext('2d');
    panel(g, W, Hh, s);
    jacket(g, await img(e.jacket), pad, pad, J, 12 * s);
    const tx = pad + J + gap;
    let y = pad + 1 * s;
    g.textBaseline = 'top';
    if (label) {
      font(g, 800, 17 * s); spaced(g, 17 * s); g.fillStyle = GOLD;
      g.fillText(label, tx, y);
      unspaced(g);
      y += 25 * s;
    } else y += 6 * s;
    font(g, 800, 38 * s); g.fillStyle = '#fff';
    g.fillText(fit(g, title, tw), tx, y - 3 * s);
    y += 47 * s;
    font(g, 500, 21 * s); g.fillStyle = 'rgba(255,255,255,.72)';
    g.fillText(fit(g, artist, tw), tx, y - 2 * s);
    const ph = Math.round(28 * s);
    chart(g, e, tx, pad + J - ph, ph, s);
    return { bmp: await bitmap(c), x: Math.round(36 * s), y: Math.round(36 * s), w: c.width, h: c.height };
  }

  // ---------- a KOP film's total (top right) ----------
  // The songs (slots), each one's best before song `cur`'s result and after it: TOTAL and its number on one line
  // (the number is drawn by the worker, as it counts up: nx is its right edge, ny its top, nh its height), the
  // jackets below with their bests, the one being played ringed in gold.
  const ATLAS_H = 120, ATLAS_BASE = 0.79; // (the atlas' digits sit on a baseline this far down their cell)
  async function hud(slots, cur, before, after, H, Wout) {
    const s = H / 1080, n = slots.length, pad = Math.round(22 * s), J = Math.round(58 * s), cell = Math.round(100 * s);
    const W = Math.max(Math.round(430 * s), pad * 2 + n * cell), nh = Math.round(58 * s);
    const lineY = pad + nh + 12 * s, jy = lineY + 18 * s, Hh = Math.round(jy + J + 34 * s + pad * 0.6);
    await fonts(20 * s, 'TOTAL0123456789.—%');
    const jk = await Promise.all(slots.map((e) => img(e.jacket)));
    const base = pad + nh * ATLAS_BASE, gain = after[cur] != null && after[cur] !== before[cur];
    const draw = async (vals, done) => {
      const c = canvas(W, Hh), g = c.getContext('2d');
      panel(g, W, Hh, s);
      font(g, 800, 21 * s); spaced(g, 21 * s); g.fillStyle = GOLD; g.textBaseline = 'alphabetic';
      g.fillText('TOTAL', pad, base);
      unspaced(g);
      g.fillStyle = 'rgba(255,255,255,.10)'; g.fillRect(pad, lineY, W - pad * 2, Math.max(1, 1.5 * s));
      const cw = (W - pad * 2) / n;
      slots.forEach((e, i) => {
        const cx = pad + cw * (i + 0.5), x = cx - J / 2, v = vals[i];
        const state = i === cur ? (done && gain ? 'got' : 'now') : v != null ? 'done' : 'later';
        g.globalAlpha = state === 'later' ? 0.32 : 1;
        jacket(g, jk[i], x, jy, J, 9 * s);
        g.globalAlpha = 1;
        if (i === cur) { g.strokeStyle = GOLD; g.lineWidth = 3.5 * s; rr(g, x - 5 * s, jy - 5 * s, J + 10 * s, J + 10 * s, 12 * s); g.stroke(); }
        font(g, 800, 17 * s); g.textBaseline = 'top'; g.textAlign = 'center';
        g.fillStyle = state === 'got' ? GOLD : v != null ? '#fff' : 'rgba(255,255,255,.4)';
        g.fillText(v != null ? v.toFixed(4) : '—', cx, jy + J + 9 * s);
        g.textAlign = 'start';
      });
      return bitmap(c);
    };
    const x = Wout - Math.round(36 * s) - W, y0 = Math.round(36 * s);
    return { before: await draw(before, false), after: await draw(after, true), x, y: y0, w: W, h: Hh,
      // where the worker draws the total (its right edge, top, height) and the "+…" under the panel (its right edge)
      nx: x + W - pad, ny: y0 + pad, nh, px: x + W, py: y0 + Hh + 10 * s };
  }
  // "+97.1567%": a song's result added to the total (again: a song played before, beaten — a NEW BEST tag before it)
  async function plus(value, H, again) {
    const s = H / 1080, text = `+${value.toFixed(4)}%`;
    await fonts(44 * s, text + 'NEW BEST');
    const c = canvas(520 * s, 66 * s), g = c.getContext('2d'), right = c.width - 6 * s, mid = c.height / 2;
    font(g, 800, 44 * s); g.textBaseline = 'middle'; g.textAlign = 'right';
    g.lineJoin = 'round'; g.lineWidth = 8 * s; g.strokeStyle = 'rgba(10,12,18,.85)';
    g.strokeText(text, right, mid + 2 * s);
    g.fillStyle = GOLD; g.fillText(text, right, mid + 2 * s);
    if (again) {
      const tw = g.measureText(text).width, ph = 30 * s;
      font(g, 800, 16 * s); spaced(g, 16 * s);
      const lw = g.measureText('NEW BEST').width + ph * 0.9, lx = right - tw - 14 * s - lw;
      g.textAlign = 'start'; g.fillStyle = GOLD; rr(g, lx, mid - ph / 2, lw, ph, ph / 2); g.fill();
      g.fillStyle = '#1a1405'; g.fillText('NEW BEST', lx + ph * 0.45, mid + 1 * s);
      unspaced(g);
    }
    return bitmap(c);
  }
  // a quiet line in the same place (a song played again that didn't beat its best)
  async function note(text, H) {
    const s = H / 1080;
    await fonts(22 * s, text);
    const c = canvas(520 * s, 52 * s), g = c.getContext('2d');
    font(g, 800, 22 * s);
    const w = g.measureText(text).width + 32 * s, h = 40 * s, x = c.width - w - 4 * s, y = (c.height - h) / 2;
    g.fillStyle = 'rgba(12,14,20,.72)'; rr(g, x, y, w, h, h / 2); g.fill();
    g.fillStyle = 'rgba(255,255,255,.82)'; g.textBaseline = 'middle'; g.fillText(text, x + 16 * s, y + h / 2 + 1 * s);
    return bitmap(c);
  }
  // the digits the total is drawn with: white, a dark rim, every digit as wide (a count-up doesn't wobble), on one
  // baseline (ATLAS_BASE of the cell). glyphs: { c: [x, w, advance] } — the cell (w, rim included) is drawn centred
  // on the advance, so the rims overlap a little and the digits sit close
  let atlasP = null;
  function atlas() {
    if (atlasP) return atlasP;
    atlasP = (async () => {
      const h = ATLAS_H, chars = '0123456789.%+';
      await fonts(h, chars);
      const c = canvas(chars.length * 110, h), g = c.getContext('2d');
      font(g, 800, h * 0.8); g.textBaseline = 'alphabetic';
      const digit = Math.max(...[...'0123456789'].map((d) => g.measureText(d).width)), glyphs = {};
      let x = 0;
      for (const ch of chars) {
        const own = g.measureText(ch).width, adv = /\d/.test(ch) ? digit : own, w = Math.ceil(adv + h * 0.1), lx = x + (w - own) / 2;
        g.lineJoin = 'round'; g.lineWidth = h * 0.075; g.strokeStyle = 'rgba(10,12,18,.9)';
        g.strokeText(ch, lx, h * ATLAS_BASE); g.fillStyle = '#fff'; g.fillText(ch, lx, h * ATLAS_BASE);
        glyphs[ch] = [x, w, adv * 0.97]; x += w + 2;
      }
      return { bmp: await bitmap(c), h, glyphs };
    })();
    return atlasP;
  }

  // ---------- the closing card ----------
  function backdrop(g, W, H) {
    const gr = g.createLinearGradient(0, 0, W, H);
    gr.addColorStop(0, '#14111c'); gr.addColorStop(0.55, '#1b1529'); gr.addColorStop(1, '#251425');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    // soft light from the corners
    for (const [x, y, r, col] of [[W * 0.15, H * 0.1, H * 0.7, 'rgba(255,196,80,.12)'], [W * 0.9, H * 0.95, H * 0.8, 'rgba(120,90,255,.16)']]) {
      const rg = g.createRadialGradient(x, y, 0, x, y, r); rg.addColorStop(0, col); rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg; g.fillRect(0, 0, W, H);
    }
  }
  // a song on the card: its jacket J px, the words scaled to it; right: the achievement and the rank at the far end
  function songRow(g, e, im, x, y, w, J, s, right) {
    jacket(g, im, x, y, J, J * 0.09);
    const tx = x + J + J * 0.18, tw = w - J - J * 0.18 - (right ? J * 2.5 : 0);
    g.textBaseline = 'top'; font(g, 800, J * 0.25); g.fillStyle = '#fff';
    g.fillText(fit(g, e.title || '', tw), tx, y);
    font(g, 500, J * 0.15); g.fillStyle = 'rgba(255,255,255,.7)';
    g.fillText(fit(g, e.artist || '', tw), tx, y + J * 0.36);
    const ph = Math.round(J * 0.2);
    chart(g, e, tx, y + J - ph - J * 0.02, ph, s);
    if (right) {
      g.textAlign = 'right'; g.textBaseline = 'alphabetic';
      font(g, 800, J * 0.34); g.fillStyle = '#fff';
      g.fillText(e.ach != null ? `${e.ach.toFixed(4)}%` : '—', x + w, y + J * 0.46);
      font(g, 800, J * 0.19); g.fillStyle = GOLD;
      g.fillText(right, x + w, y + J * 0.78);
      if (e.plays > 1) { font(g, 500, J * 0.14); g.fillStyle = 'rgba(255,255,255,.6)'; g.fillText(`${e.plays} 次中最好`, x + w, y + J * 0.99); }
      g.textAlign = 'start';
    }
  }
  async function outro(d, W, H, rank) {
    const s = H / 1080, c = canvas(W, H), g = c.getContext('2d');
    await fonts(60 * s, (d.title || '') + d.entries.map((e) => e.title + e.artist).join('') + 'TOTAL總分平均次中最好0123456789.%MASTERLvDXSTD');
    backdrop(g, W, H);
    g.textAlign = 'center'; g.textBaseline = 'top';
    if (d.title) { font(g, 800, 34 * s); g.fillStyle = '#fff'; g.fillText(fit(g, d.title, W * 0.8), W / 2, 70 * s); }
    font(g, 800, 26 * s); spaced(g, 26 * s); g.fillStyle = GOLD;
    g.fillText('TOTAL', W / 2, (d.title ? 126 : 96) * s);
    unspaced(g);
    const n = d.entries.length;
    if (n) {
      const avg = d.entries.reduce((a, e) => a + (e.ach || 0), 0) / n;
      font(g, 500, 26 * s); g.fillStyle = 'rgba(255,255,255,.72)';
      g.fillText(`平均 ${avg.toFixed(4)}%`, W / 2, 334 * s);
    }
    g.textAlign = 'start';
    const J = Math.round(Math.min(132, 520 / Math.max(1, n)) * s), rowH = J + 28 * s, w = Math.min(W * 0.68, 1280 * s);
    const top = Math.max(410 * s, H - 70 * s - n * rowH), x = (W - w) / 2;
    const ims = await Promise.all(d.entries.map((e) => img(e.jacket)));
    d.entries.forEach((e, i) => songRow(g, e, ims[i], x, top + i * rowH, w, J, s, e.ach != null ? rank(e.ach) : '—'));
    // (the big number is counted up by the worker, centred here)
    return { bmp: await bitmap(c), number: { x: W / 2, y: (d.title ? 168 : 150) * s, h: Math.round(140 * s) } };
  }

  return { badge, hud, plus, note, atlas, outro, img };
})();
self.MaiOverlay = MaiOverlay;
