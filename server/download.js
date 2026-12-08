/* 影音下載 (/download): a video or a song from a link, fetched by this server — the one tool whose files pass
   through it (a browser can't read YouTube's or Spotify's pages from another site). yt-dlp downloads, ffmpeg joins
   picture and sound and writes tags, Deno runs YouTube's player code; all three in /opt/manytools-dl/bin (DL_BIN),
   run as nobody, working in /var/tmp/manytools-dl (DL_WORK; /tmp is memory here).
   Who may use what: YouTube (YouTube Music too) and Spotify links, anyone; any other site, a bare .m3u8 / .mpd / .mp4
   link and what the 「抓這頁的影片」 bookmark finds, only this network — a request straight from it (172.16.x), or
   one through Cloudflare from its public address (DL_LAN=all / none for tests). Spotify's own audio is DRM'd and
   isn't touched: its embed page gives each song's name, artists, length and cover, and the same song is found on
   YouTube Music. Nothing is made louder or "lossless": a source's own audio track is kept as it is (or turned into
   MP3 when asked).
     GET  /download/api/info               → { ready, lan, cap }
     POST /download/api/probe   ← { url, referer?, title? }  → { probe, type: video | list | spotify, … }, or for a page
                                    yt-dlp doesn't know, the video links found in it: { type: pick, list: [{ url, kind }] }
     POST /download/api/start   ← { probe, index?, mode, q, compat, afmt }  → { id }
     GET  /download/api/jobs?ids=a,b       → [{ id, state, pct, phase, speed, eta, name, size, err }]
     POST /download/api/cancel/<id>
     GET  /download/api/file/<id>          → the file (kept an hour after it's ready, then deleted)
     GET  /download/api/zip?ids=a,b&name=… → finished ones in one ZIP (stored; its length known up front)
   For maimai 剪輯 (its page, same rules):
     POST /download/api/find    ← { q }      → { list: [{ id, title, channel, dur }] }   (YouTube's video search)
     GET  /download/api/pipe/<probe>?want=video|audio&h=1080 → the looked-up video as it downloads, kept nowhere
   A job's id is its key: whoever has it can see and fetch it. Only the count of files is kept (stats.download). */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const dns = require('dns');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawn } = require('child_process');
const http = require('http');
const netx = require('net');

const BIN = process.env.DL_BIN || '/opt/manytools-dl/bin';
const WORK = process.env.DL_WORK || '/var/tmp/manytools-dl';
const LAN_MODE = process.env.DL_LAN || 'auto';
const NET_FILE = path.join(__dirname, 'data', 'download.json');   // optional { "lan": ["cidr", …] } (gitignored)
const NOBODY = 65534, ROOT_USER = process.getuid && process.getuid() === 0;
const MIN = 60e3, HOUR = 3600e3, GB = 1e9;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0 Safari/537.36';
// one file at most (the disk has a few GB; a file is on it twice while picture and sound are joined), lists, the
// queue per visitor, links looked up and downloads started per 10 minutes, what one visitor may keep on the disk, and
// what one may have sent straight through (maimai 剪輯) in an hour
const CAP = { public: { size: 2 * GB, list: 50, queue: 20, probes: 40, starts: 80, keep: 4 * GB, pipe: 8 * GB }, lan: { size: 4 * GB, list: 200, queue: 200, probes: 400, starts: 800, keep: 12 * GB, pipe: 80 * GB } };
const MAX_PROBES = 3;       // look-ups at once, everyone together (each is yt-dlp and Deno, ~350 MB); 12 more may wait
const RESERVE = 1.5 * GB;   // left free on the disk whatever happens
const MAX_RUN = 2;          // downloads at once, everyone together
const KEEP = HOUR;          // a finished file, then it's deleted

const YT_HOST = /^(?:(?:www|m|music)\.)?youtube\.com$|^youtu\.be$|^(?:www\.)?youtube-nocookie\.com$/;
const SP_HOST = /^(?:open|play)\.spotify\.com$|^spotify\.link$/;

const ready = () => !!(guard.pub && guard.lan) && ['yt-dlp', 'ffmpeg', 'deno'].every((b) => { try { fs.accessSync(path.join(BIN, b), fs.constants.X_OK); return true; } catch { return false; } });
// yt-dlp's last error, for the log — without the link or the video's id (only counts are kept of what's downloaded)
const errLine = (raw) => (String(raw).trim().split('\n').filter((l) => /ERROR/.test(l)).pop() || '').replace(/https?:\/\/\S+/g, '<link>').replace(/^ERROR: \[([^\]]+)\] [^:\s]+:/, 'ERROR: [$1]').slice(0, 240);
const newId = () => crypto.randomBytes(12).toString('base64url');
// a finished file, read by root from nobody's folder: never through a link put in its place
const readFile = (file, o = {}) => fs.createReadStream(file, { ...o, flags: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW });

// ---------- this network ----------
// its public addresses (as Cloudflare sees them: IPv4, and IPv6's /64), asked from Cloudflare now and then; the
// machine's own addresses (the tunnel comes in from one of them)
const net = { v4: new Set(), v6: [], own: new Set() };
const ownAddrs = () => { net.own = new Set(Object.values(os.networkInterfaces()).flat().map((i) => norm(i.address))); };
function norm(ip) {
  const s = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  let m = /^(?:0{0,4}:){0,5}:?ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);   // ::ffff:127.0.0.1
  if (m) return m[1];
  m = /^(?:0{0,4}:){0,5}:?ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(s);   // ::ffff:7f00:1
  if (m) { const a = parseInt(m[1], 16), b = parseInt(m[2], 16); return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`; }
  return s;
}
// one visitor: an IPv4 address, or an IPv6 /64 (a phone or a home gets a whole one and can pick any address in it)
const keyOf = (ip) => (ip.includes(':') ? `${(v6big(ip) >> 64n).toString(16)}::/64` : ip);
function v6big(ip) {
  const [a, b = ''] = ip.split('::');
  const hs = (s) => (s ? s.split(':') : []);
  const head = hs(a), tail = hs(b), parts = [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail];
  return parts.reduce((n, h) => (n << 16n) + BigInt(parseInt(h, 16) || 0), 0n);
}
function inCidr(ip, cidr) {
  const [base, bits] = cidr.split('/');
  if (ip.includes(':') !== base.includes(':')) return false;
  if (ip.includes(':')) { const n = BigInt(bits ?? 128), sh = 128n - n; return (v6big(ip) >> sh) === (v6big(base) >> sh); }
  const v = (s) => s.split('.').reduce((n, x) => n * 256 + +x, 0), n = +(bits ?? 32);
  return n === 0 || Math.floor(v(ip) / 2 ** (32 - n)) === Math.floor(v(base) / 2 ** (32 - n));
}
const PRIVATE = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7', 'fe80::/10'];
const LOOP = ['127.0.0.0/8', '::1/128', '0.0.0.0/8', '169.254.0.0/16', 'fe80::/10', '::/128', '224.0.0.0/4', 'ff00::/8', '100.64.0.0/10', '::ffff:0:0/96', '64:ff9b::/96', '255.255.255.255/32'];
const isPrivate = (ip) => PRIVATE.some((c) => inCidr(ip, c));
const isLoop = (ip) => LOOP.some((c) => inCidr(ip, c));
function extraLan() {
  try { return (JSON.parse(fs.readFileSync(NET_FILE, 'utf8')).lan || []).filter((c) => typeof c === 'string'); } catch { return []; }
}
const office = (ip) => net.v4.has(ip) || net.v6.some((c) => inCidr(ip, c)) || extraLan().some((c) => inCidr(ip, c));
async function learnNet() {
  ownAddrs();
  const ask = async (u) => { try { const r = await fetch(u, { signal: AbortSignal.timeout(8000) }); return /^ip=(.+)$/m.exec(await r.text())?.[1].trim(); } catch { return null; } };
  const [v4, v6] = await Promise.all([ask('https://1.1.1.1/cdn-cgi/trace'), ask('https://[2606:4700:4700::1111]/cdn-cgi/trace')]);
  if (v4) net.v4 = new Set([norm(v4)]);
  if (v6) { const p = v6big(norm(v6)) >> 64n << 64n; net.v6 = [`${p.toString(16).padStart(32, '0').match(/.{4}/g).join(':')}/64`]; }
}
// who's asking: their address, and whether they're on this network
function visitor(req) {
  const ra = norm(req.socket.remoteAddress), cf = req.headers['cf-connecting-ip'];
  const local = net.own.has(ra) || isLoop(ra);
  // through the tunnel (it comes from this machine): Cloudflare's word for who it is
  if (local && cf) { const ip = norm(cf); return { ip, key: keyOf(ip), lan: LAN_MODE === 'all' || (LAN_MODE === 'auto' && office(ip)) }; }
  return { ip: ra, key: keyOf(ra), lan: LAN_MODE === 'all' || (LAN_MODE === 'auto' && (local || isPrivate(ra))) };
}

// ---------- links ----------
function classify(raw) {
  let s = String(raw || '').trim();
  const sp = /^spotify:(track|album|playlist):([A-Za-z0-9]{22})$/.exec(s);
  if (sp) s = `https://open.spotify.com/${sp[1]}/${sp[2]}`;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s) && /^[\w-]+(\.[\w-]+)+(\/|$)/.test(s)) s = `https://${s}`;   // youtu.be/… without https://
  let u;
  try { u = new URL(s); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || s.length > 4000) return null;
  const host = u.hostname.toLowerCase();
  return { kind: YT_HOST.test(host) ? 'youtube' : SP_HOST.test(host) ? 'spotify' : 'other', url: u.href, u };
}
// Where this server may connect for a visitor: never this machine (loopback, its own addresses, link-local); for
// one who isn't on this network, no private address either and only ports 80 and 443. The host is looked up once
// and that address is the one connected to (a second, different DNS answer can't sneak past).
async function allowedIp(host, lan, port) {
  if (!lan && port && port !== 80 && port !== 443) return null;
  const h = norm(host);
  let addrs;
  if (netx.isIP(h)) addrs = [h];
  else { try { addrs = (await dns.promises.lookup(h, { all: true, verbatim: true })).map((a) => norm(a.address)); } catch { return null; } }
  const bad = (a) => isLoop(a) || net.own.has(a) || (!lan && isPrivate(a));
  return addrs.length && !addrs.some(bad) ? addrs[0] : null;
}
const safeHost = async (u, lan = true) => !!(await allowedIp(u.hostname, lan, +u.port || (u.protocol === 'http:' ? 80 : 443)));
// yt-dlp (and the ffmpeg it starts) connect only through this little proxy (--proxy), so a redirect, an HLS
// segment or a YouTube link that wanders off is held to the same rule: one door for each kind of visitor
const guard = {};
function startGuard(lan) {
  const srv = http.createServer(async (req, res) => {   // plain http: GET http://host/path
    let u;
    try { u = new URL(req.url); } catch { res.writeHead(400); return res.end(); }
    const port = +u.port || 80, ip = u.protocol === 'http:' && await allowedIp(u.hostname, lan, port);
    if (!ip) { res.writeHead(403); return res.end(); }
    const headers = { ...req.headers, host: u.host };
    delete headers['proxy-connection']; delete headers['proxy-authorization'];
    const up = http.request({ host: ip, port, method: req.method, path: u.pathname + u.search, headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    res.on('close', () => up.destroy());
    req.pipe(up);
  });
  srv.on('connect', async (req, sock, head) => {   // https: CONNECT host:443
    sock.on('error', () => {});
    const m = /^\[?([^\]]+?)\]?:(\d{1,5})$/.exec(req.url || '');
    const ip = m && await allowedIp(m[1], lan, +m[2]);
    if (!ip) return sock.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    const up = netx.connect(+m[2], ip, () => {
      sock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head && head.length) up.write(head);
      up.pipe(sock); sock.pipe(up);
    });
    up.on('error', () => sock.destroy()); sock.on('close', () => up.destroy());
  });
  srv.listen(0, '127.0.0.1', () => { guard[lan ? 'lan' : 'pub'] = `http://127.0.0.1:${srv.address().port}`; });
}
startGuard(false); startGuard(true);
// a page fetched here (Spotify's, a page to look through): each redirect checked before it's followed, a size limit
async function fetchSafe(url, { lan = false, max = 3e6, headers = {}, hosts = null, timeout = 15e3 } = {}) {
  let u = new URL(url);
  for (let hop = 0; hop < 6; hop++) {
    if (!/^https?:$/.test(u.protocol) || (hosts && !hosts.test(u.hostname)) || !(await safeHost(u, lan))) throw new Error('blocked');
    const r = await fetch(u.href, { headers: { 'User-Agent': UA, ...headers }, redirect: 'manual', signal: AbortSignal.timeout(timeout) });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { u = new URL(r.headers.get('location'), u); continue; }
    const chunks = []; let n = 0;
    for await (const c of r.body || []) { n += c.length; if (n > max) break; chunks.push(c); }
    const buf = Buffer.concat(chunks);
    return { ok: r.ok, status: r.status, url: u.href, type: r.headers.get('content-type') || '', buf, text: buf.toString('utf8') };
  }
  throw new Error('too many redirects');
}

