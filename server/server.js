#!/usr/bin/env node
/* ZhuyuanTools static server + the public counters. No dependencies: `node server/server.js`.
   Clean URLs, each tool still in its own folder:
     /       → home/ (its 拍攝 view at /photo)            /video → videotools/            /pdf → pdftools/local/     /avatar → avatartools/     /image → imagetools/     /crop → croptools/     /watermark → watermarktools/     /exif → exiftools/     /rename → renametools/     /pick → picktools/     /cut → cuttools/     /maimai → maimaitools/     /convert → convtools/     /format → formattools/     /download → dltools/     /fonts → fonts/     /shared → shared/
   A tool's page is served at /video (no trailing slash) with <base href="/video/"> injected, so its relative
   asset paths keep working both here and when the folder is opened straight from disk.
   Counters keep only totals (files, seconds/pages, bytes saved) per tool — never file content:
     GET  /api/stats                → { video: {...}, pdf: {...} }   (home page)
     POST /api/look                 ← { look, how, what }   (which of the home page's two looks gets people to a tool)
     GET  /video/api/stats          → video totals
     POST /video/api/stats/processed ← { files, seconds, savedBytes }
     GET  /pdf/api/stats            → pdf totals   (the shape the PDF tool already expects)
     POST /pdf/api/stats/processed  ← { files, pages, savedBytes }
     GET  /avatar/api/stats         → avatar totals
     POST /avatar/api/stats/processed ← { files }   (emails looked up)
     POST /image/api/stats/processed  ← { files, savedBytes }
     POST /crop/api/stats/processed   ← { files }   (avatars cropped)
     POST /watermark/api/stats/processed ← { files }   (PDFs watermarked)
     POST /exif/api/stats/processed   ← { files }   (photos read)
     POST /rename/api/stats/processed ← { files }   (files renamed)
     POST /pick/api/stats/processed   ← { files }   (picked photos saved)
     POST /cut/api/stats/processed    ← { files, seconds }   (films saved from the editor)
     POST /maimai/api/stats/processed ← { files, seconds }   (songs cut from maimai recordings)
     POST /convert/api/stats/processed ← { files, seconds }   (videos converted)
     POST /format/api/stats/processed ← { files }   (pictures converted)
   影音下載 (/download) is the one tool whose files pass through this server — videos and songs fetched from a link
   (server/download.js: YouTube and Spotify for anyone, other sites only on this network); it counts its own files.
   maimai 剪輯 asks about the game itself — the song list, the jackets and their descriptors, a song's own audio from
   the owner's maimai Library (server/maimai.js) — and uses the download tool's YouTube search and its straight-through
   download; its recordings never come here.
   The photo tool's Flickr links are asked from here (server/flickr.js), so the API key stays on this machine:
     GET  /exif/api/flickr/status, /exif/api/flickr/rest?method=…, /exif/api/flickr/oembed?url=…
   照片挑選's second window is /pick/second. Its demo, /pick/demo, is the one place photos come from this server:
   demo.zip at the top of the site (not in git), unpacked once into server/data/pick-demo, each photo served on its
   own (with byte ranges, so the page reads just the start of each for its time and thumbnail):
     GET  /pick/demo/list.json → [{ name, size, mtime }]      GET /pick/demo/<name> → the photo
   Env: PORT (default 8080), HOST (default 127.0.0.1), STATS_FILE (default server/data/stats.json; each day's
   totals go next to it, stats-days.json). */
'use strict';
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const flickr = require('./flickr');
const download = require('./download');
const maimai = require('./maimai');
const ZT = require('../shared/tools.js');   // every tool once (the home page and the tool pages read it too)

const ROOT = path.resolve(__dirname, '..');
const PORT = +process.env.PORT || 8080;
const HOST = process.env.HOST || '127.0.0.1';
const STATS_FILE = process.env.STATS_FILE || path.join(__dirname, 'data', 'stats.json');

