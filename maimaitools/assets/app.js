/* ZhuyuanLoveMaimai — a maimai session filmed with a phone (the whole recording: menus, several songs, often two
   credits) into one clip per song, each from its track start screen through the play to the result screen, faded in
   and out. All in this browser tab. Three steps:
     1 drop recordings: each is read by assets/analyze.js (a worker: a picture about once a second, the sound's shape)
       and assets/detect.js finds the songs in what it saw;
     2 check every song: the monitor (the file's own <video>), the songs, the frames around each song's start and end
       with a handle to drag (snapping to where the screen changes), the whole recording below. A handle dragged on
       one song becomes a rule ("1.2 s before the track start screen") the others can take, and the next recording too;
     3 export: assets/export.js (a worker) cuts each song out with Mediabunny — re-encoded with the fades, or copied
       as it is without them — straight into a folder (Chrome, Edge) or as downloads.
   On a server only the counts (songs, seconds) are reported. */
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
  const ON_PHONE = matchMedia('(max-width: 640px)');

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
  const S = { step: 1, recs: [], songs: [], cur: null, sel: null, running: false, hasRun: false, stop: false, auto: true, rule: loadRule(), hdr: loadHdr(), queue: [], t0: 0, dir: null };
  let nextId = 1;
  const songsOf = (rec) => S.songs.filter((s) => s.rec === rec).sort((a, b) => a.start - b.start);
  const chosen = () => S.recs.flatMap((r) => songsOf(r).filter((s) => s.on));
  const selSong = () => S.songs.find((s) => s.id === S.sel) || null;
  const numberOf = (song) => songsOf(song.rec).indexOf(song) + 1;
  const titleOf = (song) => song.name.trim() || `第 ${numberOf(song)} 首`;
  const fadeLen = () => +($('input[name=fade]:checked') || { value: 0.5 }).value;
  const isHdr = (song) => !!(song.rec.info && song.rec.info.video && song.rec.info.video.hdr);

  // the rule learned from the handles, kept in this browser for the next recording
  function loadRule() { try { const r = JSON.parse(localStorage.getItem('zt-maimai-rule') || 'null'); return r && typeof r === 'object' ? { s: r.s || null, e: r.e || null } : { s: null, e: null }; } catch { return { s: null, e: null }; } }
  function saveRule() { try { localStorage.setItem('zt-maimai-rule', JSON.stringify(S.rule)); } catch {} }
  // an HDR recording faded: 'keep' (only the sound fades, the picture copied) or 'sdr' (the picture too, made SDR)
  function loadHdr() { try { return localStorage.getItem('zt-maimai-hdr') === 'keep' ? 'keep' : 'sdr'; } catch { return 'sdr'; } }

  // ---------- steps ----------
  const STEP_NAMES = ['放入毛片', '檢查每首歌', '匯出'];
  function allowed(n) {
    if (S.running) return n === 3;
    if (n === 1) return true;
    const ready = S.recs.some((r) => r.status === 'ready'), busy = S.recs.some((r) => r.status === 'run' || r.status === 'wait');
    if (n === 2) return ready && !busy;
    return ready && !busy && chosen().length > 0;
  }
  function goto(n) {
    if (!allowed(n)) return;
    const was = S.step;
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
    $('#mStep').replaceChildren(`步驟 ${S.step}／3・`, el('b', { text: STEP_NAMES[S.step - 1] }));
  }
  function render() {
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
  $('#next1').addEventListener('click', () => goto(2));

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
  function removeRec(rec) {
    if (S.running) return;
    if (rec.worker) { rec.worker.terminate(); rec.worker = null; }
    if (rec.url) URL.revokeObjectURL(rec.url);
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
      else if (d.type === 'info') { rec.info = d; renderStep1(); }
      else if (d.type === 'progress') { rec.p = d.p; tick1(rec); }
      else if (d.type === 'thumbs') putThumbs(rec, d);
      else if (d.type === 'done') done(rec, d.f);
      else if (d.type === 'error') fail(rec, d.canceled ? '已取消' : readable(d.message));
    };
    w.onerror = (e) => { e.preventDefault(); fail(rec, '分析時出了問題：' + (e.message || '')); };
    w.postMessage({ file: rec.file });
    render();
  }
  // (an iPhone's HEVC: Safari, and Chrome / Edge on a Mac or a Windows PC with the hardware for it, decode it; Chrome on
  // Linux doesn't. The camera can also film H.264, which every browser decodes.)
  function noPicture(codec) {
    const name = CODEC[codec] || String(codec || '').toUpperCase();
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
    rec.status = 'ready';
    rec.secs = (performance.now() - rec.t0) / 1000;
    const ruled = !!(S.rule.s || S.rule.e);
    for (const d of rec.det.songs) {
      const bad = d.flags.includes('cut-start') || d.flags.includes('cut-end') || d.flags.includes('short');
      S.songs.push({ id: nextId++, rec, start: d.start, end: d.end, ev: d.ev || {}, sure: d.sure, flags: d.flags.slice(), on: d.sure && !bad, name: '', lock: { s: false, e: false } });
    }
    if (ruled) for (const s of songsOf(rec)) placeByRule(s, S.rule);
    rec.ruled = ruled && songsOf(rec).length > 0;
    pump();
    const busy = S.recs.some((r) => r.status === 'run' || r.status === 'wait');
    if (!busy && S.step === 1) {
      const n = S.recs.reduce((a, r) => a + (r.status === 'ready' ? songsOf(r).length : 0), 0);
      if (S.auto && n) { S.auto = false; toast(`找到 ${n} 首歌，檢查一下開頭和結尾`); goto(2); return; }
    }
    render();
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
    g.fillStyle = '#dfe3ea'; g.fillRect(0, 0, cv.width, cv.height);
    if (!a) return;
    const k = Math.max(cv.width / a[3], cv.height / a[4]), w = a[3] * k, h = a[4] * k;
    g.drawImage(a[0], a[1], a[2], a[3], a[4], (cv.width - w) / 2, (cv.height - h) / 2, w, h);
  }
  const listThumb = (song) => { const t = song.ev && song.ev.T0 != null ? song.ev.T0 + 1.5 : song.start + 3; return Math.min(t, song.end); };

  function recMeta(rec) {
    const i = rec.info, v = i && i.video, parts = [];
    if (rec.status === 'ready') parts.push(songsOf(rec).length ? `找到 ${songsOf(rec).length} 首歌` : '沒有找到歌');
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
        : rec.status === 'wait' ? el('span', { class: 'src-meta', text: '等待分析' })
        : el('span', { class: 'src-meta', text: recMeta(rec), title: recMeta(rec) });
      return el('li', { class: 'src', 'data-id': rec.id },
        el('span', { class: 'src-no', text: k + 1 }),
        el('span', { class: 'src-text' },
          el('span', { class: 'src-name', text: rec.name, title: rec.name }), meta,
          rec.status === 'run' ? el('div', { class: 'progress' }, el('span', { class: 'src-bar', style: `width:${(rec.p * 100).toFixed(1)}%` })) : null),
        el('button', { type: 'button', class: 'icon-btn', 'aria-label': `移除 ${rec.name}`, title: '移除', text: '×', onclick: () => removeRec(rec) }));
    }));
    const busy = S.recs.filter((r) => r.status === 'run' || r.status === 'wait').length, songs = S.recs.reduce((a, r) => a + (r.status === 'ready' ? songsOf(r).length : 0), 0);
    $('#note1').textContent = !n ? '還沒有加入影片。' : busy ? `分析中…（${n} 支）` : `${n} 支・找到 ${songs} 首歌`;
    $('#next1').disabled = !allowed(2);
  }
  // cheap update while analysing: the number and the bar
  function tick1(rec) {
    if (S.step !== 1) return;
    const row = $(`.src[data-id="${rec.id}"]`);
    if (!row) return;
    const p = $('.src-p', row), bar = $('.src-bar', row);
    if (p) setText(p, `${Math.floor(rec.p * 100)}%`);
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
    const row = $(`.song[data-id="${song.id}"]`);
    if (row) row.scrollIntoView({ block: 'nearest' });
  }

  function renderEdit() {
    if (S.step !== 2) return;
    const rec = S.cur, songs = rec ? songsOf(rec) : [], sel = selSong();
    // the recordings, when there are several
    const ready = S.recs.filter((r) => r.status === 'ready');
    $('#recs').replaceChildren(...(ready.length > 1 ? ready.map((r) => el('button', { type: 'button', class: `rec-tab${r === rec ? ' on' : ''}`, title: r.name, onclick: () => pickRec(r) },
      el('span', { text: r.name }), el('b', { text: `${songsOf(r).length} 首` }))) : []));
    setText($('#songsTitle'), songs.length ? `找到 ${songs.length} 首` : '沒有找到歌');
    setText($('#songsSub'), rec && rec.ruled ? '已照你上次的習慣調整' : rec && songs.some((s) => !s.sure) ? '灰色的不太確定，請看一下' : '');
    $('#slist').replaceChildren(...(songs.length ? songs.map((s) => songRow(s)) : [el('li', { class: 'slist-empty', text: rec && rec.f && !rec.f.video && !rec.f.audio ? '這支影片讀不到畫面和聲音' : '沒有自動找到。播到歌開始的地方，按「＋ 在播放位置加一首」' })]));
    const on = chosen();
    $('#note2').replaceChildren(...(on.length ? ['勾選 ', el('b', { text: `${on.length} 首` }), `・共 ${fmtDur(on.reduce((a, s) => a + s.end - s.start, 0))}`] : ['還沒有勾選要匯出的歌']));
    $('#next2').disabled = !on.length;
    setText($('#next2'), on.length ? `下一步：匯出 ${on.length} 首 →` : '下一步：匯出 →');
    for (const b of [$('#seeStart'), $('#seeEnd'), $('#setIn'), $('#setOut')]) b.disabled = !sel;
    $('#edges').classList.toggle('none', !sel);
    renderRule();
    drawAll();
  }
  function songRow(s) {
    const cv = el('canvas', { width: 128, height: 72, 'aria-hidden': 'true' });
    drawThumb(cv, s.rec, listThumb(s));
    const flag = !s.sure ? '可能是一首歌？' : s.flags.includes('cut-start') ? '開頭被切到' : s.flags.includes('cut-end') ? '結尾被切到'
      : s.flags.includes('short') ? '可能中途跳過' : s.flags.includes('long') ? '長曲？還是兩首' : '';
    const name = el('input', { class: 'song-name', type: 'text', value: s.name, placeholder: `第 ${numberOf(s)} 首`, 'aria-label': `第 ${numberOf(s)} 首的名稱（檔名用）`, maxlength: '80', spellcheck: 'false' });
    name.addEventListener('input', () => { s.name = name.value; });
    name.addEventListener('keydown', (e) => {
      // (not the Enter / Escape that picks or drops a 注音 candidate)
      if (!e.isComposing && e.keyCode !== 229 && (e.key === 'Enter' || e.key === 'Escape')) name.blur();
      e.stopPropagation();
    });
    const box = el('input', { type: 'checkbox', 'aria-label': `匯出第 ${numberOf(s)} 首` });
    box.checked = s.on;
    box.addEventListener('change', () => { s.on = box.checked; if (s.on) s.sure = true; renderEdit(); focusRow(s); });
    return el('li', { class: `song${s.id === S.sel ? ' sel' : ''}${s.on ? '' : ' off'}`, 'data-id': s.id, onclick: (e) => { if (!e.target.closest('input, button')) pickSong(s); } },
      box, cv,
      el('span', { class: 'song-text' }, name,
        el('span', { class: 'song-sub' }, el('b', { text: fmtDur(s.end - s.start) }), `・${fmtDur(s.start)} → ${fmtDur(s.end)}`),
        flag ? el('span', { class: 'song-flag', text: flag }) : null),
      el('button', { type: 'button', class: 'icon-btn', 'aria-label': `刪除第 ${numberOf(s)} 首`, title: '刪除', text: '×', onclick: () => removeSong(s) }));
  }
  // (the row's checkbox focused again after the list is rebuilt, else the add button: a keyboard keeps its place)
  function focusRow(s) {
    const b = s && $(`.song[data-id="${s.id}"] input[type=checkbox]`);
    (b || $('#addSong')).focus({ preventScroll: true });
  }
  function removeSong(s) {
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
    const s = { id: nextId++, rec, start, end, ev: {}, sure: true, flags: [], on: true, name: '', lock: { s: true, e: true } };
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
  $('#ruleApply').addEventListener('click', () => {
    const p = S.pending;
    if (!p) return;
    S.rule[p.which === 'start' ? 's' : 'e'] = p.r;
    saveRule();
    let n = 0;
    for (const s of S.songs) {
      if (s === p.from || s.lock[p.which === 'start' ? 's' : 'e']) continue;
      placeByRule(s, p.which === 'start' ? { s: p.r, e: null } : { s: null, e: p.r });
      n++;
    }
    S.pending = null;
    recenter(selSong());
    renderEdit();
    toast(`其他 ${n} 首也調好了，下次的影片也會這樣`);
  });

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
      fade.style.opacity = Math.min(1 - a, vid.paused ? 0.45 : 1).toFixed(3); tag.classList.remove('out');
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
  function drawOv() {
    const dpr = Math.min(2, window.devicePixelRatio || 1), W = ov.clientWidth, H = ov.clientHeight, rec = S.cur;
    if (!W || !H) return;
    if (ovCv.width !== Math.round(W * dpr) || ovCv.height !== Math.round(H * dpr)) { ovCv.width = Math.round(W * dpr); ovCv.height = Math.round(H * dpr); }
    const g = ovCv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    if (!rec || !rec.info) return;
    const dur = rec.info.duration || 1, x = (t) => (t / dur) * W, heat = rec.det && rec.det.heat;
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#d92d50';
    if (heat) {
      g.fillStyle = accent;
      for (let px = 0; px < W; px++) {
        const a = Math.floor((px / W) * dur), b = Math.max(a + 1, Math.floor(((px + 1) / W) * dur));
        let m = 0; for (let k = a; k < b && k < heat.length; k++) m = Math.max(m, heat[k]);
        if (m < 0.04) continue;
        g.globalAlpha = 0.12 + 0.3 * m; g.fillRect(px, H * (1 - 0.55 * m) - 2, 1, H * 0.55 * m);
      }
      g.globalAlpha = 1;
    }
    g.font = '700 11px -apple-system, "PingFang TC", "Noto Sans TC Web", "Noto Sans TC", sans-serif';
    g.textBaseline = 'middle'; g.textAlign = 'center';
    for (const s of songsOf(rec)) {
      const x0 = x(s.start), x1 = Math.max(x0 + 3, x(s.end)), sel = s.id === S.sel;
      roundRect(g, x0, 5, x1 - x0, H - 10, 5);
      g.fillStyle = sel ? accent : s.on ? 'rgba(217,45,80,.32)' : 'rgba(120,128,140,.18)';
      g.fill();
      g.lineWidth = sel ? 2 : 1;
      g.strokeStyle = sel ? '#fff' : s.on ? accent : 'rgba(120,128,140,.6)';
      if (!s.on) g.setLineDash([3, 3]);
      g.stroke(); g.setLineDash([]);
      if (x1 - x0 > 16) { g.fillStyle = sel ? '#fff' : '#17202c'; g.fillText(String(numberOf(s)), (x0 + x1) / 2, H / 2); }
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
  new ResizeObserver(() => { if (S.step === 2) { const s = selSong(); for (const st of STRIPS) { const w = st.el.clientWidth; if (w && Math.abs(clamp(w / 30, 8, 30) - st.W) > 0.5) recenter(s, st.which); } drawAll(); } }).observe($('#step2'));

  // keys in step 2: space plays, I / O set the ends, ← → a frame (Shift: a second), ↑ ↓ the songs
  document.addEventListener('keydown', (e) => {
    if (S.step !== 2 || e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = e.target.tagName;
    if ((tag === 'INPUT' && (e.target.type === 'text' || e.key === ' ')) || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const s = selSong();
    if (e.key === ' ' && !(tag === 'BUTTON' && e.target.closest('.panel-foot'))) { e.preventDefault(); vid.paused ? play() : pause(); }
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
  for (const n of $$('input[name=fade], input[name=res]')) n.addEventListener('change', () => { renderStep3(); });
  for (const n of $$('input[name=hdr]')) n.addEventListener('change', () => {
    S.hdr = n.value;
    try { localStorage.setItem('zt-maimai-hdr', S.hdr); } catch {}
    renderStep3();
  });

  // ---------- step 3: export ----------
  function settings() { return { fade: fadeLen(), maxShort: +$('input[name=res]:checked').value, keepHdr: S.hdr === 'keep' }; }
  const sanitize = (s) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80);
  // file names: the typed name, else the recording's name and the song's number; no two the same in one export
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
  function renderStep3() {
    if (S.step !== 3) return;
    const st = settings(), list = S.running || S.hasRun ? S.queue.map((j) => j.song) : chosen();
    $('#step3').classList.toggle('running', S.running);
    // HDR: a page can pass an HDR frame on but not change it (drawn, to be faded, it becomes SDR), so an HDR song
    // fades its picture as SDR, or stays HDR with its picture copied and only its sound faded
    const fade = st.fade > 0, nHdr = list.filter(isHdr).length, keep = fade && st.keepHdr && nHdr > 0;
    const copy = !fade || (keep && nHdr === list.length); // every picture copied
    for (const i of $$('input[name=res]')) i.disabled = copy || S.running;
    for (const i of $$('input[name=fade]')) i.disabled = S.running;
    // whether these songs are HDR (the recordings: one, or more); without a fade they stay so, whatever was chosen
    const many = new Set(list.map((s) => s.rec)).size > 1;
    $('#hdrTag').hidden = !nHdr;
    setText($('#hdrTag'), nHdr === list.length ? (many ? '都是 HDR' : '這支是 HDR') : `${nHdr} 首是 HDR`);
    $('#hdrSeg').hidden = !nHdr;
    for (const i of $$('input[name=hdr]')) { i.checked = i.value === (fade ? S.hdr : 'keep'); i.disabled = !fade || S.running; }
    $('#hdrNone').hidden = !!nHdr;
    setText($('#hdrNone'), many ? '都不是 HDR' : '這支不是 HDR');
    const big = list.some((s) => s.rec.info && s.rec.info.video && Math.min(s.rec.info.video.width, s.rec.info.video.height) > (st.maxShort || 1e9));
    const line = (cls, ...words) => el('li', { class: cls }, el('span', {}, ...words));
    const lines = [line(null, el('b', { text: `${list.length} 首` }), '，每首一個 MP4')];
    if (!fade) lines.push(line(null, '不重新壓縮：', el('b', { text: nHdr ? '原畫質、保留 HDR、幾秒就好' : '原畫質、幾秒就好' }), '，開頭會從最近的關鍵影格開始（早一點點）'));
    else if (copy) {
      lines.push(line(null, `只淡入淡出聲音（${st.fade} 秒），畫面不重新壓縮：`, el('b', { text: '保留 HDR、幾秒就好' })));
      lines.push(line(null, '開頭會從最近的關鍵影格開始（早一點點）'));
    } else {
      lines.push(line(null, `前後 ${st.fade} 秒淡入淡出，`, el('b', { text: big ? `縮成 ${st.maxShort}p` : '維持原解析度' }), '重新壓縮（H.264）'));
      if (keep) lines.push(line(null, `HDR 的 ${nHdr} 首只淡聲音，畫面`, el('b', { text: '保留 HDR' })));
      else if (nHdr) lines.push(line('warn', 'HDR 會轉成 SDR（瀏覽器還不能修改 HDR 畫面），顏色可能和手機上不同'));
    }
    lines.push(line(null, canPickFolder && list.length > 1 ? '選一個資料夾，直接存進去' : canPickFile && list.length === 1 ? '選擇存放的位置，直接存進去' : '做好一首就下載一首'));
    $('#plan').replaceChildren(...lines);
    renderOutputs();
    const finished = S.hasRun && !S.running;
    $('#runAll').hidden = finished;
    $('#runAll').disabled = !list.length || S.running;
    setText($('#runAll'), S.running ? '匯出中…' : list.length > 1 ? `開始匯出 ${list.length} 首 →` : '開始匯出 →');
    $('#restart').hidden = !finished;
    $('#back3').disabled = S.running;
    $('#overallRow').hidden = !S.running && !S.hasRun;
    renderOverall();
    renderStepper();
  }
  function jobOf(s) { return S.queue.find((j) => j.song === s); }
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
  function renderOutputs() {
    const list = S.running || S.hasRun ? S.queue.map((j) => j.song) : chosen(), names = S.running || S.hasRun ? S.queue.map((j) => j.name) : namesFor(list);
    $('#rlist').replaceChildren(...list.map((s, k) => {
      const j = jobOf(s), run = j ? j.run : 'idle', cls = run === 'done' ? 'ok' : run === 'fail' ? 'bad' : run === 'running' ? 'busy' : '';
      const status = el('span', { class: 'out-status', 'aria-hidden': 'true' });
      if (run === 'running') status.append(el('span', { class: 'spinner' }));
      else if (run === 'done') status.textContent = '✓';
      else if (run === 'fail') status.textContent = '!';
      else status.append(el('span', { class: 'dot-wait' }));
      const cv = el('canvas', { width: 128, height: 72, 'aria-hidden': 'true' });
      drawThumb(cv, s.rec, listThumb(s));
      const main = el('div', { class: 'out-main' },
        el('div', { class: 'out-title' }, el('b', { class: 'out-name', text: names[k], title: names[k] }), el('span', { class: 'out-meta', text: `${fmtDur(s.end - s.start)}・${fmtDur(s.start)} → ${fmtDur(s.end)}` })));
      if (j && j.result) main.append(el('div', { class: 'out-size' }, el('b', { text: fmtBytes(j.result.size) }), el('span', { class: 'saved', text: (j.result.copied ? '沒有重新壓縮' : `花了 ${fmtDur(j.result.took)}`) + (j.result.hdr ? '・保留 HDR' : isHdr(s) ? '・轉成 SDR' : '') })));
      else if (run === 'fail') main.append(el('span', { class: 'out-msg bad', text: j.err, title: j.err }));
      else if (run === 'running') main.append(el('div', { class: 'progress' }, el('span', { style: `width:${(j.p * 100).toFixed(1)}%` })), el('span', { class: 'status', text: statusText(j) }));
      else if (j) main.append(el('span', { class: 'status', text: statusText(j) }));
      const act = el('div', { class: 'out-actions' });
      if (j && j.result && j.result.url) act.append(el('a', { class: 'btn primary', href: j.result.url, download: j.name, text: '下載' }));
      else if (j && j.result) act.append(el('span', { class: 'tag', text: '已存檔' }));
      return el('li', { class: `out ${cls}`, 'data-sid': s.id }, status, cv, main, act);
    }));
  }
  function overall() {
    const q = S.queue, total = q.reduce((a, j) => a + j.dur, 0) || 1;
    const doneDur = q.reduce((a, j) => a + (['done', 'fail', 'stopped'].includes(j.run) ? j.dur : j.run === 'running' ? j.dur * j.p : 0), 0);
    const p = doneDur / total, secs = (performance.now() - S.t0) / 1000;
    return { p, left: p > 0.02 && secs > 3 ? (secs / p) * (1 - p) : 0 };
  }
  function renderOverall() {
    const ov3 = $('#overall'), q = S.queue;
    if (!S.running && !S.hasRun) { ov3.replaceChildren(); return; }
    const done = q.filter((j) => j.run === 'done');
    if (!S.running) {
      ov3.replaceChildren(el('span', { class: 'ov-text' }, done.length ? `完成 ${done.length} 首・` : (S.stop ? '已停止' : '沒有完成的檔案'), done.length ? el('b', { text: fmtBytes(done.reduce((a, j) => a + j.result.size, 0)) }) : null),
        el('span', { class: 'ov-sub', text: S.dir ? `存在「${S.dir.name}」資料夾` : done.some((j) => j.result.url) ? '檔案已經下載' : done.length ? '檔案已經存好' : '' }));
    } else {
      const { p, left } = overall(), idx = q.findIndex((j) => j.run === 'running');
      ov3.replaceChildren(
        el('span', { class: 'ov-text' }, `正在匯出第 ${Math.max(1, idx + 1)} / ${q.length} 首・`, el('b', { id: 'ovPct', text: `${Math.floor(p * 100)}%` })),
        el('span', { class: 'ov-sub', id: 'ovLeft', text: left ? `全部剩下約 ${fmtDur(left)}` : '' }),
        el('div', { class: 'progress' }, el('span', { id: 'ovBar', style: `width:${(p * 100).toFixed(1)}%` })));
    }
    $('#stopRun').hidden = !S.running;
    $('#h3p').textContent = S.running ? '處理中請不要關閉這個分頁' : S.hasRun ? (done.length === q.length ? '全部完成' : `完成 ${done.length} / ${q.length} 首`) : '每首存成一個 MP4';
    $('#note3').textContent = S.running ? `${done.length} / ${q.length} 首完成` : '';
  }
  let tickPending = false;
  function tick3(j) {
    if (tickPending || S.step !== 3) return;
    tickPending = true;
    requestAnimationFrame(() => {
      tickPending = false;
      if (j.run !== 'running') return;
      const row = $(`.out[data-sid="${j.song.id}"]`);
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
  let exWorker = null;
  $('#runAll').addEventListener('click', async () => {
    const st = settings(), list = chosen();
    if (!list.length || S.running) return;
    const names = namesFor(list);
    // Chrome, Edge: straight to disk (one song: where to save it; several: a folder), so nothing big sits in memory
    let dir = null, handle = null;
    if (list.length === 1 && canPickFile) {
      try { handle = await window.showSaveFilePicker({ suggestedName: names[0], id: 'zt-maimai-out', startIn: 'videos', types: [{ description: 'MP4 影片', accept: { 'video/mp4': ['.mp4'] } }] }); }
      catch (e) { if (e && e.name === 'AbortError') return; handle = null; }
    } else if (list.length > 1 && canPickFolder) {
      try { dir = await window.showDirectoryPicker({ id: 'zt-maimai-out', mode: 'readwrite', startIn: 'videos' }); }
      catch (e) { if (e && e.name === 'AbortError') { toast('沒有選擇存放的資料夾，已取消'); return; } dir = null; }
    }
    for (const j of S.queue) if (j.result && j.result.url) URL.revokeObjectURL(j.result.url);
    S.queue = list.map((song, k) => ({ id: k + 1, song, name: names[k], run: 'wait', p: 0, dur: song.end - song.start, err: '', result: null, handle: null, t0: 0 }));
    Object.assign(S, { running: true, hasRun: true, stop: false, dir, t0: performance.now() });
    renderStep3();
    try {
      if (handle) { S.queue[0].handle = handle; S.queue[0].name = handle.name; }
      // one worker per recording, its songs in one go (one reading of the file)
      for (const rec of S.recs) {
        const jobs = S.queue.filter((j) => j.song.rec === rec);
        if (!jobs.length) continue;
        if (S.stop) { for (const j of jobs) j.run = 'stopped'; continue; }
        if (dir) for (const j of jobs) { if (S.stop) break; j.name = await freeName(dir, j.name); j.handle = await dir.getFileHandle(j.name, { create: true }); }
        // (停止 pressed while the folder's files were being made: none of this recording's songs start)
        if (S.stop) for (const j of jobs) j.run = 'stopped';
        else await exportRec(rec, jobs, st);
        // the files made for songs that didn't get done (failed, stopped, never started) go again
        for (const j of jobs) {
          if (j.run === 'done' || !j.handle) continue;
          if (dir) await dir.removeEntry(j.handle.name).catch(() => {});
          else if (j.handle.remove) await j.handle.remove().catch(() => {});
        }
      }
    } catch (e) { console.error(e); toast('匯出時出了問題：' + ((e && e.message) || e)); }
    for (const j of S.queue) if (j.run === 'wait' || j.run === 'running') j.run = 'stopped';
    S.running = false;
    renderStep3();
    const done = S.queue.filter((j) => j.run === 'done');
    if (done.length) toast(dir ? `完成 ${done.length} 首，已存到「${dir.name}」` : handle ? `完成，已存成「${handle.name}」` : `完成 ${done.length} 首`);
  });
  function exportRec(rec, jobs, st) {
    return new Promise((ok) => {
      let w;
      try { w = new Worker(WORKER('wExport', 'assets/export.js')); } catch { for (const j of jobs) { j.run = 'fail'; j.err = '這個瀏覽器不能在背景匯出'; } ok(); return; }
      exWorker = w;
      const byId = new Map(jobs.map((j) => [j.id, j]));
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
          j.result = { size: d.size || (d.file && d.file.size) || 0, seconds: d.seconds || 0, took: d.took || 0, url, entry: d.entry || null, copied: !!d.copied, hdr: !!d.hdr };
          count(j.dur);
          renderStep3();
        } else if (d.type === 'error' && j) {
          j.run = d.canceled ? 'stopped' : 'fail'; j.err = d.canceled ? '' : d.message || '匯出失敗';
          renderStep3();
        } else if (d.type === 'end') end();
      };
      w.onerror = (e) => { e.preventDefault(); for (const j of jobs) if (j.run === 'wait' || j.run === 'running') { j.run = 'fail'; j.err = '匯出時出了問題：' + (e.message || ''); } end(); };
      for (const j of jobs) { j.run = 'wait'; j.t0 = performance.now(); }
      w.postMessage({ file: rec.file, jobs: jobs.map((j) => ({ id: j.id, start: j.song.start, end: j.song.end, name: j.name, handle: j.handle || undefined })), opts: { fade: st.fade, maxShort: st.maxShort, keepHdr: st.keepHdr } });
      renderStep3();
    });
  }
  $('#stopRun').addEventListener('click', () => { S.stop = true; if (exWorker) exWorker.postMessage({ cancel: true }); });
  $('#restart').addEventListener('click', () => {
    letGo(S.queue);
    for (const r of S.recs) { if (r.worker) r.worker.terminate(); if (r.url) URL.revokeObjectURL(r.url); }
    Object.assign(S, { recs: [], songs: [], cur: null, sel: null, hasRun: false, queue: [], pending: null, auto: true });
    loadMonitor(null);
    goto(1);
  });
  // an export done with: its download links, and its songs in the browser's private files (they were downloaded from
  // there) — a minute later, in case a download is still reading one
  function letGo(queue) {
    const urls = queue.map((j) => j.result && j.result.url).filter(Boolean), names = queue.map((j) => j.result && j.result.entry).filter(Boolean);
    if (urls.length || names.length) setTimeout(() => { urls.forEach((u) => URL.revokeObjectURL(u)); if (names.length) cleanDisk(names); }, 60000);
  }
  // songs in the browser's private files: these names (this tab's), or every one (what earlier visits left)
  function cleanDisk(names) {
    return new Promise((done) => {
      try {
        const w = new Worker(WORKER('wExport', 'assets/export.js')), t = setTimeout(() => { w.terminate(); done(); }, 5000);
        w.onmessage = (e) => { if (e.data && e.data.type === 'cleaned') { clearTimeout(t); w.terminate(); done(); } };
        w.onerror = (e) => { e.preventDefault(); clearTimeout(t); w.terminate(); done(); };
        w.postMessage({ clean: names || true });
      } catch { done(); }
    });
  }
  // what earlier visits left goes only when no other maimai tab is open (its songs may still be downloading): each tab
  // holds the lock shared for as long as it's open, and the clean needs it alone
  function cleanLeftovers() {
    const L = navigator.locks;
    if (!L) { cleanDisk(); return; }
    const hold = () => L.request('zt-maimai-out', { mode: 'shared' }, () => new Promise(() => {})).catch(() => {});
    L.request('zt-maimai-out', { mode: 'exclusive', ifAvailable: true }, (lock) => (lock ? cleanDisk() : null)).then(hold, hold);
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
  window.addEventListener('beforeunload', (e) => { if (S.running || S.recs.some((r) => r.status === 'run')) { e.preventDefault(); e.returnValue = ''; } });
  // (for the tests: the state, read only)
  window.__maimai = S;
  cleanLeftovers();
  loadStats();
  render();
})();
