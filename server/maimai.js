/* maimai 剪輯 (/maimai): what its page asks this server about the game itself — never anything about a recording,
   which stays in the browser. The song list and the jackets come from arcade-songs (zetaraku, an open community
   list of every maimai でらっくす song with its charts and levels; the same data its site uses), fetched once a day;
   the jackets are kept here, and from each a tiny picture of it (16×16, each colour z-scored) that the page's
   screen reader matches a jacket seen on the cabinet's screen against.
     GET /maimai/api/songs              → { at, v, jackets: [name…], songs: [{ id, t, a, j, b, v, c, s: [[type, diff, level, internal, intl, notes]…] }] }
     GET /maimai/api/jackets.bin?v=<v>  → that list's descriptors, in the order of its jackets: 16×16×3 Int8 (z × 32)
     GET /maimai/api/jacket/<name>      → the jacket (PNG or JPEG, 190×190; only names in the list)
   A new list goes out together with its descriptors (the page asks for the ones of the list it has: `v`); the one
   before is kept for pages that loaded it earlier. Kept in /var/tmp/manytools-maimai (MM_WORK); ffmpeg (the download
   tool's, DL_BIN) reads the jackets, as nobody when this runs as root.
   A song's own audio, from the owner's maimai Library (a site on the owner's network with every song's charts and
   game audio, synced from AstroDX's packs; its address in server/data/library.json { "base": "http://…" }, not in
   git): the page asks for one song and gets that song's sound — nothing to browse.
     GET /maimai/api/audio/find?t=<title>&a=<artist>&type=dx|std → { list: [{ id, title, artist, edition }] }   (best
                                         first; empty when the library hasn't it — or there's no library)
     GET /maimai/api/audio/<id>         → the sound as AAC in MP4 (MP3 isn't decoded by every browser's WebCodecs;
                                         the last few kept in MM_WORK/audio, 300 MB at most)
     GET /maimai/api/audio/<id>/beat    → { charts: [{ name, level, bpm, origin, clicks: [s…] }] }: each chart's first
                                         BPM and where its beats start in that sound (s), and the game's own count-in
                                         clicks when the chart has them (its CLK records; few have) */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawn } = require('child_process');
const download = require('./download');

const WORK = process.env.MM_WORK || '/var/tmp/manytools-maimai';
const BIN = process.env.DL_BIN || '/opt/manytools-dl/bin';
const SRC = 'https://dp4p6x0xfi5o9.cloudfront.net/maimai';
const JD = 16, JL = JD * JD * 3;
const HOUR = 36e5, DAY = 24 * HOUR;
const NAME = /^[0-9a-f]{64}\.(png|jpe?g)$/;
const JK = path.join(WORK, 'jackets'), DESC = path.join(WORK, 'desc');
for (const d of [JK, DESC]) fs.mkdirSync(d, { recursive: true });
const AS = process.getuid && process.getuid() === 0 ? { uid: 65534, gid: 65534 } : {};

// what the page gets: { v, gz (the list), bin (its descriptors, gzipped), names }, and the one before
let pub = null, prev = null, refreshing = null;

// arcade-songs' data → what the page needs: titles, artists, jackets, BPM, version, category, every chart's type
// (dx / std / utage), difficulty, level ("14+"), internal level, whether the international version has it, and how
// many notes it has (0 when the list doesn't say: the result screen's own count is checked against it)
// (anything not shaped like that is left out: the data comes from another site)
function compact(d) {
  const str = (x) => (typeof x === 'string' ? x : '');
  const notesOf = (x) => { const n = x.noteCounts && +x.noteCounts.total; return n > 0 && n < 1e5 ? Math.round(n) : 0; };
  const all = d && Array.isArray(d.songs) ? d.songs.filter((s) => s && typeof s === 'object') : [];
  const jackets = [...new Set(all.map((s) => s.imageName).filter((n) => typeof n === 'string' && NAME.test(n)))];
  const at = new Map(jackets.map((n, i) => [n, i]));
  const songs = all.filter((s) => str(s.title) && at.has(s.imageName)).map((s, id) => ({
    id, t: s.title, a: str(s.artist), j: at.get(s.imageName), b: +s.bpm || 0, v: str(s.version), c: str(s.category),
    s: (Array.isArray(s.sheets) ? s.sheets : []).filter((x) => x && str(x.type) && str(x.difficulty))
      .map((x) => [str(x.type), str(x.difficulty), str(x.level), +x.internalLevelValue || 0, x.regions && x.regions.intl ? 1 : 0, notesOf(x)]),
  }));
  return { at: d && typeof d.updateTime === 'string' ? d.updateTime : null, jackets, songs };
}
const usable = (c) => c.songs.length >= 500 && c.jackets.length >= 500;