// route → folder. The root mount must stay last. /fonts is shared by every page and never changes, and neither do
// the photo tool's libraries (version in each file name; its 7.5 MB Perl runtime shouldn't be fetched twice) or the
// video converter's encoders (the same).
const MOUNTS = [
  { route: '/video', dir: path.join(ROOT, 'videotools'), tool: 'video' },
  { route: '/pdf', dir: path.join(ROOT, 'pdftools', 'local'), tool: 'pdf' },
  { route: '/avatar', dir: path.join(ROOT, 'avatartools'), tool: 'avatar' },
  { route: '/image', dir: path.join(ROOT, 'imagetools'), tool: 'image' },
  { route: '/crop', dir: path.join(ROOT, 'croptools'), tool: 'crop' },
  { route: '/watermark', dir: path.join(ROOT, 'watermarktools'), tool: 'watermark' },
  { route: '/exif/lib', dir: path.join(ROOT, 'exiftools', 'lib'), immutable: true },
  { route: '/exif', dir: path.join(ROOT, 'exiftools'), tool: 'exif' },
  { route: '/rename', dir: path.join(ROOT, 'renametools'), tool: 'rename' },
  { route: '/pick', dir: path.join(ROOT, 'picktools'), tool: 'pick' },
  { route: '/cut', dir: path.join(ROOT, 'cuttools'), tool: 'cut' },
  { route: '/maimai', dir: path.join(ROOT, 'maimaitools'), tool: 'maimai' },
  { route: '/convert/lib', dir: path.join(ROOT, 'convtools', 'lib'), immutable: true },
  { route: '/convert', dir: path.join(ROOT, 'convtools'), tool: 'convert' },
  { route: '/format', dir: path.join(ROOT, 'formattools'), tool: 'format' },
  { route: '/download', dir: path.join(ROOT, 'dltools'), tool: 'download' },
  { route: '/fonts', dir: path.join(ROOT, 'fonts'), immutable: true },
  { route: '/shared', dir: path.join(ROOT, 'shared') },
  { route: '', dir: path.join(ROOT, 'home') },
];
// Old addresses from before the clean URLs.
const LEGACY = [
  [/^\/home(\/(index\.html)?)?$/, '/'],
  [/^\/index\.html$/, '/'],
  [/^\/videotools(\/(index\.html)?)?$/, '/video'],
  [/^\/pdftools(\/(local(\/(index\.html)?)?)?)?$/, '/pdf'],
  [/^\/avatartools(\/(index\.html)?)?$/, '/avatar'],
  [/^\/imagetools(\/(index\.html)?)?$/, '/image'],
  [/^\/croptools(\/(index\.html)?)?$/, '/crop'],
  [/^\/watermarktools(\/(index\.html)?)?$/, '/watermark'],
  [/^\/exiftools(\/(index\.html)?)?$/, '/exif'],
  [/^\/renametools(\/(index\.html)?)?$/, '/rename'],
  [/^\/picktools(\/(index\.html)?)?$/, '/pick'],
  [/^\/cuttools(\/(index\.html)?)?$/, '/cut'],
  [/^\/maimaitools(\/(index\.html)?)?$/, '/maimai'],
  [/^\/convtools(\/(index\.html)?)?$/, '/convert'],
  [/^\/formattools(\/(index\.html)?)?$/, '/format'],
  [/^\/dltools(\/(index\.html)?)?$/, '/download'],
  [/^\/pick\/second(\.html|\/)$/, '/pick/second'],
  [/^\/pick\/demo\/(index\.html)?$/, '/pick/demo'],
  [/^\/photo\/$/, '/photo'],
];