// ---------- running the programs ----------
// as nobody, in its own process group (cancel stops ffmpeg and Deno too), with only what it needs
function run(cmd, args, { cwd = WORK, onLine, timeout = 2 * HOUR, max = 64e6 } = {}) {
  const p = spawn(path.join(BIN, cmd), args, {
    cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { HOME: path.join(WORK, 'home'), XDG_CACHE_HOME: path.join(WORK, 'home', '.cache'), PATH: `${BIN}:/usr/bin:/bin`, LANG: 'C.UTF-8', TMPDIR: path.join(WORK, 'tmp') },
    ...(ROOT_USER ? { uid: NOBODY, gid: NOBODY } : {}),
  });
  let out = '', err = '', buf = '', size = 0;
  const done = new Promise((resolve) => {
    const t = setTimeout(() => kill(p), timeout);
    p.stdout.on('data', (c) => {
      size += c.length;
      if (!onLine) { if (size <= max) out += c; else kill(p); return; }
      buf += c;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1); onLine(line); }
    });
    p.stderr.on('data', (c) => { err = (err + c).slice(-20000); });
    p.on('error', (e) => { err += `\n${e.message}`; });
    p.on('close', (code, sig) => { clearTimeout(t); if (buf && onLine) onLine(buf); resolve({ code, sig, out, err }); });
  });
  return { p, done };
}
function kill(p) {
  if (!p || p.exitCode !== null || p.signalCode !== null) return;   // (its group may be someone else's by now)
  try { process.kill(-p.pid, 'SIGTERM'); } catch {}
  setTimeout(() => { if (p.exitCode === null && p.signalCode === null) try { process.kill(-p.pid, 'SIGKILL'); } catch {} }, 4000).unref();
}
// YouTube links only ever reach yt-dlp's YouTube extractors (never its generic one, which follows anything)
const ytBase = (lan, kind) => ['--ignore-config', '--socket-timeout', '30', '--retries', '5', '--ffmpeg-location', BIN, '--proxy', guard[lan ? 'lan' : 'pub'], ...(kind === 'other' ? [] : ['--use-extractors', 'youtube.*'])];

// yt-dlp's English, said plainly
function why(err) {
  const e = String(err || '');
  const pick = [
    [/confirm you.?re not a bot|Sign in to confirm(?! your age)|HTTP Error 429/i, 'YouTube 暫時擋住了這台伺服器，過一陣子再試'],
    [/confirm your age|age.restricted|inappropriate for some users/i, '這部有年齡限制，要登入才能看，下載不了'],
    [/does not pass filter/i, '直播中或還沒開始的影片，播完再來'],
    [/members.only|Join this channel/i, '頻道會員限定，下載不了'],
    [/Private video/i, '這是私人影片'],
    [/premieres? in|This live event will begin/i, '還沒首播，播出後再來'],
    [/is not available in your country|geo.?restrict/i, '這部在台灣看不到'],
    [/DRM/i, '有 DRM 版權保護，下載不了'],
    [/larger than max-filesize|File is larger/i, '檔案太大'],
    [/Video unavailable|has been removed|does not exist|404/i, '找不到這部（可能已刪除或不公開）'],
    [/Unsupported URL|No video formats found|Unable to extract|is not a valid URL/i, '這個網址找不到影片'],
    [/HTTP Error 403|Forbidden/i, '對方的網站拒絕了（可能要登入，或連結過期）'],
    [/timed out|Connection reset|Network is unreachable|Temporary failure in name resolution/i, '連不上對方的網站'],
  ].find(([re]) => re.test(e));
  return pick ? pick[1] : '下載失敗';
}

// ---------- looking a link up ----------
const probes = new Map();   // id → { at, owner, lan, kind, type, data (sent to the page), info (yt-dlp's, a single video), entries }
const probeCache = new Map();   // kind|url|referer → { at, id }
fs.mkdirSync(path.join(WORK, 'probes'), { recursive: true });