// a body, read up to max bytes (no redirects: these addresses are fixed)
async function get(url, max, ms) {
  const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`${r.status}`);
  if (+r.headers.get('content-length') > max) throw new Error('too big');
  const parts = [];
  let n = 0;
  for await (const c of r.body) { n += c.length; if (n > max) throw new Error('too big'); parts.push(Buffer.from(c)); }
  return Buffer.concat(parts);
}

// the list (yesterday's while it's under a day old; one that isn't a song list isn't kept), its descriptors, then
// both out at once
async function refresh() {
  const file = path.join(WORK, 'data.json');
  const read = () => { try { return compact(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return null; } };
  let c = null;
  try { if (Date.now() - fs.statSync(file).mtimeMs < DAY) c = read(); } catch {}
  if (!c || !usable(c)) {
    try {
      const raw = (await get(`${SRC}/data.json`, 64e6, 60e3)).toString('utf8');
      const fresh = compact(JSON.parse(raw));
      if (!usable(fresh)) throw new Error('not a song list');
      fs.writeFileSync(file + '.tmp', raw); fs.renameSync(file + '.tmp', file);
      c = fresh;
    } catch (e) {
      console.warn('maimai 剪輯: song list not refreshed —', e.message);
      if (!c) c = read();   // (an older one, if there is one)
      if (!c || !usable(c)) return;
    }
  }
  const v = crypto.createHash('sha1').update(JSON.stringify(c)).digest('base64url').slice(0, 16);
  if (pub && pub.v === v) return;
  const descs = await build(c.jackets);
  c.v = v;
  prev = pub;
  pub = { v, gz: zlib.gzipSync(Buffer.from(JSON.stringify(c)), { level: 9 }), bin: zlib.gzipSync(descs, { level: 9 }), names: new Set(c.jackets) };
}
function refreshSoon() {
  if (!refreshing) refreshing = refresh().catch((e) => console.warn('maimai 剪輯: song list —', e.message)).finally(() => { refreshing = null; });
  return refreshing;
}

// a jacket here (fetched once; one that couldn't be had isn't asked for again for an hour); null when it can't be had
const fetching = new Map(), missing = new Map();
function jacket(name) {
  const f = path.join(JK, name);
  try { if (fs.statSync(f).size > 0) return Promise.resolve(f); } catch {}
  if (Date.now() - (missing.get(name) || 0) < HOUR) return Promise.resolve(null);
  if (fetching.has(name)) return fetching.get(name);
  const p = get(`${SRC}/img/cover/${name}`, 3e6, 20e3).then((b) => {
    const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47, jpg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    if (b.length < 100 || !(png || jpg)) throw new Error('not a picture');
    fs.writeFileSync(f + '.part', b); fs.renameSync(f + '.part', f);
    return f;
  }).catch(() => {
    missing.set(name, Date.now());
    if (missing.size > 5000) missing.delete(missing.keys().next().value);
    return null;
  }).finally(() => fetching.delete(name));
  fetching.set(name, p);
  return p;
}
// a jacket made 16×16 (ffmpeg's area average), each colour z-scored, ×32 as Int8 — the page's MaiScreen.descOf
function descOf(file) {
  return new Promise((ok) => {
    let p;
    try {
      p = spawn(path.join(BIN, 'ffmpeg'), ['-v', 'error', '-max_pixels', '4000000', '-i', file, '-vf', `scale=${JD}:${JD}:flags=area`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
        { cwd: JK, stdio: ['ignore', 'pipe', 'ignore'], ...AS });
    } catch { return ok(null); }
    const chunks = [];
    let n = 0;
    const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, 15e3);
    p.stdout.on('data', (c) => { n += c.length; if (n <= JL) chunks.push(c); });
    p.on('error', () => { clearTimeout(timer); ok(null); });
    p.on('close', (code) => {
      clearTimeout(timer);
      const b = Buffer.concat(chunks);
      if (code !== 0 || n !== JL) return ok(null);
      const out = Buffer.alloc(JL);
      for (let c = 0; c < 3; c++) {
        let m = 0, q = 0;
        for (let i = c; i < JL; i += 3) { m += b[i]; q += b[i] * b[i]; }
        m /= JL / 3;
        const sd = Math.sqrt(Math.max(1e-6, q / (JL / 3) - m * m));
        for (let i = c; i < JL; i += 3) out.writeInt8(Math.max(-127, Math.min(127, Math.round(((b[i] - m) / sd) * 32))), i);
      }
      ok(out);
    });
  });
}
// these jackets' descriptors, kept by name (desc/<name>.bin) so a new list only adds what's new, in this order (a
// jacket that can't be had is all zeros: it matches nothing)
async function build(jackets) {
  const out = Buffer.alloc(jackets.length * JL);
  let made = 0;
  for (let i = 0; i < jackets.length; i++) {
    const name = jackets[i], df = path.join(DESC, `${name}.bin`);
    let d = null;
    try { d = fs.readFileSync(df); if (d.length !== JL) d = null; } catch {}
    if (!d) {
      const f = await jacket(name);
      d = f && await descOf(f);
      if (d) { fs.writeFileSync(df + '.tmp', d); fs.renameSync(df + '.tmp', df); made++; }
    }
    if (d) d.copy(out, i * JL);
  }
  if (made) console.log(`maimai 剪輯: ${made} new jacket descriptors (${jackets.length} in all)`);
  return out;
}

// ---------- a song's own audio from the owner's maimai Library ----------
const AUD = path.join(WORK, 'audio'), AUD_MAX = 300e6;
fs.mkdirSync(AUD, { recursive: true });
// (ffmpeg writes there as nobody)
if (AS.uid != null) { try { fs.chownSync(AUD, AS.uid, AS.gid); } catch {} }
const LIB_FILE = path.join(__dirname, 'data', 'library.json');
let lib = { at: -1, base: null };
// the library's address (read again when the file changes; none: no library)
function libBase() {
  let at = 0;
  try { at = fs.statSync(LIB_FILE).mtimeMs; } catch {}
  if (at !== lib.at) {
    let base = null;
    try { const u = new URL(JSON.parse(fs.readFileSync(LIB_FILE, 'utf8')).base); if (/^https?:$/.test(u.protocol)) base = u.origin; } catch {}
    lib = { at, base };
  }
  return lib.base;
}
// for comparing titles: NFKC, lower case, katakana as hiragana, no spaces or punctuation (as the page's search does)
const fold = (t) => String(t || '').normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/[^\p{L}\p{N}]+/gu, '');
async function libJson(base, p) {
  const b = await get(base + p, 4e6, 10e3);
  return JSON.parse(b.toString('utf8'));
}
// the library's songs called this (its search knows titles, artists and nicknames): the title the same once folded —
// a "[DX]" after it is the でらっくす chart's own copy, preferred for a dx chart — utage ("[宴] …") left out, the
// artist deciding between two songs of one name
async function libFind(base, t, a, type) {
  const ft = fold(t), fa = fold(a);
  if (!ft) return [];
  const seen = new Map();
  for (const q of [t, a]) {
    if (!q) continue;
    const d = await libJson(base, `/api/songs?${new URLSearchParams({ q: String(q).slice(0, 120), limit: '30' })}`);
    for (const x of Array.isArray(d && d.songs) ? d.songs : []) {
      if (!x || typeof x.id !== 'string' || typeof x.edition_id !== 'string' || seen.has(x.id)) continue;
      const title = String(x.title || x.name || ''), dx = /\[\s*DX\s*\]\s*$/i.test(title);
      if (/^\s*\[[^\]]{1,4}\]/.test(title)) continue;
      if (fold(title.replace(/\[\s*DX\s*\]\s*$/i, '')) !== ft && fold(x.name).replace(/dx$/, '') !== ft) continue;
      const fx = fold(x.artist);
      const score = (fa && fx === fa ? 2 : fa && fx && (fx.includes(fa) || fa.includes(fx)) ? 1 : 0) + (dx === (type === 'dx') ? 0.5 : 0);
      seen.set(x.id, { id: `${x.edition_id}/${x.id}`, title, artist: String(x.artist || ''), edition: String(x.edition_name || ''), score });
    }
    if (seen.size) break;
  }
  return [...seen.values()].sort((x, y) => y.score - x.score).slice(0, 3).map(({ score, ...x }) => x);
}
// one song's sound as AAC (256 kb/s, in MP4): fetched from the library (it can take half a minute: it reads its NAS),
// made by ffmpeg (as nobody), kept by the track's own checksum (its ETag); asked again within 12 hours, the library
// isn't asked at all. The oldest go past 300 MB.
const making = new Map(), known = new Map(), waiting = [];
let makingN = 0;
const fresh = (f) => { try { if (fs.statSync(f).size > 1000) { const now = new Date(); fs.utimesSync(f, now, now); return true; } } catch {} return false; };
// (two made at once, everyone together; up to 30 more wait their turn)
function slot() {
  if (makingN < 2) { makingN++; return Promise.resolve(); }
  if (waiting.length >= 30) return Promise.reject(Object.assign(new Error('busy'), { status: 429 }));
  return new Promise((ok) => waiting.push(ok));
}
function unslot() { const next = waiting.shift(); if (next) next(); else makingN--; }
const LIB_ID = /^[\w-]{10,80}\/[\w-]{10,80}$/;
async function libAudio(base, id) {
  if (!LIB_ID.test(id)) throw Object.assign(new Error('not a song'), { status: 404 });
  const k = known.get(id);
  if (k && Date.now() - k.at < 12 * HOUR && fresh(k.file)) return k.file;
  if (making.has(id)) return making.get(id);
  const p = (async () => {
    let src = null, tmp = null, got = false;
    try {
      // (inside the try: turned away when too many wait, the song must not stay "being made" for good)
      await slot();
      got = true;
      const r = await fetch(`${base}/api/songs/${id}/audio`, { redirect: 'error', signal: AbortSignal.timeout(90e3) });
      if (!r.ok) throw Object.assign(new Error(`${r.status}`), { status: r.status === 404 ? 404 : 502 });
      const tag = (r.headers.get('etag') || '').replace(/\W/g, '').slice(0, 64) || crypto.randomBytes(8).toString('hex');
      const key = crypto.createHash('sha1').update(`${id}|${tag}`).digest('hex'), out = path.join(AUD, `${key}.m4a`);
      if (fresh(out)) { r.body.cancel().catch(() => {}); known.set(id, { file: out, at: Date.now() }); return out; }
      if (+r.headers.get('content-length') > 40e6) throw new Error('too big');
      src = path.join(AUD, `${key}.src`); tmp = path.join(AUD, `${key}.tmp.m4a`);
      const parts = [];
      let n = 0;
      for await (const c of r.body) { n += c.length; if (n > 40e6) throw new Error('too big'); parts.push(Buffer.from(c)); }
      fs.writeFileSync(src, Buffer.concat(parts));
      await new Promise((ok, no) => {
        const x = spawn(path.join(BIN, 'ffmpeg'), ['-v', 'error', '-y', '-i', src, '-map', '0:a:0', '-vn', '-c:a', 'aac', '-aac_coder', 'fast', '-b:a', '256k', '-movflags', '+faststart', '-f', 'mp4', tmp],
          { cwd: AUD, stdio: ['ignore', 'ignore', 'pipe'], ...AS });
        let err = '';
        const timer = setTimeout(() => { try { x.kill('SIGKILL'); } catch {} }, 90e3);
        x.stderr.on('data', (c) => { err = (err + c).slice(-500); });
        x.on('error', (e) => { clearTimeout(timer); no(e); });
        x.on('close', (code) => { clearTimeout(timer); if (code === 0) ok(); else no(new Error(err.trim().split('\n').pop() || `ffmpeg ${code}`)); });
      });
      fs.renameSync(tmp, out);
      known.set(id, { file: out, at: Date.now() });
      if (known.size > 2000) known.delete(known.keys().next().value);
      trimAudio();
      return out;
    } finally {
      for (const f of [src, tmp]) if (f) fs.rm(f, { force: true }, () => {});
      if (got) unslot();
      making.delete(id);
    }
  })();
  making.set(id, p);
  return p;
}
function trimAudio() {
  let list = [];
  try { list = fs.readdirSync(AUD).filter((n) => /^[0-9a-f]{40}\.m4a$/.test(n)).map((n) => { const f = path.join(AUD, n), st = fs.statSync(f); return { f, size: st.size, at: st.mtimeMs }; }); } catch { return; }
  let total = list.reduce((n, x) => n + x.size, 0);
  for (const x of list.sort((p, q) => p.at - q.at)) { if (total <= AUD_MAX) break; fs.rm(x.f, { force: true }, () => {}); total -= x.size; }
}
// one song's charts as a count-in needs them: each one's name (BASIC … Re:MASTER), its first BPM and where its beats
// start in the song's sound (the library's own grid — the notes fall on it; the chart's offset is in it), and the
// game's own count-in clicks when the chart has CLK records — from the library's parsed charts (their notes make them
// a few hundred kB), kept 12 hours
const beats = new Map();
function libBeat(base, id) {
  const k = beats.get(id);
  if (k && Date.now() - k.at < 12 * HOUR) return k.p;
  const p = (async () => {
    const d = JSON.parse((await get(`${base}/api/songs/${id}/charts`, 16e6, 30e3)).toString('utf8'));
    const num = (x) => (typeof x === 'number' && isFinite(x) ? x : null);
    return (Array.isArray(d && d.charts) ? d.charts : []).filter((c) => c && typeof c === 'object').map((c) => {
      const b0 = Array.isArray(c.bpm_changes) && c.bpm_changes[0], bpm = num(b0 && b0.bpm) || num(c.bpm);
      const origin = num(b0 && b0.time) != null ? num(b0.time) : num(c.first) || 0;
      const clicks = (Array.isArray(c.clicks) ? c.clicks : []).map((x) => num(x && typeof x === 'object' ? x.time : x)).filter((x) => x != null).slice(0, 16);
      return { name: String(c.name || '').slice(0, 20), level: String(c.level || '').slice(0, 8), bpm: bpm > 0 && bpm < 2000 ? bpm : null, origin: Math.abs(origin) < 60 ? origin : 0, clicks };
    }).filter((c) => c.name);
  })();
  beats.set(id, { at: Date.now(), p });
  p.catch(() => { if (beats.get(id) && beats.get(id).p === p) beats.delete(id); });
  if (beats.size > 500) beats.delete(beats.keys().next().value);
  return p;
}
// (how often one visitor may ask, per 10 minutes)
const asked = new Map();
function allow(key, kind, n) {
  const k = `${kind}|${key}`, now = Date.now(), t = (asked.get(k) || []).filter((x) => now - x < 6e5);
  if (t.length >= n) return false;
  t.push(now); asked.set(k, t);
  if (asked.size > 5000) asked.delete(asked.keys().next().value);
  return true;
}