const FIELDS = { video: ['files', 'seconds', 'savedBytes'], pdf: ['files', 'pages', 'savedBytes'], avatar: ['files'], image: ['files', 'savedBytes'], crop: ['files'], watermark: ['files'], exif: ['files'], rename: ['files'], pick: ['files'], cut: ['files', 'seconds'], maimai: ['files', 'seconds'], convert: ['files', 'seconds'], format: ['files'], download: ['files'] };
// The most files one visitor's day can add: more than anyone gets through by hand (what's over it isn't counted), and
// everyone's together at most EVERYONE times that. A rename or a pick is one report for the whole batch.
const DAY_FILES = { video: 100, pdf: 200, avatar: 500, image: 1000, crop: 100, watermark: 200, exif: 5000, rename: 20000, pick: 20000, cut: 100, maimai: 100, convert: 100, format: 1000 };
const EVERYONE = 5;
// …and the most that one file can add to the other numbers
const PER_FILE = { seconds: 6 * 3600, pages: 5000, savedBytes: 20e9 };

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.heic': 'image/heic', '.heif': 'image/heif', '.wasm': 'application/wasm', '.gz': 'application/gzip', '.ico': 'image/x-icon',
};

let stats = {};
try { stats = JSON.parse(fs.readFileSync(STATS_FILE, 'utf8')); } catch {}
for (const [k, fields] of Object.entries(FIELDS)) { stats[k] = stats[k] || {}; for (const f of fields) stats[k][f] = +stats[k][f] || 0; }

let saveTimer = null;
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.mkdirSync(path.dirname(STATS_FILE), { recursive: true });
      for (const [f, d] of [[STATS_FILE, stats], [DAYS_FILE, days], [LOOKS_FILE, looks]]) { fs.writeFileSync(`${f}.tmp`, JSON.stringify(d)); fs.renameSync(`${f}.tmp`, f); }
    } catch (e) { console.warn(`stats: not saved (${e.message})`); }
  }, 500);
}

// ---------- which reports count ----------
// Between 2026-10-31 and 11-13 something outside posted { files } to four of the counters about 6,750 times each. No
// page of ours did: with the files a page also sends the seconds, the pages, the bytes saved, and those hadn't moved.
// So a report counts only when it comes from one of this site's own pages, has every number its page sends, and stays
// within DAY_FILES and PER_FILE. The visitor's address is only held in memory, until the day ends; what's written down
// is what each day added (stats-days.json: { day: { tool: { files, … }, refused } }), so the next odd jump can be dated
// and taken back.
const DAYS_FILE = STATS_FILE.replace(/(\.json)?$/, '-days.json');
let days = {};
try { days = JSON.parse(fs.readFileSync(DAYS_FILE, 'utf8')); } catch {}
let today = '', seen = new Map();   // `tool visitor` → files counted today
function dayNow() {
  const d = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
  if (d !== today) {
    today = d; seen = new Map();
    for (const old of Object.keys(days).sort().slice(0, -400)) delete days[old];
  }
  return (days[d] = days[d] || {});
}
setInterval(dayNow, 600e3).unref();   // (yesterday's addresses go even when nobody comes)
function add(tool, numbers) {
  const day = dayNow(), t = (day[tool] = day[tool] || {});
  for (const [f, v] of Object.entries(numbers)) { stats[tool][f] += v; t[f] = (t[f] || 0) + v; }
  save();
}
function ownPage(req) {
  if (req.headers['sec-fetch-site']) return req.headers['sec-fetch-site'] === 'same-origin';
  try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; }   // (Safari before 16.4)
}
function count(req, tool, d) {
  const day = dayNow(), most = DAY_FILES[tool] || 0;
  const num = (f) => (Number.isFinite(d[f]) && d[f] > 0 ? d[f] : 0);   // (a page's NaN arrives as null)
  const id = `${tool} ${download.visitor(req).key}`, had = seen.get(id) || 0;
  const good = d && typeof d === 'object' && ownPage(req) && FIELDS[tool].every((f) => Object.hasOwn(d, f));
  const asked = good ? Math.floor(num('files')) : 0;
  const files = Math.min(asked, most - had, most * EVERYONE - ((day[tool] || {}).files || 0));
  if (files <= 0) { day.refused = (day.refused || 0) + 1; save(); return; }
  seen.set(id, had + files);
  add(tool, Object.fromEntries(FIELDS[tool].map((f) => [f, f === 'files' ? files : Math.floor(Math.min(num(f) * (files / asked), PER_FILE[f] * files))])));
}