const sizeOf = (f, dur) => f.filesize || f.filesize_approx || (f.tbr && dur ? Math.round(f.tbr * 125 * dur) : 0);
const isVid = (f) => f.vcodec && f.vcodec !== 'none' && f.vcodec !== 'images' && f.ext !== 'mhtml';
const isAud = (f) => f.acodec && f.acodec !== 'none' && !isVid(f);
const vRank = (c = '') => (/^av01/.test(c) ? 5 : /^vp0?9\.?2|^vp09\.02/.test(c) ? 4 : /^vp0?9/.test(c) ? 3 : /^(hev|hvc|h265)/.test(c) ? 2 : /^(avc|h264)/.test(c) ? 1 : 0);
const aRank = (c = '') => (/flac|alac|pcm|wav/.test(c) ? 6 : /opus/.test(c) ? 4 : /vorbis/.test(c) ? 3 : /^mp4a|aac/.test(c) ? 2 : /mp3/.test(c) ? 1 : 0);
const hdrOf = (f) => !!f.dynamic_range && !/^SDR$/i.test(f.dynamic_range);
const codecName = (c = '') => (/^av01/.test(c) ? 'AV1' : /^vp0?9/.test(c) ? 'VP9' : /^(hev|hvc|h265)/.test(c) ? 'HEVC' : /^(avc|h264)/.test(c) ? 'H.264' : /^mp4a|aac/.test(c) ? 'AAC' : /opus/.test(c) ? 'Opus' : /mp3/.test(c) ? 'MP3' : /flac/.test(c) ? 'FLAC' : /vorbis/.test(c) ? 'Vorbis' : c.split('.')[0].toUpperCase());
// a single video's choices: each picture height (its HDR and SDR versions, as yt-dlp would pick them: the most
// frames, then AV1 > VP9 > H.264, then a plain https file over HLS), the Apple-friendly ones, and the sound alone
function choices(d) {
  const dur = d.duration || 0, fm = (d.formats || []).filter((f) => !/drc/i.test(f.format_id || '') && !/storyboard/i.test(f.format_note || ''));
  const vids = fm.filter(isVid), auds = fm.filter(isAud);
  const best = (list, by) => list.reduce((a, f) => (!a || by(f) > by(a) ? f : a), null);
  const pickV = (list) => best(list, (x) => Math.round(x.fps || 0) * 1e9 + vRank(x.vcodec) * 1e7 + (x.protocol === 'https' ? 1e6 : 0) + (x.tbr || 0));
  const aBest = best(auds, (f) => aRank(f.acodec) * 1e4 + (f.abr || f.tbr || 0)), aAac = best(auds.filter((f) => /^mp4a/.test(f.acodec)), (f) => f.abr || f.tbr || 0);
  const audSize = (a) => (a ? sizeOf(a, dur) : 0);
  const withAud = (f, a) => sizeOf(f, dur) + (f.acodec && f.acodec !== 'none' ? 0 : audSize(a));
  const one = (list, a) => { if (!list.length) return null; const f = pickV(list); return { fps: Math.round(f.fps || 0), codec: codecName(f.vcodec), size: withAud(f, a) }; };
  const heights = [...new Set(vids.map((f) => f.height).filter(Boolean))].sort((x, y) => y - x);
  const video = heights.map((h) => {
    const at = vids.filter((f) => f.height === h);
    return { key: String(h), height: h, hdr: one(at.filter(hdrOf), aAac || aBest), sdr: one(at.filter((f) => !hdrOf(f)), aAac || aBest) };
  });
  // Apple: H.264 (or HEVC) with AAC — on YouTube at most 1080p
  const appleV = vids.filter((f) => /^(avc|hvc|hev)/.test(f.vcodec || '') && f.height && !hdrOf(f));
  const apple = [...new Set(appleV.map((f) => f.height))].sort((x, y) => y - x).map((h) => ({ key: String(h), height: h, sdr: one(appleV.filter((f) => f.height === h), aAac || aBest) }));
  // a file of both without a height (a plain .mp4): one choice, as it is
  if (!video.length && vids.length) video.push({ key: 'best', height: 0, hdr: null, sdr: one(vids, aBest) });
  const both = vids.some((f) => f.acodec && f.acodec !== 'none');
  const audio = aBest || both ? {
    best: aBest ? { codec: codecName(aBest.acodec), kbps: Math.round(aBest.abr || aBest.tbr || 0), size: audSize(aBest), ext: /opus/.test(aBest.acodec) ? 'opus' : /^mp4a/.test(aBest.acodec) ? 'm4a' : (aBest.audio_ext && aBest.audio_ext !== 'none' ? aBest.audio_ext : aBest.ext) } : { codec: '', kbps: 0, size: dur * 20000, ext: '' },
    m4a: aAac ? { codec: 'AAC', kbps: Math.round(aAac.abr || aAac.tbr || 0), size: audSize(aAac), copy: true } : { codec: 'AAC', kbps: 256, size: dur * 32000, copy: false },
    mp3: { codec: 'MP3', kbps: 320, size: dur * 40000 },
  } : null;
  return { video, apple, audio };
}
const thumbOf = (d) => {
  const t = (d.thumbnails || []).filter((x) => x.url), mid = t.filter((x) => x.width >= 240 && x.width <= 1280);
  return ((mid.length ? mid : t)[(mid.length ? mid : t).length - 1] || {}).url || d.thumbnail || null;
};
// a YouTube link that's a list (a playlist, a channel), or one video (a watch link from a list is the video)
function ytIsList(u) {
  if (u.hostname === 'youtu.be') return false;
  if (u.searchParams.get('v')) return false;
  return u.pathname === '/playlist' || /^\/(@|channel\/|c\/|user\/)/.test(u.pathname) || !!u.searchParams.get('list');
}
async function ytProbe(c, { referer, title, lan }) {
  let url = c.url;
  if (c.kind === 'youtube' && /^\/(@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)\/?$/.test(c.u.pathname)) url = url.replace(/\/?(\?|$)/, '/videos$1');   // a channel: its videos
  const list = c.kind === 'youtube' ? ytIsList(c.u) : true;
  const cap = (lan ? CAP.lan : CAP.public).list;
  const args = [...ytBase(lan, c.kind), '-J', '--flat-playlist', ...(list ? ['--playlist-items', `1:${cap}`] : ['--no-playlist']), ...(referer ? ['--referer', referer] : []), '--', url];
  const { code, out, err } = await run('yt-dlp', args, { timeout: 90e3 }).done;
  let d;
  try { d = JSON.parse(out); } catch { d = null; }
  if (code !== 0 || !d) throw Object.assign(new Error(why(err)), { raw: err.slice(-600), unsupported: /Unsupported URL|No video formats/i.test(err) });
  if (c.kind === 'youtube' && !/^Youtube/.test(d.extractor_key || '')) throw new Error('這個網址找不到影片');
  if (d._type === 'playlist') {
    const entries = (d.entries || []).filter((e) => e && (e.url || e.webpage_url || e.id) && !/^(is_live|is_upcoming)$/.test(e.live_status || '')).slice(0, cap).map((e) => ({
      url: e.webpage_url || (e.ie_key === 'Youtube' || c.kind === 'youtube' ? `https://www.youtube.com/watch?v=${e.id}` : e.url),
      title: e.title || e.id, uploader: e.channel || e.uploader || null, duration: e.duration || 0, thumb: thumbOf(e),
    })).filter((e) => c.kind !== 'youtube' || YT_HOST.test(new URL(e.url).hostname));
    if (!entries.length) throw new Error('這個清單是空的');
    return { type: 'list', data: { type: 'list', title: d.title || '清單', uploader: d.channel || d.uploader || null, count: d.playlist_count || entries.length, entries: entries.map(({ title: t, uploader, duration, thumb }) => ({ title: t, uploader, duration, thumb })) }, entries };
  }
  if (d.is_live || d.live_status === 'is_live' || d.live_status === 'is_upcoming') throw new Error(d.live_status === 'is_upcoming' ? '還沒開始的直播，播完再來' : '直播中的影片要等播完才能下載');
  const ch = choices(d);
  if (!ch.video.length && !ch.audio) throw new Error('這個網址找不到影片');
  const data = { type: 'video', title: title || d.title || d.id, uploader: d.channel || d.uploader || null, duration: d.duration || 0, thumb: thumbOf(d), site: d.extractor_key || null, ...ch };
  return { type: 'video', data, info: d };
}