function handle(req, res, url, { send, HEADERS }) {
  if (!url.startsWith('/maimai/api/') || url.startsWith('/maimai/api/stats')) return false;
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' }), true;
  const what = url.slice('/maimai/api/'.length);
  const zipped = (body, tag, type, cache) => {
    if (req.headers['if-none-match'] === tag) { res.writeHead(304, { ...HEADERS, ETag: tag, 'Cache-Control': cache }); return res.end(); }
    const head = { ...HEADERS, 'Content-Type': type, ETag: tag, 'Cache-Control': cache, Vary: 'Accept-Encoding' };
    if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
      res.writeHead(200, { ...head, 'Content-Encoding': 'gzip', 'Content-Length': body.length });
      return res.end(req.method === 'HEAD' ? undefined : body);
    }
    const plain = zlib.gunzipSync(body);
    res.writeHead(200, { ...head, 'Content-Length': plain.length });
    res.end(req.method === 'HEAD' ? undefined : plain);
  };
  if (what === 'songs' || what === 'jackets.bin') {
    if (!pub) return send(res, 503, { error: '歌曲資料還在準備，等一下再試' }), true;
    if (what === 'songs') return zipped(pub.gz, `"${pub.v}"`, 'application/json; charset=utf-8', 'public, max-age=3600'), true;
    // (by the list's version: what's at that address never changes)
    const v = new URL(req.url, 'http://x').searchParams.get('v');
    const it = v ? [pub, prev].find((x) => x && x.v === v) : pub;
    if (!it) return send(res, 404, { error: '歌曲資料更新了，請重新整理頁面' }), true;
    return zipped(it.bin, `"b${it.v}"`, 'application/octet-stream', v ? 'public, max-age=604800, immutable' : 'no-cache'), true;
  }
  if (what.startsWith('audio/')) return audioRoute(req, res, what.slice(6), { send, HEADERS }), true;
  const m = /^jacket\/([0-9a-f]{64}\.(?:png|jpe?g))$/.exec(what);
  if (m && [pub, prev].some((x) => x && x.names.has(m[1]))) {
    jacket(m[1]).then((f) => {
      if (!f) return send(res, 404, { error: 'not found' });
      const b = fs.readFileSync(f), type = b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : 'image/png';
      res.writeHead(200, { ...HEADERS, 'Content-Type': type, 'Content-Length': b.length, 'Cache-Control': 'public, max-age=2592000, immutable' });
      res.end(req.method === 'HEAD' ? undefined : b);
    }).catch(() => { if (!res.headersSent) send(res, 404, { error: 'not found' }); });
    return true;
  }
  send(res, 404, { error: 'not found' });
  return true;
}