// The home page has two looks, a toolbox (box) and three things on a table (duck); a first visit gets one of them by chance.
// How often each was opened and how often a tool was opened from it, soon (10 s) or later, with a file or without; first: a
// first visit, flip: F5 changed the look, back: later visits. Numbers only, no visitor, no address, no file:
// { since, box: { first: { open, go, quick, file }, … }, duck: … } — `node server/looks.js` shows them side by side.
const LOOKS_FILE = STATS_FILE.replace(/(\.json)?$/, '-looks.json');
let looks = {};
try { looks = JSON.parse(fs.readFileSync(LOOKS_FILE, 'utf8')) || {}; } catch {}
function countLook(req, d) {
  if (!d || !ownPage(req) || !['box', 'duck'].includes(d.look) || !['first', 'flip', 'back'].includes(d.how) || !['open', 'go'].includes(d.what)) return;
  const day = dayNow(), id = `look ${download.visitor(req).key}`, had = seen.get(id) || 0, all = seen.get('looks') || 0;
  if (had >= 100 || all >= 5000) return;   // (more than anyone, or everyone, does in a day)
  seen.set(id, had + 1); seen.set('looks', all + 1);
  looks.since = looks.since || today;
  const look = (looks[d.look] = looks[d.look] || {}), n = (look[d.how] = look[d.how] || { open: 0, go: 0, quick: 0, file: 0 });
  const sums = (day.looks = day.looks || {});   // (and in the day's own sums, so that an odd jump can be found and taken back)
  for (const x of [d.what, ...(d.what === 'go' ? ['quick', 'file'].filter((k) => d[k] === true) : [])]) { n[x]++; const k = `${d.look} ${d.how} ${x}`; sums[k] = (sums[k] || 0) + 1; }
  save();
}

const HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' };
function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { ...HEADERS, 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function redirect(res, to) { res.writeHead(301, { ...HEADERS, Location: to }); res.end(); }

function handleApi(req, res, url) {
  if (url === '/api/stats' && req.method === 'GET') return send(res, 200, stats), true;
  for (const { route, tool } of MOUNTS) {
    if (!tool) continue;
    if (url === `${route}/api/stats` && req.method === 'GET') return send(res, 200, stats[tool]), true;
    if (url === `${route}/api/stats/processed` && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 2048) req.destroy(); });
      req.on('end', () => {
        let d;
        try { d = JSON.parse(body); } catch { return send(res, 400, { error: 'bad json' }); }
        try { count(req, tool, d); } catch (e) { console.warn(`stats: ${tool}: ${e.message}`); }
        send(res, 200, stats[tool]);   // (the same answer whether it counted or not)
      });
      return true;
    }
  }
  if (url === '/api/look' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 512) req.destroy(); });
    req.on('end', () => { try { countLook(req, JSON.parse(body)); } catch {} send(res, 204, ''); });
    return true;
  }
  // the PDF tool's ad counters: accepted and ignored here
  if (url === '/pdf/api/ads/event' && req.method === 'POST') return send(res, 204, ''), true;
  return false;
}