// ---------- a page yt-dlp doesn't know: the video links written in it ----------
// (players often have their .m3u8 in the page's own script; an embedded player is another page to try)
async function sniff(c) {
  let html = '', base = c.url;
  try {
    const r = await fetchSafe(c.url, { lan: true, headers: { 'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.7' } });
    if (!r.ok || !/html|xml|text/i.test(r.type)) return null;
    html = r.text; base = r.url;
  } catch { return null; }
  const found = new Map();
  const add = (raw, kind) => {
    if (found.size >= 20) return;
    let u;
    try { u = new URL(raw.replace(/\\u002[fF]/g, '/').replace(/\\\//g, '/').replace(/&amp;/g, '&'), base); } catch { return; }
    if (!/^https?:$/.test(u.protocol)) return;
    const k = kind || (/\.m3u8(\?|$)/i.test(u.pathname + (u.search ? '?' : '')) ? 'm3u8' : /\.mpd(\?|$)/i.test(u.pathname) ? 'mpd' : 'file');
    if (!found.has(u.href)) found.set(u.href, k);
  };
  for (const m of html.matchAll(/https?:(?:\\?\/){2}[^\s"'<>()]+?\.(?:m3u8|mpd|mp4|m4v|webm|mov)(?:\?[^\s"'<>()]*)?(?=["'\s<>)]|\\")/gi)) add(m[0]);
  for (const m of html.matchAll(/<(?:video|source)\b[^>]*?\ssrc=["']([^"']+)["']/gi)) add(m[1]);
  for (const m of html.matchAll(/<meta\b[^>]*property=["']og:video(?::secure_url|:url)?["'][^>]*content=["']([^"']+)["']/gi)) add(m[1]);
  for (const m of html.matchAll(/<iframe\b[^>]*?\ssrc=["']([^"']+)["']/gi)) if (!/googletagmanager|doubleclick|facebook\.com\/plugins|recaptcha/i.test(m[1])) add(m[1], 'page');
  const title = (/<title[^>]*>([^<]{1,200})/i.exec(html) || [])[1];
  const order = { m3u8: 0, mpd: 1, file: 2, page: 3 };
  const list = [...found].map(([url, kind]) => ({ url, kind })).sort((a, b) => order[a.kind] - order[b.kind]);
  return list.length ? { title: title ? title.trim().replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"') : null, list } : null;
}

// ---------- Spotify: its songs, found again on YouTube Music ----------
async function spProbe(c) {
  let u = c.u;
  if (u.hostname === 'spotify.link') {   // a share link: where it leads
    let r;
    try { r = await fetchSafe(u.href, { hosts: /(^|\.)(spotify\.com|spotify\.link|app\.link)$/, max: 1e6, timeout: 10e3 }); } catch { throw new Error('這個 Spotify 連結找不到歌'); }
    const m = /open\.spotify\.com\/((?:track|album|playlist)\/[A-Za-z0-9]{22})/.exec(r.url) || /open\.spotify\.com\/((?:track|album|playlist)\/[A-Za-z0-9]{22})/.exec(r.text);
    if (!m) throw new Error('這個 Spotify 連結找不到歌');
    u = new URL(`https://open.spotify.com/${m[1]}`);
  }
  const m = /^\/(?:intl-[a-z-]+\/)?(track|album|playlist|episode|show|artist)\/([A-Za-z0-9]{22})/.exec(u.pathname);
  if (!m) throw new Error('這個 Spotify 連結找不到歌');
  if (!/^(track|album|playlist)$/.test(m[1])) throw new Error(m[1] === 'artist' ? '請貼歌曲、專輯或歌單的連結（歌手頁面不行）' : 'Podcast 不支援，請貼歌曲、專輯或歌單');
  let r;
  try { r = await fetchSafe(`https://open.spotify.com/embed/${m[1]}/${m[2]}`, { hosts: /^open\.spotify\.com$/, headers: { 'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.7' } }); } catch { throw new Error('Spotify 沒有回應，晚點再試'); }
  if (!r.ok) throw new Error(r.status === 404 ? '找不到這個 Spotify 項目' : 'Spotify 沒有回應，晚點再試');
  const html = r.text;
  const j = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
  let e;
  try { e = JSON.parse(j[1]).props.pageProps.state.data.entity; } catch { throw new Error('讀不懂 Spotify 的頁面，晚點再試'); }
  const bigImg = (list) => (list || []).reduce((a, x) => (!a || (x.maxWidth || x.width || 0) > (a.maxWidth || a.width || 0) ? x : a), null)?.url || null;
  const cover = bigImg(e.coverArt && e.coverArt.sources) || bigImg(e.visualIdentity && e.visualIdentity.image);
  const year = (e.releaseDate && e.releaseDate.isoString || '').slice(0, 4) || null;
  let songs;
  if (m[1] === 'track') songs = [{ title: e.name || e.title, artists: (e.artists || []).map((a) => a.name), dur: (e.duration || 0) / 1000, cover, album: null, year }];
  else songs = (e.trackList || []).filter((t) => t.entityType !== 'episode').map((t) => ({ title: t.title, artists: String(t.subtitle || '').split(/,\s*/).filter(Boolean), dur: (t.duration || 0) / 1000, cover: m[1] === 'album' ? cover : null, album: m[1] === 'album' ? e.name : null, year: m[1] === 'album' ? year : null }));
  if (!songs.length) throw new Error('這裡面沒有歌');
  // each song on YouTube Music, four at a time
  let k = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (k < songs.length) {
      const s = songs[k++];
      try { s.match = pickMatch(s, await ytmSearch(`${s.artists.slice(0, 2).join(' ')} ${s.title}`)); } catch { s.match = null; }
      if (s.match && !s.album) s.album = s.match.album;
      if (s.match && !s.cover) s.cover = s.match.thumb;
    }
  }));
  const data = {
    type: 'spotify', what: m[1], title: m[1] === 'track' ? songs[0].title : (e.name || e.title), uploader: m[1] === 'track' ? songs[0].artists.join('、') : (e.subtitle || null), cover,
    entries: songs.map((s) => ({ title: s.title, uploader: s.artists.join('、'), duration: Math.round(s.dur), thumb: s.cover, match: s.match && { title: s.match.title, artists: s.match.artists.join('、'), album: s.match.album, duration: s.match.dur, off: Math.round(s.match.dur - s.dur) } })),
  };
  return { type: 'spotify', data, entries: songs.map((s) => (s.match ? { url: `https://music.youtube.com/watch?v=${s.match.id}`, title: s.title, tags: { title: s.title, artist: s.artists.join(', '), album: s.album, year: s.year, cover: s.cover } } : null)) };
}
// YouTube Music's song search (its own page asks the same): title, artists, album, length, a square cover
async function ytmSearch(q) {
  const d = new Date(Date.now() - 14 * 864e5), ver = `1.${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}.01.00`;
  const r = await fetch('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
    method: 'POST', signal: AbortSignal.timeout(12e3),
    headers: { 'Content-Type': 'application/json', 'User-Agent': UA, Origin: 'https://music.youtube.com', Referer: 'https://music.youtube.com/' },
    body: JSON.stringify({ context: { client: { clientName: 'WEB_REMIX', clientVersion: ver, hl: 'zh-TW', gl: 'TW' } }, query: q, params: 'EgWKAQIIAWoQEAMQBBAJEAoQBRAREBAQFQ%3D%3D' }),
  });
  if (!r.ok) throw new Error(`ytm ${r.status}`);
  const out = [];
  (function walk(o) {
    if (!o || typeof o !== 'object' || out.length >= 10) return;
    const it = o.musicResponsiveListItemRenderer;
    if (it) {
      const id = it.playlistItemData && it.playlistItemData.videoId;
      const cols = (it.flexColumns || []).map((c) => ((c.musicResponsiveListItemFlexColumnRenderer || {}).text || {}).runs || []);
      const type = (x) => (((x.navigationEndpoint || {}).browseEndpoint || {}).browseEndpointContextSupportedConfigs || {}).browseEndpointContextMusicConfig?.pageType || '';
      // "artists • album • 3:58", the artists joined by " & " or ", "
      const runs = cols[1] || [], segs = [[]];
      for (const x of runs) { if (x.text === ' • ') segs.push([]); else segs[segs.length - 1].push(x); }
      const durRun = segs.map((g) => g.map((x) => x.text).join('')).reverse().find((t) => /^\d+(:\d\d)+$/.test(t));
      const artSeg = segs[0].length === 1 && /^(歌曲|Song)$/.test(segs[0][0].text) ? segs[1] || [] : segs[0];
      const artists = artSeg.map((x) => x.text.trim()).filter((t) => t && !/^(&|,|、|和|and)$/.test(t));
      const album = (runs.find((x) => /ALBUM/.test(type(x))) || {}).text || null;
      const th = (((it.thumbnail || {}).musicThumbnailRenderer || {}).thumbnail || {}).thumbnails || [];
      const thumb = th.length ? th[th.length - 1].url.replace(/=w\d+-h\d+[^&]*$/, '=w1200-h1200-l90-rj') : null;
      if (id && durRun) out.push({ id, title: (cols[0] && cols[0][0] && cols[0][0].text) || '', artists, album, dur: durRun.split(':').reduce((n, x) => n * 60 + +x, 0), thumb });
      return;
    }
    for (const v of Array.isArray(o) ? o : Object.values(o)) walk(v);
  })(await r.json());
  return out;
}
// YouTube's own video search (its page asks the same): id, title, channel, length — for maimai 剪輯, which looks for
// a song's game-size audio (the official channel's upload, a line-out recording) to lay under a noisy arcade one
async function ytSearch(q) {
  const d = new Date(Date.now() - 14 * 864e5), ver = `2.${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}.00.00`;
  const r = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
    method: 'POST', signal: AbortSignal.timeout(12e3),
    headers: { 'Content-Type': 'application/json', 'User-Agent': UA, Origin: 'https://www.youtube.com', Referer: 'https://www.youtube.com/' },
    body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: ver, hl: 'ja', gl: 'JP' } }, query: q, params: 'EgIQAQ%3D%3D' }),   // (videos only)
  });
  if (!r.ok) throw new Error(`yt ${r.status}`);
  const out = [];
  (function walk(o) {
    if (!o || typeof o !== 'object' || out.length >= 15) return;
    const v = o.videoRenderer;
    if (v && v.videoId) {
      const len = v.lengthText && v.lengthText.simpleText, runs = (x) => ((x && x.runs) || []).map((y) => y.text).join('');
      if (len && /^\d+(:\d\d)+$/.test(len)) out.push({ id: v.videoId, title: runs(v.title), channel: runs(v.ownerText), dur: len.split(':').reduce((n, x) => n * 60 + +x, 0) });
      return;
    }
    for (const x of Array.isArray(o) ? o : Object.values(o)) walk(x);
  })(await r.json());
  return out.filter((x) => /^[\w-]{11}$/.test(x.id));
}
// the one that's the same song: about as long, the same title, the same singer, not a live / remix / cover version
function pickMatch(s, cands) {
  const clean = (t) => String(t || '').normalize('NFKC').toLowerCase().replace(/[([{【（][^)\]}】）]*(feat|ft\.|with )[^)\]}】）]*[)\]}】）]/g, ' ').replace(/\s+-\s+.*(remaster|version|edit).*$/i, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const grams = (t) => { const x = clean(t).replace(/ /g, ''); const g = new Set(); for (let i = 0; i < x.length - 1; i++) g.add(x.slice(i, i + 2)); if (x.length === 1) g.add(x); return g; };
  const sim = (a, b) => { const A = grams(a), B = grams(b); if (!A.size || !B.size) return 0; let n = 0; for (const g of A) if (B.has(g)) n++; return (2 * n) / (A.size + B.size); };
  const ODD = /\b(live|remix|cover|karaoke|instrumental|sped up|slowed|nightcore|acoustic|demo|8d)\b|現場|伴奏|翻唱|純音樂|加速|降速/i;
  let best = null;
  for (const c of cands) {
    const dd = Math.abs(c.dur - s.dur);
    const ts = sim(s.title, c.title), a = clean(s.title), b = clean(c.title);
    if (ts < 0.4 && !(a && b && (a.includes(b) || b.includes(a)))) continue;   // another song by the same singer
    let score = dd <= 2 ? 40 : dd <= 5 ? 28 : dd <= 10 ? 8 : -40;
    score += 40 * ts;
    const me = s.artists.map(clean), them = clean(c.artists.join(' '));
    if (me.some((a) => a && (them.includes(a) || a.includes(them) && them))) score += 20;
    if (ODD.test(c.title) && !ODD.test(s.title)) score -= 30;
    if (!best || score > best.score) best = { ...c, score };
  }
  return best && best.score >= 50 ? best : null;
}

// ---------- jobs ----------
const jobs = new Map();   // id → job
const queue = [];
let running = 0;
for (const d of ['jobs', 'probes', 'tmp']) fs.rmSync(path.join(WORK, d), { recursive: true, force: true });   // (nothing survives a restart)
for (const d of [WORK, path.join(WORK, 'jobs'), path.join(WORK, 'probes'), path.join(WORK, 'tmp'), path.join(WORK, 'home')]) { fs.mkdirSync(d, { recursive: true }); if (ROOT_USER) try { fs.chownSync(d, NOBODY, NOBODY); } catch {} }

