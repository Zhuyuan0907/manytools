/* maimai 剪輯's song list (from this server, server/maimai.js): every song, its jacket and charts; a search; the
   ranks; and the song's own audio for laying under a recording — the game's own from this server's maimai Library
   (the site owner's AstroDX library) when it has the song, else found on YouTube (through the download tool's search
   and its straight-through download — the page never talks to YouTube itself).
     MaiSongs.load() → Promise<{ songs, jackets }> (once)       MaiSongs.descriptors() → Promise<{ n, data }>
     MaiSongs.search(text, n) → [song…]                          MaiSongs.byJacket(k) → [song…]
     MaiSongs.sheet(song, type, diff) → { type, diff, level, internal, intl, notes (0: not known) } | null
     MaiSongs.sheets(song) → every chart of it, the same way
     MaiSongs.jacketUrl(song) · MaiSongs.rank(achievement) · MaiSongs.DIFF
     MaiSongs.library(song, type) → Promise<[{ id, title, channel, kind: 'lib' }]>   (the library's copies, best first)
     MaiSongs.sources(song, seconds) → Promise<[{ id, title, channel, dur, kind }]>   (YouTube's uploads, best first)
     MaiSongs.audio(source, signal) → Promise<Blob>              (either one's sound, AAC)
     MaiSongs.beat(source) → Promise<[{ name, level, bpm, origin, clicks }] | null>   (a library copy's charts: each one's
                                                                  first BPM, where its beats start in that sound, the game's
                                                                  own count-in clicks) */