// Cloudflare tells browsers to keep CSS and JS for hours whatever we send, which pairs a fresh page with an old
// stylesheet. So each page names its stylesheets, scripts and images with ?v=<file time>: a changed file gets a
// new address and is fetched right away, an unchanged one stays cached.
function fileFor(urlPath, pageDir) {
  if (!urlPath.startsWith('/')) return path.join(pageDir, urlPath);
  for (const { route: r, dir } of MOUNTS) {
    if (r && !urlPath.startsWith(`${r}/`)) continue;
    return path.join(dir, urlPath.slice(r.length));
  }
  return null;
}
function versioned(html, pageDir) {
  return html.replace(/(<(?:script|link|img)\b[^>]*?\s(?:src|href)=")([^"?#:]+\.(?:css|js|svg|png|jpg|webp))(")/gi, (m, a, u, b) => {
    let st;
    try { const f = fileFor(u, pageDir); st = f && fs.statSync(f); } catch { return m; }
    return st ? `${a}${u}?v=${Math.round(st.mtimeMs).toString(36)}${b}` : m;
  // (the preview picture of a shared link too: LINE and Facebook keep one address's picture for good)
  }).replace(/(<meta property="og:image" content="https:\/\/tools\.zhuyuan\.tw)(\/assets\/[\w-]+\.png)"/, (m, a, u) => {
    try { return `${a}${u}?v=${Math.round(fs.statSync(path.join(ROOT, 'home', u)).mtimeMs).toString(36)}"`; } catch { return m; }
  });
}

// the home page's 拍攝 view (its photo groups), shared as a link: its own title, words and picture
const PHOTO_DESC = '拍完照，剩下的交給這裡：改檔名、看參數、壓縮、轉檔，用電腦還能挑照片。照片只在你的瀏覽器裡處理，不會上傳。';
const photoSide = (html) => html
  .replace(/(<html\b[^>]*\bdata-view=")all"/, '$1photo"')   // (right without JS too)
  .replace(' data-to="all" aria-current="page"', ' data-to="all"').replace(' data-to="photo"', ' data-to="photo" aria-current="page"')
  .replace(/<title>[^<]*<\/title>/, '<title>ZhuyuanTools・拍攝ㄉ工具箱</title>')
  .replace(/(<meta property="og:title" content=")[^"]*/, '$1ZhuyuanTools・拍攝ㄉ工具箱')
  .replace(/(<meta (?:name="description"|property="og:description") content=")[^"]*/g, `$1${PHOTO_DESC}`)
  .replace(/(<meta property="og:url" content=")[^"]*/, '$1https://tools.zhuyuan.tw/photo')
  .replace(/(<meta property="og:image" content=")[^"]*/, '$1https://tools.zhuyuan.tw/assets/og-photo.png');

// At start-up: every tool in shared/tools.js has its route, its counter fields and its place on the home page (a
// forgotten one is only a warning — the site still runs).
function checkTools() {
  let home = '';
  try { home = fs.readFileSync(path.join(ROOT, 'home', 'index.html'), 'utf8'); } catch {}
  for (const t of ZT.TOOLS) {
    if (!MOUNTS.some((m) => m.tool === t.id && m.route === t.path)) console.warn(`tools.js: ${t.id} has no route ${t.path} in MOUNTS`);
    if (!FIELDS[t.id]) console.warn(`tools.js: ${t.id} has no FIELDS entry`);
    if (t.id !== 'download' && !DAY_FILES[t.id]) console.warn(`tools.js: ${t.id} has no DAY_FILES entry, so it never counts`);   // (影音下載 is counted here, not by its page)
    if (!ZT.GROUPS.some((g) => g.id === t.group)) console.warn(`tools.js: ${t.id} has an unknown group ${t.group}`);
    const cls = [t.photo && 'ph', t.desk && 'desk'].filter(Boolean).join(' '), kind = (home.split(`data-kind="${t.group}"`)[1] || '').split('</section>')[0];
    if (!kind.includes(`<li${cls ? ` class="${cls}"` : ''}><a class="tool" href="${t.path}" data-local="${t.local}" data-tool="${t.id}"`)) console.warn(`tools.js: ${t.id} is not on the home page as it says here (its line in home/src/build.py, then run that)`);
  }
  for (const [, at, id] of home.matchAll(/<a class="tool" href="([^"#]+)[^>]*? data-tool="(\w+)"/g)) if (!ZT.byId[id] || ZT.byId[id].path !== at) console.warn(`tools.js: the home page has ${id} at ${at}, tools.js hasn't (its line in home/src/build.py, then run that)`);
  for (const g of ZT.GROUPS) if (!home.includes(`data-kind="${g.id}"`)) console.warn(`tools.js: no ${g.id} on the home page (home/src/build.py)`);
}

// ---------- 照片挑選's demo photos ----------
const DEMO_ZIP = path.join(ROOT, 'demo.zip');
const DEMO_DIR = path.join(__dirname, 'data', 'pick-demo');
const DEMO_PHOTO = /\.(jpe?g|png|webp|heic|heif)$/i;
let demoReady = null;   // Promise<Map name → { size, mtime }> | null
// demo.zip's photos into DEMO_DIR, again only when the ZIP changed (its size and time, in .stamp)
function demoPhotos() {
  if (demoReady) return demoReady;
  demoReady = (async () => {
    const zst = await fs.promises.stat(DEMO_ZIP);
    const stamp = `${zst.size}:${Math.round(zst.mtimeMs)}`;
    let fresh = false;
    try { fresh = (await fs.promises.readFile(path.join(DEMO_DIR, '.stamp'), 'utf8')) === stamp; } catch {}
    if (!fresh) {
      await fs.promises.rm(DEMO_DIR, { recursive: true, force: true });
      await fs.promises.mkdir(DEMO_DIR, { recursive: true });
      await unzipPhotos(DEMO_ZIP, DEMO_DIR);
      await fs.promises.writeFile(path.join(DEMO_DIR, '.stamp'), stamp);
    }
    const list = new Map();
    for (const name of (await fs.promises.readdir(DEMO_DIR)).sort()) {
      if (!DEMO_PHOTO.test(name)) continue;
      const st = await fs.promises.stat(path.join(DEMO_DIR, name));
      list.set(name, { size: st.size, mtime: Math.round(st.mtimeMs) });
    }
    return list;
  })();
  // no demo.zip (yet): try again next time; a broken one: once per start, not on every request
  demoReady.catch((e) => { if (e.code === 'ENOENT') demoReady = null; else console.error('照片挑選 demo:', e.message); });
  return demoReady;
}
// a ZIP's photos (stored or deflated; ZIP64 sizes too) into a folder, flat, by their own names
async function unzipPhotos(zipFile, dir) {
  const zlib = require('zlib');
  const fh = await fs.promises.open(zipFile, 'r');
  try {
    const { size } = await fh.stat();
    const read = async (pos, len) => { const b = Buffer.alloc(len); await fh.read(b, 0, len, pos); return b; };
    const tail = await read(Math.max(0, size - 65557), Math.min(size, 65557));
    const e = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (e < 0) throw new Error('not a zip');
    let cdSize = tail.readUInt32LE(e + 12), cdOff = tail.readUInt32LE(e + 16);
    if (cdOff === 0xffffffff && e >= 20 && tail.readUInt32LE(e - 20) === 0x07064b50) {
      const r = await read(Number(tail.readBigUInt64LE(e - 12)), 56);
      cdSize = Number(r.readBigUInt64LE(40)); cdOff = Number(r.readBigUInt64LE(48));
    }
    const cd = await read(cdOff, cdSize);
    const used = new Set();
    for (let q = 0; q + 46 <= cd.length && cd.readUInt32LE(q) === 0x02014b50;) {
      const method = cd.readUInt16LE(q + 10), nl = cd.readUInt16LE(q + 28), xl = cd.readUInt16LE(q + 30), cl = cd.readUInt16LE(q + 32);
      const usize0 = cd.readUInt32LE(q + 24);
      let csize = cd.readUInt32LE(q + 20), lho = cd.readUInt32LE(q + 42);
      // ZIP64: what didn't fit in 32 bits is in extra field 1, in this order
      for (let x = q + 46 + nl; x + 4 <= q + 46 + nl + xl;) {
        const id = cd.readUInt16LE(x), len = cd.readUInt16LE(x + 2);
        if (id === 1) { let y = x + 4; if (usize0 === 0xffffffff) y += 8; if (csize === 0xffffffff) { csize = Number(cd.readBigUInt64LE(y)); y += 8; } if (lho === 0xffffffff) lho = Number(cd.readBigUInt64LE(y)); }
        x += 4 + len;
      }
      const name = path.basename(cd.toString('utf8', q + 46, q + 46 + nl).replace(/\\/g, '/'));
      q += 46 + nl + xl + cl;
      if (!DEMO_PHOTO.test(name) || name.startsWith('.') || (method !== 0 && method !== 8) || !csize || !usize0) continue;
      // the same name in two folders: the second one gets " (2)"
      let file = name;
      for (let k = 2; used.has(file.toLowerCase()); k++) file = name.replace(/(\.[^.]+)$/, ` (${k})$1`);
      used.add(file.toLowerCase());
      // one bad photo is left out, not the whole demo
      try {
        const lh = await read(lho, 30);
        const at = lho + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
        const steps = [fs.createReadStream(zipFile, { start: at, end: at + csize - 1 }), ...(method === 8 ? [zlib.createInflateRaw()] : []), fs.createWriteStream(path.join(dir, file))];
        await require('stream').promises.pipeline(steps);
      } catch (e) {
        console.error(`照片挑選 demo: ${name} left out (${e.message})`);
        await fs.promises.rm(path.join(dir, file), { force: true });
      }
    }
  } finally { await fh.close(); }
}
// a file in pieces (Range: bytes=a-b), as browsers and Cloudflare ask for big files
function sendRanged(req, res, file, size, type, cache) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  let start = 0, end = size - 1, code = 200;
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(+m[2], size - 1); } else start = Math.max(0, size - +m[2]);
    if (start > end) { res.writeHead(416, { ...HEADERS, 'Content-Range': `bytes */${size}` }); return res.end(); }
    code = 206;
  }
  const head = { ...HEADERS, 'Content-Type': type, 'Cache-Control': cache, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1,
    ...(code === 206 ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}) };
  if (req.method === 'HEAD' || !size) { res.writeHead(code, head); return res.end(); }
  // a file gone or unreadable is a 404, not the server's end; a client that leaves closes the file
  const rs = fs.createReadStream(file, { start, end });
  rs.once('error', () => { if (!res.headersSent) send(res, 404, 'not found', 'text/plain; charset=utf-8'); });
  rs.once('open', () => { res.writeHead(code, head); require('stream').pipeline(rs, res, () => {}); });
}
// the demo page: the pick tool, called what it is when shared
const demoPage = (html) => html
  .replace(/<title>[^<]*<\/title>/, '<title>ZhuyuanLovePick・照片挑選（示範）</title>')
  .replace(/(<meta property="og:title" content=")[^"]*/, '$1ZhuyuanLovePick・照片挑選（示範）')
  .replace(/(<meta property="og:url" content=")[^"]*/, '$1https://tools.zhuyuan.tw/pick/demo');