const freeBytes = () => { try { const s = fs.statfsSync(WORK); return s.bavail * s.bsize; } catch { return 0; } };
const reserved = () => [...jobs.values()].filter((j) => j.state === 'running').reduce((n, j) => n + (j.est || 0) * 2, 0);
const safeName = (s) => String(s || 'download').normalize('NFC').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 140).trim() || 'download';

function plan(j) {
  const { mode, q, compat, afmt } = j.opts;
  const h = parseInt(q, 10) || 0, hdr = /h$/.test(q);
  const out = ['--no-playlist', '--newline', '--progress', '--progress-delta', '0.5',
    '--progress-template', 'download:@@dl %(info.format_id)s|%(progress.status)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s',
    '--progress-template', 'postprocess:@@pp %(progress.status)s|%(progress.postprocessor)s',
    '--print', 'before_dl:@@plan %(requested_formats.:.format_id)j|%(requested_formats.:.filesize)j|%(requested_formats.:.filesize_approx)j|%(format_id)j|%(filesize,filesize_approx)j',
    '--print', 'after_move:@@file %(filepath)s', '--no-simulate', '--no-quiet', '--match-filters', '!is_live & live_status != is_upcoming',
    '-o', 'file.%(ext)s', '-P', j.dir, '--concurrent-fragments', '4', '--fragment-retries', '10', '--max-filesize', String(j.cap), '--no-mtime'];
  if (mode === 'video') {
    const sort = [h ? `res:${h}` : 'res', 'fps', hdr || !h ? 'hdr:12' : 'hdr:sdr'];
    if (compat === 'apple') out.push('-f', 'bv*[vcodec~=\'^(avc|hvc|hev)\']+ba[acodec^=mp4a]/b[vcodec~=\'^(avc|hvc|hev)\'][acodec^=mp4a]/bv*[vcodec~=\'^(avc|hvc|hev)\']+ba/bv*+ba/b', '-S', sort.join(','), '--merge-output-format', 'mp4');
    else out.push('-f', 'bv*+ba[acodec^=mp4a]/bv*+ba/b', '-S', sort.join(','), '--merge-output-format', 'mp4/mkv');
    out.push('--embed-metadata', '--embed-thumbnail', '--embed-chapters');
  } else {
    const fmt = afmt === 'm4a' ? 'ba[acodec^=mp4a]/ba/b' : 'ba/b';
    out.push('-f', fmt, '-x', '--audio-format', afmt === 'mp3' ? 'mp3' : afmt === 'm4a' ? 'm4a' : 'best', ...(afmt === 'mp3' ? ['--audio-quality', '320K'] : []));
    if (!j.tags) out.push('--embed-metadata', '--embed-thumbnail', '--convert-thumbnails', 'jpg');
  }
  return out;
}

function start(j) {
  j.state = 'running'; j.phase = '準備中'; j.started = Date.now(); running++;
  const per = new Map(), said = []; let fmts = [];
  const args = [...ytBase(j.lan, j.kind), ...(j.referer ? ['--referer', j.referer] : []), ...plan(j), ...(j.infoFile ? ['--load-info-json', j.infoFile] : ['--', j.url])];
  let file = null;
  const onLine = (line) => {
    if (!line.startsWith('@@')) { said.push(line); if (said.length > 20) said.shift(); return; }
    if (line.startsWith('@@plan ')) {
      const [ids, s1, s2, one, oneSize] = line.slice(7).split('|').map((x) => { try { return JSON.parse(x); } catch { return null; } });
      fmts = Array.isArray(ids) && ids.length ? ids.map((id, i) => ({ id: String(id), size: (s1 && s1[i]) || (s2 && s2[i]) || 0 })) : [{ id: String(one), size: oneSize || 0 }];
      j.phase = '下載中';
    } else if (line.startsWith('@@dl ')) {
      const [id, status, done, total, est, speed, eta] = line.slice(5).split('|');
      const t = +total || +est || 0;
      per.set(id, { done: status === 'finished' ? (t || +done || 0) : +done || 0, total: t });
      const all = fmts.length ? fmts : [{ id, size: t }];
      let D = 0, T = 0;
      for (const f of all) { const p = per.get(f.id); T += (p && p.total) || f.size || 0; D += (p && p.done) || 0; }
      j.pct = T ? Math.min(0.99, D / T) : 0; j.bytes = D; j.total = T;
      j.speed = +speed || 0; j.eta = +eta || 0; j.phase = '下載中';
      if (T > j.cap * 1.05) { j.err = '檔案太大'; kill(j.proc.p); }
    } else if (line.startsWith('@@pp ')) {
      const [status, pp] = line.slice(5).split('|');
      if (status === 'started') j.phase = { Merger: '合成畫面和聲音', ExtractAudio: afmtLabel(j), EmbedThumbnail: '寫入封面', FFmpegMetadata: '寫入資訊', FixupM3u8: '整理檔案', VideoRemuxer: '整理檔案', FFmpegFixupM3u8: '整理檔案' }[pp] || '整理檔案';
    } else if (line.startsWith('@@file ')) file = line.slice(7).trim();
  };
  j.proc = run('yt-dlp', args, { cwd: j.dir, onLine });
  // the disk: stop before it's full
  const watch = setInterval(() => { if (freeBytes() < RESERVE / 2) { j.err = '伺服器空間不夠，換小一點的畫質再試'; kill(j.proc.p); } }, 2000);
  j.proc.done.then(async ({ code, err }) => {
    clearInterval(watch);
    const gone = () => j.state === 'canceled';
    try {
      if (gone()) return;
      if (code !== 0 || !file) throw Object.assign(new Error(j.err || why(`${err}\n${said.join('\n')}`)), { raw: `${err}\n${said.join('\n')}`.slice(-800) });
      file = path.resolve(j.dir, path.basename(file));
      if (j.tags) { j.phase = '寫入歌名和封面'; file = await tag(j, file); }
      if (gone()) return;
      const st = fs.lstatSync(file);   // (a plain file in its folder, not a link to somewhere else)
      if (!st.isFile() || path.dirname(file) !== j.dir) throw new Error('下載失敗');
      j.file = file; j.size = st.size; j.ext = path.extname(file).slice(1);
      j.name = `${safeName(j.title)}.${j.ext}`;
      j.phase = '好了'; j.pct = 1;
      j.crc = await crcOf(file);
      if (gone()) return;
      j.state = 'done'; j.done = Date.now();
      if (j.onDone) j.onDone();
    } catch (e) {
      if (gone()) return;
      j.state = 'error'; j.err = e.message || '下載失敗'; j.done = Date.now();
      if (e.raw) console.warn(`影音下載: ${j.err} — ${errLine(e.raw)}`);
      fs.rmSync(j.dir, { recursive: true, force: true });
    } finally { running--; j.proc = null; pump(); }
  });
}
const afmtLabel = (j) => (j.opts.afmt === 'mp3' ? '轉成 MP3' : '取出聲音');
// Spotify's name, artists, album, year and cover into the file (ffmpeg, the sound copied as it is)
async function tag(j, file) {
  const t = j.tags, ext = path.extname(file).slice(1).toLowerCase(), out = path.join(j.dir, `tagged.${ext}`);
  let cover = null;
  try {
    const cu = t.cover && new URL(t.cover);
    if (cu && cu.protocol === 'https:' && /(^|\.)(scdn\.co|spotifycdn\.com|googleusercontent\.com|ytimg\.com|ggpht\.com)$/.test(cu.hostname)) {
      const r = await fetchSafe(cu.href, { max: 8e6 + 1 });
      const b = r.buf;
      if (r.ok && b.length < 8e6 && b[0] === 0xff && b[1] === 0xd8) { cover = path.join(j.dir, 'cover.jpg'); fs.writeFileSync(cover, b, { flag: 'wx' }); }
    }
  } catch {}
  const meta = { title: t.title, artist: t.artist, album: t.album, date: t.year };
  const esc = (s) => String(s).replace(/[\\=;#\n]/g, (c) => `\\${c}`);
  let args;
  if (ext === 'opus' || ext === 'ogg') {
    let txt = ';FFMETADATA1\n' + Object.entries(meta).filter(([, v]) => v).map(([k, v]) => `${k}=${esc(v)}`).join('\n') + '\n';
    if (cover) {
      const img = fs.readFileSync(cover), mime = Buffer.from('image/jpeg'), u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
      txt += `METADATA_BLOCK_PICTURE=${Buffer.concat([u32(3), u32(mime.length), mime, u32(0), u32(0), u32(0), u32(24), u32(0), u32(img.length), img]).toString('base64')}\n`;
    }
    fs.writeFileSync(path.join(j.dir, 'meta.txt'), txt, { flag: 'wx' });
    args = ['-i', file, '-f', 'ffmetadata', '-i', path.join(j.dir, 'meta.txt'), '-map', '0:a', '-map_metadata', '1', '-c', 'copy', out];
  } else {
    const m = Object.entries(meta).filter(([, v]) => v).flatMap(([k, v]) => ['-metadata', `${k}=${v}`]);
    args = cover
      ? ['-i', file, '-i', cover, '-map', '0:a', '-map', '1:v', '-c', 'copy', '-disposition:v:0', 'attached_pic', ...(ext === 'mp3' ? ['-id3v2_version', '3', '-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)'] : ['-movflags', '+faststart']), '-map_metadata', '-1', ...m, out]
      : ['-i', file, '-map', '0:a', '-c', 'copy', '-map_metadata', '-1', ...m, ...(ext === 'mp3' ? ['-id3v2_version', '3'] : []), out];
  }
  j.proc = run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd: j.dir, timeout: 5 * MIN });
  const { code } = await j.proc.done;
  if (code !== 0) return file;   // untagged is still the song
  fs.rmSync(file, { force: true });
  return out;
}
async function crcOf(file) {
  let c = 0;
  for await (const b of readFile(file, { highWaterMark: 1 << 20 })) c = zlib.crc32(b, c);
  return c >>> 0;
}
// next: someone who has nothing running yet goes first; a file needs room on the disk (twice, while it's joined)
function pump() {
  while (running < MAX_RUN && queue.length) {
    const busy = new Set([...jobs.values()].filter((j) => j.state === 'running').map((j) => j.owner));
    let k = queue.findIndex((j) => !busy.has(j.owner));
    if (k < 0) k = 0;
    const j = queue[k];
    const room = freeBytes() - reserved() - RESERVE;
    j.cap = Math.max(0, Math.min(j.capMax, room / 2));
    if ((j.est && j.est > j.cap) || j.cap < 50e6) {
      if (running) return;   // wait for the one running to finish
      queue.splice(k, 1); j.state = 'error'; j.err = room < Math.max(j.est, 25e6) * 2 ? '伺服器空間不夠，換小一點的畫質再試' : '檔案太大'; j.done = Date.now();
      continue;
    }
    queue.splice(k, 1);
    start(j);
  }
}
function cancel(j) {
  if (j.state !== 'queued' && j.state !== 'running') return;
  if (j.state === 'queued') { const k = queue.indexOf(j); if (k >= 0) queue.splice(k, 1); }
  if (j.proc) kill(j.proc.p);
  j.state = 'canceled'; j.done = Date.now();
  setTimeout(() => fs.rmSync(j.dir, { recursive: true, force: true }), 5000).unref();
}
// an hour after a file is ready (or a look-up was made), it's gone
setInterval(() => {
  const now = Date.now();
  for (const [id, j] of jobs) if (j.done && now - j.done > KEEP) { jobs.delete(id); fs.rmSync(j.dir, { recursive: true, force: true }); }
  for (const [id, p] of probes) if (now - p.at > KEEP) { probes.delete(id); if (p.infoFile) fs.rmSync(p.infoFile, { force: true }); }
  for (const [k, c] of probeCache) if (now - c.at > 10 * MIN || !probes.has(c.id)) probeCache.delete(k);
  for (const [k, t] of asked) if (!t.some((x) => now - x < 10 * MIN)) asked.delete(k);
  for (const [k, t] of started) if (!t.some((x) => now - x < 10 * MIN)) started.delete(k);
  for (const k of [...piped.keys()]) if (!pipedLately(k) && !pipes.get(k)) piped.delete(k);
  // what yt-dlp unpacked and left behind (a run stopped halfway)
  try { for (const n of fs.readdirSync(path.join(WORK, 'tmp'))) { const f = path.join(WORK, 'tmp', n); if (now - fs.lstatSync(f).mtimeMs > 3 * HOUR) fs.rmSync(f, { recursive: true, force: true }); } } catch {}
}, MIN).unref();

