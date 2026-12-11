/* maimai 剪輯 on a phone: not the editor made small — its own way through, over the same engine (app.js hands it what it
   needs, MaiPhone(api) → { render, tick, light }). 選錄影 → 等它找歌 → 確認 → 每首分享到 YouTube:
     1 匯入: one big button (the phone's own menu: its photos, the camera, its files); the songs kept from before
     2 確認: the analysis with the recording's pictures filling in, then a card per song — jacket, title, chart,
       achievement, what's being done — ticked to be made; one question on a card whose reading isn't sure; a song's
       page: the made video itself as its preview (what's seen and heard is what's shared — no Web Audio, no 1 GB
       <video>), its score, which song, its start and end by the recording's pictures, its clean audio
     3 發佈: each song made — its picture copied as filmed (HDR, either way up), the sound done again — with its title
       and description written (Japanese style), shared (the share sheet: YouTube, 儲存影片) or saved (Android's Chrome
       shares 50 MB at most)
   One heavy job at a time, the screen kept on (an iPhone freezes a hidden tab after ~20 s); the songs made are kept 3
   days with their titles, for when the tab is closed while the user's in YouTube. Every layer (a step, a song's page,
   a panel) is a history entry: the back gesture goes one back. */
window.MaiPhone = (A) => {
  'use strict';
  const { S, el, $, toast, fmtBytes, fmtDur, setText, songsOf, songOf, numberOf } = A;
  const UA = navigator.userAgent;
  const IOS = /iPhone|iPad|iPod/.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1), ANDROID = /Android/i.test(UA);
  const SITE = A.onServer ? `${location.origin}/maimai` : 'https://tools.zhuyuan.tw/maimai';
  // (Android's Chrome shares a file of 50 MB at most; an iPhone reads the whole file into memory to share it — how far
  // that goes isn't known: tried, and saved instead when it fails)
  const SHARE_MAX = ANDROID ? 50 * 2 ** 20 : 2e9;
  const MAKE_WAIT = 1200;
  const get = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch { return d; } };
  const put = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const sanitize = (t) => String(t).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 90);

  // ---------- state ----------
  // step 1 匯入 · 2 確認 · 3 發佈; song: the song page open (an id), open: its sections opened by hand; panel: a bottom
  // panel ('menu' | 'sound' | 'leave' | 'stop'); q: songs waiting to be made, job: the one being made; kept: the songs
  // made, with their titles, kept in the private files ([{ entry, name, title, desc, sub, jk, t, dur, size, short,
  // cpy, shared }], earlier visits' too)
  const P = { step: 1, song: null, open: {}, panel: null, more: false, q: [], job: null, kept: [], gone: null, gate: null, wake: 'off', crash: null, light: false, pickT0: 0, slow: 0, seek: null, focus: null, stage: null, hidden: false };
  const layers = [];

  // ---------- the frame ----------
  const root = el('div', { class: 'ph-app', id: 'phApp' });
  const top = el('header', { class: 'ph-top' });
  const steps = el('nav', { class: 'ph-steps', 'aria-label': '步驟' }, ...['匯入', '確認', '發佈'].map((t, k) => el('span', { 'data-n': k + 1 }, el('i', { text: String(k + 1) }), t)));
  const banner = el('div', { class: 'ph-banner', role: 'status', hidden: true });
  const main = el('main', { class: 'ph-main' });
  const foot = el('footer', { class: 'ph-foot' });
  const sheet = el('section', { class: 'ph-sheet', 'aria-label': '一首歌', hidden: true });
  const shade = el('div', { class: 'ph-shade', hidden: true, onclick: () => { if (P.panel !== 'leave') back(); } });
  const panel = el('section', { class: 'ph-panel', hidden: true });
  // (the recording picked: the phone's own menu — 照片圖庫, 拍攝影片, 選擇檔案 — from a label over the input)
  const file = el('input', { type: 'file', id: 'phFile', class: 'ph-file', accept: 'video/*,.mp4,.mov,.m4v', multiple: true, 'aria-label': '選擇錄影' });
  file.addEventListener('click', () => { P.pickT0 = Date.now(); });
  file.addEventListener('change', () => {
    const wait = P.pickT0 ? (Date.now() - P.pickT0) / 1000 : 0, list = [...file.files];
    file.value = '';
    if (!list.length) return;
    P.slow = IOS && wait > 30 ? wait : 0;
    P.crash = null; P.gone = null;
    const had = S.recs.length;
    A.addFiles(list);
    if (S.recs.length > had && P.step !== 2) { P.step = 2; S.step = 2; layers.length = 0; push('list'); }
    render();
  });
  root.append(top, steps, banner, main, foot, sheet, shade, panel, file);
  document.body.prepend(root);

  // ---------- history: one layer back at a time ----------
  function push(k) { layers.push(k); history.pushState({ ph: layers.length }, ''); }
  const back = () => history.back();
  const busyWork = () => S.recs.length > 0 && (S.songs.length > 0 || S.recs.some((r) => r.status !== 'error'));
  addEventListener('popstate', (e) => {
    const n = (e.state && e.state.ph) || 0;
    while (layers.length > n) {
      const k = layers.pop();
      if (k === 'panel') P.panel = null;
      else if (k === 'song') { P.song = null; P.open = {}; }
      else if (k === 'pub') { P.step = S.recs.length ? 2 : 1; S.step = Math.min(S.step, 2); }
      else if (k === 'list') {
        // (leaving the songs: asked first — what's made stays)
        if (busyWork()) { layers.push('list'); history.pushState({ ph: layers.length }, ''); P.panel = 'leave'; push('panel'); break; }
        P.step = 1;
      }
    }
    render();
  });
  // leaving for good: the work stopped, back to the start (the songs made stay)
  function leave() {
    stopMaking();
    A.restart();
    P.step = 1; P.song = null; P.panel = null; P.more = false;
    const n = layers.length;
    if (n) history.go(-n); else render();
  }

  // ---------- what this phone can't do, said before any waiting ----------
  function gateOf() {
    if (/\bLine\//i.test(UA)) return 'line';
    if (/FBAN|FBAV|FB_IAB|Instagram/i.test(UA)) return 'app';
    if (!A.MB || !A.MD) return 'load';
    if (!window.isSecureContext) return 'https';
    // (an iPhone before iOS 26: no AudioDecoder / AudioEncoder — the sound can't be done again)
    const v = typeof window.VideoDecoder === 'function' && typeof window.VideoEncoder === 'function', a = typeof window.AudioDecoder === 'function' && typeof window.AudioEncoder === 'function';
    if (!v || !a) return IOS ? 'ios' : 'browser';
    return null;
  }
  P.gate = gateOf();
  // (a private tab: no room in the private files for a song)
  if (!P.gate) (async () => {
    try {
      const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('maimai-out', { create: true });
      await d.getFileHandle('.probe', { create: true });
      await d.removeEntry('.probe');
    } catch { P.gate = 'private'; render(); }
  })();
  const GATE = {
    ios: ['這支 iPhone 還不能剪', ['更新到 iOS 26 以上，再用 Safari 打開這一頁', '或用電腦打開'], 'copy'],
    browser: ['這個瀏覽器還不能剪', ['iPhone 用 Safari（iOS 26 以上），Android 用最新版的 Chrome', '或用電腦打開'], 'copy'],
    line: ['在 LINE 裡沒辦法存影片', ['用手機的瀏覽器打開這一頁'], 'line'],
    app: ['在這個 App 裡沒辦法存影片', ['點右上角的 ⋯，選「用瀏覽器開啟」'], null],
    private: ['無痕分頁放不下影片', ['請開一般的分頁，再打開這一頁'], 'copy'],
    https: ['請用正式網址打開', ['tools.zhuyuan.tw/maimai'], 'copy'],
    load: ['這一頁沒有載入完整', ['請重新整理'], null],
  };
  function copyBtn(text, label = '複製網址') {
    const b = el('button', { type: 'button', class: 'ph-btn', text: label });
    b.addEventListener('click', async () => { if (await copy(text)) { setText(b, '已複製'); setTimeout(() => setText(b, label), 1500); } });
    return b;
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
    // (an older browser: a selected box, copied)
    const t = el('textarea', { class: 'ph-copy', readonly: true }); t.value = text; document.body.append(t); t.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch {} t.remove();
    if (!ok) toast('複製不了，請長按自己複製');
    return ok;
  }
  function renderGate() {
    const [h, lines, act] = GATE[P.gate];
    top.replaceChildren(el('div', { class: 'ph-topin' }, el('span'), el('b', { class: 'ph-name', text: 'maimai 剪輯' }), el('span')));
    steps.hidden = true; banner.hidden = true; foot.hidden = true; sheet.hidden = true; panel.hidden = shade.hidden = true;
    main.replaceChildren(el('div', { class: 'ph-gate' }, el('h2', { text: h }), ...lines.map((t) => el('p', { text: t })),
      act === 'copy' ? el('p', { class: 'ph-url', text: SITE.replace(/^https?:\/\//, '') }) : null,
      act === 'copy' ? copyBtn(SITE) : act === 'line' ? el('a', { class: 'ph-btn primary', href: `${location.pathname}?openExternalBrowser=1`, text: '用瀏覽器開' }) : null));
  }

  // ---------- the songs kept for sharing (3 days) ----------
  // (earlier visits': each one's file looked for — gone ones dropped; the expired go with app.js's clean)
  function loadKept() {
    const l = get('zt-maimai-made', []);
    return Array.isArray(l) ? l.filter((x) => x && x.entry && Date.now() - x.t < A.KEPT_DAYS * 864e5) : [];
  }
  const saveKept = () => put('zt-maimai-made', P.kept.map(({ file, url, ...x }) => x));
  P.kept = loadKept();
  saveKept();
  (async () => {
    if (!P.kept.length) return;
    let dir = null;
    try { dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('maimai-out'); } catch {}
    for (const k of P.kept.slice()) {
      try { k.file = await (await dir.getFileHandle(k.entry)).getFile(); } catch { P.kept = P.kept.filter((x) => x !== k); }
    }
    saveKept();
    render();
  })();
  const keptOf = (s) => (s.made ? P.kept.find((k) => k.entry === s.made.entry) : null);
  const earlier = () => P.kept.filter((k) => !S.songs.some((s) => s.made && s.made.entry === k.entry));
  // a song made: into the list (its title and description as they are now; brought up to date as they change)
  function keep(s) {
    const t = texts(s), song = songOf(s);
    P.kept = P.kept.filter((k) => k.entry !== s.made.entry);
    P.kept.unshift({ entry: s.made.entry, name: t.file, title: t.title, desc: t.desc, sub: t.sub, jk: song ? MaiSongs.jacketUrl(song) : '', t: Date.now(), dur: s.made.dur, size: s.made.size, short: isShort(s), cpy: isCpy(s), shared: false, file: s.made.file });
    saveKept();
  }
  function refreshKept(s) {
    const k = keptOf(s);
    if (!k) return;
    const t = texts(s), song = songOf(s);
    if (k.title === t.title && k.desc === t.desc && k.sub === t.sub && k.name === t.file) return;
    Object.assign(k, { title: t.title, desc: t.desc, sub: t.sub, name: t.file, jk: song ? MaiSongs.jacketUrl(song) : k.jk, cpy: isCpy(s) });
    saveKept();
  }
  // every song kept, gone in 6 s (復原 brings them back)
  function clearKept() {
    const list = earlier().concat(S.songs.filter((s) => s.made && !s.mk).map(keptOf).filter(Boolean));
    if (!list.length) return;
    const names = list.map((k) => k.entry);
    P.kept = P.kept.filter((k) => !names.includes(k.entry));
    const madeOf = S.songs.filter((s) => s.made && names.includes(s.made.entry)).map((s) => [s, s.made]);
    for (const [s] of madeOf) s.made = null;
    saveKept(); render();
    const t = setTimeout(() => { for (const [, m] of madeOf) if (m.url) URL.revokeObjectURL(m.url); A.cleanDisk(names); }, 6000);
    toast(`已清掉 ${list.length} 支影片`, 6000, { label: '復原', run: () => {
      clearTimeout(t);
      for (const [s, m] of madeOf) if (S.songs.includes(s) && !s.made) s.made = m;
      P.kept = list.concat(P.kept); saveKept(); render();
    } });
  }

  // ---------- the screen kept on while working; what was being done, for the next load ----------
  const cueBusy = () => S.out.sfx !== false && S.sfxOk !== false && S.songs.some((s) => s.cue && !s.cue.d);
  const working = () => { const w = A.work(); return w.scan || w.read || w.audio || cueBusy() || !!P.job || P.q.length > 0; };
  let lock = null, asking = false;
  async function awake(on, force) {
    if (!on) { if (lock) { const l = lock; lock = null; l.release().catch(() => {}); } P.wake = 'off'; return; }
    if (lock || asking || document.visibilityState !== 'visible' || (P.wake === 'fail' && !force)) return;
    if (!navigator.wakeLock) { P.wake = 'fail'; return; }
    asking = true;
    try {
      lock = await navigator.wakeLock.request('screen');
      P.wake = 'on';
      lock.addEventListener('release', () => { lock = null; if (P.wake === 'on') P.wake = 'off'; });
    } catch { P.wake = 'fail'; }
    asking = false;
    renderBanner();
  }
  // (the stage being worked at, kept in this browser: found at the next load, the tab was closed during it — hidden:
  // the phone froze it in the background; seen: out of memory, the next time lighter)
  function stage() {
    const w = A.work(), st = w.scan ? 'scan' : w.read || w.audio || cueBusy() ? 'read' : P.job ? 'make' : null;
    if (st === P.stage) return;
    if (P.stage && !st) put('zt-maimai-crash', null);
    P.stage = st;
    put('zt-maimai-busy', st ? { stage: st, vis: document.visibilityState, t: Date.now() } : null);
  }
  {
    const b = get('zt-maimai-busy', null);
    put('zt-maimai-busy', null);
    if (b && b.stage && Date.now() - b.t < 6 * 3600e3) {
      const c = get('zt-maimai-crash', null), n = c && c.stage === b.stage ? c.n + 1 : 1;
      put('zt-maimai-crash', { stage: b.stage, n });
      P.crash = { hidden: b.vis === 'hidden', twice: n >= 2 };
      P.light = !P.crash.hidden || (c && c.light) || false;
      if (P.light) put('zt-maimai-crash', { stage: b.stage, n, light: true });
    }
  }
  document.addEventListener('visibilitychange', () => {
    const vis = document.visibilityState;
    if (P.stage) put('zt-maimai-busy', { stage: P.stage, vis, t: Date.now() });
    if (vis === 'hidden') { P.hidden = working(); return; }
    if (P.hidden && working()) toast('接著處理', 2500);
    P.hidden = false;
    if (working()) awake(true, true);
  });
  // (the page left on purpose — a link, the tab closed — isn't a crash)
  addEventListener('pagehide', () => put('zt-maimai-busy', null));

  // ---------- the songs: what's asked, what's being done ----------
  const reading = (s) => s.rec.recog === 'run' || s.rec.recog === 'wait';
  const audioBusy = (s) => !!s.audio && /^(find|fetch|align)$/.test(s.audio.state);
  // the one question a card asks — which song (not read, or not sure), or whether the number is right — or null
  function qOf(s) {
    const i = s.info;
    if (!window.MaiSongs || !A.onServer || reading(s)) return null;
    if (!i || i.sid == null) return s.play ? { k: 'pick' } : null;
    if (!i.sure && !i.hand) return { k: 'song' };
    if (i.ach != null && !A.achOk(s)) return { k: 'ach' };
    return null;
  }
  const looks = (s) => !!qOf(s) || !!A.flagOf(s);
  // what's being done with a song, in a few words, and how it looks ('' | 'ok' | 'warn' | 'bad')
  function statusOf(s) {
    const a = s.audio, mk = s.mk;
    if (mk && mk.state === 'run') return [`${s.made ? '更新中' : '做影片'} ${Math.floor((mk.p || 0) * 100)}%`, ''];
    if (mk && mk.state === 'wait') return [s.made ? '等一下就更新' : '等前面的歌…', ''];
    if (mk && mk.state === 'fail') return [`做不出來：${mk.err}`, 'bad'];
    if (reading(s) && !(s.info && s.info.sid != null)) return [s.rec.recog === 'run' ? '讀取歌名…' : '等一下就讀歌名', ''];
    if (a && /^(find|fetch)$/.test(a.state)) return ['找原曲…', ''];
    if (a && a.state === 'align') return ['對時中…', ''];
    if (s.made) return [`${fmtDur(s.made.dur)}・好了`, 'ok'];
    const flag = A.flagOf(s);
    if (flag) return [flag, 'warn'];
    const len = fmtDur(s.end - s.start);
    if (!a) return [len, ''];
    if (a.state === 'ok') return [`${len}・${a.src && a.src.kind === 'lib' ? '遊戲音檔' : '原曲'}已對齊`, ''];
    return [`${len}・沒找到原曲，用現場聲音`, ''];
  }
  const DIFF = (d) => (window.MaiSongs && MaiSongs.DIFF[d]) || null;
  // the play's marks as players write them: FC (no MISS), FC+ (nor GOOD), AP (nothing under PERFECT), AP+ (all CRITICAL)
  function marks(s) {
    const r = s.info && s.info.res, c = r && r.sure && r.counts;
    if (!c) return '';
    if (c.great === 0 && c.good === 0 && c.miss === 0) return c.p === 0 ? 'AP+' : 'AP';
    return c.miss === 0 ? (c.good === 0 ? 'FC+' : 'FC') : '';
  }
  const isShort = (s) => { const v = s.rec.info && s.rec.info.video, dur = s.made ? s.made.dur : s.end - s.start; return !!v && v.height >= v.width && dur <= 180; };
  const isCpy = (s) => { const g = songOf(s); return !!g && g.c === 'POPS＆アニメ'; };
  // the title and description, Japanese style: 【maimaiでらっくす】氷滅の135小節 [MASTER 14+] 97.1567% S【直撮り】 — the
  // achievement only when it's sure (read surely, nothing against it, or confirmed), the judgments only when they add up;
  // a Short's tags while there's room (100 at most); the chart's type only for a song with both
  function texts(s) {
    const song = songOf(s), i = s.info || {};
    if (!song) return { title: '', desc: '', sub: A.titleOf(s), file: sanitize(`maimai ${A.titleOf(s)}`) };
    const types = new Set(song.s.map((x) => x[0]).filter((t) => t !== 'utage')), d = DIFF(i.diff);
    const chart = [types.size > 1 && i.type ? (i.type === 'dx' ? 'DX' : 'STD') : '', d ? d.label : '', i.level || ''].filter(Boolean).join(' ');
    const ok = i.ach != null && A.achOk(s), mk = marks(s), rank = ok ? MaiSongs.rank(i.ach) : '';
    const score = ok ? (i.ach >= 101 ? `${i.ach.toFixed(4)}% 理論値` : `${i.ach.toFixed(4)}% ${rank}${mk ? ` ${mk}` : ''}`) : mk;
    const make = (tags, cam) => `【maimaiでらっくす】${song.t}${chart ? ` [${chart}]` : ''}${score ? ` ${score}` : ''}${cam ? '【直撮り】' : ''}${tags ? ' #maimai #音ゲー' : ''}`;
    let title = make(isShort(s), true);
    if (title.length > 100) title = make(false, true);
    if (title.length > 100) title = make(false, false);
    const r = i.res, c = r && r.sure && r.counts;
    const desc = [`${song.t} / ${song.a}`, chart || null, ok ? `${i.ach.toFixed(4)}%（${rank}）${mk ? ` ${mk}` : ''}` : null,
      c ? `CRITICAL PERFECT ${c.cp}・PERFECT ${c.p}・GREAT ${c.great}・GOOD ${c.good}・MISS ${c.miss}` : null,
      c && r.dx != null && r.dxMax ? `でらっくスコア ${r.dx.toLocaleString('en')} / ${r.dxMax.toLocaleString('en')}` : null,
      '', '#maimai #maimaiでらっくす #音ゲー'].filter((x) => x != null).join('\n');
    return { title, desc, sub: [chart, ok ? `${i.ach.toFixed(4)}%` : ''].filter(Boolean).join('・'), file: sanitize(`${song.t} ${chart}${ok ? ` ${i.ach.toFixed(4)}%` : ''}`) };
  }
  const withUrl = () => get('zt-maimai-url', false);
  const descOf = (d) => (withUrl() ? `${d}\n剪輯：${SITE}` : d);

  // ---------- making: one song at a time, when its reading and timing are done ----------
  // what a made song depends on — when it changes (a start moved, the clean audio turned off, the game's sounds
  // heard), it's made again a moment later; the old file stays till the new one's done
  function sigOf(s) {
    const a = s.audio, plan = S.out.sfx === false ? [] : A.cuePlan(s, A.fx());
    const clean = S.out.clean && !s.noClean && A.hasClean(s) ? [a.src && (a.src.id || a.src.title), (a.al.offset + (a.nudge || 0)).toFixed(3)] : 0;
    return JSON.stringify([s.start.toFixed(2), s.end.toFixed(2), clean, clean ? S.out.live : 0, plan.map((c) => [c.file, c.at.toFixed(3)])]);
  }
  const stOf = (s) => ({ mode: 'each', badge: false, duo: false, names: ['1P', '2P'], clean: S.out.clean && !s.noClean, live: S.out.live, sfx: S.out.sfx !== false, maxShort: 0, fade: 0.5, keepHdr: true, best: true, title: '' });
  const canMake = (s) => S.songs.includes(s) && !reading(s) && !audioBusy(s);
  function enqueue(s) {
    if ((P.job && P.job.s === s) || P.q.includes(s)) return;
    P.q.push(s);
    s.mk = { state: 'wait', p: 0 };
    next();
  }
  async function next() {
    if (P.job) return;
    const w = A.work();
    if (w.scan || w.read || w.audio) return;
    P.q = P.q.filter((x) => S.songs.includes(x));
    const s = P.q.find(canMake);
    if (!s) return;
    P.q = P.q.filter((x) => x !== s);
    const job = P.job = { s, x: null };
    s.mk = { state: 'run', p: 0 };
    render();
    try {
      // (the recording's sounds listened for first: the jingle is the one heard best over all its songs)
      const fx = S.out.sfx !== false ? await A.sfxBlobs() : null;
      if (fx) for (const x of songsOf(s.rec)) await A.cuesOf(x, fx);
      // (and the library chart's beats, for the count-in: asked as soon as the song's sounds are known (render), waited
      // for up to 30 s — the library can take that long the first time)
      const a = s.audio;
      if (fx && S.out.count !== false && a && a.state === 'ok' && a.src && a.src.kind === 'lib') {
        if (a.beat === undefined) A.cuePlan(s, fx);
        for (let k = 0; k < 300 && s.audio === a && a.beat === null; k++) await new Promise((r) => setTimeout(r, 100));
      }
      if (P.job !== job) throw Object.assign(new Error('已取消'), { canceled: true });
      const sig = sigOf(s), t = texts(s);
      job.x = A.exportOne(s, stOf(s), `${t.file}.mp4`, (p) => { s.mk.p = p; tick(); });
      const d = await job.x.p;
      if (!S.songs.includes(s) || P.job !== job) { A.cleanDisk([d.entry]); throw Object.assign(new Error('已取消'), { canceled: true }); }
      const old = s.made;
      s.made = { sig, entry: d.entry, file: d.file, size: d.size, dur: d.seconds, hdr: d.hdr, url: null };
      s.mk = null;
      keep(s);
      if (old) { P.kept = P.kept.filter((k) => k.entry !== old.entry); saveKept(); if (old.url) setTimeout(() => URL.revokeObjectURL(old.url), 1000); A.cleanDisk([old.entry]); }
    } catch (e) {
      if (S.songs.includes(s)) s.mk = e && e.canceled ? null : { state: 'fail', err: String((e && e.message) || e).slice(0, 60) };
      if (!(e && e.canceled)) console.warn('phone make:', e);
    }
    if (P.job === job) P.job = null;
    render();
    next();
  }
  function stopMaking() {
    for (const s of P.q) s.mk = null;
    P.q = [];
    if (P.job) { const j = P.job; P.job = null; j.s.mk = null; if (j.x) j.x.cancel(); }
  }
  function unqueue(s) {
    P.q = P.q.filter((x) => x !== s);
    if (P.job && P.job.s === s) { const j = P.job; P.job = null; if (j.x) j.x.cancel(); }
    s.mk = null;
  }
  // made songs whose making has changed: again, after a pause (the next change waits on)
  const remakeAt = new Map();
  let remakeT = 0;
  function remakes() {
    for (const s of S.songs) {
      if (!s.made || s.mk || !s.on || reading(s) || audioBusy(s)) { remakeAt.delete(s); continue; }
      if (sigOf(s) === s.made.sig) { remakeAt.delete(s); continue; }
      const sig = sigOf(s), r = remakeAt.get(s);
      if (!r || r.sig !== sig) remakeAt.set(s, { sig, at: Date.now() + MAKE_WAIT });
    }
    let soonest = Infinity;
    for (const [s, r] of remakeAt) {
      if (r.at <= Date.now()) { remakeAt.delete(s); enqueue(s); } else soonest = Math.min(soonest, r.at);
    }
    clearTimeout(remakeT);
    if (soonest < Infinity) remakeT = setTimeout(render, soonest - Date.now() + 20);
  }

  // ---------- drawing: children kept by key, each made again only when what it shows changed (a button replaced
  // under a finger loses its tap — WebKit); live: what changes often (a percentage) set in place ----------
  function keyed(box, list) {
    const have = new Map([...box.children].map((n) => [n.dataset.k, n]));
    let prev = null;
    for (const it of list) {
      if (!it) continue;
      let n = have.get(it.key);
      if (!n || n.dataset.sig !== it.sig) {
        const m = it.make();
        m.dataset.k = it.key; m.dataset.sig = it.sig;
        if (n) n.replaceWith(m);
        n = m;
      }
      have.delete(it.key);
      if (it.live) it.live(n);
      const want = prev ? prev.nextSibling : box.firstChild;
      if (n !== want) box.insertBefore(n, want);
      prev = n;
    }
    for (const n of have.values()) n.remove();
  }
  const btn = (text, onclick, cls = '', more = {}) => el('button', { type: 'button', class: `ph-btn${cls ? ` ${cls}` : ''}`, text, onclick, ...more });
  const thumbCv = (s, w, h, t) => { const cv = el('canvas', { width: w * 2, height: h * 2, class: 'ph-thumb', 'aria-hidden': 'true' }); A.drawThumb(cv, s.rec, t == null ? A.listThumb(s) : t); return cv; };
  function pic(s, size = 56) {
    const song = songOf(s);
    if (song) return el('img', { class: 'ph-jk', src: MaiSongs.jacketUrl(song), alt: '', width: size, height: size, loading: 'lazy', decoding: 'async' });
    return thumbCv(s, size, size);
  }
  function facts(s, big) {
    const i = s.info || {}, d = DIFF(i.diff), out = [];
    if (d) out.push(el('b', { class: `diff d-${i.diff}` }, big ? `${d.label} ` : `${d.short} `, i.level || ''));
    if (i.ach != null) out.push(el('span', { class: `ph-ach${A.achOk(s) ? '' : ' unsure'}`, text: `${i.ach.toFixed(4)}%` }));
    else if (s.info && !reading(s)) out.push(el('span', { class: 'ph-ach none', text: '—' }));
    if (i.ach != null && window.MaiSongs) out.push(el('span', { class: 'ph-rank', text: MaiSongs.rank(i.ach) }));
    const m = marks(s), r = i.res;
    if (m) out.push(el('b', { class: `mark m-${m.startsWith('AP') ? 'ap' : 'fc'}`, text: m }));
    if (r && r.newRecord) out.push(el('b', { class: 'mark m-new', text: 'NEW' }));
    const o = A.rival(s);
    if (o && o.ach != null) out.push(el('span', { class: 'ph-vs', text: `對手 ${o.ach.toFixed(4)}%` }));
    return out;
  }
  const infoSig = (s) => { const i = s.info || {}; return [i.sid, i.diff, i.type, i.level, i.ach, i.achSure, i.hand, i.sure, !!i.res && i.res.sure, s.name, s.rec.recog, A.achOk(s), A.flagOf(s), s.rec.duo ? [s.rec.duo.on, s.rec.duo.me] : 0]; };

  // ---------- the top bar, the steps, the banner, the bottom bar ----------
  function renderTop() {
    const lead = P.step === 1 ? (A.onServer ? el('a', { class: 'ph-back', href: '/', 'aria-label': '回首頁' }, '‹ ', el('span', { text: '首頁' })) : el('span'))
      : btn('‹', back, 'ph-back', { 'aria-label': '上一步' });
    const menu = P.step === 2 && S.recs.length ? btn('⋯', () => openPanel('menu'), 'ph-menu', { 'aria-label': '更多' }) : el('span');
    keyed(top, [{ key: 'top', sig: `${P.step}|${!!S.recs.length}|${P.step === 2}`, make: () => el('div', { class: 'ph-topin' }, lead, el('b', { class: 'ph-name', text: 'maimai 剪輯' }), menu) }]);
    steps.hidden = false;
    for (const n of steps.children) { const on = +n.dataset.n === P.step; n.classList.toggle('on', on); n.setAttribute('aria-current', on ? 'step' : 'false'); }
  }
  function renderBanner() {
    const busy = working();
    banner.hidden = !busy;
    if (!busy) return;
    const making = P.step === 3 ? P.q.length + (P.job ? 1 : 0) : 0;
    const text = P.wake === 'fail' ? '螢幕可能會自動鎖定・做好前別切走' : making ? `還有 ${making} 首在做・切到別的 App 會暫停` : '畫面會保持亮著・做好前別切走';
    banner.classList.toggle('warn', P.wake === 'fail');
    keyed(banner, [{ key: 'b', sig: `${text}|${P.wake}`, make: () => el('div', { class: 'ph-bin' }, el('i', { class: 'ph-dot', 'aria-hidden': 'true' }), el('span', { text }),
      P.wake === 'fail' && navigator.wakeLock ? btn('保持亮著', () => awake(true, true), 'small') : null) }]);
  }
  function renderFoot() {
    let b = null;
    if (P.step === 1) b = null;
    else if (P.step === 2) {
      const w = A.work(), live = S.recs.filter((r) => r.status === 'ready'), on = A.chosen();
      if (w.scan) b = { key: 'scan', label: '', none: true };
      else if (!live.length) b = { key: 'again', label: '換一支錄影', run: () => leave() };
      else if (!on.length) b = { key: 'none', label: '先勾一首', off: true };
      else {
        const ready = on.filter(canMake).length;
        if (w.read || ready < on.length) b = { key: 'wait', label: `讀取中 ${ready}/${on.length}…`, off: true };
        else {
          const todo = on.filter((s) => !s.made && !s.mk).length;
          b = { key: 'go', label: todo ? `做成影片（${todo} 首）` : '下一步：發佈', run: () => { for (const s of A.chosen().filter((x) => !x.made && !x.mk)) enqueue(s); goPub(); } };
        }
      }
    }
    if (P.step === 3) b = null;
    foot.hidden = !b || b.none;
    if (!b || b.none) { foot.replaceChildren(); return; }
    keyed(foot, [{ key: 'f', sig: `${b.key}|${b.label}|${!!b.off}`, make: () => btn(b.label, b.run, 'primary big', { disabled: !!b.off }) }]);
  }
  function goPub() {
    if (P.step === 3) return;
    P.step = 3; S.step = 3;
    push('pub');
    // (sharing reads the whole file into memory: what's idle goes first)
    A.freeWorkers();
    main.scrollTop = 0;
    render();
  }

  // ---------- 1 匯入 ----------
  function viewImport() {
    const ks = earlier(), unshared = ks.filter((k) => !k.shared).length, c = P.crash;
    const out = [];
    if (c) {
      const lines = c.twice ? ['這支手機做不完這段錄影', '先在「照片」把錄影剪短，或用電腦打開'] : c.hidden ? ['剛剛切走太久，手機把頁面關掉了', ks.length ? `做好的 ${ks.length} 首還在，其他的要再選一次同一支錄影` : '要再選一次同一支錄影'] : ['手機記憶體不夠，頁面重新開了', '關掉其他 App 和分頁再試一次，這次會用比較省記憶體的方式讀'];
      out.push({ key: 'crash', sig: JSON.stringify([lines, c.twice]), make: () => el('div', { class: 'ph-note warn' }, el('b', { text: lines[0] }), el('p', { text: lines[1] }), c.twice ? copyBtn(SITE) : null) });
    }
    if (P.gone) out.push({ key: 'gone', sig: P.gone, make: () => el('div', { class: 'ph-note bad' }, el('b', { text: P.gone })) });
    if (ks.length) {
      out.push({ key: 'kept', sig: JSON.stringify([ks.map((k) => k.entry), unshared]), make: () => el('div', { class: 'ph-kept' },
        el('span', { class: 'ph-label', text: '上次做好的影片' }),
        el('div', { class: 'ph-kept-row' }, ks[0].jk ? el('img', { class: 'ph-jk', src: ks[0].jk, alt: '', width: 44, height: 44 }) : null,
          el('span', {}, el('b', { text: `${ks[0].title ? ks[0].title.replace(/^【[^】]*】/, '').replace(/\s*\[.*$/, '') : ks[0].name}${ks.length > 1 ? ` 等 ${ks.length} 首` : ''}` }),
            el('small', { text: unshared ? `${unshared} 首還沒分享` : '都分享過了' }))),
        el('div', { class: 'ph-row2' }, btn('查看', () => goPub()), btn('清掉', clearKept, 'quiet'))) });
    }
    out.push({ key: 'pick', sig: 'pick', make: () => el('label', { class: 'ph-pick', for: 'phFile' }, el('b', { text: '選擇錄影' }), el('span', { text: '整段錄影就好，可以選好幾支' })) });
    if (IOS) out.push({ key: 'files', sig: 'files', make: () => el('details', { class: 'ph-more' }, el('summary', { text: '從「檔案」選比較快 ›' }),
      el('p', { text: '從「照片」選影片，iPhone 會先轉檔才交給網頁，長的錄影要等好幾分鐘。先在「照片」把錄影「儲存到檔案」，再點「選擇錄影」›「選擇檔案」，就能馬上開始。' })) });
    out.push({ key: 'foot', sig: 'foot', make: () => el('p', { class: 'ph-small', text: '影片只在這支手機裡處理，不會上傳' }) });
    return out;
  }

  // ---------- 2 確認: finding the songs ----------
  function viewScan() {
    const recs = S.recs, rec = recs.find((r) => r.status === 'run' || r.status === 'fetch') || recs.find((r) => r.status === 'wait') || recs[0];
    const k = recs.indexOf(rec), info = rec.info;
    const meta = [rec.name.replace(/\.[^.]+$/, ''), info ? fmtDur(info.duration) : null, fmtBytes(rec.file ? rec.file.size : 0)].filter(Boolean).join('・');
    const out = [];
    if (P.slow) out.push({ key: 'slow', sig: String(P.slow), make: () => el('div', { class: 'ph-note' }, el('p', { text: `剛剛 iPhone 準備錄影花了 ${fmtDur(P.slow)}；下次先存到「檔案」再選，就不用等` }), btn('✕', () => { P.slow = 0; render(); }, 'ph-x', { 'aria-label': '關掉' })) });
    out.push({ key: 'scan', sig: `${rec.id}|${meta}|${k}|${recs.length}`, make: () => el('div', { class: 'ph-scan' },
      el('p', { class: 'ph-small', text: recs.length > 1 ? `第 ${k + 1} 支 / 共 ${recs.length} 支・${meta}` : meta }),
      el('h2', { text: '找歌中' }), el('b', { class: 'ph-pct', text: '0%' }), el('div', { class: 'ph-bar' }, el('i')), el('p', { class: 'ph-eta', text: '' }),
      el('canvas', { class: 'ph-strip', width: 700, height: 104, 'aria-hidden': 'true' }),
      el('div', { class: 'ph-scan-foot' }, btn('停止', () => openPanel('stop'), 'quiet'))), live: (n) => scanLive(n, rec) });
    return out;
  }
  let stripAt = 0;
  function scanLive(n, rec) {
    const p = rec.p || 0;
    setText($('.ph-pct', n), `${Math.floor(p * 100)}%`);
    $('.ph-bar i', n).style.width = `${(p * 100).toFixed(1)}%`;
    const took = (performance.now() - (rec.t0 || performance.now())) / 1000;
    setText($('.ph-eta', n), rec.status === 'run' && p > 0.05 && took > 3 ? `剩約 ${fmtDur(Math.max(1, (took / p) * (1 - p)))}` : '');
    // (the recording's pictures as they come, left to right over its length)
    const now = performance.now();
    if (now - stripAt < 400) return;
    stripAt = now;
    const cv = $('.ph-strip', n), th = rec.th;
    if (!cv || !th || !th.n) return;
    const W = (cv.width = Math.round(cv.clientWidth * 2) || 700), H = cv.height, cw = Math.max(20, Math.round((H * th.w) / th.h)), cells = Math.ceil(W / cw);
    const total = Math.max(th.n, rec.info ? Math.round(rec.info.duration) : th.n), g = cv.getContext('2d');
    g.fillStyle = '#191919'; g.fillRect(0, 0, W, H);
    for (let c = 0; c < cells; c++) {
      const i = Math.floor(((c + 0.5) / cells) * total), a = A.thumbAt(rec, Math.min(i, th.n - 1));
      if (!a || i >= th.n) break;
      g.drawImage(a[0], a[1], a[2], a[3], a[4], c * cw, 0, cw - 2, H);
    }
  }

  // ---------- 2 確認: the songs ----------
  function card(s) {
    const n = numberOf(s), q = qOf(s), i = s.info || {};
    const box = el('button', { type: 'button', class: 'ph-check', role: 'checkbox', 'aria-checked': String(!!s.on), 'aria-label': `做第 ${n} 首`, onclick: () => tickSong(s) }, el('i', { 'aria-hidden': 'true' }));
    const body = el('button', { type: 'button', class: 'ph-card-main', onclick: () => openSong(s) },
      pic(s),
      el('span', { class: 'ph-card-text' },
        el('b', { class: 'ph-title' }, s.name.trim() ? el('i', { class: 'ph-no', text: `${n} ` }) : null, A.titleOf(s)),
        el('span', { class: 'ph-facts' }, ...facts(s)),
        el('span', { class: 'ph-st' })));
    const ask = q ? askOf(s, q) : null;
    return el('div', { class: `ph-card${s.on ? '' : ' off'}${q ? ' ask' : ''}` }, el('div', { class: 'ph-card-row' }, body, box), ask);
  }
  function askOf(s, q) {
    const i = s.info || {}, song = songOf(s);
    if (q.k === 'ach') {
      const crop = i.crop ? (() => { const c = el('canvas', { class: 'ph-crop', width: i.crop.width, height: i.crop.height, 'aria-label': '結算畫面上的數字' }); c.getContext('2d').drawImage(i.crop, 0, 0); return c; })() : null;
      return el('div', { class: 'ph-ask' }, el('p', { text: `達成率是 ${i.ach.toFixed(4)}% 嗎？` }), el('div', { class: 'ph-ask-row' }, crop,
        btn('對', () => { Object.assign(s.info, { achSure: true, hand: true }); render(); }), btn('改', () => openSong(s, 'score'))));
    }
    if (q.k === 'song') return el('div', { class: 'ph-ask' }, el('p', { text: `是「${song ? song.t : ''}」嗎？` }), el('div', { class: 'ph-ask-row' },
      btn('是', () => { Object.assign(s.info, { sure: true, hand: true }); render(); }), btn('換一首', () => openSong(s, 'song'))));
    return el('div', { class: 'ph-ask' }, el('p', { text: '這首是哪首？' }), el('div', { class: 'ph-ask-row' }, btn('選歌', () => openSong(s, 'song'))));
  }
  function tickSong(s) {
    s.on = !s.on;
    if (s.on) s.sure = true; else if (s.mk) unqueue(s);
    render();
  }
  function viewList() {
    const out = [], recs = S.recs, all = S.songs;
    const ready = recs.filter((r) => r.status === 'ready');
    const on = A.chosen(), look = on.filter(looks).length;
    if (!all.length && ready.length) out.push({ key: 'none', sig: 'none', make: () => el('div', { class: 'ph-empty' }, el('h2', { text: '沒找到 maimai 的歌' }), el('p', { text: '錄影要拍到機台的螢幕，從選歌到結算' })) });
    else if (all.length) {
      const sum = [`${all.filter((s) => s.sure).length} 首`, on.filter((s) => s.made).length ? `${on.filter((s) => s.made).length} 首好了` : null, look ? `${look} 首要看一下` : null].filter(Boolean).join('・');
      out.push({ key: 'sum', sig: `${sum}|${look}`, make: () => el('div', { class: 'ph-sum' }, el('span', { text: sum }), look ? btn('看看 ›', () => { const s = A.chosen().find(looks); if (s) openSong(s); }, 'link') : null) });
    }
    for (const rec of recs) {
      if (rec.status === 'run' || rec.status === 'wait' || rec.status === 'fetch') { out.push({ key: `scan${rec.id}`, sig: rec.status, make: () => el('div', { class: 'ph-sum' }, el('span', { text: `${rec.name.replace(/\.[^.]+$/, '')}・${rec.status === 'run' ? '找歌中' : '等一下就找'}` }), el('b', { class: 'ph-pct small' })), live: (n) => setText($('.ph-pct', n), rec.status === 'run' ? `${Math.floor((rec.p || 0) * 100)}%` : '') }); continue; }
      if (rec.status === 'error') { out.push({ key: `err${rec.id}`, sig: rec.err, make: () => el('div', { class: 'ph-note bad' }, el('b', { text: rec.name }), el('p', { text: rec.err }), btn('換一支錄影', () => leave())) }); continue; }
      const list = songsOf(rec);
      if (recs.length > 1) out.push({ key: `rec${rec.id}`, sig: `${rec.name}|${rec.info ? rec.info.duration : 0}`, make: () => el('h3', { class: 'ph-label', text: `${rec.name.replace(/\.[^.]+$/, '')}${rec.info ? `・${fmtDur(rec.info.duration)}` : ''}` }) });
      const d = rec.duo;
      if (d && !d.asked) out.push({ key: `duo${rec.id}`, sig: 'duo', make: () => el('div', { class: 'ph-ask duo' }, el('p', { text: '這支錄影有兩位玩家，你是哪一邊？' }),
        el('div', { class: 'ph-ask-row' }, btn('左邊', () => { d.on = true; A.setMe(rec, 0); d.asked = true; render(); }), btn('右邊', () => { d.on = true; A.setMe(rec, 1); d.asked = true; render(); }), btn('不是雙人', () => { d.on = false; d.asked = true; render(); }, 'quiet'))) });
      for (const s of list.filter((x) => x.sure || x.on)) out.push(cardItem(s));
      const rest = list.filter((x) => !x.sure && !x.on);
      if (rest.length) {
        out.push({ key: `more${rec.id}`, sig: `${rest.length}|${P.more}`, make: () => el('div', { class: 'ph-sum' }, el('span', { text: `另外 ${rest.length} 段不像整首歌` }), btn(P.more ? '收起' : '看看', () => { P.more = !P.more; render(); }, 'link')) });
        if (P.more) for (const s of rest) out.push(cardItem(s));
      }
    }
    return out;
  }
  const cardItem = (s) => ({ key: `s${s.id}`, sig: JSON.stringify([numberOf(s), s.on, infoSig(s), qOf(s), !!songOf(s)]), make: () => card(s),
    live: (n) => { const [t, c] = statusOf(s), st = $('.ph-st', n); setText(st, t); st.className = `ph-st${c ? ` ${c}` : ''}`; } });

  // ---------- a song's page ----------
  function openSong(s, part) {
    P.song = s.id;
    P.open = part ? { [part]: true } : {};
    P.focus = part === 'score' ? '.ph-sheet .ph-achin' : part === 'song' ? '.ph-sheet .ph-search' : null;
    if (layers[layers.length - 1] !== 'song') push('song');
    sheet.scrollTop = 0;
    render();
  }
  const pageList = () => (P.step === 3 ? pubSongs() : A.chosen().length ? S.songs.filter((x) => x.on || x.id === P.song) : S.songs).slice().sort((a, b) => S.recs.indexOf(a.rec) - S.recs.indexOf(b.rec) || a.start - b.start);
  function renderSong() {
    const s = S.songs.find((x) => x.id === P.song);
    sheet.hidden = !s;
    if (!s) { sheet.replaceChildren(); delete sheet.dataset.for; return; }
    // (not while something in it is typed)
    const at = document.activeElement;
    if (sheet.contains(at) && /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName) && sheet.dataset.for === String(s.id)) { liveSong(s); return; }
    if (sheet.dataset.for !== String(s.id)) { sheet.replaceChildren(); sheet.dataset.for = String(s.id); }
    const list = pageList(), k = list.indexOf(s), i = s.info || {}, song = songOf(s);
    const go = (d) => { const x = list[k + d]; if (x) { P.song = x.id; P.open = {}; sheet.scrollTop = 0; render(); } };
    const checks = A.checksOf(s).filter((c) => c.cls === 'bad');
    const mk = s.mk, made = s.made;
    const items = [
      { key: 'head', sig: `${k}|${list.length}`, make: () => el('div', { class: 'ph-shead' }, btn('‹ 返回', back, 'ph-back'), el('b', { text: k >= 0 ? `第 ${k + 1} 首 / ${list.length}` : `第 ${numberOf(s)} 首` }),
        el('span', { class: 'ph-nav' }, btn('‹', () => go(-1), 'ph-icon', { disabled: k <= 0, 'aria-label': '上一首' }), btn('›', () => go(1), 'ph-icon', { disabled: k < 0 || k >= list.length - 1, 'aria-label': '下一首' }))) },
      { key: 'player', sig: JSON.stringify([s.id, made ? made.entry : 0, !!mk, mk && mk.state]), make: () => player(s), live: (n) => { const p = $('.ph-pv-p', n); if (p && s.mk) setText(p, statusOf(s)[0]); } },
      { key: 'info', sig: JSON.stringify(infoSig(s)), make: () => el('div', { class: 'ph-info' }, pic(s, 56),
        el('div', {}, el('b', { class: 'ph-big', text: song ? song.t : A.titleOf(s) }), song ? el('small', { text: song.a }) : null, el('div', { class: 'ph-facts big' }, ...facts(s, true)))) },
      checks.length ? { key: 'checks', sig: JSON.stringify(checks), make: () => el('ul', { class: 'ph-checks' }, ...checks.map((c) => el('li', { text: c.text }))) } : null,
      secScore(s), secSong(s), secEdges(s), secAudio(s),
      { key: 'drop', sig: String(!!s.on), make: () => el('div', { class: 'ph-drop' }, s.on ? btn('不要這首', () => dropSong(s), 'link quiet') : btn('要做這首', () => { tickSong(s); }, 'link')) },
    ];
    let box = $('.ph-sbody', sheet);
    if (!box) { box = el('div', { class: 'ph-sbody' }); sheet.replaceChildren(box, el('div', { class: 'ph-sfoot' })); }
    keyed(box, items);
    const nextLook = list.find((x) => x !== s && x.on && looks(x));
    const done = made || mk ? null : s.on ? (canMake(s) ? { label: '先做這首來看看', run: () => { enqueue(s); render(); } } : null) : null;
    keyed($('.ph-sfoot', sheet), [
      done ? { key: 'make', sig: done.label, make: () => btn(done.label, done.run) } : null,
      { key: 'ok', sig: nextLook ? `n${nextLook.id}` : 'ok', make: () => btn(nextLook ? '下一首要看的 ›' : '好了', () => { if (nextLook) { P.song = nextLook.id; P.open = {}; sheet.scrollTop = 0; render(); } else back(); }, 'primary big') },
    ]);
    if (P.focus) { const f = $(P.focus); P.focus = null; if (f) setTimeout(() => f.focus(), 50); }
  }
  function liveSong(s) { const p = $('.ph-pv-p', sheet); if (p && s.mk) setText(p, statusOf(s)[0]); }
  // the made video (the share's own file); while it's made, the recording's picture and how far
  function player(s) {
    const m = s.made;
    if (m && !s.mk) {
      if (!m.url) m.url = URL.createObjectURL(m.file);
      const v = el('video', { class: 'ph-pv', controls: true, playsinline: true, preload: 'metadata', src: m.url });
      const want = P.seek;
      P.seek = null;
      if (want) v.addEventListener('loadedmetadata', () => { v.currentTime = want === 'end' ? Math.max(0, v.duration - 5) : 0; }, { once: true });
      return el('div', { class: 'ph-pvbox' }, v);
    }
    const fail = s.mk && s.mk.state === 'fail', song = songOf(s);
    return el('div', { class: 'ph-pvbox still' }, song ? el('img', { class: 'ph-pv-jk', src: MaiSongs.jacketUrl(song), alt: '' }) : thumbCv(s, 195, 110), el('div', { class: 'ph-pv-over' },
      el('b', { class: 'ph-pv-p', text: s.mk ? statusOf(s)[0] : '' }),
      !s.mk ? el('span', { text: s.on ? '做成影片後，這裡播的就是成品' : '勾選這首，才會做成影片' }) : null,
      fail ? btn('再試一次', () => { s.mk = null; enqueue(s); render(); }) : null));
  }
  function dropSong(s) {
    s.on = false;
    unqueue(s);
    const n = numberOf(s);
    back();
    toast(`第 ${n} 首不做了`, 6000, { label: '復原', run: () => { if (S.songs.includes(s)) { s.on = true; render(); } } });
  }
  // a section: a row that opens (open by itself when something in it is to be looked at)
  function section(s, key, label, value, warn, body) {
    const open = P.open[key] != null ? P.open[key] : warn;
    return { key: `sec-${key}`, sig: JSON.stringify([label, value, warn, open, body.sig]), make: () => {
      const head = el('button', { type: 'button', class: `ph-sec-h${warn ? ' warn' : ''}`, 'aria-expanded': String(open), onclick: () => { P.open[key] = !open; render(); } },
        el('b', { text: label }), el('span', { text: value }), el('i', { 'aria-hidden': 'true', text: open ? '⌃' : '›' }));
      return el('section', { class: `ph-sec${open ? ' open' : ''}` }, head, open ? body.make() : null);
    } };
  }
  function secScore(s) {
    const i = s.info || {}, r = i.res, o = A.rival(s), unsure = i.ach != null && !A.achOk(s), why = unsure ? A.achDoubt(s) : null;
    const value = i.ach != null ? `${i.ach.toFixed(4)}%${unsure ? '（不確定）' : ''}` : reading(s) ? '讀取中…' : '沒有讀到';
    return section(s, 'score', '成績', value, unsure, { sig: JSON.stringify([i.ach, i.achSure, i.hand, !!i.crop, r && r.counts, r && r.sure, o && o.ach, why]), make: () => {
      const crop = i.crop ? (() => { const c = el('canvas', { class: 'ph-crop big', width: i.crop.width, height: i.crop.height, 'aria-label': '結算畫面上的數字' }); c.getContext('2d').drawImage(i.crop, 0, 0); return c; })() : null;
      const f = el('input', { class: 'ph-achin', type: 'text', inputmode: 'decimal', value: i.ach != null ? i.ach.toFixed(4) : '', placeholder: '99.5000', 'aria-label': '達成率', maxlength: '8', enterkeyhint: 'done' });
      f.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) f.blur(); });
      f.addEventListener('change', () => { const v = parseFloat(f.value.replace(/[^\d.]/g, '')); s.info = { ...(s.info || {}), ach: v >= 0 && v <= 101 ? Math.round(v * 1e4) / 1e4 : null, achSure: true, hand: true, achHand: true }; f.blur(); render(); });
      const c = r && r.counts;
      return el('div', { class: 'ph-sec-b' }, crop, why ? el('p', { class: 'ph-warn', text: why }) : null,
        el('div', { class: 'ph-achrow' }, f, el('span', { class: 'ph-unit', text: '%' }), unsure ? btn('數字沒錯', () => { Object.assign(s.info, { achSure: true, hand: true }); render(); }) : null),
        c ? el('p', { class: `ph-judge${r.sure ? '' : ' unsure'}` }, ...A.JUDGE.map(([k, label, cls]) => el('span', { class: `j-${cls}` }, el('i', { text: label === 'CRITICAL' ? 'CP' : label === 'PERFECT' ? 'P' : label === 'GREAT' ? 'GR' : label === 'GOOD' ? 'GD' : 'MISS' }), ` ${c[k] != null ? c[k] : '–'}`))) : null,
        o && o.ach != null ? el('p', { class: 'ph-small', text: `對手 ${o.ach.toFixed(4)}%` }) : null);
    } });
  }
  function secSong(s) {
    const i = s.info || {}, song = songOf(s), unsure = !!song && !i.sure && !i.hand;
    const d = DIFF(i.diff), value = song ? `${song.t}${d ? `・${d.short}` : ''}` : reading(s) ? '讀取中…' : '還不知道';
    return section(s, 'song', '歌曲', value, unsure || (!song && !reading(s)), { sig: JSON.stringify([i.sid, i.diff, i.type, i.sure, i.hand, (i.jk || []).slice(0, 3).map((x) => x.k)]), make: () => {
      const out = el('div', { class: 'ph-sec-b' });
      if (unsure) out.append(el('div', { class: 'ph-ask-row' }, el('span', { class: 'ph-small', text: '封面不太像，請確認' }), btn('是這首', () => { Object.assign(s.info, { sure: true, hand: true }); render(); })));
      // (the jackets it looked most like)
      if (!song || unsure) {
        const seen = new Set(), cands = [];
        for (const c of i.jk || []) { if (c.r < 0.3) continue; for (const x of MaiSongs.byJacket(c.k)) if (!seen.has(x.id) && cands.length < 3) { seen.add(x.id); cands.push(x); } }
        if (cands.length) out.append(el('div', { class: 'ph-cands' }, ...cands.map((x) => el('button', { type: 'button', class: `ph-cand${song && x.id === song.id ? ' on' : ''}`, onclick: () => choose(s, x) },
          el('img', { src: MaiSongs.jacketUrl(x), alt: '', width: 72, height: 72, loading: 'lazy' }), el('span', { text: x.t })))));
      }
      const q = el('input', { class: 'ph-search', type: 'search', placeholder: '搜尋歌名、曲師', 'aria-label': '搜尋歌名、曲師', spellcheck: 'false', enterkeyhint: 'search' });
      const hits = el('ol', { class: 'ph-hits' });
      q.addEventListener('input', () => {
        const w = q.value.trim(), l = w ? MaiSongs.search(w, 8) : [];
        hits.replaceChildren(...(w && !l.length ? [el('li', { class: 'ph-small', text: '找不到這首' })] : l.map((x) => el('li', {}, el('button', { type: 'button', class: 'ph-hit', onclick: () => { q.blur(); choose(s, x); } },
          el('img', { src: MaiSongs.jacketUrl(x), alt: '', width: 40, height: 40, loading: 'lazy' }), el('span', {}, el('b', { text: x.t }), el('small', { text: x.a })))))));
      });
      out.append(q, hits);
      if (song) {
        const sheets = MaiSongs.sheets(song).filter((x) => x.type !== 'utage'), types = [...new Set(sheets.map((x) => x.type))];
        const ofType = sheets.filter((x) => !i.type || x.type === i.type || types.length === 1);
        out.append(el('div', { class: 'ph-diffs', role: 'radiogroup', 'aria-label': '難度' }, ...MaiSongs.ORDER.map((df) => ofType.find((x) => x.diff === df)).filter(Boolean).map((x) =>
          el('button', { type: 'button', class: `ph-diff d-${x.diff}${x.diff === i.diff ? ' on' : ''}`, role: 'radio', 'aria-checked': String(x.diff === i.diff), onclick: () => { A.setSong(s, song, { diff: x.diff, type: i.type, hand: true }); render(); } },
            el('b', { text: MaiSongs.DIFF[x.diff].short }), el('span', { text: x.level })))));
        if (types.length > 1) out.append(el('div', { class: 'ph-seg', role: 'radiogroup', 'aria-label': '譜面' }, ...types.map((t) => el('button', { type: 'button', class: t === i.type ? 'on' : '', role: 'radio', 'aria-checked': String(t === i.type), text: t === 'dx' ? 'DX' : '標準',
          onclick: () => { A.setSong(s, song, { diff: i.diff, type: t, hand: true }); render(); } }))));
      }
      return out;
    } });
  }
  function choose(s, x) {
    const i = s.info || {};
    A.setSong(s, x, { hand: true, diff: i.diff, type: i.type });
    s.info.songHand = true;
    P.open.song = false;
    render();
  }
  // start and end: the recording's pictures a second apart around each, a tap on the one wanted (a copy starts on the
  // key frame before anyway — a phone writes one about every second)
  function secEdges(s) {
    const ev = s.ev || {}, T0 = ev.T0, R1 = ev.R1;
    const lead = T0 != null ? s.start - T0 : null, tail = R1 != null ? s.end - R1 : null;
    const say = (d, before, after) => (d == null ? null : Math.abs(d) < 0.5 ? `${before.slice(0, -1)}時` : d < 0 ? `${before}前 ${(-d).toFixed(0)} 秒` : `${after}後 ${d.toFixed(0)} 秒`);
    const value = [say(lead, '曲名', '曲名'), say(tail, '結算離開', '結算離開')].filter(Boolean).join('・') || `${fmtDur(s.end - s.start)}`;
    return section(s, 'edges', '頭尾', value, false, { sig: JSON.stringify([s.start.toFixed(1), s.end.toFixed(1)]), make: () => el('div', { class: 'ph-sec-b' }, edgeRow(s, 'start'), edgeRow(s, 'end')) });
  }
  const EVL = { T0: '曲名', R0: '結算', R1: '離開' };
  function edgeRow(s, which) {
    const at = which === 'start' ? s.start : s.end, base = Math.floor(at), ev = s.ev || {};
    const row = el('div', { class: 'ph-edge-row' });
    for (let d = -10; d <= 10; d++) {
      const t = base + d;
      if (t < 0 || (s.rec.info && t > s.rec.info.duration)) continue;
      const lab = Object.keys(EVL).find((k) => ev[k] != null && Math.floor(ev[k]) === t);
      row.append(el('button', { type: 'button', class: `ph-cell${t === base ? ' on' : ''}`, 'aria-label': `${which === 'start' ? '開頭' : '結尾'}設在 ${fmtDur(t)}`, onclick: () => setEdge(s, which, t + (which === 'end' ? 0.99 : 0)) },
        thumbCv(s, 72, 40, t + 0.5), el('span', { text: lab ? EVL[lab] : '' })));
    }
    setTimeout(() => { const on = $('.on', row); if (on) row.scrollLeft = on.offsetLeft - row.clientWidth / 2 + on.offsetWidth / 2; }, 0);
    return el('div', { class: 'ph-edge' }, el('div', { class: 'ph-edge-h' }, el('b', { text: which === 'start' ? '開頭' : '結尾' }), el('span', { class: 'ph-small', text: which === 'start' ? '點你要的第一格' : '點你要的最後一格' })), row);
  }
  function setEdge(s, which, t) {
    A.setEdge(s, which, t, true);
    P.seek = which === 'end' ? 'end' : 'start';
    render();
    const p = S.pending, n = p ? S.songs.filter((x) => x !== p.from && !x.lock[p.which === 'start' ? 's' : 'e']).length : 0;
    if (p && n && A.ruleText(p.which, p.r)) toast(`其他 ${n} 首的${which === 'start' ? '開頭' : '結尾'}也這樣？`, 6000, { label: '好', run: () => { const k = A.applyRule(); render(); toast(`其他 ${k} 首也調好了`); } });
  }
  function secAudio(s) {
    const a = s.audio, ok = A.hasClean(s), busy = audioBusy(s), use = ok && !s.noClean && S.out.clean !== false;
    const what = !a ? (songOf(s) ? '還沒有找' : '先選好是哪首歌') : busy ? a.msg || '找原曲中…' : ok ? `${a.src && a.src.kind === 'lib' ? '遊戲音檔' : 'YouTube'}・已對齊` : '沒找到，用現場聲音';
    const plan = S.out.sfx === false ? [] : A.cuePlan(s, A.fx()), of = (k) => plan.filter((c) => c.kind === k);
    const fxLine = S.out.sfx === false ? '遊戲音效：關掉了' : !(s.cue && s.cue.d) ? '遊戲音效：還在聽錄影裡的' : `遊戲音效：${[of('jingle')[0] ? `開場 ${of('jingle')[0].name}` : '沒有開場', of('count').length ? '倒數 4 拍' : null, of('end')[0] ? of('end')[0].name : null, of('bgm')[0] ? `結算 ${of('bgm')[0].name}` : null].filter(Boolean).join('・')}`;
    return section(s, 'audio', '原曲', S.out.clean === false ? '關掉了' : use ? what : ok ? '不放' : what, false, { sig: JSON.stringify([what, use, ok, S.out.clean, a && a.cands ? a.cands.length : 0, fxLine]), make: () => {
      const sw = el('input', { type: 'checkbox', class: 'ph-switch', 'aria-label': '放原曲', disabled: !ok || S.out.clean === false });
      sw.checked = use;
      sw.addEventListener('change', () => { s.noClean = !sw.checked; render(); });
      const cands = (a && a.cands) || [];
      const other = cands.length > 1 ? (() => {
        const sel = el('select', { class: 'ph-select', 'aria-label': '換一個原曲' }, el('option', { value: '', text: `換一個（${cands.length} 個）` }), ...cands.map((c, k) => el('option', { value: String(k), text: `${c.title}（${c.channel}）` })));
        sel.addEventListener('change', () => { const c = cands[+sel.value]; if (sel.value !== '' && c) { A.useSource(s, c); render(); } });
        return sel;
      })() : null;
      return el('div', { class: 'ph-sec-b' },
        el('label', { class: 'ph-line' }, el('span', {}, el('b', { text: '放原曲' }), el('small', { text: S.out.clean === false ? '在 ⋯ 聲音裡關掉了' : '換掉機台旁的雜音' })), sw),
        el('p', { class: 'ph-small', text: what }), other, el('p', { class: 'ph-small', text: fxLine }));
    } });
  }

  // ---------- the panels from below: more, sound, leave, stop ----------
  function openPanel(k) { P.panel = k; push('panel'); render(); }
  function renderPanel() {
    shade.hidden = panel.hidden = !P.panel;
    if (!P.panel) { panel.replaceChildren(); delete panel.dataset.k; return; }
    if (panel.dataset.k === P.panel) return;
    panel.dataset.k = P.panel;
    const k = P.panel;
    if (k === 'menu') panel.replaceChildren(el('div', { class: 'ph-plist' },
      btn('聲音', () => { P.panel = 'sound'; render(); }, 'row'),
      el('label', { class: 'ph-btn row', for: 'phFile', onclick: () => setTimeout(back, 0) }, '再加一支錄影'),
      btn('換一支錄影', () => leave(), 'row'),
      btn('取消', back, 'row quiet')));
    else if (k === 'sound') {
      const sw = (key, label, note) => {
        const b = el('input', { type: 'checkbox', class: 'ph-switch', 'aria-label': label });
        b.checked = S.out[key] !== false;
        b.addEventListener('change', () => { S.out[key] = b.checked; A.saveOut(); render(); });
        return el('label', { class: 'ph-line' }, el('span', {}, el('b', { text: label }), note ? el('small', { text: note }) : null), b);
      };
      const live = el('input', { type: 'range', min: '0', max: '100', step: '5', value: String(Math.round(S.out.live * 100)), 'aria-label': '現場聲音留多少' });
      const val = el('b', { class: 'ph-val', text: `${Math.round(S.out.live * 100)}%` });
      live.addEventListener('input', () => { setText(val, `${live.value}%`); });
      live.addEventListener('change', () => { S.out.live = Math.min(1, Math.max(0, +live.value / 100)); S.out.liveHand = true; A.saveOut(); render(); });
      const made = S.songs.filter((s) => s.made).length;
      panel.replaceChildren(...[el('div', { class: 'ph-phead' }, el('b', { text: '聲音' }), btn('完成', back, 'link')),
        sw('clean', '原曲', '換掉機台旁的雜音'),
        el('div', { class: 'ph-line' }, el('span', {}, el('b', { text: '現場聲音' }), el('small', { text: '打擊聲和現場留多少' })), live, val),
        sw('sfx', '遊戲音效', '開場、倒數、結算的音樂'), sw('count', '倒數'),
        made ? el('p', { class: 'ph-small', text: `改了會把做好的 ${made} 首重做一次` }) : null].filter(Boolean));
    } else if (k === 'leave') panel.replaceChildren(el('div', { class: 'ph-ask big' }, el('b', { text: '要離開嗎？' }), el('p', { text: '還沒做完的會停下來，做好的影片會留著' }),
      el('div', { class: 'ph-row2' }, btn('留下', back), btn('離開', () => leave(), 'danger'))));
    else if (k === 'stop') panel.replaceChildren(el('div', { class: 'ph-ask big' }, el('b', { text: '要停下來嗎？' }), el('p', { text: '找到一半的會丟掉' }),
      el('div', { class: 'ph-row2' }, btn('繼續', back), btn('停止', () => leave(), 'danger'))));
  }

  // ---------- 3 發佈 ----------
  const pubSongs = () => S.songs.filter((s) => s.made || s.mk).sort((a, b) => S.recs.indexOf(a.rec) - S.recs.indexOf(b.rec) || a.start - b.start);
  function viewPub() {
    const out = [], list = pubSongs(), ks = earlier();
    out.push({ key: 'hint', sig: 'hint', make: () => el('p', { class: 'ph-hint', text: IOS ? '分享 → 選 YouTube，或「儲存影片」' : ANDROID ? '存好後打開 YouTube App，按 ＋ 上傳' : '分享，或存到這台裝置' }) });
    out.push({ key: 'url', sig: String(withUrl()), make: () => {
      const b = el('input', { type: 'checkbox', class: 'ph-switch', 'aria-label': '說明附上剪輯網址' });
      b.checked = withUrl();
      b.addEventListener('change', () => { put('zt-maimai-url', b.checked); render(); });
      return el('label', { class: 'ph-line slim' }, el('span', {}, el('b', { text: '說明附上剪輯網址' })), b);
    } });
    for (const s of list) { refreshKept(s); out.push(pubItem(s, null)); }
    if (ks.length) {
      if (list.length) out.push({ key: 'old', sig: 'old', make: () => el('h3', { class: 'ph-label', text: '上次做好的' }) });
      for (const k of ks) out.push(pubItem(null, k));
    }
    if (!list.length && !ks.length) out.push({ key: 'empty', sig: 'e', make: () => el('div', { class: 'ph-empty' }, el('p', { text: '還沒有做好的影片' })) });
    const total = list.filter((s) => s.made).reduce((n, s) => n + s.made.size, 0) + ks.reduce((n, k) => n + (k.size || 0), 0);
    if (total) out.push({ key: 'keepnote', sig: String(total), make: () => el('div', { class: 'ph-sum' }, el('span', { text: `做好的影片留在這裡 ${A.KEPT_DAYS} 天・共 ${fmtBytes(total)}` }), btn('清掉', clearKept, 'link quiet')) });
    return out;
  }
  // a song to publish: this visit's (s) or an earlier one's (k, its texts as they were)
  function pubItem(s, k) {
    const kk = s ? keptOf(s) : k, t = s ? texts(s) : { title: k.title, desc: k.desc, sub: k.sub, file: k.name };
    const mk = s && s.mk, ok = s ? !!s.made && !mk : !!k.file;
    const dur = s && s.made ? s.made.dur : k ? k.dur : s.end - s.start, size = s && s.made ? s.made.size : k ? k.size : 0;
    const short = s ? isShort(s) : k.short, cpy = s ? isCpy(s) : k.cpy;
    const achWait = s && songOf(s) && s.info && s.info.ach != null && !A.achOk(s);
    const sig = JSON.stringify([s ? s.id : k.entry, t.title, t.desc, ok, mk && mk.state, kk && kk.shared, size, short, cpy, achWait, withUrl(), s && s.noClean]);
    return { key: s ? `p${s.id}` : `k${k.entry}`, sig, make: () => {
      const head = el('div', { class: 'ph-pub-head', onclick: s ? () => openSong(s) : null },
        s ? thumbCv(s, 96, 54) : k.jk ? el('img', { class: 'ph-jk', src: k.jk, alt: '', width: 54, height: 54 }) : el('span'),
        el('span', {}, el('b', { class: 'ph-title', text: s ? A.titleOf(s) : t.title.replace(/^【[^】]*】/, '').replace(/【直撮り】.*$/, '') }),
          el('small', { class: 'ph-tag', text: ok ? `${short ? 'Shorts' : '一般影片'}・${fmtDur(dur)}・${fmtBytes(size)}` : t.sub || '' }),
          kk && kk.shared ? el('small', { class: 'ph-ok', text: '已分享' }) : null));
      const lines = [];
      if (achWait) lines.push(el('button', { type: 'button', class: 'ph-warn link', text: '達成率還沒確認，標題先不寫 ›', onclick: () => openSong(s, 'score') }));
      if (cpy && !(s && s.noClean)) lines.push(el('p', { class: 'ph-warn' }, '版權曲：上傳後可能被權利人認領（通常不影響頻道）', s && A.hasClean(s) ? btn('改用現場聲音 ›', () => { s.noClean = true; render(); }, 'link') : null));
      if (cpy && short && dur > 60) lines.push(el('p', { class: 'ph-warn', text: '會變成 Shorts：超過 1 分鐘的 Shorts 被認領，就全球都不能播' }));
      if (s && !songOf(s)) lines.push(el('button', { type: 'button', class: 'ph-warn link', text: '還不知道是哪首歌，先選歌才有標題 ›', onclick: () => openSong(s, 'song') }));
      const acts = ok ? el('div', { class: 'ph-acts' },
        btn('複製標題', async () => { if (t.title && await copy(t.title)) toast('已複製標題', 1800); }, '', { disabled: !t.title }),
        btn('複製說明', async () => { if (t.desc && await copy(descOf(t.desc))) toast('已複製說明', 1800); }, '', { disabled: !t.desc }),
        btn(shareLabel(s ? s.made.file : k.file), () => share(s, k, t), 'primary'))
        : el('div', { class: 'ph-prog' }, el('div', { class: 'ph-bar' }, el('i')), el('span', { class: 'ph-st' }));
      const fail = mk && mk.state === 'fail' ? el('div', { class: 'ph-ask-row' }, el('span', { class: 'ph-warn', text: `做不出來：${mk.err}` }), btn('再試一次', () => { s.mk = null; enqueue(s); render(); })) : null;
      return el('article', { class: 'ph-pub' }, head, ...lines, fail || acts);
    }, live: (n) => {
      if (!s || !s.mk) return;
      const bar = $('.ph-bar i', n), st = $('.ph-st', n);
      if (bar) bar.style.width = `${((s.mk.p || 0) * 100).toFixed(1)}%`;
      if (st) setText(st, statusOf(s)[0]);
    } };
  }
  const canShare = (f) => !!f && f.size <= SHARE_MAX && !!navigator.canShare && (() => { try { return navigator.canShare({ files: [f] }); } catch { return false; } })();
  const named = (f, t) => new File([f], `${t.file || 'maimai'}.mp4`, { type: 'video/mp4' });
  const shareLabel = (f) => (f && f.size <= SHARE_MAX && navigator.canShare ? '分享' : '存到手機');
  // the share sheet (in the tap itself: the file ready beforehand), else saved (Android's Chrome over 50 MB, a share
  // that failed); the first time a song goes out, it's counted
  async function share(s, k, t) {
    const src = s ? s.made && s.made.file : k.file;
    if (!src) return;
    const f = named(src, t);
    if (canShare(f)) {
      try { await navigator.share({ files: [f] }); shared(s, k); return; }
      catch (e) { if (e && e.name === 'AbortError') return; toast('分享沒有成功，改存到手機', 4000); }
    }
    await save(f, s, k);
  }
  async function save(f, s, k) {
    if (!IOS && typeof window.showSaveFilePicker === 'function') {
      try {
        const h = await window.showSaveFilePicker({ suggestedName: f.name, startIn: 'videos', types: [{ description: 'MP4 影片', accept: { 'video/mp4': ['.mp4'] } }] });
        const w = await h.createWritable();
        await f.stream().pipeTo(w);
        shared(s, k); toast('存好了', 2500); return;
      } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    const url = URL.createObjectURL(f);
    el('a', { href: url, download: f.name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 120000);
    shared(s, k);
    toast(IOS ? '存到「檔案」的下載項目：打開它，按分享 › 儲存影片' : '存到下載了', 5000);
  }
  function shared(s, k) {
    const kk = s ? keptOf(s) : k;
    if (kk && !kk.shared) { kk.shared = true; saveKept(); A.count(kk.dur || 0); }
    render();
  }

  // ---------- the whole page ----------
  function render() {
    if (P.gate) { renderGate(); return; }
    if (P.step >= 2 && !S.recs.length && P.step !== 3) P.step = 1;
    stage();
    awake(working());
    renderTop(); renderBanner();
    const scanning = P.step === 2 && A.work().scan && !S.songs.length;
    keyed(main, P.step === 1 ? viewImport() : P.step === 2 ? (scanning ? viewScan() : viewList()) : viewPub());
    renderFoot();
    renderSong();
    renderPanel();
    root.dataset.step = String(P.step);
    if (P.step >= 2) {
      A.cuePump();
      // (each song's chart beats asked early — a plan asks for them — so a song isn't made without its count-in)
      const fx = A.fx();
      if (fx && S.out.count !== false) for (const s of S.songs) { const a = s.audio; if (s.cue && s.cue.d && a && a.state === 'ok' && a.src && a.src.kind === 'lib' && a.beat === undefined) A.cuePlan(s, fx); }
      remakes(); next();
    }
  }
  // (a percentage moved: only what shows it)
  let tickQ = false;
  function tick() {
    if (tickQ) return;
    tickQ = true;
    requestAnimationFrame(() => {
      tickQ = false;
      for (const n of main.children) if (n.dataset.k === 'scan') scanLive(n, S.recs.find((r) => r.status === 'run' || r.status === 'fetch') || S.recs.find((r) => r.status === 'wait') || S.recs[0]);
      if (P.step === 2 && A.work().scan && !S.songs.length) return;
      render();
    });
  }
  return { render, tick, get light() { return P.light; } };
};