function routeDemo(req, res, p) {
  if (p === '/pick/demo') return serveFile(req, res, path.join(ROOT, 'picktools', 'index.html'), '/pick/', false, demoPage), true;
  if (!p.startsWith('/pick/demo/')) return false;
  const name = p.slice('/pick/demo/'.length);
  demoPhotos().then((list) => {
    if (name === 'list.json') return send(res, 200, [...list].map(([n, x]) => ({ name: n, ...x })));
    const it = list.get(name);
    if (!it) return send(res, 404, 'not found', 'text/plain; charset=utf-8');
    sendRanged(req, res, path.join(DEMO_DIR, name), it.size, TYPES[path.extname(name).toLowerCase()] || 'application/octet-stream', 'public, max-age=86400');
  }, () => (name === 'list.json' ? send(res, 200, []) : send(res, 404, 'not found', 'text/plain; charset=utf-8')));
  return true;
}

function serveFile(req, res, file, base, immutable, edit) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'not found', 'text/plain; charset=utf-8');
    const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const head = { ...HEADERS, 'Content-Type': type, 'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache' };
    if (path.extname(file).toLowerCase() === '.html') {
      return fs.readFile(file, 'utf8', (e, html) => {
        if (e) return send(res, 500, 'error', 'text/plain');
        // a tool's own index.html, served at /video: point its relative paths into /video/
        if (base) html = html.replace(/<head>/i, `<head>\n<base href="${base}">`);
        if (edit) html = edit(html);
        const out = Buffer.from(versioned(html, path.dirname(file)));
        // (asked for again and still the same: nothing is sent. Cloudflare adds a W/ to the mark when it packs the page)
        const tag = crypto.createHash('sha256').update(out).digest('base64url').slice(0, 20);
        if (String(req.headers['if-none-match'] || '').includes(tag)) { res.writeHead(304, { ...HEADERS, ETag: `"${tag}"`, 'Cache-Control': head['Cache-Control'] }); return res.end(); }
        res.writeHead(200, { ...head, ETag: `"${tag}"`, 'Content-Length': out.length });
        res.end(req.method === 'HEAD' ? undefined : out);
      });
    }
    res.writeHead(200, { ...head, 'Content-Length': st.size });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
}

