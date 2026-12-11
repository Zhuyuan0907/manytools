/* ZhuyuanLoveMaimai — a maimai session filmed with a phone (the whole recording: menus, several songs, often two
   credits) into one clip per song, each from its track start screen through the play to the result screen, faded in
   and out — or the songs of a set (KING of Performai's three) as one film with their running total. All in this
   browser tab. Three steps:
     1 drop recordings, or paste a YouTube link (a stream kept unlisted): each is read by assets/analyze.js (a worker:
       a picture about once a second, the sound's shape) and assets/detect.js finds the songs in what it saw; then
       assets/recognize.js reads each song's screens (which song, difficulty, achievement), and its clean game-size
       audio is found on YouTube (assets/songs.js) and lined up with the recording (assets/align.js);
     2 check every song: the monitor (the file's own <video>; with the clean audio on, it plays along), the songs with
       what was read (a song, a difficulty, a number fixed by hand in its card), the frames around each song's start
       and end with a handle to drag (snapping to where the screen changes), the whole recording below. A handle
       dragged on one song becomes a rule ("1.2 s before the track start screen") the others can take, and the next
       recording too;
     3 export: assets/export.js (a worker) cuts each song out with Mediabunny — the song card over it (overlay.js),
       the clean audio under it, re-encoded with the fades, or copied as it is — or makes the chosen songs one film
       (a title card, each song with its card and the running total, a closing card with the total), straight into a
       folder (Chrome, Edge) or as downloads.
   A YouTube link is fetched by this site's server and passed straight to this tab (nothing kept there); the song
   list and jackets come from it too. The recordings themselves never leave the browser; only the counts (songs,
   seconds) are reported. */