function audioRoute(req, res, what, { send, HEADERS }) {
  const base = libBase(), who = download.visitor(req);
  if (/^find(\?|$)/.test(what)) {
    const q = new URL(req.url, 'http://x').searchParams;
    if (!base) return send(res, 200, { list: [] });
    if (!allow(who.key, 'find', 120)) return send(res, 429, { error: '查太多次了，休息幾分鐘再試' });
    // (the best one's sound made at once: the page asks for it next, or soon — the library is slow to send it; counted
    // apart from the downloads themselves, or a session's songs would each cost two of those)
    libFind(base, (q.get('t') || '').slice(0, 200), (q.get('a') || '').slice(0, 200), q.get('type') === 'dx' ? 'dx' : 'std')
      .then((list) => { send(res, 200, { list }); if (list.length && allow(who.key, 'warm', 60)) libAudio(base, list[0].id).catch(() => {}); })
      .catch(() => send(res, 502, { error: '曲庫沒有回應，晚點再試' }));
    return;
  }
  const bm = /^(.+)\/beat$/.exec(what);
  if (bm) {
    if (!LIB_ID.test(bm[1]) || !base) return send(res, 404, { error: 'not found' });
    if (!allow(who.key, 'beat', 120)) return send(res, 429, { error: '查太多次了，休息幾分鐘再試' });
    libBeat(base, bm[1]).then((charts) => send(res, 200, { charts }), () => send(res, 502, { error: '曲庫沒有回應，晚點再試' }));
    return;
  }
  if (!LIB_ID.test(what) || !base) return send(res, 404, { error: 'not found' });
  if (!allow(who.key, 'audio', 60)) return send(res, 429, { error: '下載太多次了，休息幾分鐘再試' });
  libAudio(base, what).then((f) => {
    const size = fs.statSync(f).size;
    res.writeHead(200, { ...HEADERS, 'Content-Type': 'audio/mp4', 'Content-Length': size, 'Cache-Control': 'private, max-age=86400' });
    if (req.method === 'HEAD') return res.end();
    require('stream').pipeline(fs.createReadStream(f), res, () => {});
  }).catch((e) => {
    if (res.headersSent) return res.destroy();
    if (e.status === 404) return send(res, 404, { error: '曲庫裡沒有這首' });
    if (e.status === 429) return send(res, 429, { error: '現在很多人在找原曲，等一下再試' });
    console.warn('maimai 剪輯: library audio —', String(e.message || e).slice(0, 200));
    send(res, 502, { error: '曲庫沒有回應，晚點再試' });
  });
}

function init() {
  refreshSoon();
  setInterval(refreshSoon, DAY / 2).unref();
}

module.exports = { handle, init, compact, _state: () => ({ pub, prev }), _refresh: refreshSoon };