function route(req, res, url) {
  let p;
  try { p = decodeURIComponent(url); } catch { return send(res, 400, 'bad path', 'text/plain'); }
  if (p.includes('\0')) return send(res, 400, 'bad path', 'text/plain');   // (fs throws on it)
  for (const [re, to] of LEGACY) if (re.test(p)) return redirect(res, to);
  // the home page's 拍攝 side has its own address
  if (p === '/photo') return serveFile(req, res, path.join(ROOT, 'home', 'index.html'), null, false, photoSide);
  if (/^\/+src(\/|$)/.test(path.posix.normalize(p))) return send(res, 404, 'not found', 'text/plain');   // (home/src: what the page is made from)
  // 照片挑選's second window, and its demo
  if (p === '/pick/second') return serveFile(req, res, path.join(ROOT, 'picktools', 'second.html'), '/pick/');
  if (routeDemo(req, res, p)) return;
  for (const { route: r, dir, tool, immutable } of MOUNTS) {
    if (tool) {
      if (p === r) return serveFile(req, res, path.join(dir, 'index.html'), `${r}/`);
      if (p === `${r}/` || p === `${r}/index.html`) return redirect(res, r);
    }
    if (r && !p.startsWith(`${r}/`)) continue;
    const rel = p.slice(r.length);
    if (rel === '/' || rel === '') return serveFile(req, res, path.join(dir, 'index.html'));
    if (rel === '/index.html') return redirect(res, r || '/');
    const file = path.normalize(path.join(dir, rel));
    // stay inside the mount; no dotfiles
    if (!file.startsWith(dir + path.sep) || /(^|[\\/])\./.test(path.relative(dir, file))) return send(res, 404, 'not found', 'text/plain');
    return serveFile(req, res, file, null, immutable);
  }
  send(res, 404, 'not found', 'text/plain');
}

function answer(req, res) {
  const url = (req.url || '/').split('?')[0];
  if (flickr.handle(req, res, url, send)) return;
  if (download.handle(req, res, url, { send, HEADERS, done: () => add('download', { files: 1 }) })) return;
  if (maimai.handle(req, res, url, { send, HEADERS })) return;
  if (url.includes('/api/') && handleApi(req, res, url)) return;
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed', 'text/plain');
  route(req, res, url);
}
// one request that goes wrong is that request's 400, never the end of the server (and of everyone's downloads)
http.createServer((req, res) => {
  try { answer(req, res); } catch (e) {
    console.warn(`a request failed: ${String(e.message).slice(0, 160)}`);
    if (res.headersSent) res.destroy(); else send(res, 400, 'bad request', 'text/plain');
  }
}).listen(PORT, HOST, () => {
  console.log(`ZhuyuanTools on http://${HOST}:${PORT}/`);
  checkTools();
  download.init();
  maimai.init();
  demoPhotos().then((l) => console.log(`照片挑選 demo: ${l.size} photos`), () => {});   // unpacked before anyone asks
});