// ---------- fair use ----------
const asked = new Map(), started = new Map();   // visitor → [times]
function allow(map, key, n) {
  const now = Date.now(), t = (map.get(key) || []).filter((x) => now - x < 10 * MIN);
  if (t.length >= n) return false;
  t.push(now); map.set(key, t);
  if (map.size > 5000) map.delete(map.keys().next().value);
  return true;
}
const probing = { n: 0, wait: [] };
function probeSlot() {
  if (probing.n < MAX_PROBES) { probing.n++; return Promise.resolve(true); }
  if (probing.wait.length >= 12) return Promise.resolve(false);
  return new Promise((ok) => probing.wait.push(ok));
}
function probeDone() { const next = probing.wait.shift(); if (next) next(true); else probing.n--; }
// what a visitor has on the disk or coming: finished files, and what's queued or running (its size if known)
const kept = (key) => [...jobs.values()].filter((j) => j.owner === key && /queued|running|done/.test(j.state)).reduce((n, j) => n + (j.state === 'done' ? j.size : j.est || 0), 0);

// ---------- several in one ZIP: stored, CRCs known, so its length is known before it's sent ----------
function zipPlan(files) {
  const used = new Set();
  let off = 0;
  const ents = files.map((f) => {
    let name = f.name;
    for (let k = 2; used.has(name.toLowerCase()); k++) name = f.name.replace(/(\.[^.]+)?$/, ` (${k})$1`);
    used.add(name.toLowerCase());
    const nb = Buffer.from(name, 'utf8'), z = f.size >= 0xffffffff || off >= 0xffffffff, bigOff = off >= 0xffffffff;
    const e = { ...f, nb, z, bigOff, off, local: 30 + nb.length + (z ? 20 : 0), cdExtra: z ? 20 + (bigOff ? 8 : 0) : 0 };
    off += e.local + f.size;
    return e;
  });
  const cdStart = off;
  const cdLen = ents.reduce((n, e) => n + 46 + e.nb.length + e.cdExtra, 0);
  const z64 = ents.some((e) => e.z) || cdStart + cdLen >= 0xffffffff || ents.length >= 0xffff;
  return { ents, cdStart, cdLen, z64, total: cdStart + cdLen + (z64 ? 76 : 0) + 22 };
}
function dosTime(ms) {
  const d = new Date(ms);
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}
async function sendZip(req, res, files, name, HEADERS) {
  const P = zipPlan(files);
  res.writeHead(200, { ...HEADERS, 'Content-Type': 'application/zip', 'Content-Length': P.total, 'Cache-Control': 'no-store', 'Content-Disposition': disposition(name) });
  if (req.method === 'HEAD') return res.end();
  let gone = false;
  res.on('close', () => { gone = true; });
  const write = (b) => new Promise((ok) => {
    if (gone || res.write(b)) return ok();
    const on = () => { res.off('drain', on); res.off('close', on); ok(); };
    res.on('drain', on); res.on('close', on);
  });
  const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
  for (const e of P.ents) {
    if (gone) return;
    const { time, date } = dosTime(e.mtime);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(e.z ? 45 : 20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(0, 8);
    h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12); h.writeUInt32LE(e.crc, 14);
    h.writeUInt32LE(e.z ? 0xffffffff : e.size, 18); h.writeUInt32LE(e.z ? 0xffffffff : e.size, 22);
    h.writeUInt16LE(e.nb.length, 26); h.writeUInt16LE(e.z ? 20 : 0, 28);
    await write(Buffer.concat([h, e.nb, ...(e.z ? [Buffer.from([1, 0, 16, 0]), u64(e.size), u64(e.size)] : [])]));
    try {
      for await (const b of readFile(e.path, { highWaterMark: 1 << 20 })) { if (gone) return; await write(b); }   // (leaving the loop closes the file)
    } catch { res.destroy(); return; }
  }
  const cd = [];
  for (const e of P.ents) {
    const { time, date } = dosTime(e.mtime), bigOff = e.bigOff;
    const extra = e.z ? Buffer.concat([Buffer.from([1, 0, bigOff ? 24 : 16, 0]), u64(e.size), u64(e.size), ...(bigOff ? [u64(e.off)] : [])]) : Buffer.alloc(0);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(0x031e, 4); c.writeUInt16LE(e.z ? 45 : 20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(0, 10);
    c.writeUInt16LE(time, 12); c.writeUInt16LE(date, 14); c.writeUInt32LE(e.crc, 16);
    c.writeUInt32LE(e.z ? 0xffffffff : e.size, 20); c.writeUInt32LE(e.z ? 0xffffffff : e.size, 24);
    c.writeUInt16LE(e.nb.length, 28); c.writeUInt16LE(extra.length, 30); c.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    c.writeUInt32LE(bigOff ? 0xffffffff : e.off, 42);
    cd.push(c, e.nb, extra);
  }
  const cdBuf = Buffer.concat(cd);
  const tail = [];
  if (P.z64) {
    const r = Buffer.alloc(56);
    r.writeUInt32LE(0x06064b50, 0); r.writeBigUInt64LE(44n, 4); r.writeUInt16LE(45, 12); r.writeUInt16LE(45, 14);
    r.writeBigUInt64LE(BigInt(P.ents.length), 24); r.writeBigUInt64LE(BigInt(P.ents.length), 32); r.writeBigUInt64LE(BigInt(cdBuf.length), 40); r.writeBigUInt64LE(BigInt(P.cdStart), 48);
    const l = Buffer.alloc(20);
    l.writeUInt32LE(0x07064b50, 0); l.writeBigUInt64LE(BigInt(P.cdStart + cdBuf.length), 8); l.writeUInt32LE(1, 16);
    tail.push(r, l);
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Math.min(P.ents.length, 0xffff), 8); end.writeUInt16LE(Math.min(P.ents.length, 0xffff), 10);
  end.writeUInt32LE(P.z64 ? 0xffffffff : cdBuf.length, 12); end.writeUInt32LE(P.z64 ? 0xffffffff : P.cdStart, 16);
  await write(Buffer.concat([cdBuf, ...tail, end]));
  res.end();
}
function disposition(name) {
  const ascii = name.replace(/[^\x20-\x7e]+/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}

// ---------- the API ----------
function body(req, max = 8192) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (c) => { b += c; if (b.length > max) { req.destroy(); resolve(null); } });
    req.on('end', () => { try { resolve(JSON.parse(b)); } catch { resolve(null); } });
  });
}
const pub = (j) => ({ id: j.id, state: j.state, pct: j.pct || 0, phase: j.phase, speed: j.speed || 0, eta: j.eta || 0, bytes: j.bytes || 0, total: j.total || 0, name: j.name || null, size: j.size || 0, err: j.err || null, title: j.title, ahead: j.state === 'queued' ? queue.indexOf(j) : 0 });