const MaiSongs = (() => {
  'use strict';
  const API = '/maimai/api/', DL = '/download/api/';
  let listP = null, descP = null, list = null;
  // the difficulties as the game shows them, and their colours
  const DIFF = {
    basic: { label: 'BASIC', short: 'BAS', color: '#22bb5b' }, advanced: { label: 'ADVANCED', short: 'ADV', color: '#fb9c2d' },
    expert: { label: 'EXPERT', short: 'EXP', color: '#f64861' }, master: { label: 'MASTER', short: 'MAS', color: '#9e45e2' },
    remaster: { label: 'Re:MASTER', short: 'Re:M', color: '#c58ff0' },
  };
  const ORDER = ['basic', 'advanced', 'expert', 'master', 'remaster'];

  // for searching: NFKC, lower case, katakana as hiragana, no spaces or punctuation
  const fold = (t) => String(t || '').normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/[^\p{L}\p{N}]+/gu, '');
  const grams = (x) => { const g = new Set(); for (let i = 0; i < x.length - 1; i++) g.add(x.slice(i, i + 2)); if (x.length === 1) g.add(x); return g; };
  function load() {
    if (listP) return listP;
    listP = fetch(API + 'songs').then((r) => { if (!r.ok) throw new Error(`songs ${r.status}`); return r.json(); }).then((d) => {
      for (const s of d.songs) { s.ft = fold(s.t); s.fa = fold(s.a); s.gt = grams(s.ft); }
      list = d;
      return d;
    });
    listP.catch(() => { listP = null; });
    return listP;
  }
  function descriptors() {
    if (descP) return descP;
    // (the ones made for the list this page has — its version, v — and as many as its jackets)
    descP = load().then((d) => fetch(`${API}jackets.bin?v=${encodeURIComponent(d.v || '')}`).then((r) => { if (!r.ok) throw new Error(`jackets ${r.status}`); return r.arrayBuffer(); })
      .then((buf) => { if (buf.byteLength !== d.jackets.length * 768) throw new Error('jackets: another list'); return { n: d.jackets.length, data: buf }; }));
    descP.catch(() => { descP = null; });
    return descP;
  }
  // a title or artist typed (or read) → the closest songs: the whole text inside the title or artist first, then by
  // shared letter pairs
  function search(text, n = 8) {
    if (!list) return [];
    const q = fold(text);
    if (!q) return [];
    const gq = grams(q);
    const scored = [];
    for (const s of list.songs) {
      let r = 0;
      if (s.ft === q) r = 3; else if (s.ft.startsWith(q)) r = 2.5; else if (s.ft.includes(q)) r = 2; else if (s.fa.includes(q) && q.length >= 2) r = 1.2;
      else { let c = 0; for (const g of gq) if (s.gt.has(g)) c++; r = (2 * c) / (gq.size + s.gt.size); if (r < 0.34) continue; }
      scored.push([r, s]);
    }
    return scored.sort((a, b) => b[0] - a[0] || a[1].t.length - b[1].t.length).slice(0, n).map((x) => x[1]);
  }
  const byJacket = (k) => (list ? list.songs.filter((s) => s.j === k) : []);
  const byId = (id) => (list ? list.songs[id] || null : null);
  const sheets = (song) => (song ? song.s.map(([t, d, level, internal, intl, notes]) => ({ type: t, diff: d, level, internal, intl, notes: notes || 0 })) : []);
  function sheet(song, type, diff) {
    if (!song) return null;
    const all = sheets(song);
    return all.find((x) => x.diff === diff && (!type || x.type === type)) || all.find((x) => x.diff === diff) || null;
  }
  const jacketUrl = (song) => (song && list ? API + 'jacket/' + list.jackets[song.j] : '');
  // the rank an achievement earns
  const RANKS = [[100.5, 'SSS+'], [100, 'SSS'], [99.5, 'SS+'], [99, 'SS'], [98, 'S+'], [97, 'S'], [94, 'AAA'], [90, 'AA'], [80, 'A'], [75, 'BBB'], [70, 'BB'], [60, 'B'], [50, 'C'], [0, 'D']];
  const rank = (a) => (RANKS.find(([min]) => a >= min - 1e-9) || [0, 'D'])[1];

  // ---------- the song's own audio on YouTube ----------
  // what an upload is: the official channel's or a "Topic" one's (the clean game-size song), a game rip, a line-out
  // recording of a play (the song with the game's answer sounds) — or something to leave alone: a phone filming the
  // cabinet (直撮り, a hand cam, an AP or FC run without 外部出力), another game's chart, a fan's chart, an edit
  const OFFICIAL = /ゲキ[！!]チュウマイ|^SEGA\b|セガ公式| - Topic$|- トピック$/i;
  const OTHER_GAME = /CHUNITHM|チュウニズム|ONGEKI|オンゲキ|太鼓|Taiko|Arcaea|プロセカ|Project ?Sekai|SDVX|ボルテ|jubeat|pop'?n|Phigros|osu!|TJAPlayer|DJMAX/i;
  function kindOf(c, song) {
    const t = c.title.normalize('NFKC'), ch = (c.channel || '').normalize('NFKC');
    if (OTHER_GAME.test(t) || /創作譜面|UMIGURI|自作譜面|slowed|sped ?up|nightcore|耐久|loop|歌ってみた|弾いてみた|cover|remix|piano|ピアノ|オルゴール/i.test(t)) return 'skip';
    if (/外部出力|line ?out|直録|capture/i.test(t)) return 'lineout';
    if (/直撮り|手元|Player ?:|ALL PERFECT|理論値|\bAP\+?\b|FULL COMBO|\bFC\b|SSS|鳥/i.test(t)) return 'skip';
    if (OFFICIAL.test(ch) || (fold(song.a) && fold(ch).includes(fold(song.a)))) return 'official';
    if (/音源|game ?size|ゲームサイズ|\bost\b|sound ?track/i.test(t)) return 'rip';
    return 'other';
  }
  async function post(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || `${r.status}`), { status: r.status });
    return d;
  }
  // YouTube's search for the song → the uploads worth trying, best first: the title must be in theirs; the official
  // upload, then a game rip, then a line-out recording; about as long as the play. A search that finds nothing usable
  // is tried again with less in it (an artist called 削除 — "deleted" — makes YouTube think the words go together)
  async function sources(song, seconds) {
    const ft = song.ft, order = { official: 0, rip: 1, lineout: 2, other: 3 };
    // (and a title with "XXX" in it — PANDORA PARADOXXX — finds nothing at all on YouTube unless that's left out)
    const tries = [[`${song.t} ${song.a} maimai`, 24], [`${song.t} maimai`, 24], [song.t, 24]];
    if (/x{3,}/i.test(song.t)) tries.push([`${song.t.replace(/x{3,}/gi, '')} ${song.a} maimai`, 8]);
    const seen = new Set(), out = [];
    for (const [q, kl] of tries) {
      const key = ft.slice(0, Math.max(4, Math.min(ft.length, kl)));
      const { list: found } = await post(DL + 'find', { q });
      for (const c of found || []) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        if (!fold(c.title).includes(key)) continue;
        const kind = kindOf(c, song);
        if (kind === 'skip' || c.dur < 40 || c.dur > 600 || (seconds && (c.dur < seconds - 25 || c.dur > seconds + 150))) continue;
        out.push({ ...c, kind });
      }
      if (out.some((c) => c.kind !== 'other')) break;
    }
    return out.sort((a, b) => order[a.kind] - order[b.kind] || Math.abs(a.dur - (seconds || a.dur)) - Math.abs(b.dur - (seconds || b.dur))).slice(0, 4);
  }
  // the game's own audio in the library (the chart's type picks between a song's two copies) — none when it hasn't
  // the song (a very new one) or there's no library
  async function library(song, type) {
    const r = await fetch(`${API}audio/find?${new URLSearchParams({ t: song.t, a: song.a || '', type: type || '' })}`);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || `${r.status}`), { status: r.status });
    return (d.list || []).map((x) => ({ id: x.id, title: x.title, channel: 'AstroDX 曲庫', kind: 'lib' }));
  }
  // a source's sound: the library's (made AAC by this server), or a YouTube video's (AAC, as YouTube keeps it: looked
  // up, then sent straight through by the server)
  async function audio(c, signal) {
    let r;
    if (c.kind === 'lib') r = await fetch(`${API}audio/${c.id}`, { signal });
    else {
      const p = await post(DL + 'probe', { url: `https://www.youtube.com/watch?v=${c.id}` });
      r = await fetch(`${DL}pipe/${p.probe}?want=audio`, { signal });
    }
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || `${r.status}`); }
    const b = await r.blob();
    if (b.size < 50e3) throw new Error('聲音檔太小');
    return new Blob([b], { type: 'audio/mp4' });
  }

  // a library copy's charts as a count-in needs them — once per copy (asked again after a failure); null: not known
  const beats = new Map();
  function beat(c) {
    if (!c || c.kind !== 'lib') return Promise.resolve(null);
    if (!beats.has(c.id)) {
      const p = fetch(`${API}audio/${c.id}/beat`).then((r) => (r.ok ? r.json() : null)).then((d) => (d && Array.isArray(d.charts) && d.charts.length ? d.charts : null), () => null);
      p.then((x) => { if (!x && beats.get(c.id) === p) beats.delete(c.id); });
      beats.set(c.id, p);
    }
    return beats.get(c.id);
  }

  return { DIFF, ORDER, load, descriptors, search, byJacket, byId, sheet, sheets, jacketUrl, rank, library, sources, audio, beat, fold, get list() { return list; } };
})();
self.MaiSongs = MaiSongs;