(() => {
  'use strict';
  const MB = window.Mediabunny, MD = window.MaiDetect;
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
    }
    n.append(...kids.filter((k) => k != null && k !== false));
    return n;
  };
  const onServer = /^https?:$/.test(location.protocol);
  if (onServer) $('#brand').href = '/';
  // the workers, at the versions the server stamped on their (never run) script tags
  const WORKER = (id, file) => { const s = document.getElementById(id); return (s && s.getAttribute('src')) || file; };

  // ---------- formatting ----------
  const fmtBytes = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
  const fmtDur = (s) => {
    s = Math.max(0, Math.round(s));
    const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, ss = s % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${m}:${String(ss).padStart(2, '0')}`;
  };
  // 1:23.4 (tenths), for the monitor and the handles
  const fmtTc = (s) => {
    s = Math.max(0, s);
    const d = Math.floor(s * 10 + 1e-6) / 10, h = Math.floor(d / 3600), m = Math.floor(d / 60) % 60, ss = (d % 60).toFixed(1).padStart(4, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
  };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  // (only when it changes: WebKit drops a click on a button whose text was replaced under it)
  const setText = (n, t) => { if (n.textContent !== t) n.textContent = t; };
  const CODEC = { avc: 'H.264', hevc: 'HEVC', vp8: 'VP8', vp9: 'VP9', av1: 'AV1' };
  let toastTimer;
  function toast(msg, ms = 4000, action) {
    const t = $('#toast');
    t.replaceChildren(msg);
    if (action) t.append(' ', el('button', { type: 'button', class: 'toast-act', text: action.label, onclick: () => { t.hidden = true; action.run(); } }));
    t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }

  // ---------- what this browser can do ----------
  const support = $('#support');
  const hasCodecs = !!MB && typeof window.VideoDecoder === 'function' && typeof window.VideoEncoder === 'function';
  if (!MB || !MD) { support.textContent = '這個頁面沒有載入完整，請重新整理。'; support.hidden = false; }
  else if (!hasCodecs) {
    support.textContent = !window.isSecureContext ? '影片處理只能在 https 網址使用，請用正式網址開啟這個頁面。' : '這個瀏覽器不支援影片處理（WebCodecs）：請改用最新版的 Chrome、Edge 或 Safari。';
    support.hidden = false;
  }
  const canPickFolder = typeof window.showDirectoryPicker === 'function', canPickFile = typeof window.showSaveFilePicker === 'function';
  // how much more the private files can take (asked again on the way to step 3)
  let room = null;
  const checkRoom = () => { if (navigator.storage && navigator.storage.estimate) navigator.storage.estimate().then((e) => { room = e.quota - e.usage; if (S.step === 3) render(); }).catch(() => {}); };
  const ON_PHONE = matchMedia('(max-width: 640px)');
  // a phone (a finger on a small screen — shared/tools.js's test, decided once): its own guided flow, assets/phone.js,
  // over the same engine — one heavy job at a time (a phone closes a tab past ~1.5 GB), each song copied as it was
  // filmed, nothing drawn on it, kept a few days for sharing (the desktop's editor and exports aren't used there)
  const PHONE = !!window.MaiPhone && matchMedia('(pointer: coarse) and (max-width: 600px), (pointer: coarse) and (orientation: landscape) and (max-height: 500px)').matches;
  let phone = null;

  // Safari: after a drag and drop, the next press comes as a mousedown with no pointerdown (the pointer still thought
  // down from the drag), and the handle wouldn't move — a pointerdown made up from the mousedown (cuttools does the same)
  let lastPointerDown = -1e9, lastTouch = -1e9;
  addEventListener('pointerdown', (e) => { lastPointerDown = e.timeStamp; if (e.pointerType !== 'mouse') lastTouch = e.timeStamp; }, true);
  addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') lastTouch = e.timeStamp; }, true);
  addEventListener('mousedown', (e) => {
    if (Math.abs(e.timeStamp - lastPointerDown) < 100 || e.timeStamp - lastTouch < 1500) return;
    const pe = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, composed: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, clientX: e.clientX, clientY: e.clientY, screenX: e.screenX, screenY: e.screenY, button: e.button, buttons: e.buttons, detail: e.detail, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey });
    if (!e.target.dispatchEvent(pe)) e.preventDefault();
  }, true);
  const setCapture = Element.prototype.setPointerCapture;
  Element.prototype.setPointerCapture = function (id) { try { setCapture.call(this, id); } catch {} };

  // ---------- state ----------
  // rec: one recording — { id, file, name, status ('wait' | 'run' | 'ready' | 'error'), p, info, f (features), det
  //      (what detect found), err, th (its thumbnails), url (for the monitor), worker }
  // song: { id, rec, start, end, ev (detect's events), sure, flags, on (to export), name, lock: { s, e } (moved by
  //      hand: rules leave it be) }
  // song.info: what its screens said — { sid (the song in the list), diff, type, level, ach, achText, crop, jk, sure,
  //      screen, hand (fixed by hand) }; song.audio: its clean audio — { state ('find' | 'fetch' | 'align' | 'ok' |
  //      'none' | 'error'), msg, cands, src, blob, al (align.js's), nudge (s, by hand), mine (a file of the user's) }
  // out: how step 3 exports (kept in this browser) — mode 'each' | 'one' (a film) | 'kop' (a film with the total of
  //      each song's best), the song card, the clean audio and how loud the recording stays under it (liveHand: the
  //      slider was moved), the game's sounds over each song's start and end, a film's title, KOP's best plays only or
  //      every one
  const S = { step: 1, recs: [], songs: [], cur: null, sel: null, running: false, hasRun: false, stop: false, auto: true, rule: loadRule(), hdr: loadHdr(), out: loadOut(), queue: [], t0: 0, dir: null };
  let nextId = 1;
  const songsOf = (rec) => S.songs.filter((s) => s.rec === rec).sort((a, b) => a.start - b.start);
  const chosen = () => S.recs.flatMap((r) => songsOf(r).filter((s) => s.on));
  const selSong = () => S.songs.find((s) => s.id === S.sel) || null;
  const numberOf = (song) => songsOf(song.rec).indexOf(song) + 1;
  const titleOf = (song) => song.name.trim() || `第 ${numberOf(song)} 首`;
  // step 3's settings: selects and checkboxes, by name ('on' | 'off' for a checkbox)
  const ctl = (name) => $(`[name=${name}]`);
  const optOf = (name) => { const n = ctl(name); return n.type === 'checkbox' ? (n.checked ? 'on' : 'off') : n.value; };
  const setOpt = (name, v, off) => { const n = ctl(name); if (n.type === 'checkbox') n.checked = v === 'on'; else n.value = v; n.disabled = !!off; };
  const fadeLen = () => +ctl('fade').value;
  const isHdr = (song) => !!(song.rec.info && song.rec.info.video && song.rec.info.video.hdr);

  // the rule learned from the handles, kept in this browser for the next recording
  function loadRule() { try { const r = JSON.parse(localStorage.getItem('zt-maimai-rule') || 'null'); return r && typeof r === 'object' ? { s: r.s || null, e: r.e || null } : { s: null, e: null }; } catch { return { s: null, e: null }; } }
  function saveRule() { try { localStorage.setItem('zt-maimai-rule', JSON.stringify(S.rule)); } catch {} }
  // an HDR recording faded: 'keep' (only the sound fades, the picture copied) or 'sdr' (the picture too, made SDR)
  function loadHdr() { try { return localStorage.getItem('zt-maimai-hdr') === 'keep' ? 'keep' : 'sdr'; } catch { return 'sdr'; } }
  // (the recording's level under the clean audio: half, unless the slider was moved — what v2 kept, 35%, was only its
  // old default; v2's film with its total is now KOP's)
  function loadOut() {
    const d = { mode: 'each', badge: true, clean: true, live: 0.5, liveHand: false, sfx: true, count: true, title: '', best: true, v: 3 };
    try {
      const o = JSON.parse(localStorage.getItem('zt-maimai-out') || 'null');
      if (o && typeof o === 'object') {
        const mode = o.v !== 3 && o.mode === 'one' && o.total !== false ? 'kop' : ['each', 'one', 'kop'].includes(o.mode) ? o.mode : d.mode;
        return { ...d, ...o, v: 3, mode, live: o.liveHand ? clamp(+o.live || 0, 0, 1) : d.live };
      }
    } catch {}
    return d;
  }
  function saveOut() { try { localStorage.setItem('zt-maimai-out', JSON.stringify(S.out)); } catch {} }

  // ---------- steps ----------
  function allowed(n) {
    if (S.running) return n === 3;
    if (n === 1) return true;
    const ready = S.recs.some((r) => r.status === 'ready'), busy = S.recs.some((r) => r.status === 'run' || r.status === 'wait' || r.status === 'fetch');
    if (n === 2) return ready && !busy;
    return ready && !busy && chosen().length > 0;
  }
  function goto(n) {
    if (phone) { S.step = n; render(); return; }
    if (!allowed(n)) return;
    const was = S.step;
    if (n === 3 && was !== 3) checkRoom();
    // (leaving a finished export: the next visit to step 3 is a new one — fix a song, export it again; this one's files
    // are saved or downloaded already)
    if (was === 3 && n !== 3 && S.hasRun && !S.running) { letGo(S.queue); S.queue = []; S.hasRun = false; }
    S.step = n;
    for (let i = 1; i <= 3; i++) $(`#step${i}`).hidden = i !== n;
    if (n !== 2) pause();
    if (n === 2 && was !== 2) enterEdit();
    render();
  }
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-goto]'); if (b && !b.disabled) goto(+b.dataset.goto); });
  function renderStepper() {
    for (const b of $$('.stepper button')) {
      const n = +b.dataset.goto;
      b.classList.toggle('current', n === S.step);
      b.classList.toggle('done', n < S.step || (n === 3 && S.hasRun && !S.running && S.step !== 3));
      b.disabled = !allowed(n);
      b.setAttribute('aria-current', n === S.step ? 'step' : 'false');
    }
    // (the title bar: what's being worked on)
    const r = S.cur || S.recs[0];
    setText($('#mStep'), !r ? 'maimai 剪輯' : S.recs.length > 1 ? `${r.name} 等 ${S.recs.length} 支` : r.name);
  }
  function render() {
    if (phone) { phone.render(); return; }
    renderStepper();
    if (S.step === 1) renderStep1();
    if (S.step === 2) renderEdit();
    if (S.step === 3) renderStep3();
  }

  // ---------- step 1: recordings in, each analysed ----------
  const drop = $('#drop'), fileInput = $('#fileInput');
  fileInput.addEventListener('change', () => { addFiles(fileInput.files); fileInput.value = ''; });
  for (const t of ['dragenter', 'dragover']) drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('is-over'); });
  for (const t of ['dragleave', 'drop']) drop.addEventListener(t, () => drop.classList.remove('is-over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); addFiles(e.dataTransfer.files); });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => { e.preventDefault(); if (!S.running && e.dataTransfer && e.dataTransfer.files.length) { addFiles(e.dataTransfer.files); if (S.step !== 1) goto(1); } });
  // (a link typed in: the button fetches it; else it goes on to step 2)
  $('#next1').addEventListener('click', () => { if (ytForm && !ytForm.hidden && ytUrl.value.trim()) addLink(ytUrl.value); else goto(2); });

  function addFiles(list) {
    if (S.running || !MB || !MD) return;
    let added = 0;
    for (const file of list) {
      if (!/^video\//.test(file.type) && !/\.(mp4|mov|m4v|mkv|webm|3gp)$/i.test(file.name)) { toast(`「${file.name}」不是影片`); continue; }
      if (S.recs.some((r) => r.file.name === file.name && r.file.size === file.size)) continue;
      S.recs.push({ id: nextId++, file, name: file.name, status: 'wait', p: 0, info: null, f: null, det: null, err: '', th: null, url: null, worker: null, t0: 0 });
      added++;
    }
    if (added) { S.auto = S.auto && !S.recs.some((r) => r.status === 'ready'); pump(); render(); }
  }
  // a YouTube link: looked up, then fetched by this site's server and passed straight into this browser's private
  // files (fetch.js), then read like a dropped recording. The server keeps nothing. Typed or pasted, it goes with the
  // step's own button (or Enter).
  const ytForm = $('#ytForm'), ytUrl = $('#ytUrl');
  if (ytForm) {
    ytForm.hidden = !onServer;
    ytForm.addEventListener('submit', (e) => { e.preventDefault(); addLink(ytUrl.value); });
    ytUrl.addEventListener('keydown', (e) => e.stopPropagation());
    ytUrl.addEventListener('input', () => renderStep1());
  }
  async function addLink(raw) {
    const url = String(raw || '').trim();
    if (!url || S.running) return;
    if (!/(^|\.|\/\/)(youtube\.com|youtu\.be)\//i.test(url) && !/^(www\.)?youtu/i.test(url)) { toast('請貼 YouTube 的網址（影片或直播存檔）'); return; }
    if (S.recs.some((r) => r.link === url && r.status !== 'error')) { toast('這個網址已經加入了'); return; }
    ytUrl.value = '';
    ytUrl.blur();
    const rec = { id: nextId++, file: null, name: 'YouTube 影片', status: 'fetch', p: 0, info: null, f: null, det: null, err: '', th: null, url: null, worker: null, t0: 0, link: url, got: 0, size: 0 };
    S.recs.push(rec);
    S.auto = S.auto && !S.recs.some((r) => r.status === 'ready');
    render();
    try {
      const r = await fetch('/download/api/probe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
      const p = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(p.message || p.error || '找不到這部影片');
      if (p.type !== 'video') throw new Error('請貼單一部影片或直播存檔的網址（不是清單）');
      if (!S.recs.includes(rec)) return;
      rec.name = p.title || rec.name; rec.dur = p.duration || 0;
      render();
      const name = `${Date.now().toString(36)}-${(p.title || 'youtube').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').slice(0, 80)}.mp4`;
      const w = new Worker(WORKER('wFetch', 'assets/fetch.js'));
      rec.fetcher = w;
      const file = await new Promise((ok, no) => {
        w.onmessage = async (e) => {
          const d = e.data || {};
          if (d.type === 'progress') { rec.got = d.bytes; rec.size = d.total; rec.p = d.total ? Math.min(0.999, d.bytes / d.total) : 0; tick1(rec); }
          else if (d.type === 'done') {
            try { const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('maimai-in'); const f = await (await dir.getFileHandle(d.name)).getFile(); ok(f); } catch (err) { no(err); }
          } else if (d.type === 'error') no(new Error(d.message));
        };
        w.onerror = (e) => { e.preventDefault(); no(new Error('下載時出了問題')); };
        w.postMessage({ url: `/download/api/pipe/${p.probe}?want=video`, name });
      });
      w.terminate(); rec.fetcher = null;
      if (!S.recs.includes(rec)) return;
      rec.file = file; rec.status = 'wait'; rec.p = 0; rec.disk = name;
      pump(); render();
    } catch (e) {
      if (rec.fetcher) { rec.fetcher.terminate(); rec.fetcher = null; }
      if (S.recs.includes(rec)) fail(rec, (e && e.message) || '下載失敗');
    }
  }
  // a fetched recording's copy in the private files, gone with it
  function dropDisk(rec) {
    if (!rec.disk) return;
    navigator.storage.getDirectory().then((r) => r.getDirectoryHandle('maimai-in')).then((d) => d.removeEntry(rec.disk)).catch(() => {});
  }

  function removeRec(rec) {
    if (S.running) return;
    if (rec.fetcher) { rec.fetcher.postMessage({ cancel: true }); setTimeout(() => rec.fetcher && rec.fetcher.terminate(), 1000); }
    dropDisk(rec);
    if (rec.worker) { rec.worker.terminate(); rec.worker = null; }
    if (rec.url) URL.revokeObjectURL(rec.url);
    if (rec.recogWorker) { rec.recogWorker.terminate(); rec.recogWorker = null; }
    if (recogBusy === rec) { recogBusy = null; setTimeout(pumpRecog, 0); }
    if (cardFor && cardFor.rec === rec) closeCard();
    S.recs = S.recs.filter((r) => r !== rec);
    S.songs = S.songs.filter((s) => s.rec !== rec);
    if (S.cur === rec) { S.cur = null; S.sel = null; loadMonitor(null); }
    pump();
    if (!S.recs.length) goto(1); else render();
  }

  // one recording at a time through the analysis worker
  function pump() {
    if (S.recs.some((r) => r.status === 'run')) return;
    const rec = S.recs.find((r) => r.status === 'wait');
    if (!rec) return;
    rec.status = 'run'; rec.p = 0; rec.t0 = performance.now();
    let w;
    try { w = new Worker(WORKER('wAnalyze', 'assets/analyze.js')); } catch (e) { fail(rec, '這個瀏覽器不能在背景分析影片'); return; }
    rec.worker = w;
    w.onmessage = (e) => {
      const d = e.data;
      if (rec.worker !== w) return;
      // (a picture this browser can't decode — an iPhone's HEVC in Chrome on Linux: the sound alone can't tell a song
      // from the menus, whose music is as loud, and nobody could check the clips without seeing them)
      if (d.type === 'info' && d.video && d.video.canDecode === false) fail(rec, noPicture(d.video.codec));
      // (a phone and 4K: a song is over 1 GB — more than a phone shares — and each frame read is four times the memory)
      else if (d.type === 'info' && PHONE && d.video && Math.min(d.video.width, d.video.height) > 1440) fail(rec, '這是 4K 錄影：一首就超過 1 GB，手機分享不了。請改用 1080p 錄，或用電腦打開');
      else if (d.type === 'info') { rec.info = d; renderStep1(); }
      else if (d.type === 'progress') { rec.p = d.p; tick1(rec); }
      else if (d.type === 'thumbs') putThumbs(rec, d);
      else if (d.type === 'done') done(rec, d.f);
      else if (d.type === 'error') fail(rec, d.canceled ? '已取消' : readable(d.message));
    };
    w.onerror = (e) => { e.preventDefault(); fail(rec, '分析時出了問題：' + (e.message || '')); };
    w.postMessage({ file: rec.file, screen: new URL(WORKER('wScreen', 'assets/screen.js'), document.baseURI).href });
    render();
  }
  // (an iPhone's HEVC: Safari, and Chrome / Edge on a Mac or a Windows PC with the hardware for it, decode it; Chrome on
  // Linux doesn't. The camera can also film H.264, which every browser decodes.)
  function noPicture(codec) {
    const name = CODEC[codec] || String(codec || '').toUpperCase();
    // (half of Android phones can't decode an iPhone's 10-bit HEVC)
    if (PHONE) return codec === 'hevc' ? '這支手機解不開這支錄影的畫面（HEVC）。iPhone 可以把「設定 › 相機 › 格式」改成「最相容」再錄，或用電腦打開' : `這支手機解不開這支錄影的畫面（${name}），請用電腦打開`;
    return codec === 'hevc'
      ? `這個瀏覽器解不開這支影片的畫面（${name}）。請改用 Safari，或 Mac、Windows 上的 Chrome／Edge；也可以把 iPhone 的「設定 › 相機 › 格式」改成「最相容」再錄`
      : `這個瀏覽器解不開這支影片的畫面（${name}），請換一個瀏覽器試試`;
  }
  function readable(m) {
    m = String(m || '');
    if (/unsupported|not supported|unrecognized|no video|could not/i.test(m) && !/[一-鿿]/.test(m)) return '讀不了這個檔案：可能不是影片，或格式不支援';
    return m || '讀不了這個檔案';
  }
  function finishWorker(rec) { if (rec.worker) { rec.worker.terminate(); rec.worker = null; } }
  function fail(rec, msg) {
    finishWorker(rec);
    rec.status = 'error'; rec.err = msg;
    pump(); render();
  }
  function done(rec, f) {
    finishWorker(rec);
    rec.f = f;
    try { rec.det = MD.detect(f); }
    catch (e) { console.error(e); rec.det = { songs: [], heat: new Float32Array(Math.ceil(f.duration || 0)), snaps: [] }; }
    // (two screens playing side by side: two players — each one's results read; the user is the left one until told)
    rec.duo = rec.det.duo ? { on: true, me: 0 } : null;
    rec.status = 'ready';
    rec.secs = (performance.now() - rec.t0) / 1000;
    const ruled = !!(S.rule.s || S.rule.e);
    for (const d of rec.det.songs) {
      // (cut off at an end, or skipped, it's left unticked — but a result that shows before the file ends is a whole
      // song: a clip of one)
      const bad = d.flags.includes('cut-start') || (d.flags.includes('cut-end') && !(d.ev && d.ev.R0 != null)) || d.flags.includes('short');
      S.songs.push({ id: nextId++, rec, start: d.start, end: d.end, ev: d.ev || {}, play: d.play || null, sure: d.sure, flags: d.flags.slice(), on: d.sure && !bad, name: '', lock: { s: false, e: false }, info: null, audio: null });
    }
    recognize(rec);
    if (ruled) for (const s of songsOf(rec)) placeByRule(s, S.rule);
    rec.ruled = ruled && songsOf(rec).length > 0;
    pump();
    const busy = S.recs.some((r) => r.status === 'run' || r.status === 'wait' || r.status === 'fetch');
    if (!busy && S.step === 1) {
      const n = S.recs.reduce((a, r) => a + (r.status === 'ready' ? songsOf(r).length : 0), 0);
      if (S.auto && n) { S.auto = false; toast(`找到 ${n} 首歌，檢查一下開頭和結尾`); goto(2); return; }
    }
    render();
  }

  // ---------- each song's screens read: which song, difficulty, achievement (recognize.js) ----------
  // One recording at a time, after its analysis; needs this site's server (the song list and the jackets to match).
  const recogWait = [];
  let recogBusy = null, renderQueued = false;
  // (the song list re-drawn soon, once, however many results arrive)
  function soon() { if (renderQueued) return; renderQueued = true; requestAnimationFrame(() => { renderQueued = false; render(); }); }
  function recognize(rec) {
    if (!onServer || !window.MaiSongs) return;
    if (!songsOf(rec).some((s) => s.play)) return;
    rec.recog = 'wait';
    recogWait.push(rec);
    pumpRecog();
  }
  const scanning = () => S.recs.some((r) => r.status === 'run' || r.status === 'wait' || r.status === 'fetch');
  async function pumpRecog() {
    if (recogBusy || (PHONE && scanning())) return;
    const rec = recogWait.shift();
    if (!rec) return;
    if (!S.recs.includes(rec)) { pumpRecog(); return; }
    recogBusy = rec; rec.recog = 'run'; rec.recogP = 0;
    let db = null;
    try { db = await MaiSongs.descriptors(); } catch { db = null; }
    const finish = (state) => { rec.recog = state; if (rec.recogWorker) { rec.recogWorker.terminate(); rec.recogWorker = null; } recogBusy = null; soon(); pumpRecog(); pumpAudio(); };
    if (!db || !S.recs.includes(rec)) { finish('skip'); return; }
    let w;
    try { w = new Worker(WORKER('wRecognize', 'assets/recognize.js')); } catch { finish('skip'); return; }
    rec.recogWorker = w;
    const songs = songsOf(rec).filter((s) => s.play);
    w.onmessage = (e) => {
      const d = e.data || {};
      if (d.type === 'song') { const s = S.songs.find((x) => x.id === d.id); if (s) applyInfo(s, d.info); soon(); }
      else if (d.type === 'progress') { rec.recogP = d.p; soon(); }
      else if (d.type === 'done') finish('done');
      else if (d.type === 'error') { console.warn('recognize:', d.message); finish('error'); }
    };
    w.onerror = (e) => { e.preventDefault(); finish('error'); };
    w.postMessage({ file: rec.file, screen: new URL(WORKER('wScreen', 'assets/screen.js'), document.baseURI).href, db: { n: db.n, data: db.data.slice(0) },
      songs: songs.map((s) => ({ id: s.id, cut: s.play.cut, end: s.play.end, T0: s.ev.T0, R0: s.ev.R0, R1: s.ev.R1 })),
      refs: rec.f && rec.f.video && rec.f.video.ringRefs ? rec.f.video.ringRefs.map((r) => ({ t: r.t })) : [],
      duo: !!rec.duo, me: rec.duo ? rec.duo.me : 0, light: !!(phone && phone.light) });
  }
  // what the screens said, into the song: the jacket's song (with this chart, when it has several), its level; a song
  // fixed by hand stays as it is
  // the result screen's own count of the chart's notes, when its judgments add up to it (or it was read twice the
  // same: the combo's denominator, and a third of the score's maximum): a chart has exactly that many, so it says
  // which chart this was — surer than the difficulty's colour, and than a jacket seen at an angle
  const notesOf = (res) => (res && res.checks && (res.sure || res.checks.notes === true) && res.total > 0 ? res.total : null);
  // (the chart of a song with that many notes; the difficulty and type read first, should two have as many)
  function chartByNotes(song, notes, diff, type) {
    if (!song || !notes) return null;
    const l = MaiSongs.sheets(song).filter((x) => x.notes === notes && x.type !== 'utage');
    return l.find((x) => x.diff === diff && (!type || x.type === type)) || l.find((x) => x.diff === diff) || l.find((x) => !type || x.type === type) || l[0] || null;
  }
  function applyInfo(s, info) {
    if (s.info && s.info.hand) {
      // (what was set by hand stays; the screen's other numbers are still the screen's)
      if (info.res && !s.info.res) s.info.res = info.res;
      if (info.crop && !s.info.crop) s.info.crop = info.crop;
      return;
    }
    const top = info.jk[0], second = info.jk[1], notes = notesOf(info.res);
    let song = null, sure = false, diff = info.diff, type = info.type, byNotes = false;
    if (top && top.r >= 0.5) {
      const cands = MaiSongs.byJacket(top.k);
      song = (notes && cands.find((x) => chartByNotes(x, notes, diff, type))) || cands.find((x) => MaiSongs.sheet(x, info.type, info.diff || 'master')) || cands[0] || null;
      // (the screen found without its ring is less exact: never sure then)
      sure = !info.bright && top.r >= 0.68 && (!second || top.r - second.r >= 0.08);
    }
    if (notes) {
      let hit = chartByNotes(song, notes, diff, type), firm = !!hit;
      if (!hit && !sure) {
        // (a jacket that wasn't clear: of the ones it looked like, the song with a chart of exactly this many notes —
        // sure when that chart is of the difficulty read too)
        const found = [];
        for (const c of info.jk) {
          if (c.r < 0.3) continue;
          for (const x of MaiSongs.byJacket(c.k)) { const h = chartByNotes(x, notes, diff, type); if (h && !found.some((f) => f.song === x)) found.push({ song: x, h }); }
        }
        const same = found.filter((f) => !diff || f.h.diff === diff);
        const one = same.length === 1 ? same[0] : found.length === 1 ? found[0] : null;
        if (one) { song = one.song; hit = one.h; firm = same.length === 1; }
      }
      if (hit) { diff = hit.diff; type = hit.type; sure = firm; byNotes = firm; }
    }
    setSong(s, song, { diff, type, sure });
    // (sure: a clear margin, and most of the later frames agreeing — a hand over a digit in two of them doesn't make it)
    // (sure: clearly the best fit at each frame, most of the later frames, and no other number read nearly as much by
    // the screens tried — IMG_3963's runner-ups 0.19–0.46 of the winner)
    const achOfRead = (a) => ({ ach: a ? a.value : null, achText: a ? a.text : null, achSure: !!(a && a.conf >= 0.05 && a.votes >= Math.min(2, a.of) && a.votes >= 0.6 * a.of && !(a.rival >= 0.6)) });
    Object.assign(s.info, { ...achOfRead(info.ach), crop: info.crop || null, jk: info.jk, screen: info.screen, res: info.res || null, byNotes });
    if (info.bright) s.info.achSure = false;
    // (two players: what each screen said, the user's side in the fields above; each one's chart by its own notes)
    if (info.sides) s.info.sides = info.sides.map((x) => {
      const h = chartByNotes(song, notesOf(x.res), x.diff, x.type);
      return { diff: h ? h.diff : x.diff, type: h ? h.type : x.type, ...achOfRead(x.ach), crop: x.crop || null, res: x.res || null };
    });
  }
  // two players: the user is the other one — each song's fields (as they are now, hand-fixed or not) go back to the
  // side they were, the other side's come in
  function setMe(rec, me) {
    if (!rec.duo || rec.duo.me === me) return;
    const was = rec.duo.me;
    rec.duo.me = me;
    for (const s of songsOf(rec)) {
      const i = s.info;
      if (!i || !i.sides) continue;
      i.sides[was] = { diff: i.diff, type: i.type, ach: i.ach, achText: i.achText, achSure: i.achSure, crop: i.crop, res: i.res || null };
      const o = i.sides[me];
      i.diff = o.diff; i.type = o.type; i.ach = o.ach; i.achText = o.achText; i.achSure = o.achSure; i.crop = o.crop; i.res = o.res || null;
      const song = songOf(s), sh = song ? MaiSongs.sheet(song, i.type, i.diff) : null;
      i.level = sh ? sh.level : null;
    }
  }
  // the other player's reading of a song (two players), with its level — null when there isn't one
  function rival(s) {
    const i = s.info;
    if (!s.rec.duo || !s.rec.duo.on || !i || !i.sides) return null;
    const o = i.sides[1 - s.rec.duo.me], song = songOf(s), sh = song && o.diff ? MaiSongs.sheet(song, o.type || i.type, o.diff) : null;
    return { ...o, level: sh ? sh.level : null };
  }
  // a song chosen for s (read, or picked by hand): its difficulty (the one read, else the hardest it has up to master),
  // chart type (the only one it has, else the one read), level; its clean audio looked for again
  function setSong(s, song, { diff, type, sure, hand } = {}) {
    const prev = s.info || {};
    const sheets = song ? song.s.map(([t, d]) => ({ type: t, diff: d })) : [];
    const types = [...new Set(sheets.map((x) => x.type).filter((t) => t !== 'utage'))];
    const t = types.length === 1 ? types[0] : type || prev.type || types[0] || null;
    // (a difficulty this chart doesn't have — a pale stream makes MASTER's purple look like Re:MASTER's — becomes the
    // nearest one it has)
    const has = (x) => !song || sheets.some((y) => y.diff === x && (!t || y.type === t));
    const near = { remaster: ['master', 'expert'], master: ['remaster', 'expert'], expert: ['master', 'advanced'], advanced: ['expert', 'basic'], basic: ['advanced'] };
    let want = diff || prev.diff || null;
    if (want && !has(want)) want = (near[want] || []).find(has) || null;
    const d = want || (song ? ['master', 'expert', 'advanced', 'basic', 'remaster'].find(has) : null) || null;
    const sh = song ? MaiSongs.sheet(song, t, d) : null;
    const changed = !s.info || s.info.sid !== (song ? song.id : null);
    s.info = { ...prev, sid: song ? song.id : null, diff: d, type: t, level: sh ? sh.level : null, sure: hand ? true : !!sure, hand: !!hand || !!prev.hand };
    if (song && (!s.name || (changed && prev.autoName))) { s.name = song.t; s.info.autoName = true; }
    if (changed) queueAudio(s);
  }
  const songOf = (s) => (s.info && s.info.sid != null && window.MaiSongs ? MaiSongs.byId(s.info.sid) : null);

  // ---------- each song's clean audio: the library's copy (or YouTube's), lined up with the recording (align.js) ----------
  const audioWait = [];
  let audioBusy = false, alignW = null, alignN = 0;
  const alignJobs = new Map();
  function queueAudio(s) {
    if (!songOf(s) || (s.audio && s.audio.mine)) return;
    s.audio = { state: 'find', msg: '找原曲中…', nudge: 0 };
    // (the library asked at once: the server starts fetching the song's sound — slow the first time — while the songs
    // before it are lined up)
    s.audio.lib = MaiSongs.library(songOf(s), s.info && s.info.type).catch(() => Object.assign([], { failed: true }));
    if (!audioWait.includes(s)) audioWait.push(s);
    pumpAudio();
  }
  async function pumpAudio() {
    if (audioBusy || (PHONE && (recogBusy || recogWait.length || scanning()))) return;
    const s = audioWait.shift();
    if (!s) return;
    if (!S.songs.includes(s)) { pumpAudio(); return; }
    audioBusy = true;
    try { await findAudio(s); }
    catch (e) { if (s.audio) Object.assign(s.audio, { state: 'error', msg: (e && e.message) || '找原曲時出了問題' }); }
    audioBusy = false;
    soon();
    pumpAudio();
  }
  // the play's length, for telling the game-size upload from a longer edit
  const playLen = (s) => (s.play && s.play.cut != null && s.play.end != null ? s.play.end - s.play.cut : Math.max(30, s.end - s.start - 20));
  // (where it lines up has to make sense: a song's sound starts with its play — from 40 s before, an upload's own
  // intro, to 12 s after; a noisy recording can line up by chance a minute off. The user's own file may be the whole
  // song, so any time before)
  const fits = (s, al, early = 40) => {
    if (!(s.play && s.play.cut != null) || (al.offset >= s.play.cut - early && al.offset <= s.play.cut + 12)) return true;
    // (quick retries before it — freedom mode: the song plays out in the last attempt, ending with the play)
    return s.flags.includes('retry') && s.play.end != null && al.cover >= 0.3 && al.refDur > 30 && al.offset > s.play.cut && Math.abs(al.offset + al.refDur - s.play.end) <= 20;
  };
  // a play with quick retries before its last attempt, the clean audio lined up with that one: the clip starts there
  // (dragged back by hand if wanted)
  function trimRetry(s) {
    const a = s.audio;
    if (!s.flags.includes('retry') || s.lock.s || s.trimmed || !a || a.state !== 'ok' || !a.al || !s.play || s.play.cut == null) return;
    // (6 s before the song — with the library's copy, from just before where its jingle would start)
    const at = a.al.offset + (a.nudge || 0) - (a.src && a.src.kind === 'lib' ? 6.8 : 6);
    if (at <= s.start + 20 || at >= s.end - 30) return;
    s.trimmed = { start: s.start, cut: s.play.cut };
    s.start = at; s.play = { ...s.play, cut: at + 3 };
  }
  async function findAudio(s) {
    const song = songOf(s), a = s.audio;
    const gone = () => s.audio !== a || !S.songs.includes(s);
    let best = null, keep = null, failed = '';
    // each source fetched and lined up: the best that lines up is used, the first that came at all is kept
    const tryAll = async (list) => {
      for (const c of list) {
        if (gone()) return;
        const r = await tryAudio(s, a, c);
        if (r.error) { failed = failed || r.error; continue; }
        if (!keep) keep = r;
        if (!r.al || !fits(s, r.al)) continue;
        if (!best || r.al.cover > best.al.cover) best = r;
        if (r.al.cover >= 0.3) return;
      }
    };
    // the game's own audio from the library first (what the cabinet played: it lines up to the millisecond)
    Object.assign(a, { state: 'find', msg: '在曲庫找原曲…' }); soon();
    let lib = [];
    try { lib = await (a.lib || MaiSongs.library(song, s.info && s.info.type)); } catch {}
    if (gone()) return;
    a.cands = lib;
    await tryAll(lib.slice(0, 1));
    if (gone()) return;
    // then YouTube's uploads (a song too new for the library, or its copy not lining up)
    if (!best || best.al.cover < 0.2) {
      Object.assign(a, { state: 'find', msg: '在 YouTube 找原曲…' }); soon();
      let yt = null;
      try { yt = await MaiSongs.sources(song, playLen(s)); } catch (e) { failed = failed || (e.status === 429 ? '查太多次了，晚點再試' : 'YouTube 沒有回應，晚點再試'); }
      if (gone()) return;
      if (yt) { a.cands = [...lib, ...yt]; if (!yt.length) failed = failed || 'YouTube 上也找不到'; await tryAll(yt.slice(0, 3)); }
      if (gone()) return;
    }
    // (lined up: the waveforms agreeing, or the onsets over a fifth of the song — another song can reach 0.15 by chance)
    if (best && (best.al.cover >= 0.2 || (best.al.cover >= 0.15 && best.al.wave > 0))) {
      Object.assign(a, { state: 'ok', src: best.c, blob: best.blob, al: best.al, pk: best.pk, msg: '' });
      // (the song's own sound lining up clearly is the surest sign it's this song: a title guessed from a blurred
      // jacket stops being a guess)
      if (s.info && !s.info.sure && !s.info.hand && (best.al.cover >= 0.3 || best.al.wave > 0)) s.info.sure = true;
      trimRetry(s);
      return;
    }
    // (not lined up — a recording too noisy: the first one that came stays, to be placed by hand)
    if (keep) { Object.assign(a, { state: 'none', msg: '自動對不上，可以手動對齊', src: keep.c, blob: keep.blob, al: keep.al, pk: keep.pk }); return; }
    // (none came at all: why, so it isn't taken for a timing problem — and the user's own file still works)
    Object.assign(a, { state: 'error', msg: `${lib.length ? '' : lib.failed ? '曲庫沒有回應，' : '曲庫沒有這首，'}${failed || '原曲下載不了'}` });
  }
  // a server's answer, short enough for the row
  const shortErr = (e) => { const m = String((e && e.message) || ''); return /擋住/.test(m) ? 'YouTube 暫時擋住了伺服器' : /^\d+$/.test(m) || !m ? '原曲下載不了' : m; };
  // one source: its sound fetched, lined up → { c, blob, al (null: not found), pk (both waveforms) } | { error }
  async function tryAudio(s, a, c) {
    Object.assign(a, { state: 'fetch', msg: c.kind === 'lib' ? '從曲庫下載原曲…' : `下載原曲：${c.title}` }); soon();
    let blob;
    try { blob = await MaiSongs.audio(c); } catch (e) { return { error: shortErr(e) }; }
    Object.assign(a, { state: 'align', msg: '對齊時間軸中…' }); soon();
    const got = await alignSong(s, blob).catch(() => null);
    return got ? { c, blob, al: got.al && got.al.span ? got.al : null, pk: got.pk } : { error: '讀不了這個原曲' };
  }
  // align.js's worker: a song lined up, or the game's result music looked for (see sfxOf)
  let alignLine = Promise.resolve();
  function alignCall(msg) {
    // (a phone: one at a time — each decodes a stretch of the recording)
    if (PHONE) { const p = alignLine.then(() => alignNow(msg)); alignLine = p.catch(() => {}); return p; }
    return alignNow(msg);
  }
  function alignNow(msg) {
    if (!alignW) {
      alignW = new Worker(WORKER('wAlign', 'assets/align.js'));
      alignW.onmessage = (e) => { const d = e.data || {}, j = alignJobs.get(d.id); if (!j) return; alignJobs.delete(d.id); if (d.type === 'done') j.ok(d); else j.no(new Error(d.message)); };
      alignW.onerror = (e) => { e.preventDefault(); for (const j of alignJobs.values()) j.no(new Error('align')); alignJobs.clear(); alignW = null; };
    }
    const id = ++alignN;
    return new Promise((ok, no) => {
      alignJobs.set(id, { ok, no });
      alignW.postMessage({ id, ...msg });
    });
  }
  function alignSong(s, blob) {
    return alignCall({ file: s.rec.file, start: s.start, end: s.end, ref: blob }).then((d) => ({ al: d.result, pk: d.peaks }));
  }
  // another upload chosen, or the user's own file
  async function useSource(s, c) {
    const a = { state: 'fetch', msg: '', nudge: 0, cands: s.audio ? s.audio.cands : [] };
    s.audio = a; soon();
    const r = await tryAudio(s, a, c);
    if (s.audio !== a) return;
    if (r.error) Object.assign(a, { state: 'error', msg: `${r.error}，換一個試試` });
    else { const good = !!r.al && r.al.cover >= 0.15 && fits(s, r.al, 600); Object.assign(a, { state: good ? 'ok' : 'none', src: c, blob: r.blob, al: r.al, pk: r.pk, msg: good ? '' : '自動對不上，可以手動對齊' }); }
    soon();
  }
  async function useFile(s, file) {
    const a = { state: 'align', msg: '對齊時間軸中…', nudge: 0, cands: s.audio ? s.audio.cands : [], mine: true };
    s.audio = a; soon();
    const got = await alignSong(s, file).catch(() => null), al = got && got.al && got.al.span ? got.al : null;
    if (s.audio !== a) return;
    const src = { title: file.name, channel: '你的檔案' };
    if (!got) Object.assign(a, { state: 'error', msg: '讀不了這個檔案' });
    else if (!al || al.cover < 0.15 || !fits(s, al, 600)) Object.assign(a, { state: 'none', msg: '自動對不上，可以手動對齊', src, blob: file, al, pk: got.pk });
    else Object.assign(a, { state: 'ok', src, blob: file, al, pk: got.pk, msg: '' });
    soon();
  }
  // placed by hand (a recording too noisy to line up): where the alignment put it when that's near the play at all,
  // else its first sound a second after the play starts — then moved on the card's timeline
  function placeByHand(s) {
    const a = s.audio;
    if (!a || !a.blob || !a.pk) return;
    let off;
    if (a.al && fits(s, a.al, 60)) off = a.al.offset;
    else {
      const ref = a.pk.ref;
      let i = 0;
      while (i < ref.length && ref[i] < 64) i++;
      off = (s.play && s.play.cut != null ? s.play.cut + 1 : s.start + 10) - i * a.pk.bin;
    }
    a.al = { ...(a.al || {}), offset: off, drift: 0, mid: 0, refDur: a.pk.refDur, cover: a.al ? a.al.cover : 0, span: [s.start, s.end], manual: true };
    Object.assign(a, { state: 'ok', nudge: 0, msg: '' });
    TL.view = null;
  }
  // where the clean audio plays in the recording: from where both have it to where either stops, inside the play
  function cleanSpan(s) {
    const a = s.audio;
    if (!a || a.state !== 'ok' || !a.al) return null;
    const off = a.al.offset + (a.nudge || 0), refStart = off, refEnd = off + (a.al.refDur || 0);
    const pa = s.play && s.play.cut != null ? s.play.cut - 1.5 : s.start, pb = s.play && s.play.end != null ? s.play.end + 2 : s.end;
    const A = Math.max(refStart, pa, s.start), B = Math.min(refEnd || Infinity, pb, s.end);
    return B - A > 10 ? { offset: off, a: A, b: B } : null;
  }
  // the recording's loudness over a stretch (rms, from the analysis' 25-a-second levels)
  function recRms(rec, a, b) {
    const au = rec.f && rec.f.audio;
    if (!au) return 0.1;
    let s = 0, n = 0;
    for (let m = Math.max(0, Math.floor(a * au.hz)); m < Math.min(au.n, Math.ceil(b * au.hz)); m++) { s += 10 ** (au.rms[m] / 10); n++; }
    // (a silent track says nothing of how loud the game was: as if unknown)
    const r = n ? Math.sqrt(s / n) : 0;
    return r > 0.005 ? r : 0.1;
  }

  // thumbnails: pages of 32 × 32 in canvases, drawn from by the strips, the list and the outputs
  const PAGE = 32;
  function putThumbs(rec, d) {
    if (!rec.th) rec.th = { w: d.w, h: d.h, pages: [], n: 0 };
    const th = rec.th, all = new Uint8ClampedArray(d.data), size = d.w * d.h * 4;
    for (let k = 0; k < d.n; k++) {
      const i = d.from + k, pi = Math.floor(i / (PAGE * PAGE)), cell = i % (PAGE * PAGE);
      let pg = th.pages[pi];
      if (!pg) { pg = th.pages[pi] = document.createElement('canvas'); pg.width = th.w * PAGE; pg.height = th.h * PAGE; }
      pg.getContext('2d').putImageData(new ImageData(all.slice(k * size, (k + 1) * size), th.w, th.h), (cell % PAGE) * th.w, Math.floor(cell / PAGE) * th.h);
      th.n = Math.max(th.n, i + 1);
    }
    if (phone) phone.tick();
  }
  // where thumbnail i is: [canvas, x, y, w, h]
  function thumbAt(rec, i) {
    const th = rec.th;
    if (!th || i < 0 || i >= th.n) return null;
    const pg = th.pages[Math.floor(i / (PAGE * PAGE))], cell = i % (PAGE * PAGE);
    return pg ? [pg, (cell % PAGE) * th.w, Math.floor(cell / PAGE) * th.h, th.w, th.h] : null;
  }
  // the sample nearest to time t (binary search in the sample times)
  function sampleAt(rec, t) {
    const T = rec.f && rec.f.times;
    if (!T || !T.length) return -1;
    let lo = 0, hi = T.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (T[m] < t) lo = m + 1; else hi = m; }
    return lo > 0 && Math.abs(T[lo - 1] - t) <= Math.abs(T[lo] - t) ? lo - 1 : lo;
  }
  function drawThumb(cv, rec, t) {
    const g = cv.getContext('2d'), a = thumbAt(rec, sampleAt(rec, t));
    g.fillStyle = '#191919'; g.fillRect(0, 0, cv.width, cv.height);
    if (!a) return;
    const k = Math.max(cv.width / a[3], cv.height / a[4]), w = a[3] * k, h = a[4] * k;
    g.drawImage(a[0], a[1], a[2], a[3], a[4], (cv.width - w) / 2, (cv.height - h) / 2, w, h);
  }
  const listThumb = (song) => { const t = song.ev && song.ev.T0 != null ? song.ev.T0 + 1.5 : song.start + 3; return Math.min(t, song.end); };

  function recMeta(rec) {
    const i = rec.info, v = i && i.video, parts = [];
    if (rec.status === 'ready') parts.push(songsOf(rec).length ? `找到 ${songsOf(rec).length} 首歌` : '沒有找到歌');
    if (rec.status === 'ready' && rec.recog === 'run') parts.push(`辨識歌名中 ${Math.round((rec.recogP || 0) * 100)}%`);
    if (i) {
      parts.push(fmtDur(i.duration));
      if (v) parts.push(`${v.width}×${v.height}`, CODEC[v.codec] || (v.codec || '').toUpperCase());
      if (v && v.hdr) parts.push('HDR');
    }
    parts.push(fmtBytes(rec.file.size));
    return parts.join('・');
  }
  function renderStep1() {
    const n = S.recs.length;
    $('#step1').classList.toggle('has-files', n > 0);
    $('#sources').replaceChildren(...S.recs.map((rec, k) => {
      const meta = rec.status === 'error' ? el('span', { class: 'src-meta bad', text: rec.err, title: rec.err })
        : rec.status === 'run' ? el('span', { class: 'src-meta' }, '分析中 ', el('b', { class: 'src-p', text: `${Math.floor(rec.p * 100)}%` }), rec.info ? `・${fmtDur(rec.info.duration)}` : '')
        : rec.status === 'fetch' ? el('span', { class: 'src-meta' }, '從 YouTube 下載中 ', el('b', { class: 'src-p', text: rec.size ? `${Math.floor(rec.p * 100)}%` : fmtBytes(rec.got || 0) }), rec.size ? `・${fmtBytes(rec.size)}` : '')
        : rec.status === 'wait' ? el('span', { class: 'src-meta', text: '等待分析' })
        : el('span', { class: 'src-meta', text: recMeta(rec), title: recMeta(rec) });
      return el('li', { class: 'src', 'data-id': rec.id },
        el('span', { class: 'src-no', text: k + 1 }),
        el('span', { class: 'src-text' },
          el('span', { class: 'src-name', text: rec.name, title: rec.name }), meta,
          rec.status === 'run' || rec.status === 'fetch' ? el('div', { class: 'progress' }, el('span', { class: 'src-bar', style: `width:${(rec.p * 100).toFixed(1)}%` })) : null),
        el('button', { type: 'button', class: 'icon-btn', 'aria-label': `移除 ${rec.name}`, title: '移除', text: '×', onclick: () => removeRec(rec) }));
    }));
    const busy = S.recs.filter((r) => r.status === 'run' || r.status === 'wait' || r.status === 'fetch').length, songs = S.recs.reduce((a, r) => a + (r.status === 'ready' ? songsOf(r).length : 0), 0);
    const link = !!(ytForm && !ytForm.hidden && ytUrl.value.trim()) && !S.running;
    $('#note1').textContent = link ? '按右下角的按鈕下載這個網址' : !n ? '' : busy ? `分析中（${n} 支）` : `${n} 支・${songs} 首歌`;
    $('#next1').disabled = !link && !allowed(2);
    setText($('#next1'), link ? '下載並分析' : busy && !allowed(2) ? '分析中…' : '下一步：編輯');
  }
  // cheap update while analysing: the number and the bar
  function tick1(rec) {
    if (phone) { phone.tick(); return; }
    if (S.step !== 1) return;
    const row = $(`.src[data-id="${rec.id}"]`);
    if (!row) return;
    const p = $('.src-p', row), bar = $('.src-bar', row);
    if (p) setText(p, rec.status === 'fetch' && !rec.size ? fmtBytes(rec.got || 0) : `${Math.floor(rec.p * 100)}%`);
    if (bar) bar.style.width = `${(rec.p * 100).toFixed(1)}%`;
  }

  // ---------- step 2: check every song ----------
  const vid = $('#vid');
  function enterEdit() {
    if (!S.cur || S.cur.status !== 'ready') S.cur = S.recs.find((r) => r.status === 'ready' && songsOf(r).length) || S.recs.find((r) => r.status === 'ready') || null;
    const s = selSong();
    if (!s || s.rec !== S.cur) S.sel = S.cur && songsOf(S.cur)[0] ? songsOf(S.cur)[0].id : null;
    loadMonitor(S.cur);
    const sel = selSong();
    recenter(sel);
    if (sel) seek(sel.start);
  }
  function pickRec(rec) {
    if (rec === S.cur) return;
    S.cur = rec;
    const first = songsOf(rec)[0];
    S.sel = first ? first.id : null;
    loadMonitor(rec);
    recenter(first);
    if (first) seek(first.start);
    renderEdit();
  }
  function pickSong(song, at) {
    if (!song) return;
    stopAt = null; // (看開頭 / 看結尾 of the song before: playing on from this one's start instead)
    if (song.rec !== S.cur) { S.cur = song.rec; loadMonitor(song.rec); }
    S.sel = song.id;
    recenter(song);
    seek(at != null ? at : song.start);
    renderEdit();
    if (!vid.paused) previewSync();
    const row = $(`.song[data-id="${song.id}"]`);
    if (row) row.scrollIntoView({ block: 'nearest' });
  }

  function renderEdit() {
    if (S.step !== 2) return;
    const rec = S.cur, songs = rec ? songsOf(rec) : [], sel = selSong();
    // the recordings, when there are several
    const ready = S.recs.filter((r) => r.status === 'ready');
    $('#recs').replaceChildren(...(ready.length > 1 ? ready.map((r) => el('button', { type: 'button', class: `rec-tab${r === rec ? ' on' : ''}`, title: r.name, onclick: () => pickRec(r) },
      el('span', { text: r.name }), el('b', { text: String(songsOf(r).length) }))) : []));
    renderDuo(rec);
    const reading = rec && (rec.recog === 'run' || rec.recog === 'wait'), finding = songs.some((s) => s.audio && /find|fetch|align/.test(s.audio.state));
    setText($('#songsSub'), reading ? `辨識中 ${Math.round((rec.recogP || 0) * 100)}%` : finding ? '找原曲中…' : rec && rec.ruled ? '已照上次的習慣調整' : songs.some((s) => !s.sure) ? '有不確定的' : songs.length ? `${songs.length} 首` : '');
    $('#slist').replaceChildren(...(songs.length ? songs.map((s) => songRow(s)) : [el('li', { class: 'slist-empty', text: rec && rec.f && !rec.f.video && !rec.f.audio ? '這支影片讀不到畫面和聲音' : '沒有自動找到歌。播到歌開始的地方，按下面的「在播放位置加一首」' })]));
    const on = chosen();
    $('#note2').replaceChildren(...(on.length ? ['已選 ', el('b', { text: `${on.length} 首` }), `・共 ${fmtDur(on.reduce((a, s) => a + s.end - s.start, 0))}`] : ['還沒有選要匯出的歌']));
    $('#next2').disabled = !on.length;
    for (const b of [$('#seeStart'), $('#seeEnd'), $('#setIn'), $('#setOut')]) b.disabled = !sel;
    $('#edges').classList.toggle('none', !sel);
    renderRule();
    renderBtm();
    drawAll();
    renderPreviewBtn();
    renderCard();
    cuePump();
  }
  // two players (two cabinets side by side, both read): which one is the user, or not two players after all
  function renderDuo(rec) {
    const bar = $('#duoBar'), d = rec && rec.duo;
    bar.hidden = !d;
    if (!d) return;
    const side = (me, text) => el('button', { type: 'button', class: d.on && d.me === me ? 'on' : '', role: 'radio', 'aria-checked': String(d.on && d.me === me), text,
      onclick: () => { d.on = true; setMe(rec, me); renderEdit(); } });
    bar.replaceChildren(el('span', { class: 'duo-label', text: d.on ? '雙人：我在' : '兩台都在打：我在' }),
      el('div', { class: 'seg', role: 'radiogroup', 'aria-label': '我在哪一台' }, side(0, '左邊'), side(1, '右邊')),
      el('button', { type: 'button', class: 'link-btn', text: d.on ? '不是雙人' : '', hidden: !d.on, onclick: () => { d.on = false; renderEdit(); } }));
  }
  // the song's jacket when it's known, else its track start screen
  function songPic(s) {
    const song = songOf(s);
    if (song) return el('img', { class: 'song-jk', src: MaiSongs.jacketUrl(song), alt: '', width: 72, height: 72, loading: 'lazy', decoding: 'async' });
    const cv = el('canvas', { width: 128, height: 72, 'aria-hidden': 'true' });
    drawThumb(cv, s.rec, listThumb(s));
    return cv;
  }
  // what was read: the difficulty and level, the achievement
  function songFacts(s) {
    const i = s.info, out = [], d = i && i.diff && window.MaiSongs ? MaiSongs.DIFF[i.diff] : null;
    // (the difficulty's name goes when the list is narrow: its colour says it, and the achievement needs the room)
    if (d) out.push(i.level ? el('b', { class: `diff d-${i.diff}`, title: d.label }, el('i', { class: 'dn', text: `${d.short} ` }), i.level) : el('b', { class: `diff d-${i.diff}`, text: d.short }));
    if (i && i.ach != null) out.push(el('span', { class: `ach${achOk(s) ? '' : ' unsure'}`, text: `${i.ach.toFixed(4)}%` }));
    // (two players: the other one's, quieter)
    const o = rival(s);
    if (o && o.ach != null) out.push(el('span', { class: `ach vs${o.achSure || o.hand ? '' : ' unsure'}`, title: '另一位玩家', text: `vs ${o.ach.toFixed(4)}%` }));
    return out;
  }
  // what the result's judgments say of the play: ALL PERFECT or FULL COMBO, a new record
  function marksOf(s) {
    const r = s.info && s.info.res, m = markOf(s), out = [];
    if (m) out.push(el('b', { class: `mark m-${m}`, title: m === 'ap' ? 'ALL PERFECT' : 'FULL COMBO', text: m === 'ap' ? 'AP' : 'FC' }));
    if (r && r.newRecord) out.push(el('b', { class: 'mark m-new', title: 'NEW RECORD', text: 'NEW' }));
    return out;
  }
  // whether the clean audio is there
  function songAudio(s) {
    const a = s.audio;
    if (!a) return null;
    const busy = a.state === 'find' || a.state === 'fetch' || a.state === 'align';
    return el('span', { class: `au au-${busy ? 'busy' : a.state}`, title: a.state === 'ok' ? `原曲：${a.src ? a.src.title : ''}` : busy ? '找原曲中' : a.msg || '沒有原曲', text: busy ? '…' : '♪' });
  }
  // (a phone: the pencil that opens the inspector over the page)
  function editBtn(s) {
    const b = el('button', { type: 'button', class: 'icon-btn card-btn', 'aria-label': `第 ${numberOf(s)} 首的歌曲資訊`, title: '歌曲、成績、原曲', onclick: () => openCard(s) });
    b.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>';
    return b;
  }
  // what a song's row warns of (the first that applies; all of them are in the inspector's 檢查)
  function flagOf(s) {
    const i = s.info;
    return !s.sure ? '可能是一首歌？' : s.flags.includes('cut-start') ? '開頭被切到' : s.flags.includes('cut-end') ? '結尾被切到'
      : s.flags.includes('short') ? '可能中途跳過' : s.trimmed ? '重來過：從最後一次開始' : s.flags.includes('retry') ? '可能重來過' : s.flags.includes('long') ? '長曲？還是兩首'
        : i && i.sid != null && !i.sure && !i.hand ? '歌名不太確定' : i && i.ach != null && !achOk(s) ? (achDoubt(s) ? '達成率可能讀錯' : '達成率不太確定') : '';
  }
  function songRow(s) {
    const n = numberOf(s), flag = flagOf(s);
    const box = el('input', { type: 'checkbox', 'aria-label': `匯出第 ${n} 首`, title: '匯出這首' });
    box.checked = s.on;
    box.addEventListener('change', () => { s.on = box.checked; if (s.on) s.sure = true; renderEdit(); focusRow(s); });
    return el('li', { class: `song${s.id === S.sel ? ' sel' : ''}${s.on ? '' : ' off'}`, 'data-id': s.id, onclick: (e) => { if (!e.target.closest('input, button')) pickSong(s); } },
      box, songPic(s),
      el('span', { class: 'song-text' },
        el('span', { class: 'song-line' }, el('span', { class: 'song-no', text: String(n) }), el('span', { class: 'song-title', text: titleOf(s) })),
        el('span', { class: 'song-sub' }, ...songFacts(s), ...marksOf(s), el('span', { class: 'song-time', text: fmtDur(s.end - s.start) })),
        flag ? el('span', { class: 'song-flag', text: flag }) : null),
      el('span', { class: 'song-side' }, songAudio(s), editBtn(s),
        el('button', { type: 'button', class: 'icon-btn', 'aria-label': `刪除第 ${n} 首`, title: '刪除', text: '×', onclick: () => removeSong(s) })));
  }

  // ---------- the inspector: the selected song — which one, its score, its clean audio, the game's sounds, what's sure ----------
  const card = $('#songCard');
  let cardFor = null, cardSig = '';
  // (a phone: the inspector lies over the page, opened from a row's pencil)
  function openCard(s) {
    if (S.sel !== s.id) pickSong(s);
    card.classList.add('open');
    renderCard(true);
    const q = $('.sc-search', card);
    if (q && !(s.info && s.info.sid != null) && !ON_PHONE.matches) q.focus({ preventScroll: true });
  }
  function closeCard() { card.classList.remove('open'); }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && card.classList.contains('open') && !e.isComposing) { e.preventDefault(); closeCard(); } });
  const fmtMs = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 1000).toFixed(0)} ms`;
  const JUDGE = [['cp', 'CRITICAL', 'cp'], ['p', 'PERFECT', 'p'], ['great', 'GREAT', 'gr'], ['good', 'GOOD', 'gd'], ['miss', 'MISS', 'm']];
  // what's sure of a song and what isn't, in words: [{ cls: 'ok' | 'bad' | '', text }]
  function checksOf(s) {
    const i = s.info || {}, a = s.audio, r = i.res, out = [], add = (cls, text) => out.push({ cls, text }), song = songOf(s);
    if (!s.sure) add('bad', '不確定這一段是不是一首歌（勾選就算是）');
    if (s.flags.includes('cut-start')) add('bad', '開頭被切到：錄影從歌的中間開始');
    if (s.flags.includes('cut-end')) add('bad', '結尾被切到：錄影在結算之前就停了');
    if (s.flags.includes('short')) add('bad', '比一般的歌短，可能中途跳過');
    if (s.trimmed) add('', '中途重來過：從最後一次開始（開頭可以拖回去）');
    else if (s.flags.includes('retry')) add('bad', '可能中途重來過：可以把開頭拖到最後一次');
    if (s.flags.includes('long')) add('bad', '比一般的歌長：長曲，或是兩首連在一起');
    if (window.MaiSongs) {
      const reading = s.rec.recog === 'run' || s.rec.recog === 'wait';
      if (!song) add(reading ? '' : 'bad', reading ? '歌曲：辨識中' : i.screen === false ? '歌曲：看不到遊戲畫面，要自己選' : '歌曲：還不知道是哪首');
      else add(i.songHand || i.sure ? 'ok' : 'bad', i.songHand ? '歌曲：自己選的' : i.sure ? (i.byNotes ? '歌曲：封面和音符數都相符' : '歌曲：封面相符') : '歌曲：封面不太像，請確認');
      if (i.ach == null) { if (!reading) add('', '達成率：沒有讀到（沒打完，或結算被擋住）'); }
      else { const why = achDoubt(s); add(achOk(s) ? 'ok' : 'bad', i.achHand ? '達成率：自己填的' : why ? `達成率：${why}，請對一下畫面` : i.hand ? '達成率：確認過了' : i.achSure ? '達成率：結算畫面前後讀到的一致' : '達成率：讀得不太確定，請對一下畫面'); }
    }
    for (const c of resChecks(s)) out.push(c);
    if (a) {
      const busy = a.state === 'find' || a.state === 'fetch' || a.state === 'align';
      if (busy) add('', '原曲：準備中');
      else if (a.state === 'ok') add(a.al && a.al.manual ? '' : 'ok', a.al && a.al.manual ? '原曲：手動對齊的，建議試聽' : `原曲：已和錄影對齊${a.src && a.src.kind === 'lib' ? '（遊戲的音檔）' : ''}`);
      else add('bad', `原曲：${a.msg || '沒有'}`);
    }
    return out;
  }
  // (the judgments' own sums: each one right says the numbers were read right)
  // the result screen checked against itself and against the chart: its judgments add up to the chart's notes, they
  // make the でらっくスコア, the chart chosen has that many notes, NEW RECORD goes with a MY BEST below the achievement,
  // the track numbers go up one by one
  function resChecks(s) {
    const i = s.info || {}, r = i.res, c = r && r.checks, out = [], add = (cls, text) => out.push({ cls, text });
    if (!r || !c) return out;
    if (!r.counts) { if (r.total || r.dx != null) add('', '判定：字太小或被擋住，沒有讀出來'); }
    else {
      if (c.sum != null) add(c.sum ? 'ok' : 'bad', c.sum ? `判定：五種加起來是總音符數（${r.total}）` : '判定：五種加起來不是總音符數，可能讀錯');
      if (c.dx != null) add(c.dx ? 'ok' : 'bad', c.dx ? 'DX 分數：和判定算出來的一樣' : 'DX 分數：和判定算出來的不一樣');
      if (!r.sure && c.sum !== false && c.dx !== false) add('bad', '判定：讀得不太確定，請對一下畫面');
    }
    const song = songOf(s), sh = song && i.diff ? MaiSongs.sheet(song, i.type, i.diff) : null, notes = notesOf(r);
    if (notes && sh && sh.notes) add(sh.notes === notes ? 'ok' : 'bad', sh.notes === notes ? `譜面：音符數和這個譜面一樣（${notes}）` : `譜面：畫面上是 ${notes} 個音符，這個譜面有 ${sh.notes} 個，歌曲或難度可能不對`);
    if (i.ach != null && r.best != null && r.newRecord != null) {
      const fits = r.newRecord === (i.ach > r.best);
      add(fits ? 'ok' : 'bad', fits ? (r.newRecord ? `新紀錄：比 MY BEST（${r.best.toFixed(4)}%）高` : `MY BEST（${r.best.toFixed(4)}%）：這次沒有超過`) : 'MY BEST 和 NEW RECORD 對不上，其中一個可能讀錯');
    }
    if (markOf(s) === 'ap' && i.ach != null && i.ach < 100) add('bad', '判定是 ALL PERFECT，達成率卻不到 100%');
    const list = songsOf(s.rec), k = list.indexOf(s), prev = k > 0 ? list[k - 1] : null, tp = prev && prev.info && prev.info.res && prev.info.res.track;
    if (r.track && tp && r.track > tp + 1) add('bad', `TRACK ${tp} 之後是 TRACK ${r.track}：中間可能漏了一首`);
    return out;
  }
  function renderCard(fresh) {
    const s = selSong();
    if (!s) {
      if (cardFor || !card.firstChild) card.replaceChildren(el('div', { class: 'ihead' }, el('b', { text: '歌曲資訊' })), el('p', { class: 'insp-empty', text: '選一首歌，這裡看它的歌名、成績、原曲和遊戲音效' }));
      cardFor = null; cardSig = ''; closeCard();
      return;
    }
    const n = numberOf(s), song = songOf(s), i = s.info || {}, a = s.audio, HAS = !!window.MaiSongs, r = i.res || null;
    const range = `${fmtTc(s.start)} – ${fmtTc(s.end)}`, plan = S.out.sfx === false ? [] : cuePlan(s, sfxGot), d = s.cue && s.cue.d;
    // (drawn again only when something it shows has changed — a button replaced under the pointer loses its click —
    // and not while something in it is being typed, or the timing dragged)
    const sig = JSON.stringify([n, s.name, s.sure, s.flags, s.trimmed, { ...i, crop: !!i.crop, jk: 0, sides: i.sides ? i.sides.map((x) => ({ ...x, crop: 0 })) : 0 }, s.rec.duo ? [s.rec.duo.on, s.rec.duo.me] : 0, s.rec.recog,
      a ? [a.state, a.msg, a.src && a.src.title, a.src && a.src.channel, a.cands ? a.cands.length : 0, !!a.pk, !!a.blob, a.al && a.al.manual] : 0, S.out.sfx, S.out.count, S.sfxOk, !!sfxGot, s.jg, s.cnt, a && a.beat ? 1 : a && a.beat === false ? 0 : -1, s.cueFail, !!d, jingleOf(s.rec), plan]);
    const at = document.activeElement, typing = card.contains(at) && /^(INPUT|SELECT)$/.test(at.tagName);
    if (cardFor === s && !fresh && (sig === cardSig || typing || TL.drag)) { const sub = $('.ihead-sub', card); if (sub) setText(sub, range); return; }
    const body0 = $('.ibody', card), top = body0 && cardFor === s ? body0.scrollTop : 0;
    const old = $('.sc-search', card), typed = !fresh && cardFor === s && old ? old.value : '';
    cardFor = s; cardSig = sig;
    const sec = (title, note, ...kids) => el('section', { class: 'isec' }, el('h3', {}, title, note ? el('span', { class: 'h-note', text: note }) : null), ...kids);
    const row = (label, ...kids) => el('div', { class: 'irow' }, el('span', { class: 'il', text: label }), el('div', { class: 'iv' }, ...kids));
    const note = (label, text, cls) => el('div', { class: 'irow t' }, el('span', { class: 'il', text: label }), el('span', { class: `inote${cls ? ` ${cls}` : ''}`, text, title: text }));
    const pick = (label, value, opts, set, off) => {
      const sel = el('select', { 'aria-label': label, disabled: off }, ...opts.map(([v, text]) => el('option', { value: v, text })));
      sel.value = value || '';
      sel.addEventListener('change', () => { set(sel.value); sel.blur(); soon(); });
      return sel;
    };
    const achField = (value, label, set) => {
      const f = el('input', { class: 'sc-ach', type: 'text', inputmode: 'decimal', value: value != null ? value.toFixed(4) : '', placeholder: '99.5000', 'aria-label': label, maxlength: '8' });
      f.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.isComposing) f.blur(); });
      f.addEventListener('change', () => { const v = parseFloat(f.value.replace(/[^\d.]/g, '')); set(v >= 0 && v <= 101 ? Math.round(v * 1e4) / 1e4 : null); soon(); });
      return f;
    };

    // ---- 歌曲: the one read, a search to change it, its chart, the file's name
    const results = el('ol', { class: 'sc-results', 'aria-label': '搜尋結果', hidden: true });
    const q = el('input', { class: 'sc-search', type: 'search', placeholder: song ? '換一首：搜尋歌名或歌手' : '搜尋歌名或歌手', value: typed, 'aria-label': '搜尋歌名或歌手', spellcheck: 'false' });
    const fill = () => {
      const word = q.value.trim(), list = word ? MaiSongs.search(word, 6) : [];
      results.replaceChildren(...(list.length ? list.map((x) => el('li', {},
        el('button', { type: 'button', class: 'sc-hit', onclick: () => { setSong(s, x, { hand: true, diff: i.diff, type: i.type }); s.info.songHand = true; renderCard(true); soon(); } },
          el('img', { src: MaiSongs.jacketUrl(x), alt: '', width: 30, height: 30, loading: 'lazy' }),
          el('span', {}, el('b', { text: x.t }), el('small', { text: x.a }))))) : [el('li', { class: 'sc-none', text: '找不到這首' })]));
      results.hidden = !word;
    };
    q.addEventListener('input', fill);
    q.addEventListener('focus', fill);
    q.addEventListener('blur', () => { results.hidden = true; });
    q.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.isComposing) { const b = $('.sc-hit', results); if (b) b.click(); } else if (e.key === 'Escape') q.blur(); });
    // (a press on a result keeps the box's focus: the list would be gone before the click)
    results.addEventListener('mousedown', (e) => e.preventDefault());
    const now = song ? el('div', { class: 'sc-now' },
      el('img', { src: MaiSongs.jacketUrl(song), alt: '', width: 44, height: 44 }),
      el('span', {}, el('b', { text: song.t, title: song.t }), el('small', { text: song.a }),
        !i.sure && !i.hand ? el('em', {}, '不太確定 ', el('button', { type: 'button', class: 'link-btn', text: '是這首', onclick: () => { Object.assign(s.info, { sure: true, hand: true }); soon(); } })) : null))
      : el('div', { class: 'sc-now none', text: i.screen === false ? '看不到遊戲畫面，請搜尋這首歌' : s.rec.recog === 'run' || s.rec.recog === 'wait' ? '辨識中…' : '還不知道是哪首，請搜尋' });
    const sheets = song ? song.s.map(([t, df, level]) => ({ t, d: df, level })) : [];
    const types = [...new Set(sheets.map((x) => x.t).filter((t) => t !== 'utage'))];
    const levelOf = (df) => { const x = sheets.find((y) => y.d === df && (!i.type || y.t === i.type)) || sheets.find((y) => y.d === df); return x ? ` ${x.level}` : ''; };
    const diffSel = HAS ? pick('難度', i.diff, [...(i.diff ? [] : [['', '難度？']]), ...MaiSongs.ORDER.filter((df) => !song || sheets.some((x) => x.d === df)).map((df) => [df, `${MaiSongs.DIFF[df].label}${levelOf(df)}`])],
      (v) => setSong(s, song, { diff: v || null, type: i.type, hand: true })) : null;
    const typeSel = types.length > 1 ? pick('譜面種類', i.type, types.map((t) => [t, t === 'dx' ? 'でらっくす' : 'スタンダード']), (v) => setSong(s, song, { diff: i.diff, type: v, hand: true })) : null;
    const name = el('input', { class: 'song-name', type: 'text', value: s.name, placeholder: `第 ${n} 首`, 'aria-label': '檔名', maxlength: '80', spellcheck: 'false' });
    name.addEventListener('input', () => {
      s.name = name.value; if (s.info) s.info.autoName = false;
      const t = $(`.song[data-id="${s.id}"] .song-title`); if (t) setText(t, titleOf(s));
    });
    name.addEventListener('blur', () => soon());
    name.addEventListener('keydown', (e) => {
      // (not the Enter / Escape that picks or drops a 注音 candidate)
      if (!e.isComposing && e.keyCode !== 229 && (e.key === 'Enter' || e.key === 'Escape')) name.blur();
      e.stopPropagation();
    });
    const secSong = sec('歌曲', null, HAS ? now : null, HAS ? el('div', { class: 'sc-find' }, q, results) : null,
      HAS ? el('div', { class: `irow${typeSel ? ' two' : ''}` }, el('span', { class: 'il', text: '譜面' }), diffSel, typeSel) : null,
      row('檔名', name));

    // ---- 成績: the achievement (and the number as the screen showed it), the judgments, the other player's
    const ach = achField(i.ach, '達成率', (v) => { s.info = { ...(s.info || {}), ach: v, achSure: true, hand: true, achHand: true }; });
    const other = rival(s) ? i.sides[1 - s.rec.duo.me] : null;
    const crop = i.crop ? (() => { const c = el('canvas', { class: 'sc-crop', width: i.crop.width, height: i.crop.height, title: '結算畫面上的數字' }); c.getContext('2d').drawImage(i.crop, 0, 0); return c; })() : null;
    const unsure = i.ach != null && !achOk(s), doubt = unsure && !!achDoubt(s);
    const jd = (x, who) => el('div', { class: `jd${x && x.counts ? (x.sure ? '' : ' unsure') : ' unread'}`, title: [who, x && x.counts && !x.sure ? '讀得不太確定' : null].filter(Boolean).join('・') || null }, ...JUDGE.map(([k, label, cls]) => el('span', { class: `j-${cls}` }, el('i', { text: label }), el('b', { text: x && x.counts && x.counts[k] != null ? String(x.counts[k]) : '–' }))));
    const fact = (label, value) => el('span', {}, el('i', { text: label }), el('b', { text: value }));
    const facts = r ? [r.combo != null ? fact('MAX COMBO', `${r.combo}${r.total ? ` / ${r.total}` : ''}`) : null, r.dx != null ? fact('DX 分數', `${r.dx}${r.dxMax ? ` / ${r.dxMax}` : ''}`) : null,
      r.best != null ? fact('MY BEST', `${r.best.toFixed(4)}%`) : null, r.track ? fact('TRACK', `${r.track}${r.clear ? '・CLEAR' : ''}`) : null].filter(Boolean) : [];
    const rank = i.ach != null && HAS ? MaiSongs.rank(i.ach) : '';
    const secScore = sec('成績', i.ach == null ? '沒有讀到' : rank,
      row(other ? '我的' : '達成率', ach, el('span', { class: 'sc-unit', text: '%' }), ...marksOf(s), crop),
      unsure ? el('div', { class: 'irow t' }, el('span', { class: 'il' }), el('span', { class: 'inote warn' }, doubt ? '和結算對不上 ' : '讀得不太確定 ', el('button', { type: 'button', class: 'link-btn', text: '數字沒錯', onclick: () => { Object.assign(s.info, { achSure: true, hand: true }); soon(); } }))) : null,
      other ? row('對手', pick('另一位玩家的難度', other.diff, [['', '難度？'], ...MaiSongs.ORDER.filter((df) => !song || sheets.some((x) => x.d === df)).map((df) => [df, MaiSongs.DIFF[df].label])], (v) => { other.diff = v || null; other.hand = true; }),
        achField(other.ach, '另一位玩家的達成率', (v) => Object.assign(other, { ach: v, achSure: true, hand: true })), el('span', { class: 'sc-unit', text: '%' })) : null,
      r || (other && other.res) || i.ach != null ? jd(r, other ? '我的' : null) : null,
      other && (r || other.res) ? jd(other.res, '對手') : null,
      facts.length ? el('div', { class: 'facts' }, ...facts) : null);

    // ---- 原曲: what was found, another one (the candidates, a file, a YouTube link), its timing
    const busy = !!a && (a.state === 'find' || a.state === 'fetch' || a.state === 'align'), ok = !!(a && a.state === 'ok');
    const src = ok && a.src ? el('div', { class: 'sc-src', title: a.src.title }, el('b', { text: a.src.title }), el('small', { text: a.src.channel || '' }))
      : el('div', { class: `sc-src muted${busy ? ' busy' : ''}` }, busy ? el('span', { class: 'spinner' }) : null, a ? a.msg || (busy ? '尋找中…' : '沒有原曲') : song ? '還沒有找' : '先選好是哪首歌');
    const pickFile = el('input', { type: 'file', accept: 'audio/*,video/*,.mp3,.m4a,.flac,.wav,.ogg,.opus', hidden: true });
    pickFile.addEventListener('change', () => { const f = pickFile.files[0]; if (f) useFile(s, f); pickFile.value = ''; });
    const cands = (a && a.cands) || [];
    const others = pick('換一個原曲', '', [['', cands.length ? `換一個（${cands.length} 個）` : '沒有其他的'], ...cands.map((c, k) => [String(k), `${c.title}（${c.channel}）`])], (v) => { if (v !== '' && cands[+v]) useSource(s, cands[+v]); }, !cands.length);
    const link = el('input', { class: 'sc-link', type: 'url', placeholder: 'YouTube 網址，按 Enter', 'aria-label': '原曲的 YouTube 網址', spellcheck: 'false', autocomplete: 'off' });
    link.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key !== 'Enter' || e.isComposing) return;
      const m = /(?:youtu\.be\/|[?&]v=|\/(?:live|shorts|embed)\/)([\w-]{11})/.exec(link.value);
      if (!m) { toast('這不是 YouTube 影片的網址'); return; }
      link.blur();
      useSource(s, { id: m[1], title: link.value.trim(), channel: 'YouTube', kind: 'other' });
    });
    // (not lined up by itself: placed by hand, then moved on 對時's waveforms)
    const byHand = a && a.state === 'none' && a.blob && a.pk;
    const secAudio = HAS && onServer ? sec('原曲', ok ? '已對齊' : busy ? '' : '沒有', src,
      row('來源', others, el('button', { type: 'button', class: 'btn small', text: '用我的檔案…', onclick: () => pickFile.click(), disabled: !song && !a }), pickFile),
      row('連結', link),
      ok ? row('對時', el('b', { class: 'sc-off', text: fmtMs(a.nudge || 0), title: '原曲比自動對準的位置晚多少（負的是早）' }),
        el('button', { type: 'button', class: 'btn small', text: '看波形', title: '在下面的「對時」看兩邊的波形', onclick: () => { S.tab = 'sync'; renderBtm(); drawAll(); } }),
        el('button', { type: 'button', class: 'btn small', text: '▶ 試聽', onclick: () => tryListen(s) })) : null,
      byHand ? row('對時', el('button', { type: 'button', class: 'btn small', text: '手動對齊', onclick: () => { placeByHand(s); S.tab = 'sync'; soon(); } })) : null) : null;

    // ---- 遊戲音效: what will be laid over this song, and whether the cabinet's own was heard in the recording
    const fx = [];
    if (!onServer || S.sfxOk === false) fx.push(el('p', { class: 'inote', text: '這裡沒有遊戲音效的檔案' }));
    else if (S.out.sfx === false) fx.push(el('p', { class: 'inote', text: '已經在「匯出」關掉' }));
    else if (!d || !sfxGot) fx.push(el('p', { class: 'inote', text: s.cueFail >= 2 ? '聽不出來，匯出時會再試一次' : '正在聽錄影裡的音效…' }));
    else {
      const of = (kind) => plan.find((c) => c.kind === kind), jg = of('jingle'), en = of('end'), bg = of('bgm'), mark = markOf(s);
      const auto = jingleOf(s.rec), autoName = auto ? SFX.jingles.find((j) => j.k === auto).name : '不放';
      fx.push(row('開場', pick('開場音樂', s.jg || 'auto', [['auto', `自動（${autoName}）`], ...SFX.jingles.filter((j) => sfxGot[j.file]).map((j) => [j.k, j.name]), ['off', '不放']], (v) => { s.jg = v === 'auto' ? null : v; })));
      fx.push(note('', jg ? (jg.heard ? `錄影裡聽到了${jg.weak ? '（比較小聲）' : ''}，疊在 ${fmtTc(jg.at)}` : `錄影裡沒聽到，照時間放在 ${fmtTc(jg.at)}`) : s.jg === 'off' ? '這首不放' : !s.jg && !auto ? '整支錄影都沒聽到開場音樂，不放' : s.trimmed ? '從重來的地方開始，沒有開場' : '這一段放不下（開頭留得不夠）', jg && jg.heard ? 'heard' : ''));
      // (the count-in: the chart's own clicks, or 4 beats on its grid; the step 3 setting for every song)
      const ct = plan.filter((c) => c.kind === 'count'), co = countOf(s), cntOff = S.out.count === false || !sfxGot[CNT.file];
      fx.push(row('倒數', pick('倒數', s.cnt === 'off' ? 'off' : 'auto', [['auto', co.times ? `自動（${co.own ? '譜面的倒數' : `4 拍・BPM ${+co.bpm.toFixed(1)}`}）` : '自動'], ['off', '不放']], (v) => { s.cnt = v === 'off' ? 'off' : null; }, cntOff)));
      fx.push(note('', ct.length ? `${co.own ? '譜面本身的倒數' : '照原曲的拍子'}，從 ${fmtTc(ct[0].at)} 開始` : !sfxGot[CNT.file] ? '這裡沒有 click 的音效檔' : S.out.count === false ? '已經在「匯出」關掉' : s.cnt === 'off' ? '這首不放' : co.why || '這一段放不下（開頭剪掉了）'));
      fx.push(note('結尾', en ? `${en.name}：聽到了，疊在 ${fmtTc(en.at)}` : !mark ? (r && r.counts ? '沒有（不是 FULL COMBO）' : '沒有（沒讀到判定）') : !SFX.ends.some((x) => sfxGot[x.k]) ? '這裡沒有這個音效的檔案' : `${mark === 'ap' ? 'ALL PERFECT' : 'FULL COMBO'}，但錄影裡沒聽到，不放`, en ? 'heard' : ''));
      fx.push(note('結算', bg ? `${bg.name}：${bg.heard ? '聽到了，疊在' : '沒聽到，照時間放在'} ${fmtTc(bg.at)}` : '這一段沒有結算畫面', bg && bg.heard ? 'heard' : ''));
    }
    const secFx = sec('遊戲音效', onServer && S.sfxOk !== false ? SFX.name : null, ...fx);

    // ---- 檢查
    const checks = checksOf(s), bad = checks.filter((c) => c.cls === 'bad').length;
    const reading = s.rec.recog === 'run' || s.rec.recog === 'wait';
    const secChk = sec('檢查', bad ? `${bad} 項要看` : reading ? '辨識中' : '沒有問題', el('ul', { class: 'chk' }, ...checks.map((c) => el('li', { class: c.cls || null }, el('span', { text: c.text })))));

    card.replaceChildren(
      el('div', { class: 'ihead' }, el('b', { text: `第 ${n} 首` }), el('span', { class: 'ihead-sub', text: range }),
        el('button', { type: 'button', class: 'icon-btn insp-x', 'aria-label': '關閉', text: '×', onclick: closeCard })),
      el('div', { class: 'ibody' }, secSong, secScore, secAudio, secFx, secChk));
    $('.ibody', card).scrollTop = top;
  }
  // the clean audio's timing by 10 or 50 ms
  function nudgeBy(s, dt) {
    if (!s.audio || s.audio.state !== 'ok') return;
    s.audio.nudge = Math.round(((s.audio.nudge || 0) + dt) * 1000) / 1000;
    tlShowOff(); drawTimeline(); drawOv();
    if (S.preview && !vid.paused) previewSync();
  }
  // −50 −10 +12 ms +10 +50 ▶ 試聽
  const syncCtl = (s) => [
    ...[-0.05, -0.01].map((dt) => el('button', { type: 'button', class: 'btn small', text: `−${-dt * 1000}`, 'aria-label': `提早 ${-dt * 1000} 毫秒`, onclick: () => nudgeBy(s, dt) })),
    el('b', { class: 'sc-off', text: fmtMs(s.audio.nudge || 0), title: '原曲比自動對準的位置晚多少（負的是早）' }),
    ...[0.01, 0.05].map((dt) => el('button', { type: 'button', class: 'btn small', text: `+${dt * 1000}`, 'aria-label': `延後 ${dt * 1000} 毫秒`, onclick: () => nudgeBy(s, dt) })),
    el('button', { type: 'button', class: 'btn small', text: '▶ 試聽', onclick: () => tryListen(s) })];

  // ---------- the bottom panel: 修剪 (the two ends' frames) or 對時 (both waveforms), over the whole recording ----------
  const tlPanel = $('#tlPanel');
  let btmKey = '';
  function renderBtm() {
    const s = selSong(), a = s && s.audio, sync = S.tab === 'sync', ok = !!(a && a.state === 'ok'), head = $('#btmHead');
    for (const b of $$('.ptab[data-tab]')) { const on = (b.dataset.tab === 'sync') === sync; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
    $('#edges').hidden = sync; tlPanel.hidden = !sync;
    if (!sync) {
      if (btmKey) { btmKey = ''; head.replaceChildren(); }
      setText(head, s ? `${titleOf(s)}・長度 ${fmtDur(s.end - s.start)}` : '');
      return;
    }
    // (its buttons made again only when what they're for has changed: a button replaced under the pointer loses its click)
    const key = [s ? s.id : 0, a ? a.state : '', ok && a.pk ? 1 : 0, a && a.blob && a.pk ? 1 : 0].join('|');
    if (key !== btmKey) {
      btmKey = key;
      const wave = ok && a.pk && a.al;
      head.replaceChildren(...(ok ? [...syncCtl(s), ...(wave ? [el('span', { class: 'tlp-gap' }), ...tlTools()] : [])] : []));
      const busy = a && (a.state === 'find' || a.state === 'fetch' || a.state === 'align');
      tlPanel.replaceChildren(wave ? timelineFor(s) : el('p', { class: 'tl-none', text: !s ? '先選一首歌' : ok ? '這個原曲沒有波形可以看：用右上的按鈕一次調 10 或 50 毫秒' : busy ? '原曲準備中…'
        : a && a.state === 'none' && a.blob && a.pk ? '這個原曲自動對不上：在「原曲」按「手動對齊」，再回來這裡拖' : '這首沒有原曲，不用對時' }));
    }
    tlShowOff();
    drawTimeline();
  }
  for (const b of $$('.ptab[data-tab]')) b.addEventListener('click', () => { S.tab = b.dataset.tab; renderBtm(); drawAll(); });

  // ---------- the clean audio's timing by eye: both waveforms, the clean one dragged into place ----------
  // (Bluetooth headphones play late, and by different amounts: listening can't tell 30 ms, the waveforms can.) Two
  // lanes on the recording's time: its own sound, and the clean audio where it now plays. Drag the clean lane (or
  // ← → when the timeline has focus: 1 ms, Shift 10 ms) to move it; drag the recording's lane to look along it; the
  // wheel (a pinch) zooms, a sideways swipe moves along. View: { c: the time in the middle, span: seconds across }.
  const TL = { el: null, cv: null, s: null, al: null, view: null, drag: null, hover: null };
  // the zoom and where to look (the panel's head)
  function tlTools() {
    const btn = (text, label, run) => el('button', { type: 'button', class: 'btn small ghost', text, title: label, 'aria-label': label, onclick: run });
    return [el('span', { class: 'tl-hint', text: '拖曳「原曲」對齊「錄影」的波形・滾輪縮放' }),
      btn('－', '縮小', () => tlZoom(2)), btn('＋', '放大', () => tlZoom(0.5)),
      btn('第一個音', '看原曲的第一個音', () => { TL.view.c = firstSound(TL.s); drawTimeline(); }),
      btn('播放位置', '看螢幕目前播到的地方', () => { TL.view.c = nowT(); drawTimeline(); })];
  }
  function timelineFor(s) {
    if (!TL.el) {
      const cv = el('canvas', { class: 'tl-cv', tabindex: '0', 'aria-label': '對時的時間軸：拖曳「原曲」那一條對齊上面的波形，左右鍵微調 1 毫秒（Shift 10 毫秒）' });
      TL.cv = TL.el = cv;
      cv.addEventListener('pointerdown', tlDown);
      cv.addEventListener('pointermove', tlMove);
      cv.addEventListener('pointerup', tlUp);
      cv.addEventListener('pointercancel', tlUp);
      cv.addEventListener('pointerleave', () => { TL.hover = null; if (!TL.drag) drawTimeline(); });
      cv.addEventListener('wheel', tlWheel, { passive: false });
      cv.addEventListener('keydown', tlKey);
    }
    // (another song, or another source for this one: back to its first sound)
    if (TL.s !== s || !TL.view || TL.al !== s.audio.al) TL.view = { c: firstSound(s), span: 3 };
    TL.s = s; TL.al = s.audio.al;
    return TL.el;
  }
  // the recording's time of the clean audio's first sound (where its waveform first gets loud)
  function firstSound(s) {
    const a = s.audio, ref = a.pk.ref;
    let i = 0;
    while (i < ref.length && ref[i] < 64) i++;
    return a.al.offset + (a.nudge || 0) + i * a.pk.bin;
  }
  function tlZoom(k, at) {
    const v = TL.view, x = at == null ? v.c : at;
    const span = clamp(v.span * k, 0.08, 40);
    v.c = x + (v.c - x) * (span / v.span); v.span = span;
    drawTimeline();
  }
  const tlLanes = (h) => { const rh = 18, lh = (h - rh - 6) / 2; return { rec: [0, lh], ref: [lh + 6, lh], ruler: h - rh }; };
  function tlAt(e) { const r = TL.cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height }; }
  function tlDown(e) {
    const s = TL.s, a = s && s.audio;
    if (!a || a.state !== 'ok') return;
    const p = tlAt(e), L = tlLanes(p.h), onRef = p.y >= L.ref[0] && p.y < L.ref[0] + L.ref[1];
    TL.drag = { mode: onRef ? 'shift' : 'pan', x0: p.x, nudge0: a.nudge || 0, c0: TL.view.c, moved: false };
    TL.cv.setPointerCapture(e.pointerId);
    TL.cv.classList.toggle('shifting', onRef);
    e.preventDefault();
    TL.cv.focus({ preventScroll: true });
  }
  function tlMove(e) {
    const p = tlAt(e), d = TL.drag, s = TL.s, L = tlLanes(p.h);
    TL.hover = p.x;
    if (!d) TL.cv.style.cursor = p.y >= L.ref[0] && p.y < L.ref[0] + L.ref[1] ? 'ew-resize' : 'grab';
    if (!d || !s || !s.audio) { drawTimeline(); return; }
    const dt = ((p.x - d.x0) / p.w) * TL.view.span;
    if (Math.abs(p.x - d.x0) > 2) d.moved = true;
    if (d.mode === 'shift') { s.audio.nudge = Math.round((d.nudge0 + dt) * 2000) / 2000; tlShowOff(); }
    else TL.view.c = d.c0 - dt;
    drawTimeline();
  }
  function tlUp() {
    const d = TL.drag;
    TL.drag = null;
    if (TL.cv) TL.cv.classList.remove('shifting');
    if (d && d.mode === 'shift' && d.moved) { if (S.preview && !vid.paused) previewSync(); soon(); }
  }
  function tlWheel(e) {
    e.preventDefault();
    const p = tlAt(e), v = TL.view;
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { v.c += (e.deltaX / p.w) * v.span; drawTimeline(); return; }
    tlZoom(e.deltaY > 0 ? 1.2 : 1 / 1.2, v.c + (p.x / p.w - 0.5) * v.span);
  }
  function tlKey(e) {
    const s = TL.s;
    if (e.key === 'Escape') return;
    e.stopPropagation();
    if (!s || !s.audio || s.audio.state !== 'ok') return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      s.audio.nudge = Math.round(((s.audio.nudge || 0) + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 0.01 : 0.001)) * 2000) / 2000;
      tlShowOff(); drawTimeline();
      clearTimeout(TL.keyT); TL.keyT = setTimeout(() => { if (S.preview && !vid.paused) previewSync(); soon(); }, 400);
    } else if (e.key === '+' || e.key === '=') { e.preventDefault(); tlZoom(0.5); }
    else if (e.key === '-' || e.key === '_') { e.preventDefault(); tlZoom(2); }
  }
  // the "+12 ms" shown in the inspector and over the waveforms (neither is drawn again under the pointer)
  function tlShowOff() { const s = selSong(); if (s && s.audio) for (const b of $$('#step2 .sc-off')) setText(b, fmtMs(s.audio.nudge || 0)); }
  function drawTimeline() {
    const s = TL.s, cv = TL.cv;
    if (!s || !cv || !cv.isConnected || !s.audio || !s.audio.pk || !s.audio.al) return;
    const a = s.audio, pk = a.pk, v = TL.view, dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth, h = cv.clientHeight;
    if (!w || !h) return;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const L = tlLanes(h), t0 = v.c - v.span / 2, pps = w / v.span, off = a.al.offset + (a.nudge || 0);
    const ink = '#8f8f8f', accent = '#d9638c', line = '#3a3a3a';
    // a lane: its background, then the waveform (mirrored), each pixel the loudest of its bins
    const lane = (pks, base, [y, lh], color, label) => {
      g.fillStyle = '#161616'; g.fillRect(0, y, w, lh);
      g.fillStyle = color;
      const mid = y + lh / 2;
      for (let x = 0; x < w; x++) {
        const i0 = Math.floor((t0 + x / pps - base) / pk.bin), i1 = Math.max(i0 + 1, Math.floor((t0 + (x + 1) / pps - base) / pk.bin));
        if (i1 <= 0 || i0 >= pks.length) continue;
        let m = 0;
        for (let i = Math.max(0, i0); i < Math.min(pks.length, i1); i++) if (pks[i] > m) m = pks[i];
        const hh = Math.max(0.5, (m / 255) * (lh / 2 - 2));
        g.fillRect(x, mid - hh, 1, hh * 2);
      }
      const fs = lh < 24 ? 10 : 11;
      g.font = `${fs}px system-ui, sans-serif`; g.textBaseline = 'top';
      const tw = g.measureText(label).width;
      g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(2, y + 2, tw + 8, fs + 4);
      g.fillStyle = '#cfcfcf'; g.fillText(label, 6, y + 4);
    };
    lane(pk.rec, pk.t0, L.rec, ink, '錄影');
    lane(pk.ref, off, L.ref, accent, '原曲');
    // the ruler: ticks at a step that leaves room for the labels
    const steps = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10], step = steps.find((x) => x * pps >= 70) || 10;
    g.fillStyle = line; g.fillRect(0, L.ruler, w, 1);
    g.fillStyle = '#7a7a7a'; g.font = '10px system-ui, sans-serif'; g.textBaseline = 'top';
    for (let t = Math.ceil(t0 / step) * step; t < t0 + v.span; t += step) {
      const x = Math.round((t - t0) * pps) + 0.5;
      g.fillRect(x, L.ruler, 1, 5);
      const ss = t - Math.floor(t / 60) * 60, label = `${Math.floor(t / 60)}:${ss.toFixed(step < 0.01 ? 3 : step < 0.1 ? 2 : 1).padStart(step < 0.01 ? 6 : step < 0.1 ? 5 : 4, '0')}`;
      g.fillText(label, x + 3, L.ruler + 5);
    }
    // the play's start, and a line under the pointer across both lanes (to compare their peaks)
    if (s.play && s.play.cut != null) {
      const x = (s.play.cut - t0) * pps;
      if (x >= 0 && x <= w) { g.fillStyle = 'rgba(255,255,255,.45)'; g.fillRect(Math.round(x), 0, 1, L.ruler); }
    }
    if (TL.hover != null) { g.fillStyle = 'rgba(255,255,255,.7)'; g.fillRect(Math.round(TL.hover), 0, 1, L.ruler); }
  }
  // listen: from the music's start (or where the monitor is, inside it) with the clean audio on
  function tryListen(s) {
    const span = cleanSpan(s);
    if (!span) return;
    S.preview = true; renderPreviewBtn();
    const t = nowT();
    seek(t >= span.a && t < span.b - 3 ? t : span.a + 2);
    if (muteBtn && vid.muted) muteBtn.click();
    play();
  }

  // ---------- the clean audio on the monitor: played along with the video (Web Audio), the video's own sound low ----------
  // (and the game's sounds where the export will lay them: what's heard here is what comes out)
  let actx = null, pNode = null, pGain = null, pFx = [], pRun = 0;
  const decoded = new WeakMap();
  function bufferOf(blob) {
    if (!decoded.has(blob)) decoded.set(blob, blob.arrayBuffer().then((b) => actx.decodeAudioData(b)).catch((e) => { decoded.delete(blob); throw e; }));
    return decoded.get(blob);
  }
  function stopPreview() {
    if (pNode) { try { pNode.stop(); } catch {} pNode.disconnect(); pNode = null; }
    for (const n of pFx) { try { n.stop(); } catch {} n.disconnect(); }
    pFx = [];
  }
  function previewSync() {
    stopPreview();
    vid.volume = S.preview ? Math.max(0.05, S.out.live) : 1;
    const s = selSong();
    if (!S.preview || vid.paused || !s) return;
    const span = S.out.clean !== false && s.audio && s.audio.state === 'ok' ? cleanSpan(s) : null, blob = span && s.audio.blob;
    const cues = S.out.sfx !== false && sfxGot ? cuePlan(s, sfxGot) : [];
    if (!span && !cues.length) return;
    if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); pGain = actx.createGain(); pGain.connect(actx.destination); } catch { return; } }
    if (actx.state === 'suspended') actx.resume().catch(() => {});
    const run = ++pRun, rate = () => vid.playbackRate, stale = () => run !== pRun || vid.paused || !S.preview || selSong() !== s;
    if (span) bufferOf(blob).then((buf) => {
      if (stale() || (s.audio && s.audio.blob) !== blob) return;
      const t = vid.currentTime, node = actx.createBufferSource();
      node.buffer = buf; node.playbackRate.value = rate();
      node.connect(pGain);
      // (the clean audio only where it plays in the export: its span)
      const from = Math.max(t, span.a), until = span.b, now = actx.currentTime;
      if (until <= from) return;
      node.start(now + (from - t) / rate(), from - span.offset, until - from);
      pNode = node;
    }, () => {});
    // (the result's music goes round as the export's does: on from the file's second half)
    // (the count-in as loud against the clean audio as the export lays it)
    const ct = cues.filter((c) => c.kind === 'count'), cv = ct.length ? countVol(s, settings(), ct.map((c) => c.at), sfxGain(s)) : 1;
    for (const c of cues) bufferOf(sfxGot[c.file]).then((buf) => {
      if (stale()) return;
      const t = vid.currentTime, until = Math.min(c.end, s.end), from = Math.max(t, c.at), now = actx.currentTime, L = SFX.loop;
      if (until <= from) return;
      const node = actx.createBufferSource(), loop = c.kind === 'bgm' && buf.duration > L;
      node.buffer = buf; node.playbackRate.value = rate();
      if (c.kind === 'count' && cv !== 1) { const g = actx.createGain(); g.gain.value = cv; node.connect(g); g.connect(pGain); pFx.push(g); } else node.connect(pGain);
      let u = from - c.at;
      if (loop) { const end = Math.min(buf.duration, 2 * L); node.loop = true; node.loopStart = end - L; node.loopEnd = end; if (u >= end) u = end - L + ((u - end) % L); }
      else if (u >= buf.duration) return;
      node.start(now + (from - t) / rate(), u);
      node.stop(now + (until - t) / rate());
      pFx.push(node);
    }, () => {});
  }
  vid.addEventListener('play', previewSync);
  vid.addEventListener('pause', stopPreview);
  vid.addEventListener('seeked', () => { if (!vid.paused) previewSync(); });
  vid.addEventListener('ratechange', () => { if (!vid.paused) previewSync(); });
  const cleanBtn = $('#cleanBtn');
  function renderPreviewBtn() {
    if (!cleanBtn) return;
    cleanBtn.hidden = !onServer;
    cleanBtn.classList.toggle('on', !!S.preview);
    cleanBtn.setAttribute('aria-pressed', String(!!S.preview));
    cleanBtn.title = S.preview ? '成品聲音：開（原曲和遊戲音效疊在錄影上，和匯出的一樣）' : '成品聲音：關（現在聽到的是錄影原本的聲音）';
  }
  if (cleanBtn) cleanBtn.addEventListener('click', () => { S.preview = !S.preview; renderPreviewBtn(); if (!vid.paused) previewSync(); else { stopPreview(); vid.volume = S.preview ? Math.max(0.05, S.out.live) : 1; } });
  // (the row's checkbox focused again after the list is rebuilt, else the add button: a keyboard keeps its place)
  function focusRow(s) {
    const b = s && $(`.song[data-id="${s.id}"] input[type=checkbox]`);
    (b || $('#addSong')).focus({ preventScroll: true });
  }
  function removeSong(s) {
    if (cardFor === s) closeCard();
    const songs = songsOf(s.rec), i = songs.indexOf(s), n = numberOf(s), next = songs[i + 1] || songs[i - 1];
    S.songs = S.songs.filter((x) => x !== s);
    if (S.sel === s.id) { S.sel = next ? next.id : null; recenter(next); }
    renderEdit();
    focusRow(next);
    toast(`刪除了第 ${n} 首`, 6000, { label: '復原', run: () => {
      // (not when its recording is gone, or another song now covers that time)
      if (!S.recs.includes(s.rec) || songsOf(s.rec).some((x) => x.start < s.end && x.end > s.start)) { toast('已經不能復原了'); return; }
      S.songs.push(s);
      if (S.step === 2) { pickSong(s); focusRow(s); } else { S.sel = s.id; render(); }
    } });
  }
  $('#addSong').addEventListener('click', () => {
    const rec = S.cur;
    if (!rec || !rec.info) return;
    const t = nowT(), songs = songsOf(rec), next = songs.find((s) => s.start > t), prev = [...songs].reverse().find((s) => s.start <= t);
    if (prev && t < prev.end) { toast(`這裡已經是第 ${numberOf(prev)} 首了`); pickSong(prev, t); return; }
    const start = Math.max(t, prev ? prev.end + 0.5 : 0), end = Math.min(start + 150, next ? next.start - 0.5 : rec.info.duration);
    if (end - start < 5) { toast('這裡沒有空間加一首'); return; }
    const s = { id: nextId++, rec, start, end, ev: {}, play: null, sure: true, flags: [], on: true, name: '', lock: { s: true, e: true }, info: null, audio: null };
    S.songs.push(s);
    pickSong(s);
    toast(`加了第 ${numberOf(s)} 首：把結尾拉到結算畫面離開之前`);
  });

  // a song's start or end moved by hand: kept inside the recording and its neighbours, at least 5 s long
  function bounds(song) {
    const songs = songsOf(song.rec), i = songs.indexOf(song), dur = song.rec.info ? song.rec.info.duration : Infinity;
    return { min: i > 0 ? songs[i - 1].end + 0.2 : 0, max: i < songs.length - 1 ? songs[i + 1].start - 0.2 : dur };
  }
  function setEdge(song, which, t, learn) {
    const b = bounds(song);
    if (which === 'start') song.start = clamp(t, b.min, song.end - 5);
    else song.end = clamp(t, song.start + 5, b.max);
    song.lock[which === 'start' ? 's' : 'e'] = true;
    song.sure = true;
    if (learn && MD.ruleFrom) {
      try { S.pending = { which, r: MD.ruleFrom(song, which, which === 'start' ? song.start : song.end), from: song }; } catch { S.pending = null; }
    }
  }
  function placeByRule(song, rule) {
    if (!MD.place) return;
    const r = { s: song.lock.s ? null : rule.s, e: song.lock.e ? null : rule.e };
    if (!r.s && !r.e) return;
    try { const p = MD.place(song, r, bounds(song)); if (p && Number.isFinite(p.start) && Number.isFinite(p.end)) { song.start = p.start; song.end = p.end; } } catch {}
  }
  // the rule a handle made, offered for the others
  const REF = { T0: '曲名畫面出現', P0: '音樂開始', P1: '音樂結束', R0: '結算畫面出現', R1: '結算畫面離開' };
  function ruleText(which, r) {
    if (!r || !REF[r.ref]) return '';
    const d = Math.abs(r.d) < 0.05 ? 0 : r.d;
    return `${which === 'start' ? '開頭' : '結尾'}：${REF[r.ref]}${d === 0 ? '時' : d < 0 ? `前 ${(-d).toFixed(1)} 秒` : `後 ${d.toFixed(1)} 秒`}`;
  }
  function renderRule() {
    const p = S.pending, bar = $('#ruleBar');
    const others = p ? S.songs.filter((s) => s !== p.from && !s.lock[p.which === 'start' ? 's' : 'e']).length : 0;
    bar.hidden = !p || !others || !ruleText(p.which, p.r);
    if (bar.hidden) return;
    $('#ruleText').replaceChildren(el('b', { text: ruleText(p.which, p.r) }));
    setText($('#ruleApply'), `其他 ${others} 首也這樣`);
  }
  $('#ruleApply').addEventListener('click', () => applyRule());
  function applyRule() {
    const p = S.pending;
    if (!p) return 0;
    S.rule[p.which === 'start' ? 's' : 'e'] = p.r;
    saveRule();
    let n = 0;
    for (const s of S.songs) {
      if (s === p.from || s.lock[p.which === 'start' ? 's' : 'e']) continue;
      placeByRule(s, p.which === 'start' ? { s: p.r, e: null } : { s: null, e: p.r });
      n++;
    }
    S.pending = null;
    if (phone) return n;
    recenter(selSong());
    renderEdit();
    toast(`其他 ${n} 首也調好了，下次的影片也會這樣`);
    return n;
  }

  // ---------- the monitor ----------
  const playBtn = $('#playBtn'), muteBtn = $('#muteBtn');
  let stopAt = null, raf = 0;
  function loadMonitor(rec) {
    pause();
    if (!rec) { $('#monOff').hidden = true; vid.removeAttribute('src'); vid.load(); return; }
    if (!rec.url) rec.url = URL.createObjectURL(rec.file);
    if (vid.getAttribute('src') !== rec.url) { $('#monOff').hidden = true; vid._want = null; vid._tries = 0; vid.src = rec.url; vid.load(); }
  }
  // a file the player gave up on (Safari can, short of memory, or as its player starts up): loaded again twice, then
  // the monitor says it can't — the strips still show the frames
  vid.addEventListener('error', () => {
    const src = vid.getAttribute('src');
    if (!src) return;
    if ((vid._tries = (vid._tries || 0) + 1) <= 2) { const t = nowT(); setTimeout(() => { if (vid.getAttribute('src') === src) { vid._want = t; vid.src = src; vid.load(); } }, 400 * vid._tries); return; }
    $('#monOff').hidden = false;
  });
  vid.addEventListener('loadeddata', () => { if (!vid.videoWidth) $('#monOff').hidden = false; seekDone(); });
  vid.addEventListener('loadedmetadata', () => seekDone());
  vid.addEventListener('seeked', () => { seekDone(); paintTime(); });
  vid.addEventListener('timeupdate', () => { if (!raf) paintTime(); });
  vid.addEventListener('play', () => { playBtn.classList.add('on'); playBtn.setAttribute('aria-label', '暫停'); loop(); });
  vid.addEventListener('pause', () => { playBtn.classList.remove('on'); playBtn.setAttribute('aria-label', '播放'); stopAt = null; paintTime(); });
  // one seek at a time (dragging a handle doesn't pile seeks up): the latest kept for when the one in flight is done —
  // and for when the file has loaded, as Safari drops a seek made before that
  function seek(t) {
    if (!Number.isFinite(t)) return;
    t = Math.max(0, t);
    if (vid.seeking || vid.readyState < 1) { vid._want = t; paintTime(t); return; }
    if (Math.abs(vid.currentTime - t) > 0.001) vid.currentTime = t;
    paintTime(t);
  }
  function seekDone() { if (vid._want != null && !vid.seeking && vid.readyState >= 1) { const t = vid._want; vid._want = null; if (Math.abs(vid.currentTime - t) > 0.001) vid.currentTime = t; } }
  const nowT = () => (vid._want != null ? vid._want : vid.currentTime || 0);
  function play() { if (!vid.getAttribute('src')) return; const p = vid.play(); if (p && p.catch) p.catch(() => {}); }
  function pause() { stopAt = null; if (!vid.paused) vid.pause(); }
  function loop() {
    cancelAnimationFrame(raf);
    const step = () => {
      if (vid.paused) { raf = 0; return; }
      if (stopAt != null && vid.currentTime >= stopAt) { const t = stopAt; pause(); seek(t); raf = 0; return; }
      paintTime();
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }
  playBtn.addEventListener('click', () => (vid.paused ? play() : pause()));
  muteBtn.addEventListener('click', () => { vid.muted = !vid.muted; muteBtn.classList.toggle('on', !vid.muted); muteBtn.setAttribute('aria-label', vid.muted ? '開啟聲音' : '關掉聲音'); });
  $('#seeStart').addEventListener('click', () => { const s = selSong(); if (!s) return; seek(s.start); stopAt = s.start + Math.min(6, s.end - s.start); play(); });
  $('#seeEnd').addEventListener('click', () => { const s = selSong(); if (!s) return; seek(Math.max(s.start, s.end - 6)); stopAt = s.end; play(); });
  $('#setIn').addEventListener('click', () => setAtPlayhead('start'));
  $('#setOut').addEventListener('click', () => setAtPlayhead('end'));
  function setAtPlayhead(which) {
    const s = selSong();
    if (!s) return;
    setEdge(s, which, nowT(), true);
    recenter(s);
    renderEdit();
  }
  // the time, the fade the clip will have there, and where the playhead is on the strips and the recording
  function paintTime(t = nowT()) {
    setText($('#tc'), fmtTc(t));
    const s = selSong(), tag = $('#monTag'), fade = $('#monFade');
    if (!s) { fade.style.opacity = 0; setText(tag, ''); }
    else if (t < s.start - 0.02 || t > s.end + 0.02) {
      fade.style.opacity = 0.55; tag.classList.add('out');
      setText(tag, `不在${titleOf(s)}裡`);
    } else {
      // the fade as the clip will have it — while it plays; paused, never so dark the frame can't be seen
      const F = fadeLen(), a = F > 0 ? clamp(Math.min((t - s.start) / F, (s.end - t) / F), 0, 1) : 1;
      fade.style.opacity = Math.min(1 - a, vid.paused ? 0.25 : 1).toFixed(3); tag.classList.remove('out');
      setText(tag, `${titleOf(s)}・${fmtTc(t - s.start)} / ${fmtTc(s.end - s.start)}`);
    }
    for (const st of STRIPS) placePh(st, t);
    placeOvPh(t);
  }

  // ---------- the two ends: the frames around a song's start and end, a handle on each ----------
  // Each strip shows a window of time (about 30 px a second) around its handle: the frame of each second as a slice
  // from its middle (where the screen usually is), what's outside the clip dimmed, the fade, what detect saw.
  const STRIPS = [{ which: 'start', el: $('#stripIn'), t0: 0, W: 16 }, { which: 'end', el: $('#stripOut'), t0: 0, W: 16 }];
  for (const st of STRIPS) { st.cv = $('canvas', st.el); st.handle = $('.handle', st.el); st.ph = $('.ph', st.el); }
  const valueOf = (song, which) => (which === 'start' ? song.start : song.end);
  function recenter(song, only) {
    if (!song) return;
    for (const st of STRIPS) {
      if (only && st.which !== only) continue;
      const w = st.el.clientWidth || 600;
      st.W = clamp(w / 30, 8, 30);
      const v = valueOf(song, st.which);
      // the start shows a little more of what comes after it (the track start screen), the end of what came before
      st.t0 = v - st.W * (st.which === 'start' ? 0.4 : 0.6);
    }
  }
  const EVL = { T0: '曲名', P0: '♪', P1: '♪ 停', R0: '結算', R1: '離開' };
  function drawStrip(st) {
    const cv = st.cv, dpr = Math.min(2, window.devicePixelRatio || 1), W = st.el.clientWidth, H = st.el.clientHeight;
    if (!W || !H) return;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#12141a'; g.fillRect(0, 0, W, H);
    const s = selSong();
    if (!s) { st.handle.hidden = true; return; }
    const rec = s.rec, pps = W / st.W, x = (t) => (t - st.t0) * pps, T = rec.f && rec.f.times;
    // the frames
    if (T && rec.th) {
      let i = Math.max(0, sampleAt(rec, st.t0) - 1);
      for (; i < T.length && T[i] < st.t0 + st.W + 1; i++) {
        const a = thumbAt(rec, i);
        if (!a) continue;
        const x0 = x(T[i]), x1 = i + 1 < T.length ? x(T[i + 1]) : x0 + pps, tw = Math.max(2, x1 - x0);
        // a slice from the middle of the frame, as wide as the second is on the strip
        const sh = a[4], sw = Math.min(a[3], sh * (tw / H));
        g.drawImage(a[0], a[1] + (a[3] - sw) / 2, a[2], sw, sh, x0, 0, tw + 0.5, H);
      }
    } else if (rec.f && rec.f.audio) {
      // no pictures: the sound's loudness
      const au = rec.f.audio, hz = au.hz;
      g.fillStyle = 'rgba(255,255,255,.28)';
      for (let px = 0; px < W; px += 2) {
        const k = Math.floor((st.t0 + px / pps) * hz);
        if (k < 0 || k >= au.n) continue;
        const v = clamp((au.rms[k] + 60) / 60, 0, 1) * (H - 8);
        g.fillRect(px, (H - v) / 2, 1.5, v);
      }
    }
    // seconds
    g.fillStyle = 'rgba(255,255,255,.55)';
    for (let t = Math.ceil(st.t0); t < st.t0 + st.W; t++) g.fillRect(x(t), H - (t % 5 === 0 ? 7 : 4), 1, t % 5 === 0 ? 7 : 4);
    // outside the clip, and the fade
    const v = valueOf(s, st.which), xv = x(v), F = fadeLen();
    g.fillStyle = 'rgba(8,10,14,.66)';
    if (st.which === 'start') g.fillRect(0, 0, Math.max(0, xv), H); else g.fillRect(xv, 0, Math.max(0, W - xv), H);
    if (F > 0) {
      const xf = st.which === 'start' ? xv + F * pps : xv - F * pps, gr = g.createLinearGradient(xv, 0, xf, 0);
      gr.addColorStop(0, 'rgba(0,0,0,.8)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(Math.min(xv, xf), 0, Math.abs(xf - xv), H);
    }
    // what detect saw: labels on top, the snap points as ticks at the bottom
    g.font = '600 11px -apple-system, "PingFang TC", "Noto Sans TC Web", "Noto Sans TC", sans-serif';
    g.textBaseline = 'top';
    const evs = Object.keys(EVL).map((k) => [k, s.ev && s.ev[k]]).filter(([, tv]) => tv != null && tv >= st.t0 && tv <= st.t0 + st.W).sort((a, b) => a[1] - b[1]);
    let free = [-1e9, -1e9];   // where each of the two label rows is free from
    for (const [k, tv] of evs) {
      const xe = x(tv), label = EVL[k], tw = g.measureText(label).width + 10, lx = Math.min(W - tw - 2, Math.max(2, xe + 3));
      const row = lx >= free[0] ? 0 : lx >= free[1] ? 1 : 0, ly = 3 + row * 19;
      free[row] = lx + tw + 3;
      g.fillStyle = 'rgba(255,255,255,.9)'; g.fillRect(xe - 0.5, 0, 1, H);
      g.fillStyle = 'rgba(255,255,255,.92)';
      roundRect(g, lx, ly, tw, 16, 4); g.fill();
      g.fillStyle = '#12141a'; g.fillText(label, lx + 5, ly + 2);
    }
    const snaps = rec.det && rec.det.snaps;
    if (snaps) { g.fillStyle = 'rgba(255,200,215,.9)'; for (const tv of snaps) if (tv >= st.t0 && tv <= st.t0 + st.W) g.fillRect(x(tv) - 1, H - 3, 2, 3); }
    st.handle.hidden = false;
    st.handle.style.left = `${xv}px`;
    setText(st.which === 'start' ? $('#inTime') : $('#outTime'), fmtTc(v));
  }
  function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  function placePh(st, t) {
    const W = st.el.clientWidth, x = (t - st.t0) * (W / st.W);
    st.ph.style.left = x >= 0 && x <= W ? `${x}px` : '-10px';
  }
  // the time under a pointer on a strip, snapped to what detect saw (within 8 px; Alt: no snapping)
  function stripTime(st, e, snap) {
    const r = st.el.getBoundingClientRect(), pps = r.width / st.W, t = st.t0 + (e.clientX - r.left) / pps, s = selSong();
    if (!snap || e.altKey || !s || !s.rec.det) return t;
    let best = t, bd = 8 / pps;
    for (const c of [...(s.rec.det.snaps || []), ...Object.values(s.ev || {}).filter((v) => v != null)]) if (Math.abs(c - t) < bd) { bd = Math.abs(c - t); best = c; }
    return best;
  }
  for (const st of STRIPS) {
    // the handle: dragged (the monitor shows the frame under it), or nudged with the arrow keys
    st.handle.addEventListener('pointerdown', (e) => {
      const s = selSong();
      if (!s || e.button > 0) return;
      e.preventDefault(); e.stopPropagation();
      pause();
      st.handle.setPointerCapture(e.pointerId);
      st.el.classList.add('dragging');
      st.handle.focus({ preventScroll: true });
      // (a press that doesn't move — a click to focus it for ←/→, a tap — changes nothing: no lock, no rule offered)
      const x0 = e.clientX;
      let moved = false;
      const move = (ev) => {
        if (!moved && Math.abs(ev.clientX - x0) < 3) return;
        moved = true;
        setEdge(s, st.which, stripTime(st, ev, true), false); drawStrip(st); drawOv(); seek(valueOf(s, st.which));
      };
      const up = () => {
        st.handle.removeEventListener('pointermove', move); st.handle.removeEventListener('pointerup', up); st.handle.removeEventListener('pointercancel', up);
        st.el.classList.remove('dragging');
        if (moved) setEdge(s, st.which, valueOf(s, st.which), true);
        const W = st.el.clientWidth, xv = (valueOf(s, st.which) - st.t0) * (W / st.W);
        if (xv < W * 0.15 || xv > W * 0.85) recenter(s, st.which);
        renderEdit();
      };
      st.handle.addEventListener('pointermove', move); st.handle.addEventListener('pointerup', up); st.handle.addEventListener('pointercancel', up);
    });
    st.handle.addEventListener('keydown', (e) => {
      const s = selSong();
      if (!s || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault(); e.stopPropagation();
      const fps = (s.rec.info && s.rec.info.video && s.rec.info.video.fps) || 30, d = (e.shiftKey ? 1 : 1 / fps) * (e.key === 'ArrowLeft' ? -1 : 1);
      setEdge(s, st.which, valueOf(s, st.which) + d, true);
      const W = st.el.clientWidth, xv = (valueOf(s, st.which) - st.t0) * (W / st.W);
      if (xv < W * 0.1 || xv > W * 0.9) recenter(s, st.which);
      seek(valueOf(s, st.which));
      renderEdit();
    });
    // the strip: press or drag to look (the monitor follows), double-click to move the handle there
    st.el.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.handle') || !selSong() || e.button > 0) return;
      pause();
      st.el.setPointerCapture(e.pointerId);
      seek(stripTime(st, e, false));
      const move = (ev) => seek(stripTime(st, ev, false));
      const up = () => { st.el.removeEventListener('pointermove', move); st.el.removeEventListener('pointerup', up); st.el.removeEventListener('pointercancel', up); };
      st.el.addEventListener('pointermove', move); st.el.addEventListener('pointerup', up); st.el.addEventListener('pointercancel', up);
    });
    st.el.addEventListener('dblclick', (e) => {
      const s = selSong();
      if (!s || e.target.closest('.handle')) return;
      setEdge(s, st.which, stripTime(st, e, true), true);
      seek(valueOf(s, st.which));
      renderEdit();
    });
    // scrolling pans the window
    st.el.addEventListener('wheel', (e) => {
      if (!selSong()) return;
      e.preventDefault();
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY, pps = st.el.clientWidth / st.W;
      st.t0 += (d * (e.deltaMode === 1 ? 16 : 1)) / pps;
      drawStrip(st); placePh(st, nowT());
    }, { passive: false });
  }

  // ---------- the whole recording: how much it looks like play, the songs, the playhead ----------
  const ov = $('#ov'), ovCv = $('canvas', ov), ovPh = $('.ph', ov);
  const CUE_INK = { jingle: '#d8a13a', count: '#5fb3d9', end: '#58b368', bgm: '#9b7fe0' };
  function drawOv() {
    const dpr = Math.min(2, window.devicePixelRatio || 1), W = ov.clientWidth, H = ov.clientHeight, rec = S.cur;
    if (!W || !H) return;
    if (ovCv.width !== Math.round(W * dpr) || ovCv.height !== Math.round(H * dpr)) { ovCv.width = Math.round(W * dpr); ovCv.height = Math.round(H * dpr); }
    const g = ovCv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    // three lanes, as the labels beside them say: the recording and its songs, each one's clean audio, the game's sounds
    const hv = Math.round(H * 0.44), ha = Math.floor((H - hv - 2) / 2), ya = hv + 1, yf = ya + ha + 1, hf = H - yf;
    g.fillStyle = '#1a1a1a';
    g.fillRect(0, 0, W, hv); g.fillRect(0, ya, W, ha); g.fillRect(0, yf, W, hf);
    if (!rec || !rec.info) return;
    const dur = rec.info.duration || 1, x = (t) => (t / dur) * W, heat = rec.det && rec.det.heat;
    if (heat) {
      g.fillStyle = '#a0a0a0';
      for (let px = 0; px < W; px++) {
        const a = Math.floor((px / W) * dur), b = Math.max(a + 1, Math.floor(((px + 1) / W) * dur));
        let m = 0; for (let k = a; k < b && k < heat.length; k++) m = Math.max(m, heat[k]);
        if (m < 0.04) continue;
        g.globalAlpha = 0.1 + 0.22 * m; g.fillRect(px, hv - (hv - 2) * m, 1, (hv - 2) * m);
      }
      g.globalAlpha = 1;
    }
    g.font = '600 10px -apple-system, "PingFang TC", "Noto Sans TC Web", "Noto Sans TC", sans-serif';
    g.textBaseline = 'middle'; g.textAlign = 'center'; g.lineWidth = 1;
    const fx = S.out.sfx !== false && sfxGot ? sfxGot : null;
    for (const s of songsOf(rec)) {
      const x0 = Math.round(x(s.start)), x1 = Math.max(x0 + 3, Math.round(x(s.end))), sel = s.id === S.sel, dim = s.on ? 1 : 0.4;
      g.fillStyle = sel ? '#d9638c' : s.on ? 'rgba(217,99,140,.42)' : 'rgba(140,140,140,.16)';
      g.fillRect(x0, 1, x1 - x0, hv - 2);
      if (sel || !s.on) {
        g.strokeStyle = sel ? '#fff' : 'rgba(150,150,150,.6)';
        if (!sel) g.setLineDash([3, 3]);
        g.strokeRect(x0 + 0.5, 1.5, x1 - x0 - 1, hv - 3); g.setLineDash([]);
      }
      if (x1 - x0 > 14) { g.fillStyle = sel ? '#fff' : s.on ? '#f0d3de' : '#8a8a8a'; g.fillText(String(numberOf(s)), (x0 + x1) / 2, hv / 2 + 0.5); }
      const c = cleanSpan(s);
      if (c) { g.globalAlpha = dim; g.fillStyle = sel ? '#d9638c' : 'rgba(217,99,140,.6)'; g.fillRect(x(c.a), ya + 2, Math.max(2, x(c.b) - x(c.a)), ha - 4); }
      if (fx) for (const q of cuePlan(s, fx)) {
        const a = x(q.at), b = x(Math.min(q.end, s.end));
        g.globalAlpha = dim * (q.heard ? 1 : 0.5); g.fillStyle = CUE_INK[q.kind];
        g.fillRect(a, yf + 2, Math.max(2, b - a), hf - 4);
      }
      g.globalAlpha = 1;
    }
    g.textAlign = 'start';
    placeOvPh(nowT());
  }
  function placeOvPh(t) {
    const rec = S.cur;
    ovPh.style.left = rec && rec.info ? `${(t / (rec.info.duration || 1)) * ov.clientWidth}px` : '-10px';
  }
  // press: go there (and to the song there); drag: keep looking
  ov.addEventListener('pointerdown', (e) => {
    const rec = S.cur;
    if (!rec || !rec.info || e.button > 0) return;
    pause();
    ov.setPointerCapture(e.pointerId);
    const at = (ev) => { const r = ov.getBoundingClientRect(); return clamp(((ev.clientX - r.left) / r.width) * rec.info.duration, 0, rec.info.duration); };
    const t = at(e), hit = songsOf(rec).find((s) => t >= s.start && t <= s.end);
    if (hit && hit.id !== S.sel) pickSong(hit, t); else seek(t);
    const move = (ev) => seek(at(ev));
    const up = () => { ov.removeEventListener('pointermove', move); ov.removeEventListener('pointerup', up); ov.removeEventListener('pointercancel', up); };
    ov.addEventListener('pointermove', move); ov.addEventListener('pointerup', up); ov.addEventListener('pointercancel', up);
  });
  function drawAll() { for (const st of STRIPS) drawStrip(st); drawOv(); paintTime(); }
  new ResizeObserver(() => { if (S.step === 2) { const s = selSong(); for (const st of STRIPS) { const w = st.el.clientWidth; if (w && Math.abs(clamp(w / 30, 8, 30) - st.W) > 0.5) recenter(s, st.which); } drawAll(); drawTimeline(); } }).observe($('#step2'));

  // keys in step 2: space plays, I / O set the ends, ← → a frame (Shift: a second), ↑ ↓ the songs
  document.addEventListener('keydown', (e) => {
    if (S.step !== 2 || e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = e.target.tagName;
    if ((tag === 'INPUT' && (e.target.type === 'text' || e.key === ' ')) || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const s = selSong();
    if (e.key === ' ' && !(tag === 'BUTTON' && e.target.closest('.foot'))) { e.preventDefault(); vid.paused ? play() : pause(); }
    else if (e.key === 'i' || e.key === 'I') { e.preventDefault(); setAtPlayhead('start'); }
    else if (e.key === 'o' || e.key === 'O') { e.preventDefault(); setAtPlayhead('end'); }
    else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.target.closest('.handle')) {
      e.preventDefault(); pause();
      const fps = (S.cur && S.cur.info && S.cur.info.video && S.cur.info.video.fps) || 30;
      seek(nowT() + (e.shiftKey ? 1 : 1 / fps) * (e.key === 'ArrowLeft' ? -1 : 1));
    } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && S.cur) {
      const songs = songsOf(S.cur), i = s ? songs.indexOf(s) : -1, j = clamp(i + (e.key === 'ArrowUp' ? -1 : 1), 0, songs.length - 1);
      if (songs[j] && songs[j] !== s) { e.preventDefault(); pickSong(songs[j]); }
    }
  });
  $('#next2').addEventListener('click', () => goto(3));
  for (const n of $$('[name=fade], [name=res]')) n.addEventListener('change', () => { renderStep3(); });
  for (const n of $$('[name=hdr]')) n.addEventListener('change', () => {
    S.hdr = n.value;
    try { localStorage.setItem('zt-maimai-hdr', S.hdr); } catch {}
    renderStep3();
  });

  // ---------- step 3: export ----------
  function settings() {
    return { fade: fadeLen(), maxShort: +ctl('res').value, keepHdr: S.hdr === 'keep', mode: S.out.mode, badge: S.out.badge && !!window.MaiSongs, clean: S.out.clean, live: S.out.live, title: S.out.title, best: S.out.best !== false,
      duo: S.out.duo !== false, names: [S.out.nameL || '1P', S.out.nameR || '2P'], sfx: S.out.sfx !== false, count: S.out.count !== false };
  }
  const sanitize = (s) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80);
  // file names: the typed name (the song's title once it's known), else the recording's name and the song's number;
  // no two the same in one export
  function namesFor(list) {
    const used = new Set();
    return list.map((s) => {
      const base = s.name.trim() ? sanitize(s.name) : `${s.rec.name.replace(/\.[^.]+$/, '')}_${String(numberOf(s)).padStart(2, '0')}`;
      let n = `${base}.mp4`, k = 2;
      while (used.has(n.toLowerCase())) n = `${base} (${k++}).mp4`;
      used.add(n.toLowerCase());
      return n;
    });
  }
  const filmName = (list) => `${sanitize(S.out.title.trim() || (list[0] ? list[0].rec.name.replace(/\.[^.]+$/, '') + (S.out.mode === 'kop' ? ' KOP' : ' 合輯') : '合輯'))}.mp4`;
  // what's drawn on the picture forces it to be made again (SDR); a film always is
  const drawsOn = (st, list = chosen()) => st.mode !== 'each' || st.badge || (st.duo && list.some((s) => rival(s)));

  // ---------- KOP: the total of each song's best ----------
  // (KING of Performai counts the best result of each song: in Japan's freedom mode a song can be played again and
  // again in the time, abroad a credit's 4 tracks can repeat one; only plays that reached their result count.) The
  // songs, by chart (song, difficulty, type), in the order they're first played; each one's plays and its best.
  const chartKey = (s) => { const i = s.info || {}; return i.sid != null ? `${i.sid}|${i.diff || ''}|${i.type || ''}` : `?${s.id}`; };
  const achOf = (s) => (s.info && s.info.ach != null ? s.info.ach : null);
  function kopOf(list) {
    const by = new Map();
    for (const s of [...list].sort((a, b) => (a.rec === b.rec ? a.start - b.start : S.recs.indexOf(a.rec) - S.recs.indexOf(b.rec)))) {
      const k = chartKey(s);
      if (!by.has(k)) by.set(k, { key: k, plays: [], best: null });
      const g = by.get(k);
      g.plays.push(s);
      if (achOf(s) != null && (!g.best || achOf(s) > achOf(g.best))) g.best = s;
    }
    const slots = [...by.values()];
    return { slots, total: slots.reduce((a, g) => a + (g.best ? achOf(g.best) : 0), 0) };
  }
  // KOP's sessions: one credit (an international game's tracks), one freedom mode's 10–12 minutes — each an attempt
  // with its own total. Another one starts with another recording, or after a break between two plays (one's end to
  // the next one's start) clearly longer than this recording's usual one — 1.8 × the median, and over KOP_GAP s: the
  // end-of-credit screens, a new login and mode select. (Between two tracks of one game there's only the song select,
  // but a player can take two minutes over it: the plays' own gaps decide, not the clips', which are moved by hand.)
  const KOP_GAP = 80;
  function sessionsOf(list) {
    const l = [...list].sort((a, b) => (a.rec === b.rec ? a.start - b.start : S.recs.indexOf(a.rec) - S.recs.indexOf(b.rec)));
    const from = (s) => (s.play && s.play.cut != null ? s.play.cut : s.start), to = (s) => (s.play && s.play.end != null ? s.play.end : s.end);
    const gaps = [];
    for (let i = 1; i < l.length; i++) if (l[i].rec === l[i - 1].rec) gaps.push(from(l[i]) - to(l[i - 1]));
    const sorted = gaps.slice().sort((a, b) => a - b), med = sorted.length ? sorted[sorted.length >> 1] : 0, apart = Math.max(KOP_GAP, 1.8 * med);
    const out = [];
    for (const s of l) {
      const cur = out[out.length - 1], prev = cur && cur[cur.length - 1];
      if (!cur || prev.rec !== s.rec || from(s) - to(prev) > apart) out.push([s]); else cur.push(s);
    }
    return out;
  }
  // the session KOP counts (S.kopPick: its first play's id, 'all', or null — the best total)
  function kopSession(list) {
    const all = sessionsOf(list);
    if (all.length <= 1 || S.kopPick === 'all') return { all, pick: list, k: all.length <= 1 ? 0 : -1 };
    let k = all.findIndex((x) => x[0].id === S.kopPick);
    if (k < 0) { let bt = -1; all.forEach((x, i) => { const t = kopOf(x).total; if (t > bt) { bt = t; k = i; } }); }
    return { all, pick: all[k], k };
  }
  // what goes into the film: every chosen play (in order), or each song's best (in the songs' order) — KOP: of the
  // session it counts
  function filmList(list, st) {
    if (st.mode !== 'kop') return list;
    const pick = kopSession(list).pick;
    return st.best ? kopOf(pick).slots.map((g) => g.best).filter(Boolean) : pick;
  }
  const hasClean = (s) => !!(s.audio && s.audio.state === 'ok' && cleanSpan(s));
  function renderStep3() {
    if (S.step !== 3) return;
    cuePump();
    const st = settings(), picked = chosen(), one = st.mode !== 'each', kop = st.mode === 'kop';
    const list = S.running || S.hasRun ? S.queue.flatMap((j) => j.songs) : one ? filmList(picked, st) : picked;
    $('#step3').classList.toggle('running', S.running);
    // the settings shown as they are
    setOpt('omode', st.mode, S.running);
    setOpt('badge', st.badge ? 'on' : 'off', S.running || !window.MaiSongs);
    setOpt('clean', st.clean ? 'on' : 'off', S.running);
    // (the game's sounds: their files fetched once step 3 asks for them)
    setOpt('sfx', st.sfx ? 'on' : 'off', S.running);
    if (st.sfx && S.sfxOk == null && !sfxLoad) sfxBlobs().then(() => renderStep3());
    setText($('#sfxNote'), S.sfxOk === false ? '找不到音效檔' : SFX.name);
    $('#sfxNote').classList.toggle('warn', S.sfxOk === false);
    // (the count-in: the game's click on each song's beats before it starts — one of the game's sounds)
    const noClick = !!(sfxGot && !sfxGot[CNT.file]);
    setOpt('count', st.count && !noClick ? 'on' : 'off', S.running || !st.sfx || S.sfxOk === false || noClick);
    setText($('#cntNote'), noClick ? '找不到 click 的音效檔' : '歌開始前照 BPM 放 4 下');
    $('#live').value = String(Math.round(st.live * 100)); $('#live').disabled = S.running || (!st.clean && !st.sfx);
    setText($('#liveVal'), `${Math.round(st.live * 100)}%`);
    $('#filmSet').hidden = !one;
    // (two players: both results on the film or only the user's, and their names)
    const duo = list.some((x) => rival(x));
    $('#duoSet').hidden = !duo;
    setOpt('duo', st.duo ? 'on' : 'off', S.running);
    for (const [id, k] of [['#nameL', 'nameL'], ['#nameR', 'nameR']]) { const n = $(id); n.disabled = S.running || !st.duo; if (document.activeElement !== n) n.value = S.out[k] || ''; }
    $('#ktitle').placeholder = kop ? '例如 KOP8 預選' : '例如 段位認定';
    $('#ktitle').disabled = S.running;
    if (document.activeElement !== $('#ktitle')) $('#ktitle').value = st.title;
    // (KOP: the session it counts; each song's best only, or every play — in order, the total following each song's
    // best)
    const KS = kop ? kopSession(picked) : null, sess = KS ? KS.pick : picked;
    const K = kop ? kopOf(sess) : null, repeats = K ? sess.length > K.slots.length : false;
    $('#bestRow').hidden = !kop || !repeats;
    setText($('#allLbl'), `全部 ${sess.length} 次`);
    $('#sessWrap').hidden = !KS || KS.all.length <= 1;
    if (KS && KS.all.length > 1 && document.activeElement !== $('#kopSess')) {
      const t0 = (x) => fmtDur(x[0].start);
      $('#kopSess').replaceChildren(...KS.all.map((x, i) => el('option', { value: String(x[0].id), text: `第 ${i + 1} 場（${t0(x)} 起，${x.length} 首）總分 ${kopOf(x).total.toFixed(4)}%` })),
        el('option', { value: 'all', text: '全部一起算' }));
      $('#kopSess').value = KS.k < 0 ? 'all' : String(KS.pick[0].id);
      $('#kopSess').disabled = S.running;
    }
    setOpt('best', st.best ? 'on' : 'off', S.running);
    const nClean = list.filter(hasClean).length, nAud = list.filter((x) => x.audio).length;
    setText($('#cleanNote'), !nAud ? '' : nClean === list.length ? (list.length > 1 ? '每首都找到了' : '找到了') : `${nClean} / ${list.length} 首有原曲`);
    // HDR: a page can pass an HDR frame on but not change it (drawn — faded, a card on it — it becomes SDR), so an HDR
    // song is made SDR, or stays HDR with its picture copied when only its sound changes
    const fade = st.fade > 0, nHdr = list.filter(isHdr).length, draws = drawsOn(st), keep = !draws && fade && st.keepHdr && nHdr > 0;
    const copy = !draws && (!fade || (keep && nHdr === list.length)); // every picture copied
    setOpt('res', ctl('res').value, copy || S.running);
    setOpt('fade', ctl('fade').value, S.running);
    const many = new Set(list.map((s) => s.rec)).size > 1;
    $('#hdrTag').hidden = !nHdr;
    setText($('#hdrTag'), nHdr === list.length ? (many ? '都是 HDR' : '這支是 HDR') : `${nHdr} 首是 HDR`);
    $('#hdrSeg').hidden = !nHdr;
    setOpt('hdr', draws ? 'sdr' : fade ? S.hdr : 'keep', draws || !fade || S.running);
    $('#hdrNone').hidden = !!nHdr;
    setText($('#hdrNone'), many ? '都不是 HDR' : '這支不是 HDR');
    const big = list.some((s) => s.rec.info && s.rec.info.video && Math.min(s.rec.info.video.width, s.rec.info.video.height) > (st.maxShort || 1e9));
    const line = (cls, ...words) => el('li', { class: cls }, el('span', {}, ...words));
    const nums = (l) => `第 ${l.map(numberOf).join('、')} 首`;
    const lines = [];
    if (!kop) lines.push(one ? line(null, el('b', { text: `${list.length} 首合成一部` }), '，一首接一首') : line(null, el('b', { text: `${list.length} 首` }), '，每首一個 MP4'));
    else if (K && !S.running && !S.hasRun) {
      // KOP: the songs, the plays, the total of the bests
      const scored = K.slots.filter((g) => g.best);
      if (KS.all.length > 1) lines.push(line(null, `影片裡有 ${KS.all.length} 場（中間隔比較久的分開算），`, el('b', { text: KS.k < 0 ? '全部一起算' : `算第 ${KS.k + 1} 場` }), KS.k >= 0 && S.kopPick !== KS.pick[0].id ? '（總分最高的）' : ''));
      lines.push(line(null, 'KOP：', el('b', { text: `${K.slots.length} 首歌` }), repeats ? `（打了 ${sess.length} 次），各取最好的一次，` : '，', '總分 ', el('b', { text: `${K.total.toFixed(4)}%` })));
      for (const g of K.slots.filter((x) => x.plays.length > 1).slice(0, 3)) {
        const name = songOf(g.plays[0]) ? songOf(g.plays[0]).t : titleOf(g.plays[0]);
        lines.push(line(null, `「${name}」打了 ${g.plays.length} 次，`, g.best ? el('b', { text: `最好 ${achOf(g.best).toFixed(4)}%（${nums([g.best])}）` }) : '都還沒有達成率'));
      }
      lines.push(line(null, st.best || !repeats ? `影片放每首最好的一次（${list.length} 首），` : `影片照順序放全部 ${list.length} 次，`, '右上角顯示總分；最後一首出成績時，畫面轉灰、疊上總結，2 秒後淡出'));
      const noAch = sess.filter((x) => achOf(x) == null);
      if (noAch.length) lines.push(line('warn', `${nums(noAch)}沒有達成率（沒打完，或沒讀到），不算進總分：回「編輯」在歌曲資訊填上`));
      const unknown = sess.filter((x) => !(x.info && x.info.sid != null));
      if (unknown.length) lines.push(line('warn', `${nums(unknown)}還不知道是哪首歌：回「編輯」選好，重複打的同一首才會只算最好的一次`));
      if (!scored.length) lines.push(line('warn', '還沒有任何一首有達成率，算不出總分'));
    } else lines.push(line(null, 'KOP：', el('b', { text: `${list.length} 首` }), '，右上角顯示總分'));
    // (read but not sure — a camera that moved, hands over the screen: worth a look before it's drawn or added up)
    const guessed = list.filter((x) => x.info && ((st.badge && x.info.sid != null && !x.info.sure) || (kop && x.info.ach != null && !achOk(x))));
    if (guessed.length) lines.push(line('warn', `${nums(guessed)}的${kop ? '歌名或達成率' : '歌名'}讀得不太確定，請回「編輯」看一下`));
    if (st.badge) lines.push(line(null, '左上角放', el('b', { text: '歌名、難度' }), list.some((x) => !songOf(x)) ? '（還不知道歌名的就不放）' : ''));
    const duos = list.filter((x) => rival(x));
    if (duos.length && st.duo) lines.push(line(null, '雙人：出成績時下方並排兩位的達成率（', el('b', { text: `${st.names[0]} vs ${st.names[1]}` }), '），高的標 WIN',
      one && !kop && duos.length >= 2 ? '；最後一首出成績時畫面轉灰，疊上兩位的勝場和每首成績' : ''));
    if (st.clean) lines.push(line(nClean < list.length ? 'warn' : null, nClean ? `疊上原曲（${nClean === list.length ? '每首' : `${nClean} 首`}），現場聲音留 ${Math.round(st.live * 100)}%` : '還沒有找到原曲，會用錄到的聲音'));
    if (st.sfx) lines.push(sfxLine(list, st, line));
    if (copy) {
      if (!fade) lines.push(line(null, '畫面不重新壓縮：', el('b', { text: nHdr ? '原畫質、保留 HDR' : '原畫質' }), '，開頭會從最近的關鍵影格開始（早一點點）'));
      else lines.push(line(null, `只淡入淡出聲音（${st.fade} 秒），畫面不重新壓縮：`, el('b', { text: '保留 HDR' })));
    } else {
      lines.push(line(null, fade ? `前後 ${st.fade} 秒淡入淡出，` : '', el('b', { text: big ? `縮成 ${st.maxShort}p` : '維持原解析度' }), '，重新壓縮（H.264）'));
      if (keep) lines.push(line(null, `HDR 的 ${nHdr} 首只淡聲音，畫面`, el('b', { text: '保留 HDR' })));
      else if (nHdr) lines.push(line('warn', 'HDR 會轉成 SDR（瀏覽器還不能修改 HDR 畫面），顏色可能和手機上不同'));
    }
    const outs = one ? 1 : list.length, saver = (canPickFolder && outs > 1) || (canPickFile && outs === 1);
    lines.push(line(null, saver ? (outs > 1 ? '選一個資料夾，直接存進去' : '選擇存放的位置，直接存進去') : '做好一個就下載一個'));
    // (without a save picker each file is made in the browser's private files, or in memory when they can't take it —
    // export.js's guess, the same one: the bit rate at most, ×1.1)
    if (!saver && room != null && list.length) {
      const rate = (s) => {
        const v = s.rec.info && s.rec.info.video, d = s.rec.info && s.rec.info.duration;
        if (copy) return d && s.rec.file ? (s.rec.file.size * 8) / d : 16e6;
        const o = outSize([s], st.maxShort), short = Math.min(o.w, o.h), hi = v && v.fps > 31 ? 1 : 0;
        return (short >= 2160 ? [45e6, 68e6] : short >= 1440 ? [20e6, 30e6] : short >= 1080 ? [10e6, 16e6] : [6e6, 9e6])[hi] + 192e3;
      };
      const bytes = (s) => (1.1 * (s.end - s.start) * rate(s)) / 8;
      const biggest = one ? list.reduce((n, s) => n + bytes(s), 0) + (1.1 * 9 * rate(list[0])) / 8 : Math.max(...list.map(bytes));
      if (biggest > room) lines.push(line('warn', `${one ? '這部' : '最大的一個'}約 ${(biggest / 1e9).toFixed(1)} GB，比瀏覽器能用的空間大，會在記憶體裡做，可能做不完：可以縮成 720p${one ? '，或改成每首一個檔' : ''}`));
    }
    $('#plan').replaceChildren(...lines);
    renderOutputs();
    const finished = S.hasRun && !S.running;
    $('#runAll').hidden = finished;
    setText($('#runAll'), S.running ? '匯出中…' : one ? `合成 ${list.length} 首` : list.length > 1 ? `匯出 ${list.length} 首` : '匯出');
    $('#runAll').disabled = !list.length || S.running || (kop && K && !K.slots.some((g) => g.best));
    $('#restart').hidden = !finished;
    $('#back3').disabled = S.running;
    $('#overallRow').hidden = !S.running && !S.hasRun;
    renderOverall();
    renderStepper();
    drawPreview(list, st, copy).catch(() => {});
  }
  // the game's sounds in a line: what was heard at these songs (as far as step 2 has asked), so what will be laid
  function sfxLine(list, st, line) {
    if (S.sfxOk === false) return line('warn', '找不到遊戲音效的檔案，這次不會疊上');
    const live = st.clean ? '' : `，現場聲音留 ${Math.round(st.live * 100)}%`;
    if (!sfxGot || list.some((s) => !(s.cue && s.cue.d))) return line(null, '疊上', el('b', { text: `遊戲音效（${SFX.name}）` }), `：開場${st.count && sfxGot && sfxGot[CNT.file] ? '、倒數' : ''}和結算的音樂，照錄影裡聽到的位置${live}`);
    const plans = list.map((s) => cuePlan(s, sfxGot)), n = (kind) => plans.filter((p) => p.some((c) => c.kind === kind)).length;
    const jn = [...new Set(plans.flatMap((p) => p.filter((c) => c.kind === 'jingle').map((c) => c.name)))];
    const some = (k, all) => (k === list.length ? all : `${k} 首`);
    const parts = [n('jingle') ? `開場（${jn.join('、')}）${some(n('jingle'), '')}` : '', n('count') ? (n('count') === list.length ? '倒數' : `倒數（${n('count')} 首）`) : '',
      n('end') ? `FULL COMBO／ALL PERFECT ${n('end')} 首` : '', n('bgm') ? `結算音樂${some(n('bgm'), '')}` : ''].filter(Boolean);
    if (!parts.length) return line('warn', '遊戲音效：錄影裡沒有聽到開場和結算的音樂，不會疊上');
    // (no jingle at all: not heard anywhere in these recordings — or heard, and these clips start after it; switched
    // off for every song is the user's own choice, and needs no word)
    const noJ = n('jingle') || list.every((s) => s.jg === 'off') ? '' : list.every((s) => !s.jg && !jingleOf(s.rec)) ? '；沒聽到開場音樂，不放' : '；開頭留得不夠，開場音樂放不下';
    return line(null, '疊上', el('b', { text: `遊戲音效（${SFX.name}）` }), `：${parts.join('、')}${noJ}${live}`);
  }
  for (const n of $$('[name=omode], [name=badge], [name=clean], [name=sfx], [name=count], [name=best], [name=duo]')) n.addEventListener('change', () => {
    const v = optOf(n.name);
    if (n.name === 'omode') S.out.mode = v; else S.out[n.name] = v === 'on';
    saveOut(); renderStep3();
  });
  // a recording's own picture at t, for the preview: taken once per place with a video element of its own, at most
  // 960 wide → a canvas, or null where the browser can't show the file (the thumbnail stays then)
  const stills = new Map();
  function stillOf(rec, t) {
    const key = `${rec.id}|${t.toFixed(1)}`;
    if (stills.has(key)) return stills.get(key);
    const p = new Promise((ok) => {
      if (!rec.file) { ok(null); return; }
      if (!rec.url) rec.url = URL.createObjectURL(rec.file);
      const v = document.createElement('video');
      let done = false;
      const end = (c) => { if (done) return; done = true; clearTimeout(tm); v.removeAttribute('src'); v.load(); ok(c); };
      const tm = setTimeout(() => end(null), 10000);
      const take = () => {
        if (done || !v.videoWidth) { end(null); return; }
        const c = document.createElement('canvas'), k = Math.min(1, 960 / v.videoWidth);
        c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
        try { c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); end(c); } catch { end(null); }
      };
      v.muted = true; v.playsInline = true; v.preload = 'auto';
      v.addEventListener('error', () => end(null));
      v.addEventListener('loadedmetadata', () => { v.currentTime = Math.min(t, Math.max(0, (v.duration || t) - 0.1)); });
      v.addEventListener('seeked', () => (v.requestVideoFrameCallback ? (v.requestVideoFrameCallback(take), setTimeout(take, 400)) : setTimeout(take, 60)));
      v.src = rec.url;
    });
    if (stills.size > 6) stills.delete(stills.keys().next().value);
    stills.set(key, p);
    return p;
  }
  // the picture as it will come out: a frame of the first chosen song's play in the output's shape, its card on it
  let prevFor = null;
  async function drawPreview(list, st, copy) {
    const cv = $('#badgeCv'), s = list.find((x) => songOf(x)) || list[0] || null, one = st.mode !== 'each', kop = st.mode === 'kop';
    const o = s ? outSize([s], copy ? 0 : st.maxShort) : { w: 1920, h: 1080 };
    setText($('#h3p'), s ? `${titleOf(s)}・${o.w} × ${o.h}${copy ? '（原畫質）' : ''}` : '');
    const t = s ? (s.play && s.play.cut != null ? s.play.cut + 25 : (s.start + s.end) / 2) : 0, a = s ? thumbAt(s.rec, sampleAt(s.rec, t)) : null;
    const card = st.badge && s && songOf(s) && window.MaiOverlay ? entryOf(s) : null, p = card && st.duo ? rival(s) : null;
    const key = [s ? s.id : 0, card ? [card.title, card.diff, card.level, card.type, p ? [p.diff, p.level, s.rec.duo.me, ...st.names] : 0] : 0, one, kop, list.length, o.w, o.h, !!a].join('|');
    if (prevFor === key) return;
    prevFor = key;
    const g = cv.getContext('2d'), W = cv.width, H = cv.height, k = Math.min(W / o.w, H / o.h), w = o.w * k, h = o.h * k, x0 = (W - w) / 2, y0 = (H - h) / 2;
    let pic = a, badge = null;
    const paint = () => {
      g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
      g.fillStyle = '#141414'; g.fillRect(x0, y0, w, h);
      if (pic) { g.imageSmoothingQuality = 'high'; g.drawImage(pic[0], pic[1], pic[2], pic[3], pic[4], x0, y0, w, h); }
      if (badge) g.drawImage(badge.bmp, x0 + badge.x, y0 + badge.y);
    };
    paint();
    // (the thumbnail is a few dozen pixels: the recording's own picture takes its place once it's there)
    if (s) stillOf(s.rec, t).then((c) => { if (c && prevFor === key) { pic = [c, 0, 0, c.width, c.height]; paint(); } });
    if (!card) return;
    const label = !one ? '' : `TRACK 1 / ${Math.max(1, kop ? kopOf(list).slots.length : list.length)}`;
    const pair = p ? (s.rec.duo.me === 0 ? [card, p] : [p, card]) : null;
    const b = await MaiOverlay.badge(card, Math.min(w, h), { label, duo: pair && pair.map((x, i) => ({ name: st.names[i], diff: x.diff, level: x.level })) });
    if (prevFor !== key) return;
    badge = b; paint();
  }
  $('#live').addEventListener('input', () => { S.out.live = clamp(+$('#live').value / 100, 0, 1); S.out.liveHand = true; saveOut(); setText($('#liveVal'), `${Math.round(S.out.live * 100)}%`); if (S.preview && !vid.paused) vid.volume = Math.max(0.05, S.out.live); });
  $('#live').addEventListener('change', () => renderStep3());
  $('#ktitle').addEventListener('input', () => { S.out.title = $('#ktitle').value.slice(0, 60); saveOut(); renderOutputs(); });
  $('#kopSess').addEventListener('change', () => { const v = $('#kopSess').value; S.kopPick = v === 'all' ? 'all' : +v; renderStep3(); });
  $('#ktitle').addEventListener('keydown', (e) => e.stopPropagation());
  for (const [id, k] of [['#nameL', 'nameL'], ['#nameR', 'nameR']]) {
    $(id).addEventListener('input', () => { S.out[k] = $(id).value.trim().slice(0, 16); saveOut(); });
    $(id).addEventListener('change', () => renderStep3());
    $(id).addEventListener('keydown', (e) => e.stopPropagation());
  }
  function jobOf(s) { return S.queue.find((j) => j.songs.includes(s)); }
  function statusText(j) {
    if (!j || j.run === 'idle') return '';
    if (j.run === 'wait') return '等待中';
    if (j.run === 'running') {
      const secs = (performance.now() - j.t0) / 1000, speed = secs > 1 ? (j.p * j.dur) / secs : 0, left = speed > 0 ? (j.dur * (1 - j.p)) / speed : 0;
      return `${Math.floor(j.p * 100)}%` + (speed ? `・${speed.toFixed(speed < 10 ? 1 : 0)} 倍速` : '・準備中') + (left > 1 ? `・剩下約 ${fmtDur(left)}` : '');
    }
    if (j.run === 'stopped') return '已停止，沒有輸出檔案';
    return '';
  }
  // the outputs: a song each, or the one film (its songs' jackets)
  function renderOutputs() {
    const st = settings(), live = S.running || S.hasRun;
    const outs = live ? S.queue.map((j) => ({ songs: j.songs, name: j.name, j }))
      : st.mode !== 'each' ? (() => { const l = filmList(chosen(), st); return l.length ? [{ songs: l, name: filmName(l), j: null }] : []; })()
        : (() => { const l = chosen(), n = namesFor(l); return l.map((s, k) => ({ songs: [s], name: n[k], j: null })); })();
    $('#rlist').replaceChildren(...outs.map(({ songs, name, j }) => {
      const run = j ? j.run : 'idle', cls = run === 'done' ? 'ok' : run === 'fail' ? 'bad' : run === 'running' ? 'busy' : '';
      const status = el('span', { class: 'out-status', 'aria-hidden': 'true' });
      if (run === 'running') status.append(el('span', { class: 'spinner' }));
      else if (run === 'done') status.textContent = '✓';
      else if (run === 'fail') status.textContent = '!';
      else status.append(el('span', { class: 'dot-wait' }));
      const s0 = songs[0], dur = songs.reduce((a, x) => a + x.end - x.start, 0);
      const pic = songs.length > 1 ? el('span', { class: 'out-jks' }, ...songs.slice(0, 4).map((x) => songPic(x))) : songPic(s0);
      const kopTotal = st.mode === 'kop' && songs.some((x) => achOf(x) != null) ? kopOf(songs).total : null;
      const facts = songs.length > 1 || kopTotal != null ? `${songs.length} 首・${fmtDur(dur)}${kopTotal != null ? `・總分 ${kopTotal.toFixed(4)}%` : ''}`
        : `${fmtDur(dur)}・${fmtDur(s0.start)} → ${fmtDur(s0.end)}${s0.info && s0.info.ach != null ? `・${s0.info.ach.toFixed(4)}%` : ''}`;
      const main = el('div', { class: 'out-main' }, el('div', { class: 'out-title' }, el('b', { class: 'out-name', text: name, title: name }), el('span', { class: 'out-meta', text: facts })));
      if (j && j.result) main.append(el('div', { class: 'out-size' }, el('b', { text: fmtBytes(j.result.size) }), el('span', { class: 'saved', text: (j.result.copied ? '沒有重新壓縮' : `花了 ${fmtDur(j.result.took)}`) + (j.result.hdr ? '・保留 HDR' : songs.some(isHdr) ? '・轉成 SDR' : '') })));
      else if (run === 'fail') main.append(el('span', { class: 'out-msg bad', text: j.err, title: j.err }));
      else if (run === 'running') main.append(el('div', { class: 'progress' }, el('span', { style: `width:${(j.p * 100).toFixed(1)}%` })), el('span', { class: 'status', text: statusText(j) }));
      else if (j) main.append(el('span', { class: 'status', text: statusText(j) }));
      const act = el('div', { class: 'out-actions' });
      if (j && j.result && j.result.url) act.append(el('a', { class: 'btn primary', href: j.result.url, download: j.name, text: '下載' }));
      else if (j && j.result) act.append(el('span', { class: 'tag', text: '已存檔' }));
      return el('li', { class: `out ${cls}${songs.length > 1 ? ' film' : ''}`, 'data-jid': j ? j.id : '' }, status, pic, main, act);
    }));
  }
  function overall() {
    const q = S.queue, total = q.reduce((a, j) => a + j.dur, 0) || 1;
    const doneDur = q.reduce((a, j) => a + (['done', 'fail', 'stopped'].includes(j.run) ? j.dur : j.run === 'running' ? j.dur * j.p : 0), 0);
    const p = doneDur / total, secs = (performance.now() - S.t0) / 1000;
    return { p, left: p > 0.02 && secs > 3 ? (secs / p) * (1 - p) : 0 };
  }
  function renderOverall() {
    const ov3 = $('#overall'), q = S.queue, film = q.length === 1 && !!q[0].film;
    if (!S.running && !S.hasRun) { ov3.replaceChildren(); setText($('#note3'), S.out.mode === 'each' ? '每首一個 MP4' : '一部 MP4'); return; }
    const done = q.filter((j) => j.run === 'done');
    const unit = film ? '部' : '首';
    if (!S.running) {
      ov3.replaceChildren(el('span', { class: 'ov-text' }, done.length ? `完成 ${done.length} ${unit}・` : (S.stop ? '已停止' : '沒有完成的檔案'), done.length ? el('b', { text: fmtBytes(done.reduce((a, j) => a + j.result.size, 0)) }) : null),
        el('span', { class: 'ov-sub', text: S.dir ? `存在「${S.dir.name}」資料夾` : done.some((j) => j.result.url) ? '檔案已經下載' : done.length ? '檔案已經存好' : '' }));
    } else {
      const { p, left } = overall(), idx = q.findIndex((j) => j.run === 'running');
      ov3.replaceChildren(
        el('span', { class: 'ov-text' }, film ? '正在合成・' : `正在匯出第 ${Math.max(1, idx + 1)} / ${q.length} 首・`, el('b', { id: 'ovPct', text: `${Math.floor(p * 100)}%` })),
        el('span', { class: 'ov-sub', id: 'ovLeft', text: left ? `全部剩下約 ${fmtDur(left)}` : '' }),
        el('div', { class: 'progress' }, el('span', { id: 'ovBar', style: `width:${(p * 100).toFixed(1)}%` })));
    }
    $('#stopRun').hidden = !S.running;
    setText($('#note3'), S.running ? `${film ? '' : `${done.length} / ${q.length} 首完成・`}處理中，請不要關閉這個分頁` : done.length === q.length ? '全部完成' : `完成 ${done.length} / ${q.length} ${unit}`);
  }
  let tickPending = false;
  function tick3(j) {
    if (tickPending || S.step !== 3) return;
    tickPending = true;
    requestAnimationFrame(() => {
      tickPending = false;
      if (j.run !== 'running') return;
      const row = $(`.out[data-jid="${j.id}"]`);
      if (row && $('.progress > span', row)) { $('.progress > span', row).style.width = `${(j.p * 100).toFixed(1)}%`; setText($('.status', row), statusText(j)); }
      const { p, left } = overall();
      if ($('#ovPct')) { setText($('#ovPct'), `${Math.floor(p * 100)}%`); $('#ovBar').style.width = `${(p * 100).toFixed(1)}%`; setText($('#ovLeft'), left ? `全部剩下約 ${fmtDur(left)}` : ''); }
    });
  }
  async function freeName(dir, name) {
    const dot = name.lastIndexOf('.');
    for (let n = 1; n < 100; n++) {
      const cand = n === 1 ? name : `${name.slice(0, dot)} (${n})${name.slice(dot)}`;
      try { await dir.getFileHandle(cand); } catch { return cand; }
    }
    return name;
  }

  // ---------- what goes into an output ----------
  // the output's size when its picture is drawn (export.js does the same): the short side at most maxShort, even
  function outSize(list, maxShort) {
    const v = list[0] && list[0].rec.info && list[0].rec.info.video;
    const w = v ? v.width : 1920, h = v ? v.height : 1080, short = Math.min(w, h), k = (maxShort > 0 ? Math.min(short, maxShort) : short) / short;
    return { w: Math.max(2, Math.round((w * k) / 2) * 2), h: Math.max(2, Math.round((h * k) / 2) * 2) };
  }
  // a song as the cards show it
  const entryOf = (s) => {
    const song = songOf(s), i = s.info || {};
    return { title: song ? song.t : s.name || `第 ${numberOf(s)} 首`, artist: song ? song.a : '', jacket: song ? MaiSongs.jacketUrl(song) : '', diff: i.diff, level: i.level, type: i.type, ach: i.ach };
  };
  // the clean audio, as export.js mixes it
  function mixOf(s, st) {
    if (!st.clean || !hasClean(s)) return null;
    const span = cleanSpan(s), al = s.audio.al;
    return { ref: s.audio.blob, offset: span.offset, drift: 0, mid: al.mid || 0, a: span.a, b: span.b, recRms: recRms(s.rec, span.a, span.b), live: st.live, game: !!(s.audio.src && s.audio.src.kind === 'lib') };
  }
  // ---------- the game's own sounds over each song's start and end ----------
  // The version's — CiRCLE and CiRCLE PLUS share them (the international game's now). Their files sit beside the page
  // in sfx/ — not in the repository — at the game's own level (each scaled so a capture's songs match the library's
  // copies of them); sfx/…/index.json lists the ones a copy of the site has beyond the three every copy has (the
  // ordinary jingle, CLEAR's and FAILED's music). What the game plays, and where each goes:
  // · the track start screen's jingle — the ordinary one, or Festa's on every song while a Festa event is open (the
  //   game picks by the event, not the song). Which one, and whether any, is asked of the recording (align.js
  //   locate()): with the library's copy of the song lined up, the jingle starts a fixed time before it (the ordinary
  //   one 6.37 s, Festa's 6.27 s: ± 0.04 s on seven songs of three recordings; sting's file starts 0.05 s before its
  //   sound) — heard when it's within 0.12 s of there at 7.2 or over (the real ones 7.6–38, the other jingle there
  //   under 5.6; elsewhere in the recordings 1 window in 160 reaches 7.2); another copy of the song (YouTube's, the
  //   user's) starts where it likes, so then anywhere within 1.5 s of where the cut into play puts it, at 10.5 or over
  //   (the real ones 7.8–36, nothing else over 9.6). A recording has one jingle — the one heard best over its songs —
  //   laid where it's heard, else where it's due; none heard in the whole recording, none is laid (a wrong jingle
  //   over the cabinet's own is worse than none). A song can be told otherwise (s.jg). Heard faintly (6 or over —
  //   a song started over the crowd, IMG_3963's third at 7) it counts where the recording's other songs heard that
  //   same jingle clearly and it's where they put it: within 50 ms of their own lead.
  // · the count-in, the game's click on the 4 beats before the song's sound starts, on its chart's grid (the
  //   library's copy says where its beats start and its first BPM: the notes fall on that grid) — the game plays it
  //   only on charts with CLK records (57 of 1.65's), at those; the others get the 4 beats when the user wants them
  //   (step 3's 倒數, a song's own s.cnt). Not over a copy that isn't the library's: its beats aren't known.
  // · the play's closing sound — FULL COMBO, ALL PERFECT, or the two of a FULL SYNC — where the result said so (the
  //   judgments read off the result: no MISS, or nothing under PERFECT) and it's heard in the last 8 s of the play
  //   (the sound alone isn't enough: the notes' own clicks reach 12 against it).
  // · the result's music where the cabinet's own copy is heard (0.6 s before the play's end to 1.6 s after: on all 6
  //   of the user's results at 12–24, never over 8 where it isn't — taken from 9.5), the recording at `live` under it;
  //   else 0.5 s after the play's end (it was 0.1–0.9 s), the recording turned down twice as far so the two copies
  //   don't double. It stops as the result leaves (a close over the last result keeps it to the end). FAILED's when
  //   that one's heard clearly better (by 1.4×: they share their backing), else under 80 % (the game's own rule:
  //   CLEAR's from rank A).
  const SFX = { name: 'CiRCLE PLUS', dir: 'sfx/circle/', base: ['sting', 'clear', 'failed'],
    jingles: [{ k: 'normal', file: 'sting', name: '一般', lead: 6.42, cutLead: 6.17, len: 6.15 }, { k: 'festa', file: 'festa', name: 'Festa', lead: 6.27, cutLead: 5.76, len: 4.36 }],
    ends: [{ k: 'fc', name: 'FULL COMBO' }, { k: 'ap', name: 'ALL PERFECT' }, { k: 'fs', name: 'FULL SYNC' }, { k: 'fsd', name: 'FULL SYNC DX' }],
    tol: 0.12, nearSnr: 7.2, farSnr: 10.5, weakSnr: 6, weakTol: 0.05, endSnr: 9, endLen: 3.1, loop: 192 / 7, after: 0.5, from: 0.6, to: 1.6, minSnr: 9.5, songRms: 0.27 };
  // the count-in's click (SE_GAME_CLICK: 0.19 s, its attack at once; rms: its first 40 ms, where most of it is, each
  // channel)
  const CNT = { file: 'click', len: 0.19, rms: 0.163 };
  let sfxLoad = null, sfxGot = null;
  // the files, once: { sting, clear, failed, and the others there are } (null: they aren't on the server — asked again
  // the next time they're wanted)
  function sfxBlobs() {
    if (!sfxLoad) {
      const get = (n) => fetch(`${SFX.dir}${n}.m4a`).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.blob(); });
      const p = fetch(`${SFX.dir}index.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
        .then((ix) => [...new Set([...SFX.base, ...(ix && Array.isArray(ix.files) ? ix.files.filter((n) => /^[a-z0-9]+$/.test(n)) : [])])])
        .then((names) => Promise.all(names.map((n) => get(n).then((b) => [n, b], (e) => { if (SFX.base.includes(n)) throw e; return null; }))))
        .then((list) => { S.sfxOk = true; sfxGot = Object.fromEntries(list.filter(Boolean)); return sfxGot; })
        .catch(() => { S.sfxOk = false; if (sfxLoad === p) sfxLoad = null; return null; });
      sfxLoad = p;
    }
    return sfxLoad;
  }
  // where the library's copy of the song starts in the recording (the game's own audio: its jingle a fixed time before)
  const libAt = (s) => { const a = s.audio; return a && a.state === 'ok' && a.al && a.src && a.src.kind === 'lib' ? a.al.offset + (a.nudge || 0) : null; };
  const cutOf = (s) => (s.play && s.play.cut != null ? s.play.cut : null);
  // where the result's music is looked for from: the play's end (the last note's fade), else just before the result
  const resultFrom = (s) => (s.play && s.play.end != null ? s.play.end : s.ev && s.ev.R0 != null ? s.ev.R0 - 1.1 : null);
  // what of the game's sounds is heard at a song — { jingle: { normal?, festa? }, end: { fc?, … }, bgm } with each
  // one's { at, snr } — asked of align.js once per song and place (s.cue; .d once it's answered)
  function cuesOf(s, b) {
    const lib = libAt(s), cut = cutOf(s), E = resultFrom(s), dur = s.rec.info ? s.rec.info.duration : 0;
    const key = [lib, cut, E].map((x) => (x == null ? '' : x.toFixed(2))).concat(Object.keys(b).length).join('|');
    if (s.cue && s.cue.key === key) return s.cue.p;
    const cue = { key, d: null, p: null };
    const lock = (m) => alignCall({ kind: 'lock', file: s.rec.file, ...m });
    cue.p = (async () => {
      const d = { jingle: {}, weak: {}, end: {}, bgm: null };
      const jg = SFX.jingles.filter((j) => b[j.file]), due = jg.map((j) => (lib != null ? lib - j.lead : cut != null ? cut - j.cutLead : null));
      if (jg.length && due[0] != null) {
        const slack = lib != null ? 0.5 : 1.5;
        const r = await lock({ from: Math.min(...due) - slack, to: Math.max(...due) + slack + 6.2, len: 6.2, refs: jg.map((j) => b[j.file]), keys: jg.map((j) => `circle/${j.file}`), near: lib != null ? due : null, tol: SFX.tol });
        jg.forEach((j, i) => { const x = r.all && r.all[i]; if (x && x.snr >= (lib != null ? SFX.nearSnr : SFX.farSnr)) d.jingle[j.k] = x; else if (x && lib != null && x.snr >= SFX.weakSnr) d.weak[j.k] = x; });
      }
      const en = SFX.ends.filter((x) => b[x.k]);
      if (en.length && E != null) {
        const r = await lock({ from: E - 8, to: E + 2 + SFX.endLen, len: SFX.endLen, refs: en.map((x) => b[x.k]), keys: en.map((x) => `circle/${x.k}`) });
        en.forEach((x, i) => { const y = r.all && r.all[i]; if (y && y.snr >= SFX.endSnr) d.end[x.k] = y; });
      }
      const len = E == null ? 0 : Math.min(10, dur - (E + SFX.to) - 0.1);
      if (len >= 4) d.bgm = (await lock({ from: E - SFX.from, to: E + SFX.to + len, len, refs: [b.clear, b.failed], keys: ['circle/clear', 'circle/failed'] })).result;
      return d;
    })().then((d) => { cue.d = d; if (S.step >= 2) soon(); return d; }, () => { if (s.cue === cue) { s.cue = null; s.cueFail = (s.cueFail || 0) + 1; } return null; });
    s.cue = cue;
    return cue.p;
  }
  // steps 2 and 3 show them: asked in the background once a song's audio has settled (a song whose asking failed
  // twice is left to the export)
  let cueT = 0;
  function cuePump() {
    if (S.out.sfx === false || !onServer || cueT || (PHONE && (audioBusy || audioWait.length || recogBusy || recogWait.length))) return;
    cueT = setTimeout(() => {
      cueT = 0;
      sfxBlobs().then((b) => {
        if (!b || S.step < 2) return;
        for (const s of S.songs) { const st = s.audio && s.audio.state; if (st !== 'find' && st !== 'fetch' && st !== 'align' && !(s.cueFail >= 2)) cuesOf(s, b); }
      });
    }, 300);
  }
  // a recording's jingle: the one heard best over its songs (as far as they've been asked) — null: none heard
  function jingleOf(rec) {
    const sum = {};
    for (const s of songsOf(rec)) if (s.cue && s.cue.d) for (const k in s.cue.d.jingle) sum[k] = (sum[k] || 0) + s.cue.d.jingle[k].snr;
    return Object.keys(sum).sort((x, y) => sum[y] - sum[x])[0] || null;
  }
  // a jingle heard faintly at a song, where the recording's other songs heard the same one clearly: taken when it's
  // where they put it (their lead from the jingle to the song, ± 50 ms) — else null
  function weakJingle(s, j, d) {
    const w = d.weak && d.weak[j.k], lib = libAt(s);
    if (!w || lib == null) return null;
    const leads = songsOf(s.rec).filter((x) => x !== s && x.cue && x.cue.d && x.cue.d.jingle[j.k] && libAt(x) != null).map((x) => libAt(x) - x.cue.d.jingle[j.k].at).sort((p, q) => p - q), n = leads.length;
    if (!n) return null;
    const lead = n % 2 ? leads[n >> 1] : (leads[n / 2 - 1] + leads[n / 2]) / 2;
    return Math.abs(lib - w.at - lead) <= SFX.weakTol ? { ...w, weak: true } : null;
  }
  // a song's count-in → { times (recording time), bpm, own (the chart's own clicks) } | { why } — the bar before the
  // one its sound starts in, on its chart's grid (bars of 4 beats from where the beats start; a sound up to a quarter
  // beat early still counts as that bar's — a soft attack, a breath): the library's copies begin with a silent bar or
  // more, where the game plays its own count-in on the charts that have one — IMG_3963's start on beats 4, 5.7 (a
  // riser into beat 8) and 12. Else the chart's CLK clicks themselves (the chart: the one recognised, else MASTER). The
  // library's charts are asked once its copy is in use (a.beat: null while asked, false: not known)
  function countOf(s) {
    const a = s.audio, lib = libAt(s);
    if (lib == null) return { why: a && a.state === 'ok' ? '原曲不是曲庫的，不知道拍子' : '還沒有對好的原曲' };
    if (a.beat === undefined) { a.beat = null; MaiSongs.beat(a.src).then((x) => { if (s.audio === a) { a.beat = x || false; soon(); } }); }
    if (!a.beat) return { why: a.beat === false ? '曲庫沒有這首譜面的拍子' : '正在讀譜面的拍子…' };
    const want = (MaiSongs.DIFF[s.info && s.info.diff] || {}).label;
    const ch = a.beat.find((c) => c.name === want) || a.beat.find((c) => c.name === 'MASTER') || a.beat[a.beat.length - 1];
    if (ch.clicks && ch.clicks.length) return { times: ch.clicks.map((t) => lib + t), bpm: ch.bpm, own: true };
    if (!ch.bpm || !a.pk) return { why: '譜面沒有 BPM' };
    const beat = 60 / ch.bpm, first = ch.origin + 4 * beat * Math.ceil(((a.pk.start || 0) - ch.origin - beat / 4) / (4 * beat));
    return { times: [4, 3, 2, 1].map((j) => lib + first - j * beat), bpm: ch.bpm, own: false };
  }
  // why an achievement can't be what was read (null: nothing against it). Frames agreeing don't make a number right —
  // a result screen doesn't move, so every frame of it is misread alike (IMG_3963's 97.0247 read 37.0247 in a
  // browser's HLG frames, all of them) — so it's held against what else the result says: its judgments (as if every
  // note were a TAP: CRITICAL / PERFECT 100 %, GREAT 80, GOOD 50 — the real weights and the BREAK bonus move it a few
  // points, never ten: 1.9, 0.1 and 0.9 off on IMG_3963's three), the cabinet's result music (CLEAR's from rank A,
  // 80 % — told from FAILED's only when it's heard clearly better) and the screen's CLEAR
  function achDoubt(s) {
    const i = s.info || {}, a = i.ach;
    if (a == null || i.hand) return null;
    const r = i.res, c = r && r.counts;
    if (c && r.sure && r.total > 0) {
      const est = (100 * (c.cp + c.p + 0.8 * c.great + 0.5 * c.good)) / r.total;
      if (Math.abs(a - est) > 6) return `判定算起來約 ${est.toFixed(0)}%，和讀到的差太多`;
    }
    const bg = s.cue && s.cue.d && s.cue.d.bgm, heard = bg && bg.snr >= SFX.minSnr && Math.max(bg.snr, bg.other) >= 1.4 * Math.min(bg.snr, bg.other) ? bg.k === 0 : null;
    if (a < 80 && (heard === true || (r && r.clear === true))) return '結算是 CLEAR（80% 以上），讀到的卻不到 80%';
    if (a >= 80 && heard === false) return '結算音樂是 FAILED（不到 80%），讀到的卻有 80% 以上';
    return null;
  }
  // an achievement to go by: typed or confirmed by hand, or read surely and nothing against it
  const achOk = (s) => !!(s.info && (s.info.hand || (s.info.achSure && !achDoubt(s))));
  // what the result said of the play, for its closing sound: 'ap' (nothing under PERFECT), 'fc' (no MISS), else null
  function markOf(s) {
    const r = s.info && s.info.res, c = r && r.counts;
    if (!c || !r.sure || c.miss !== 0) return null;
    return c.great === 0 && c.good === 0 ? 'ap' : 'fc';
  }
  // a song's sounds as they'll be laid, from what's been heard (s.cue.d) — [{ kind: 'jingle' | 'count' | 'end' | 'bgm',
  // file, name, at, end, heard }] in the recording's time; b: the files there are
  function cuePlan(s, b) {
    const d = s.cue && s.cue.d, out = [];
    if (!d || !b) return out;
    const lib = libAt(s), cut = cutOf(s), E = resultFrom(s);
    const want = s.jg && s.jg !== 'auto' ? s.jg : jingleOf(s.rec), j = SFX.jingles.find((x) => x.k === want && b[x.file]);
    if (j) {
      // (a clip that starts at its last retry: only a jingle that's heard there — the game may not play one again)
      const h = d.jingle[j.k] || weakJingle(s, j, d), at = h ? h.at : s.trimmed && (!s.jg || s.jg === 'auto') ? null : lib != null ? lib - j.lead : cut != null ? cut - j.cutLead : null;
      if (at != null && at >= s.start - 1 && at < (cut != null ? cut : s.end) - 1) out.push({ kind: 'jingle', file: j.file, name: j.name, at, end: at + j.len, heard: !!h, weak: !!(h && h.weak) });
    }
    if (b[CNT.file] && S.out.count !== false && s.cnt !== 'off') {
      const c = countOf(s);
      if (c.times) for (const t of c.times) if (t >= s.start && t + CNT.len <= s.end) out.push({ kind: 'count', file: CNT.file, name: '倒數', at: t, end: t + CNT.len, heard: true, own: c.own });
    }
    const mark = markOf(s);
    if (mark) {
      const h = (mark === 'ap' ? ['ap', 'fsd'] : ['fc', 'fs']).map((k) => d.end[k] && { k, ...d.end[k] }).filter(Boolean).sort((x, y) => y.snr - x.snr)[0];
      if (h && h.at < s.end - 1) out.push({ kind: 'end', file: h.k, name: SFX.ends.find((x) => x.k === h.k).name, at: h.at, end: h.at + SFX.endLen, heard: true });
    }
    if (E != null) {
      const r = d.bgm, heard = r && r.snr >= SFX.minSnr ? r : null, a = achOf(s);
      const from = heard ? heard.at : E + SFX.after, failed = heard && heard.snr >= 1.4 * heard.other ? heard.k === 1 : a != null && a < 80;
      const R1 = s.ev && s.ev.R1;
      if (from < s.end - 1) out.push({ kind: 'bgm', file: failed ? 'failed' : 'clear', name: failed ? 'FAILED' : 'CLEAR', at: from, end: R1 != null && R1 > from + 2 && R1 < s.end ? R1 + 0.3 : Infinity, heard: !!heard });
    }
    return out;
  }
  // how loud a song's count-in is laid (over the game's own level): its click's first 40 ms some 8 dB over the
  // recording around it as the export leaves it (at `live` from the jingle to the song, the clean audio's ramp down) —
  // at the game's own level a click is lost under an arcade as loud as the song (IMG_3963's first: 1 dB over the
  // noise around it). 13 dB by these estimates (the analysis' 25-a-second levels, the page's guess at the game's
  // level) came out 8 on IMG_3963 (8 by them: 2.6). Never quieter than the game plays it, at most 6×. gain: the
  // game's level → the recording's
  function countVol(s, st, times, gain) {
    const bg = (st.clean && hasClean(s) ? st.live : 1) * recRms(s.rec, times[0] - 0.3, times[times.length - 1] + 0.3);
    return clamp((bg * 10 ** (13 / 20)) / (gain * CNT.rms), 1, 6);
  }
  // a song's sounds for export.js: { list: [{ key, ref, at, end, loop, len, live, fo, vol }], gain } (recording time). Under
  // the jingle the recording goes down to half of `live` — the phone hears the arcade there, as loud as the song —
  // and so it does under a result's music that wasn't heard; the others at `live`
  async function sfxOf(s, st, b) {
    await cuesOf(s, b);
    const list = cuePlan(s, b).map((c) => ({ key: `circle/${c.file}`, ref: b[c.file], at: c.at, end: c.end, live: c.kind === 'count' ? 1 : c.kind === 'jingle' || !c.heard ? st.live / 2 : st.live, fo: c.kind === 'bgm' ? 0.5 : c.kind === 'count' ? 0.02 : 0.05,
      ...(c.kind === 'bgm' ? { loop: SFX.loop, len: 2 * SFX.loop } : {}) }));
    if (!list.length) return null;
    // (as loud as the game plays its songs on this recording: the play's level over what a song is at the game's own
    // level — the library's copies are 0.24–0.30 rms; export.js takes the clean audio's gain instead when that's the
    // library's copy)
    const gain = sfxGain(s), cnt = list.filter((x) => x.key === `circle/${CNT.file}`);
    if (cnt.length) { const v = countVol(s, st, cnt.map((x) => x.at), gain); for (const x of cnt) x.vol = v; }
    return { list, gain };
  }
  const sfxGain = (s) => recRms(s.rec, s.play && s.play.cut != null ? s.play.cut : s.start, s.play && s.play.end != null ? s.play.end : s.end) / SFX.songRms;
  // when the result shows its number in a clip (clip time): R0 and the count-up
  // when a song's total counts up in a film: as the result has counted its number up (~2.2 s after it shows), but early
  // enough for the "+…%" (2.6 s) to finish before the clip does — a player who skips the result leaves little of it
  const resultAt = (s) => {
    const len = s.end - s.start, r0 = s.ev && s.ev.R0 != null ? s.ev.R0 - s.start : len - 10;
    return Math.max(0, Math.min(r0 + 2.2, len - 3.1));
  };
  // A KOP film's close, over its last result (clip time): from when the result has shown its number, the picture goes
  // grey (in), the summary stays (hold), then everything fades out, the recording's sound going on under it
  const FIN = { in: 0.45, hold: 2, out: 1 };
  const finaleAt = (s) => (s.ev && s.ev.R0 != null ? s.ev.R0 - s.start : s.end - s.start - 10) + 2.2;
  // An output's pieces: each song's clip (its card, its clean audio); a KOP film also the total at the top right —
  // each song's best so far, added up, counting up at each result that beats its song's best — and its close laid
  // over the last result. (A plain film is only the songs, one after another: TRACK 1 / 4 …)
  async function itemsFor(list, st, film) {
    const { w: W, h: H } = outSize(list, st.maxShort), n = list.length, entries = list.map(entryOf);
    // (what the overlays are sized by: the output's height, or a portrait one's width)
    const U = Math.min(W, H);
    const items = [], kop = film && st.mode === 'kop' ? kopOf(list) : null;
    const atlas = kop ? await MaiOverlay.atlas() : null;
    const slots = kop ? kop.slots.map((g) => entryOf(g.plays[0])) : [];
    const best = kop ? kop.slots.map(() => null) : [], tries = kop ? kop.slots.map(() => 0) : [];
    const fx = st.sfx ? await sfxBlobs() : null;
    // (the recording's jingle is the one heard best over all its songs: each asked first)
    if (fx) for (const r of new Set(list.map((s) => s.rec))) for (const s of songsOf(r)) await cuesOf(s, fx);
    let sum = 0, lastFrom = 0;
    for (let k = 0; k < n; k++) {
      const s = list[k], e = entries[k], it = { kind: 'clip', file: s.rec.file, start: s.start, end: s.end, mix: mixOf(s, st) };
      if (fx) it.sfx = await sfxOf(s, st, fx);
      const slot = kop ? kop.slots.findIndex((g) => g.plays.includes(s)) : -1;
      if (slot >= 0) tries[slot]++;
      const label = !film ? '' : kop ? `TRACK ${slot + 1} / ${slots.length}${!st.best && tries[slot] > 1 ? `・第 ${tries[slot]} 次` : ''}` : `TRACK ${k + 1} / ${n}`;
      // (two players, shown both: each one's chart on the card, their results side by side when the result shows)
      const o = st.duo ? rival(s) : null, me = o ? s.rec.duo.me : 0;
      const pair = o ? (me === 0 ? [e, o] : [o, e]) : null;
      if (st.badge && songOf(s)) it.badge = await MaiOverlay.badge(e, U, { label, duo: pair && pair.map((x, i) => ({ name: st.names[i], diff: x.diff, level: x.level })) });
      if (pair) {
        const v = await MaiOverlay.vs(pair.map((x, i) => ({ name: st.names[i], ach: x.ach, rank: x.ach != null ? MaiSongs.rank(x.ach) : '' })), U, W, H);
        it.vs = { ...v, at: resultAt(s) };
      }
      if (kop) {
        const a = achOf(s), prev = best[slot], up = a != null && (prev == null || a > prev), before = best.slice();
        if (up) best[slot] = a;
        const to = best.reduce((x, v) => x + (v || 0), 0);
        const h = await MaiOverlay.hud(slots, slot, before, best.slice(), U, W);
        it.hud = { ...h, at: resultAt(s), from: sum, to, atlas,
          plus: up ? await MaiOverlay.plus(to - sum, U, prev != null) : a != null ? await MaiOverlay.note(`沒有超過最佳 ${prev.toFixed(4)}%`, U) : null };
        lastFrom = sum;
        sum = to;
      }
      items.push(it);
    }
    // the close, on the last clip: what's on it gives way to a summary; the clip runs (past where it was to stop, if
    // need be) to the fade's end
    const close = (bmp, total) => {
      const last = items[n - 1], s = list[n - 1], dur = s.rec.info ? s.rec.info.duration : Infinity;
      const at = Math.max(1, Math.min(finaleAt(s), dur - s.start - FIN.in - FIN.hold - FIN.out - 0.1));
      last.end = Math.min(dur, s.start + at + FIN.in + FIN.hold + FIN.out);
      last.fadeOut = FIN.out;
      last.finale = { at, in: FIN.in, bmp, total };
      // (the result's music going on under the summary to the fade, though the result itself may leave first)
      if (last.sfx) for (const x of last.sfx.list) if (x.loop) x.end = Infinity;
      return last;
    };
    if (kop && n) {
      // (a KOP: the total panel and its "+…" give way, the total counting up from the songs before to the end)
      const ends = kop.slots.filter((g) => g.best).map((g) => ({ ...entryOf(g.best), plays: g.plays.filter((x) => achOf(x) != null).length }));
      const o = await MaiOverlay.outro({ title: st.title, entries: ends }, W, H, MaiSongs.rank, true);
      const last = close(o.bmp, { atlas, from: lastFrom, to: sum, dur: 1.2, x: o.number.x, y: o.number.y, h: o.number.h });
      if (last.hud) Object.assign(last.hud, { plus: null, to: last.hud.from, after: last.hud.before });
    } else if (film && st.duo && n) {
      // (two players' songs, two or more: how many each won, every song's pair, their totals)
      const duels = list.filter((x) => rival(x)).map((x) => { const e = entryOf(x), o = rival(x); return { title: e.title, artist: e.artist, jacket: e.jacket, a: x.rec.duo.me === 0 ? [e.ach, o.ach] : [o.ach, e.ach] }; });
      if (duels.length >= 2) close((await MaiOverlay.duel({ title: st.title, names: st.names, entries: duels }, W, H)).bmp, null);
    }
    return { items, size: drawsOn(st, list) ? { w: W, h: H } : null };
  }

  let exWorker = null;
  $('#runAll').addEventListener('click', async () => {
    const st = settings(), film = st.mode !== 'each', list = film ? filmList(chosen(), st) : chosen();
    if (!list.length || S.running) return;
    if (st.mode === 'kop' && !list.some((s) => achOf(s) != null)) { toast('還沒有任何一首有達成率：回「編輯」在歌曲資訊填上，才能算總分'); return; }
    const names = film ? [filmName(list)] : namesFor(list);
    // Chrome, Edge: straight to disk (one output: where to save it; several: a folder), so nothing big sits in memory
    let dir = null, handle = null;
    if (names.length === 1 && canPickFile) {
      try { handle = await window.showSaveFilePicker({ suggestedName: names[0], id: 'zt-maimai-out', startIn: 'videos', types: [{ description: 'MP4 影片', accept: { 'video/mp4': ['.mp4'] } }] }); }
      catch (e) { if (e && e.name === 'AbortError') return; handle = null; }
    } else if (names.length > 1 && canPickFolder) {
      try { dir = await window.showDirectoryPicker({ id: 'zt-maimai-out', mode: 'readwrite', startIn: 'videos' }); }
      catch (e) { if (e && e.name === 'AbortError') { toast('沒有選擇存放的資料夾，已取消'); return; } dir = null; }
    }
    for (const j of S.queue) if (j.result && j.result.url) URL.revokeObjectURL(j.result.url);
    S.queue = film ? [{ id: 1, songs: list, film: true, name: names[0], run: 'wait', p: 0, dur: list.reduce((a, x) => a + x.end - x.start, 0), err: '', result: null, handle: null, t0: 0 }]
      : list.map((song, k) => ({ id: k + 1, songs: [song], name: names[k], run: 'wait', p: 0, dur: song.end - song.start, err: '', result: null, handle: null, t0: 0 }));
    Object.assign(S, { running: true, hasRun: true, stop: false, dir, t0: performance.now() });
    renderStep3();
    try {
      if (handle) { S.queue[0].handle = handle; S.queue[0].name = handle.name; }
      if (dir) for (const j of S.queue) { if (S.stop) break; j.name = await freeName(dir, j.name); j.handle = await dir.getFileHandle(j.name, { create: true }); }
      if (S.stop) for (const j of S.queue) j.run = 'stopped';
      else {
        // what each output is made of (the cards drawn here, with this page's fonts)
        const jobs = [];
        for (const j of S.queue) {
          if (S.stop) break;
          const { items, size } = await itemsFor(j.songs, st, film);
          jobs.push({ id: j.id, name: j.name, handle: j.handle || undefined, items, opts: { fade: st.fade, maxShort: st.maxShort, keepHdr: st.keepHdr && !drawsOn(st, j.songs), live: st.live, size } });
        }
        if (!S.stop) await exportJobs(jobs);
      }
      // the files made for outputs that didn't get done (failed, stopped, never started) go again
      for (const j of S.queue) {
        if (j.run === 'done' || !j.handle) continue;
        if (dir) await dir.removeEntry(j.handle.name).catch(() => {});
        else if (j.handle.remove) await j.handle.remove().catch(() => {});
      }
    } catch (e) { console.error(e); toast('匯出時出了問題：' + ((e && e.message) || e)); }
    for (const j of S.queue) if (j.run === 'wait' || j.run === 'running') j.run = 'stopped';
    S.running = false;
    renderStep3();
    const done = S.queue.filter((j) => j.run === 'done');
    if (done.length) toast(dir ? `完成 ${done.length} 個，已存到「${dir.name}」` : handle ? `完成，已存成「${handle.name}」` : `完成 ${done.length} 個`);
  });
  function exportJobs(jobs) {
    return new Promise((ok) => {
      let w;
      try { w = new Worker(WORKER('wExport', 'assets/export.js')); } catch { for (const j of S.queue) { j.run = 'fail'; j.err = '這個瀏覽器不能在背景匯出'; } ok(); return; }
      exWorker = w;
      const byId = new Map(S.queue.map((j) => [j.id, j]));
      const end = () => { if (exWorker === w) exWorker = null; w.terminate(); ok(); };
      w.onmessage = (e) => {
        const d = e.data, j = byId.get(d.id);
        if (d.type === 'progress' && j) {
          if (j.run === 'wait') { j.run = 'running'; j.t0 = performance.now(); renderStep3(); }
          j.p = d.p; tick3(j);
        } else if (d.type === 'done' && j) {
          j.run = 'done'; j.p = 1;
          let url = null;
          if (d.file) { url = URL.createObjectURL(d.file); el('a', { href: url, download: j.name }).click(); }
          j.result = { size: d.size || (d.file && d.file.size) || 0, seconds: d.seconds || 0, took: d.took || 0, url, entry: d.entry || null, copied: !!d.copied, hdr: !!d.hdr, where: d.where };
          for (const s of j.songs) count(s.end - s.start);
          renderStep3();
        } else if (d.type === 'error' && j) {
          j.run = d.canceled ? 'stopped' : 'fail'; j.err = d.canceled ? '' : d.message || '匯出失敗';
          renderStep3();
        } else if (d.type === 'end') end();
      };
      w.onerror = (e) => { e.preventDefault(); for (const j of S.queue) if (j.run === 'wait' || j.run === 'running') { j.run = 'fail'; j.err = '匯出時出了問題：' + (e.message || ''); } end(); };
      for (const j of S.queue) { j.run = 'wait'; j.t0 = performance.now(); }
      // (the cards' pictures go to the worker, not copied)
      const tr = [];
      for (const job of jobs) for (const it of job.items) {
        for (const b of [it.bmp, it.badge && it.badge.bmp, it.hud && it.hud.before, it.hud && it.hud.after, it.hud && it.hud.plus]) if (b && !tr.includes(b)) tr.push(b);
      }
      w.postMessage({ jobs }, tr);
      renderStep3();
    });
  }
  $('#stopRun').addEventListener('click', () => { S.stop = true; if (exWorker) exWorker.postMessage({ cancel: true }); });
  $('#restart').addEventListener('click', () => restart());
  function restart() {
    letGo(S.queue);
    for (const r of S.recs) { if (r.worker) r.worker.terminate(); if (r.recogWorker) r.recogWorker.terminate(); if (r.fetcher) r.fetcher.terminate(); if (r.url) URL.revokeObjectURL(r.url); dropDisk(r); }
    recogWait.length = 0; recogBusy = null; audioWait.length = 0;
    closeCard();
    Object.assign(S, { recs: [], songs: [], cur: null, sel: null, hasRun: false, queue: [], pending: null, auto: true, kopPick: null });
    loadMonitor(null);
    goto(1);
  }
  // an export done with: its download links, and its songs in the browser's private files (they were downloaded from
  // there) — a minute later, in case a download is still reading one
  function letGo(queue) {
    const urls = queue.map((j) => j.result && j.result.url).filter(Boolean), names = queue.map((j) => j.result && j.result.entry).filter(Boolean);
    if (urls.length || names.length) setTimeout(() => { urls.forEach((u) => URL.revokeObjectURL(u)); if (names.length) cleanDisk(names); }, 60000);
  }
  // a phone's song, made: one output, nothing drawn on it — its picture copied as it was filmed (HDR, either way up), its
  // sound done again with the clean audio and the game's sounds, faded in and out — straight into the private files
  // (never memory: a phone has little), by a worker of its own, gone after → { p: Promise<export.js's done>, cancel }
  function exportOne(s, st, name, onP) {
    let w = null, stop = false;
    const p = (async () => {
      const { items } = await itemsFor([s], st, false);
      if (stop) throw Object.assign(new Error('已取消'), { canceled: true });
      return new Promise((ok, no) => {
        let got = null, err = null;
        try { w = new Worker(WORKER('wExport', 'assets/export.js')); } catch { no(new Error('這個瀏覽器不能在背景做影片')); return; }
        w.onmessage = (e) => {
          const d = e.data || {};
          if (d.type === 'progress') onP(d.p);
          else if (d.type === 'done') got = d;
          else if (d.type === 'error') err = d;
          else if (d.type === 'end') { w.terminate(); if (got) ok(got); else no(Object.assign(new Error((err && err.message) || '做不出來'), { canceled: !!(err && err.canceled) })); }
        };
        w.onerror = (e) => { e.preventDefault(); w.terminate(); no(new Error('做影片時出了問題')); };
        w.postMessage({ jobs: [{ id: 1, name, items, opts: { fade: 0.5, maxShort: 0, keepHdr: true, audioFade: true, phone: true, live: st.live, size: null } }] });
      });
    })();
    return { p, cancel: () => { stop = true; if (w) w.postMessage({ cancel: true }); } };
  }
  // what a phone keeps of its songs for sharing later (phone.js's list): their names in the private files, 3 days
  const KEPT_DAYS = 3;
  function keptNames() {
    try { const l = JSON.parse(localStorage.getItem('zt-maimai-made') || '[]'); return Array.isArray(l) ? l.filter((x) => x && x.entry && Date.now() - x.t < KEPT_DAYS * 864e5).map((x) => x.entry) : []; } catch { return []; }
  }
  // (sharing on a phone reads the whole file into memory: the idle sound worker goes first)
  function freeWorkers() { if (alignW && !alignJobs.size) { alignW.terminate(); alignW = null; } }
  // songs in the browser's private files: these names (this tab's), or every one (what earlier visits left) but those
  // a phone keeps
  function cleanDisk(names) {
    return new Promise((done) => {
      try {
        const w = new Worker(WORKER('wExport', 'assets/export.js')), t = setTimeout(() => { w.terminate(); done(); }, 5000);
        w.onmessage = (e) => { if (e.data && e.data.type === 'cleaned') { clearTimeout(t); w.terminate(); done(); } };
        w.onerror = (e) => { e.preventDefault(); clearTimeout(t); w.terminate(); done(); };
        w.postMessage({ clean: names || true, keep: names ? null : keptNames() });
      } catch { done(); }
    });
  }
  // what earlier visits left goes only when no other maimai tab is open (its songs may still be downloading): each tab
  // holds the lock shared for as long as it's open, and the clean needs it alone
  function cleanLeftovers() {
    const L = navigator.locks;
    if (!L) { cleanDisk(); return; }
    const hold = () => L.request('zt-maimai-out', { mode: 'shared' }, () => new Promise(() => {})).catch(() => {});
    // (and the videos fetched from links on earlier visits)
    const cleanIn = () => navigator.storage.getDirectory().then((r) => r.removeEntry('maimai-in', { recursive: true })).catch(() => {});
    L.request('zt-maimai-out', { mode: 'exclusive', ifAvailable: true }, (lock) => (lock ? Promise.all([cleanDisk(), cleanIn()]) : null)).then(hold, hold);
  }

  // ---------- the counter ----------
  // Only numbers leave the browser: one song and its length in seconds, never anything about it.
  function count(seconds) {
    if (!onServer) return;
    fetch('api/stats/processed', { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true, body: JSON.stringify({ files: 1, seconds: Math.round(seconds) }) }).then(loadStats).catch(() => {});
  }
  async function loadStats() {
    if (!onServer) return;
    try {
      const r = await fetch('api/stats', { cache: 'no-store' });
      const st = r.ok ? await r.json() : null;
      if (st && st.files > 0) $('#heroCount').replaceChildren('已幫大家剪了 ', el('b', { class: 'hero-num', text: st.files.toLocaleString('zh-TW') }), ' 首歌');
    } catch {}
  }
  window.addEventListener('beforeunload', (e) => { if (S.running || S.recs.some((r) => r.status === 'run' || r.status === 'fetch')) { e.preventDefault(); e.returnValue = ''; } });
  // (for the tests: the state, read only)
  window.__maimai = S;
  if (!PHONE) delete document.documentElement.dataset.phone;
  else {
    document.documentElement.dataset.phone = '';
    phone = window.MaiPhone({ S, MB, MD, el, $, $$, toast, fmtBytes, fmtDur, fmtTc, clamp, setText, onServer, KEPT_DAYS,
      songsOf, chosen, numberOf, titleOf, songOf, entryOf, addFiles, removeRec, restart, setSong, setMe, rival, achOk, achDoubt, flagOf, checksOf, JUDGE,
      drawThumb, listThumb, thumbAt, setEdge, applyRule, ruleText, cuePump, cuesOf, sfxBlobs, cuePlan, fx: () => sfxGot, hasClean, useSource, queueAudio, exportOne, cleanDisk, count, saveOut, freeWorkers,
      work: () => ({ scan: scanning(), read: !!recogBusy || recogWait.length > 0, audio: audioBusy || audioWait.length > 0 }) });
  }
  cleanLeftovers();
  loadStats();
  render();
})();