function sameSite(req) {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = req.headers.origin;
  if (origin) { try { if (new URL(origin).host !== req.headers.host) return false; } catch { return false; } }
  return true;
}
function handle(req, res, url, { send, HEADERS, stats, save }) {
  if (!url.startsWith('/download/api/')) return false;
  const what = url.slice('/download/api/'.length);
  const who = visitor(req);
  (async () => {
    if (req.method === 'POST' && (!/^application\/json\b/i.test(req.headers['content-type'] || '') || !sameSite(req))) return send(res, 403, { error: '請從這個網站的頁面使用' });
    if (what === 'info' && req.method === 'GET') return send(res, 200, { ready: ready(), lan: who.lan, cap: (who.lan ? CAP.lan : CAP.public).size });
    if (!ready()) return send(res, 503, { error: '下載程式還沒裝好' });

    if (what === 'probe' && req.method === 'POST') {
      const b = await body(req);
      const c = b && classify(b.url);
      if (!c) return send(res, 400, { error: '這不是網址' });
      if (c.kind === 'other' && !who.lan) return send(res, 403, { error: 'lan', message: '其他網站只有在內網才能用；這裡可以貼 YouTube 和 Spotify 的連結' });
      if (!allow(asked, who.key, (who.lan ? CAP.lan : CAP.public).probes)) return send(res, 429, { error: '查太多次了，休息幾分鐘再試' });
      let referer = null;
      if (who.lan && b.referer) { const r = classify(b.referer); if (r) referer = r.url; }
      if (c.kind === 'other' && !(await safeHost(c.u, true))) return send(res, 400, { error: '這個網址連不到' });
      const named = who.lan && typeof b.title === 'string' ? b.title.slice(0, 200) : null;
      const key = `${c.kind}|${c.url}|${referer || ''}|${named || ''}|${who.lan ? 1 : 0}`, hit = probeCache.get(key);
      if (hit && probes.has(hit.id)) return send(res, 200, { probe: hit.id, ...probes.get(hit.id).data });
      if (!(await probeSlot())) return send(res, 429, { error: '現在查的人很多，等一下再試' });
      try {
        const r = c.kind === 'spotify' ? await spProbe(c) : await ytProbe(c, { referer, title: named, lan: who.lan });
        const id = newId(), p = { at: Date.now(), owner: who.key, lan: who.lan, kind: c.kind, url: c.url, referer, ...r };
        if (r.info) {   // the looked-up video, so the download needn't look it up again
          p.infoFile = path.join(WORK, 'probes', `${id}.json`);
          fs.writeFileSync(p.infoFile, JSON.stringify(r.info));
          if (ROOT_USER) fs.chownSync(p.infoFile, NOBODY, NOBODY);
          delete p.info;
        }
        probes.set(id, p); probeCache.set(key, { at: Date.now(), id });
        return send(res, 200, { probe: id, ...r.data });
      } catch (e) {
        // another site yt-dlp can't read: the video links in the page, for the visitor to pick from
        if (c.kind === 'other' && e.unsupported) {
          const f = await sniff(c);
          if (f) return send(res, 200, { type: 'pick', title: f.title, referer: c.url, list: f.list });
        }
        if (e.raw) console.warn(`影音下載 probe: ${e.message} — ${errLine(e.raw)}`);
        return send(res, 422, { error: e.message || '找不到影片', unsupported: !!e.unsupported });
      } finally { probeDone(); }
    }

    if (what === 'start' && req.method === 'POST') {
      const b = await body(req);
      const p = b && probes.get(String(b.probe || ''));
      if (!p) return send(res, 410, { error: '查詢過期了，請重新貼一次網址' });
      if ((p.kind === 'other' || p.lan) && !who.lan) return send(res, 403, { error: 'lan' });
      const cap = who.lan ? CAP.lan : CAP.public;
      const mine = [...jobs.values()].filter((j) => j.owner === who.key && (j.state === 'queued' || j.state === 'running')).length;
      if (mine >= cap.queue) return send(res, 429, { error: `一次最多排 ${cap.queue} 個` });
      if (!allow(started, who.key, cap.starts)) return send(res, 429, { error: '下載太多次了，休息幾分鐘再試' });
      const mode = p.type === 'spotify' ? 'audio' : (b.mode === 'audio' ? 'audio' : 'video');
      const q = /^(\d{3,4}h?|best)$/.test(String(b.q)) ? String(b.q) : 'best';
      const opts = { mode, q, compat: b.compat === 'apple' ? 'apple' : 'best', afmt: ['best', 'm4a', 'mp3'].includes(b.afmt) ? b.afmt : (p.type === 'spotify' ? 'm4a' : 'best') };
      let entry;
      if (p.type === 'video') entry = { url: p.url, title: p.data.title, infoFile: p.infoFile };
      else {
        const e = p.entries[Math.floor(+b.index)];
        if (!e) return send(res, 400, { error: p.type === 'spotify' ? '這首在 YouTube Music 找不到一樣的' : '沒有這一項' });
        entry = { url: e.url, title: p.type === 'spotify' ? `${e.tags.artist.split(', ')[0]} - ${e.tags.title}` : e.title, tags: e.tags };
      }
      // the size: what the look-up said (a single video), or found out while downloading
      let est = 0;
      if (p.type === 'video') {
        const d = p.data;
        if (mode === 'video') {
          const apple = opts.compat === 'apple' && d.apple.length, list = apple ? d.apple : d.video, h = q.replace(/h$/, '');
          const c = list.find((x) => x.key === h) || list[0], v = c && ((!apple && /h$/.test(q) && c.hdr) || c.sdr || c.hdr);
          est = v ? v.size : 0;
        }
        else est = d.audio ? (d.audio[opts.afmt] || d.audio.best).size : 0;
        if (est > cap.size) return send(res, 413, { error: `檔案太大（約 ${(est / GB).toFixed(1)} GB，上限 ${cap.size / GB} GB），換小一點的畫質` });
      }
      if (kept(who.key) + est > cap.keep) return send(res, 429, { error: '伺服器上你的檔案太多了，先存好，過一陣子（最多一小時）再下載' });
      const id = newId(), dir = path.join(WORK, 'jobs', id);
      // its own folder now, with its own copy of the look-up (a look-up expires; a queued download outlives it)
      fs.mkdirSync(dir);
      if (ROOT_USER) fs.chownSync(dir, NOBODY, NOBODY);
      let infoFile = null;
      if (entry.infoFile) { try { infoFile = path.join(dir, 'info.json'); fs.copyFileSync(entry.infoFile, infoFile, fs.constants.COPYFILE_EXCL); if (ROOT_USER) fs.chownSync(infoFile, NOBODY, NOBODY); } catch { infoFile = null; } }
      const j = { id, owner: who.key, lan: who.lan, kind: p.kind, url: entry.url, referer: p.referer, infoFile, title: entry.title, tags: entry.tags || null,
        opts, est, capMax: cap.size, cap: cap.size, state: 'queued', created: Date.now(), dir,
        onDone: () => { if (stats.download) { stats.download.files += 1; save(); } } };
      jobs.set(id, j); queue.push(j); pump();
      return send(res, 200, { id });
    }

    // maimai 剪輯: YouTube's search for a song's audio, and a looked-up video straight through
    if (what === 'find' && req.method === 'POST') {
      const b = await body(req);
      const q = b && typeof b.q === 'string' ? b.q.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
      if (!q) return send(res, 400, { error: '沒有要找的' });
      if (!allow(asked, who.key, (who.lan ? CAP.lan : CAP.public).probes)) return send(res, 429, { error: '查太多次了，休息幾分鐘再試' });
      try { return send(res, 200, { list: await ytSearch(q) }); } catch { return send(res, 502, { error: 'YouTube 沒有回應，晚點再試' }); }
    }
    const pm = /^pipe\/([\w-]{16})$/.exec(what);
    if (pm && req.method === 'GET') {
      const p = probes.get(pm[1]);
      if (!p || p.type !== 'video' || !p.infoFile) return send404(res, HEADERS);
      if ((p.kind === 'other' || p.lan) && !who.lan) return send(res, 403, { error: 'lan' });
      if (!allow(started, who.key, (who.lan ? CAP.lan : CAP.public).starts)) return send(res, 429, { error: '下載太多次了，休息幾分鐘再試' });
      return sendPipe(req, res, p, who, new URL(req.url, 'http://x').searchParams, HEADERS);
    }

    if (what === 'jobs' && req.method === 'GET') {
      const ids = (new URL(req.url, 'http://x').searchParams.get('ids') || '').split(',').slice(0, 300);
      return send(res, 200, ids.map((id) => jobs.get(id)).map((j, i) => (j ? pub(j) : { id: ids[i], state: 'gone' })));
    }
    const cm = /^cancel\/([\w-]{16})$/.exec(what);
    if (cm && req.method === 'POST') { const j = jobs.get(cm[1]); if (j) cancel(j); return send(res, 200, j ? pub(j) : { state: 'gone' }); }

    const fm = /^file\/([\w-]{16})$/.exec(what);
    if (fm && (req.method === 'GET' || req.method === 'HEAD')) {
      const j = jobs.get(fm[1]);
      if (!j || j.state !== 'done' || !fs.existsSync(j.file)) return send(res, 404, { error: '檔案不在了（放超過一小時會刪掉），請重新下載' });
      return sendFile(req, res, j, HEADERS);
    }
    if (what === 'zip' && (req.method === 'GET' || req.method === 'HEAD')) {
      const sp = new URL(req.url, 'http://x').searchParams;
      const list = [...new Set((sp.get('ids') || '').split(',').slice(0, 300))].map((id) => jobs.get(id)).filter((j) => j && j.state === 'done' && fs.existsSync(j.file));
      if (!list.length) return send(res, 404, { error: '檔案不在了，請重新下載' });
      return sendZip(req, res, list.map((j) => ({ name: j.name, path: j.file, size: j.size, crc: j.crc, mtime: j.done })), `${safeName(sp.get('name') || '影音下載')}.zip`, HEADERS);
    }
    send(res, 404, { error: 'not found' });
  })().catch((e) => { console.error('影音下載:', e); if (!res.headersSent) send(res, 500, { error: '伺服器出錯了' }); });
  return true;
}
// ---------- straight through (maimai 剪輯): a looked-up video sent to the page as it downloads, nothing kept ----------
// want=audio: the best AAC sound alone (an m4a, as YouTube has it); want=video: H.264 up to 1080p (or ?h=720) and
// that sound, joined by ffmpeg into a fragmented MP4 on the way (the page keeps it in its private files). Each
// format is fetched by its own yt-dlp writing to a pipe, so nothing touches this disk.
const pipes = new Map();   // visitor → how many running
const piped = new Map();   // visitor → [[time, bytes]] over the last hour
let pipesAll = 0;
const MAX_PIPES = 3;
const pipedLately = (key) => { const now = Date.now(), t = (piped.get(key) || []).filter(([at]) => now - at < HOUR); piped.set(key, t); return t.reduce((n, [, b]) => n + b, 0); };
function pickFormats(info, want, maxH) {
  const fm = (info.formats || []).filter((f) => /^[\w-]+$/.test(f.format_id || '') && !/drc/i.test(f.format_id));
  const http = (f) => /^https?$/.test(f.protocol || '');
  const best = (list, by) => list.reduce((a, f) => (!a || by(f) > by(a) ? f : a), null);
  const auds = fm.filter(isAud);
  const a = best(auds.filter((f) => /^mp4a/.test(f.acodec || '')), (f) => (http(f) ? 1e6 : 0) + (f.abr || f.tbr || 0)) || best(auds, (f) => (http(f) ? 1e6 : 0) + (f.abr || f.tbr || 0));
  if (want === 'audio') return a ? { a } : null;
  const vids = fm.filter((f) => isVid(f) && (!f.acodec || f.acodec === 'none') && f.height && f.height <= maxH);
  const v = best(vids.filter((f) => /^avc1/.test(f.vcodec || '')), (f) => (http(f) ? 1e9 : 0) + f.height * 1e5 + Math.round(f.fps || 0) * 1e3 + (f.tbr || 0) / 1e3);
  return v && a ? { v, a } : null;
}
function sendPipe(req, res, p, who, q, HEADERS) {
  const want = q.get('want') === 'audio' ? 'audio' : 'video', maxH = Math.min(1080, Math.max(360, parseInt(q.get('h'), 10) || 1080));
  const json = (code, error) => { res.writeHead(code, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error })); };
  let info;
  try { info = JSON.parse(fs.readFileSync(p.infoFile, 'utf8')); } catch { return send404(res, HEADERS); }
  const f = pickFormats(info, want, maxH);
  if (!f) return json(422, want === 'audio' ? '這部影片沒有可用的聲音' : '這部影片沒有 1080p 以下的 H.264 畫面');
  const size = (x) => x.filesize || x.filesize_approx || 0, mine = pipes.get(who.key) || 0, budget = (who.lan ? CAP.lan : CAP.public).pipe;
  if (mine >= 2 || pipesAll >= MAX_PIPES) return json(429, '現在下載的人很多，等一下再試');
  if (pipedLately(who.key) + (f.v ? size(f.v) : 0) + size(f.a) > budget) return json(429, `一小時內下載太多了（上限 ${budget / GB} GB），晚點再試`);
  pipes.set(who.key, mine + 1); pipesAll++;
  const procs = [];
  let ended = false, errs = '';
  // (everything stopped and its place given back: when the page goes, when it's done, when something fails)
  const end = () => {
    if (ended) return;
    ended = true;
    clearTimeout(deadline);
    for (const x of procs) { kill(x); for (const st of x.stdio) if (st) st.destroy(); }
    const n = (pipes.get(who.key) || 1) - 1;
    if (n > 0) pipes.set(who.key, n); else pipes.delete(who.key);
    pipesAll--;
  };
  // (a failure before anything was sent is said; after, the transfer is cut off, so the page doesn't take it as whole)
  const fail = () => {
    if (ended) return;
    if (!res.headersSent) { console.warn(`maimai 剪輯 ${want}: ${errLine(errs)}`); json(502, why(errs)); } else res.destroy();
    end();
  };
  // (no longer than twice the video's length and ten minutes: a page reading slowly doesn't keep a place for hours)
  const deadline = setTimeout(fail, ((+info.duration || 0) * 2 + 600) * 1000);
  res.on('close', end);
  // (what's sent counts toward the hour's budget minute by minute as it goes; past it, the rest isn't sent)
  const count = (c) => {
    const list = piped.get(who.key) || [], now = Date.now(), last = list[list.length - 1];
    if (last && now - last[0] < MIN) last[1] += c.length; else list.push([now, c.length]);
    piped.set(who.key, list);
    if (pipedLately(who.key) > budget * 1.02) fail();
  };
  const env = { HOME: path.join(WORK, 'home'), XDG_CACHE_HOME: path.join(WORK, 'home', '.cache'), PATH: `${BIN}:/usr/bin:/bin`, LANG: 'C.UTF-8', TMPDIR: path.join(WORK, 'tmp') };
  const as = ROOT_USER ? { uid: NOBODY, gid: NOBODY } : {};
  const run = (bin, args, stdio) => {
    const x = spawn(path.join(BIN, bin), args, { cwd: WORK, env, detached: true, stdio, ...as });
    procs.push(x);
    x.on('error', (e) => { errs += `\n${e.message}`; fail(); });
    x.stderr.on('data', (c) => { errs = (errs + c).slice(-4000); });
    return x;
  };
  const yt = (fmt) => run('yt-dlp', [...ytBase(p.lan, p.kind), '--quiet', '--no-progress', '--no-part', '--load-info-json', p.infoFile, '-f', fmt.format_id, '-o', '-'], ['ignore', 'pipe', 'pipe']);
  // the output: its first piece opens the answer, the rest follows; the answer ends only when the program making it
  // ended well
  const out = (x, head) => {
    x.stdout.on('data', count);
    x.stdout.once('data', (c) => { if (ended || res.headersSent) return; res.writeHead(200, head); res.write(c); x.stdout.pipe(res, { end: false }); });
    x.on('close', (code) => { if (ended) return; if (code === 0 && res.headersSent) { res.end(); end(); } else fail(); });
  };
  const title = encodeURIComponent(String(info.title || '').slice(0, 200)), duration = String(+info.duration || 0);
  try {
    if (want === 'audio') {
      out(yt(f.a), { ...HEADERS, 'Content-Type': 'audio/mp4', 'Cache-Control': 'no-store', 'X-Title': title, 'X-Duration': duration, 'X-Size': String(size(f.a)) });
      return;
    }
    const yv = yt(f.v), ya = yt(f.a);
    const ff = run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:3', '-i', 'pipe:4', '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy',
      '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', 'pipe:1'], ['ignore', 'pipe', 'pipe', 'pipe', 'pipe']);
    yv.stdout.pipe(ff.stdio[3]); ya.stdout.pipe(ff.stdio[4]);
    ff.stdio[3].on('error', () => {}); ff.stdio[4].on('error', () => {});
    // (a yt-dlp that fails leaves the video short: the whole transfer fails, it doesn't just end early)
    for (const y of [yv, ya]) y.on('close', (code) => { if (code !== 0) fail(); });
    out(ff, { ...HEADERS, 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store', 'X-Size': String(size(f.v) + size(f.a)), 'X-Duration': duration, 'X-Title': title, 'X-Video': `${f.v.height}p${Math.round(f.v.fps || 0)}` });
  } catch (e) { errs += `\n${e.message}`; fail(); }
}
const send404 = (res, HEADERS) => { res.writeHead(404, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: '查詢過期了，請重新貼一次網址' })); };

// a finished file, in pieces when asked (a download picked up again)
function sendFile(req, res, j, HEADERS) {
  const size = j.size, m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  let start = 0, end = size - 1, code = 200;
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(+m[2], size - 1); } else start = Math.max(0, size - +m[2]);
    if (start > end) { res.writeHead(416, { ...HEADERS, 'Content-Range': `bytes */${size}` }); return res.end(); }
    code = 206;
  }
  const TYPES = { mp4: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm', m4a: 'audio/mp4', mp3: 'audio/mpeg', opus: 'audio/ogg', ogg: 'audio/ogg', flac: 'audio/flac', wav: 'audio/wav' };
  res.writeHead(code, { ...HEADERS, 'Content-Type': TYPES[j.ext] || 'application/octet-stream', 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store',
    'Content-Disposition': disposition(j.name), ...(code === 206 ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}) });
  if (req.method === 'HEAD') return res.end();
  require('stream').pipeline(readFile(j.file, { start, end }), res, () => {});
}

// yt-dlp keeps up with YouTube by updating often: once a day, when nothing is running (or being sent straight through)
function update() {
  if (!ready() || running || pipesAll || !ROOT_USER) return;
  const p = spawn(path.join(BIN, 'yt-dlp'), ['--update-to', 'stable'], { stdio: ['ignore', 'pipe', 'pipe'] });
  p.on('error', () => {});
  let out = '';
  p.stdout.on('data', (c) => { out += c; }); p.stderr.on('data', (c) => { out += c; });
  p.on('close', () => { const l = out.trim().split('\n').pop(); if (/Updated|up to date|latest/i.test(l)) console.log(`影音下載: yt-dlp ${l.slice(0, 120)}`); });
}
function init() {
  learnNet();
  setInterval(learnNet, 6 * HOUR).unref();
  setTimeout(update, 10 * MIN).unref();
  setInterval(update, 24 * HOUR).unref();
}

module.exports = { handle, init, classify, visitor, pickMatch, zipPlan, _jobs: jobs, _probes: probes, _net: net };
