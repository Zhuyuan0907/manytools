/* ZhuyuanLoveDownload — a video or a song from a link. The page asks this site's server (server/download.js), which
   does the downloading: 1 paste a link (looked up there) → 2 what to save: a picture size, HDR or not, best or
   Apple-friendly, or the sound alone (its own track, M4A or MP3) → 3 the server downloads; each file comes to this
   device when it's ready (a list: one ZIP). YouTube and Spotify for anyone; other sites, bare .m3u8 links and the
   「抓這頁的影片」 bookmark only on this network (the server says which). The jobs live an hour on the server; this
   tab remembers them (sessionStorage), so a reload finds them again. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const setText = (n, t) => { if (n.textContent !== t) n.textContent = t; };
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
    }
    n.append(...kids.filter((x) => x != null && x !== false));
    return n;
  };
  const onServer = /^https?:$/.test(location.protocol);
  if (onServer) $('#brand').href = '/';
  const API = '/download/api';
  const fmtBytes = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(b >= 1e10 ? 0 : 1)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
  const fmtDur = (s) => { s = Math.round(s || 0); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
  const fmtEta = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} 小時 ${Math.round((s % 3600) / 60)} 分` : s >= 60 ? `${Math.round(s / 60)} 分鐘` : `${Math.max(1, Math.round(s))} 秒`);
  const sizeName = (h) => (h >= 4320 ? '8K' : h >= 2160 ? '4K' : h >= 1440 ? '2K' : h >= 1080 ? 'Full HD' : h >= 720 ? 'HD' : '');
  let toastT = 0;
  const toast = (t) => { const n = $('#toast'); n.textContent = t; n.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { n.hidden = true; }, 3200); };
  const store = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
    sget(k) { try { return JSON.parse(sessionStorage.getItem(k)); } catch { return null; } },
    sset(k, v) { try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };
  async function api(path, body) {
    const r = await fetch(API + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    let d = null;
    try { d = await r.json(); } catch {}
    if (!r.ok) throw Object.assign(new Error((d && (d.message || d.error)) || `伺服器沒有回應（${r.status}）`), { status: r.status, data: d });
    return d;
  }

  // ---------- state ----------
  const S = { step: 1, info: null, found: null, probe: null, sel: new Set(), jobs: [], busy: false, saved: new Set() };
  const STEP_NAMES = ['貼上網址', '選格式', '下載'];
  const prefs = Object.assign({ mode: 'video', q: 'best', hdr: '1', compat: 'best', afmt: 'best', spAfmt: 'm4a' }, store.get('zt-download', {}));

  function allowed(n) {
    if (n === 1) return true;
    if (n === 2) return !!S.probe;
    return S.jobs.length > 0;
  }
  function goto(n) {
    if (!allowed(n)) return;
    S.step = n;
    for (let i = 1; i <= 3; i++) $(`#step${i}`).hidden = i !== n;
    render();
    if (n === 1) setTimeout(() => { if (!matchMedia('(pointer: coarse)').matches) $('#url').focus(); }, 0);
  }
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-goto]'); if (b && !b.disabled) goto(+b.dataset.goto); });
  function renderStepper() {
    for (const b of $$('.stepper button')) {
      const n = +b.dataset.goto;
      b.classList.toggle('current', n === S.step);
      b.classList.toggle('done', n < S.step);
      b.disabled = !allowed(n);
      b.setAttribute('aria-current', n === S.step ? 'step' : 'false');
    }
    $('#mStep').replaceChildren(`步驟 ${S.step}／3・`, el('b', { text: STEP_NAMES[S.step - 1] }));
  }
  function render() {
    renderStepper();
    if (S.step === 1) renderStep1();
    if (S.step === 2) renderStep2();
    if (S.step === 3) renderStep3();
  }

  // ---------- what this server allows ----------
  const banner = (t) => { const b = $('#banner'); b.textContent = t; b.hidden = !t; };
  async function loadInfo() {
    if (!onServer) { banner('這個工具要在 tools.zhuyuan.tw 上用：影片是由網站的伺服器下載的。'); return; }
    try { S.info = await api('/info'); } catch { banner('連不到伺服器，請重新整理再試一次。'); return; }
    if (!S.info.ready) banner('伺服器上的下載程式還沒裝好，暫時不能用。');
    const lan = S.info.lan;
    for (const n of $$('.site.lan')) n.hidden = !lan;
    $('#sitesNote').hidden = lan;
    $('#note1').textContent = lan ? 'YouTube、Spotify，或其他網站的影片網址' : 'YouTube 影片、播放清單、YouTube Music 和 Spotify 的歌';
    $('#url').placeholder = lan ? 'https://… 影片、清單或 Spotify 的網址' : 'https://youtu.be/… 或 Spotify 的分享連結';
    // the bookmark, only here (it brings other sites' videos) and only where there's a bookmarks bar
    if (lan && !matchMedia('(pointer: coarse)').matches) {
      $('#bm').hidden = false;
      $('#bmLink').href = bookmarklet(location.origin);
    }
    render();
  }
  // 「抓這頁的影片」: on a page with a video, its .m3u8 / .mpd / video-file links (what the page loaded, what's in
  // its <video> tags and its own HTML) and its embedded players, brought here
  function bookmarklet(origin) {
    const code = `(()=>{const s=new Map,a=(u,k)=>{try{u=new URL(u,location.href).href}catch(e){return}if(!/^https?:/.test(u)||s.has(u))return;if(!k){if(/\\.m3u8(\\?|$)/i.test(u))k='m3u8';else if(/\\.mpd(\\?|$)/i.test(u))k='mpd';else if(/\\.(mp4|m4v|webm|mov)(\\?|$)/i.test(u))k='file';else return}s.set(u,k)};performance.getEntriesByType('resource').forEach(e=>a(e.name));document.querySelectorAll('video,source').forEach(v=>a(v.currentSrc||v.src));(document.documentElement.innerHTML.match(/https?:\\\\?\\/\\\\?\\/[^"'\\s<>]+?\\.(m3u8|mpd)[^"'\\s<>]*/gi)||[]).forEach(u=>a(u.replace(/\\\\\\//g,'/')));document.querySelectorAll('iframe[src]').forEach(f=>a(f.src,'page'));let l=[...s].filter(([u])=>!/^blob:/.test(u)).slice(0,20);while(l.length>1&&encodeURIComponent(JSON.stringify(l)).length>6000)l.pop();if(!l.length){alert('這一頁找不到影片。可以先按播放，再按一次。');return}open('${origin}/download?ref='+encodeURIComponent(location.href)+'&t='+encodeURIComponent(document.title.slice(0,150))+'&u='+encodeURIComponent(JSON.stringify(l)))})()`;
    return `javascript:${encodeURIComponent(code)}`;
  }
  $('#bmLink').addEventListener('click', (e) => { e.preventDefault(); toast('把這個按鈕拖到瀏覽器的書籤列，再到影片的頁面按它'); });

  // ---------- step 1: the link ----------
  const urlIn = $('#url'), form = $('#pasteForm');
  function setErr(t) { const p = $('#urlErr'); p.textContent = t || ''; p.hidden = !t; }
  urlIn.addEventListener('input', () => { setErr(''); S.found = null; renderStep1(); });
  $('#clearBtn').addEventListener('click', () => { urlIn.value = ''; setErr(''); S.found = null; renderStep1(); urlIn.focus(); });
  $('#pasteBtn').addEventListener('click', async () => {
    try {
      const t = (await navigator.clipboard.readText()).trim();
      if (!t) { toast('剪貼簿是空的'); return; }
      urlIn.value = t; setErr(''); S.found = null; renderStep1();
      if (looksLikeUrl(t)) lookUp();
    } catch { urlIn.focus(); toast('請在框裡按「貼上」，或按 ⌘V／Ctrl+V'); }
  });
  // (a pasted share text: the link in it)
  const linkIn = (t) => { const m = /(https?:\/\/[^\s"'<>]+|spotify:(?:track|album|playlist):[A-Za-z0-9]{22})/.exec(t || ''); return m ? m[1] : (t || '').trim(); };
  const looksLikeUrl = (t) => /^(https?:\/\/|spotify:)/i.test(linkIn(t)) || /^[\w-]+(\.[\w-]+)+\//.test(t.trim());
  form.addEventListener('submit', (e) => { e.preventDefault(); lookUp(); });
  function renderStep1() {
    const has = !!urlIn.value.trim();
    $('#clearBtn').hidden = !has; $('#pasteBtn').hidden = has;
    $('#step1').classList.toggle('has-found', !!S.found);
    $('#found').hidden = !S.found;
    const next = $('#next1');
    next.disabled = S.busy || !(S.info && S.info.ready) || !(S.found ? $('input[name=cand]:checked') : has);
    next.replaceChildren(...(S.busy ? [el('span', { class: 'busy-label' }, el('span', { class: 'spinner' }), S.busyText || '查詢中…')] : ['下一步：選格式 →']));
  }
  const KIND = { m3u8: 'HLS 串流', mpd: 'DASH 串流', file: '影片檔', page: '內嵌播放器' };
  const ORDER = { m3u8: 0, mpd: 1, file: 2, page: 3 };
  function showFound(f) {
    f.list = f.list.slice().sort((x, y) => (ORDER[x.kind] ?? 2) - (ORDER[y.kind] ?? 2));   // a stream is usually the film itself
    S.found = f;
    $('#foundTitle').textContent = f.title ? `「${f.title}」找到的影片` : '這一頁找到的影片';
    $('#foundNote').textContent = f.list.length > 1 ? '選一個再按下一步（HLS 串流通常就是正片）' : '按下一步繼續';
    $('#foundList').replaceChildren(...f.list.map((c, i) => el('li', {}, el('label', { class: 'cand' },
      el('input', { type: 'radio', name: 'cand', value: String(i), checked: i === 0 ? '' : null, onchange: renderStep1 }),
      el('span', { class: 'cand-kind', text: KIND[c.kind] || '影片' }),
      el('span', { class: 'cand-url', text: c.url.replace(/^https?:\/\//, ''), title: c.url })))));
    renderStep1();
  }
  async function lookUp() {
    if (S.busy) return;
    let url, referer = null, title = null;
    const pick = S.found && $('input[name=cand]:checked');
    if (pick) { const c = S.found.list[+pick.value]; url = c.url; referer = S.found.referer; title = c.kind === 'page' ? null : S.found.title; }
    else {
      url = linkIn(urlIn.value);
      if (!url) return;
      if (url !== urlIn.value.trim()) urlIn.value = url;
    }
    setErr('');
    S.busy = true; S.busyText = /spotify/i.test(url) ? '找歌中…' : '查詢中…'; renderStep1();
    try {
      const d = await api('/probe', { url, referer, title });
      if (d.type === 'pick') { showFound({ title: d.title, referer: d.referer, list: d.list }); return; }
      S.probe = d; S.found = null; S.sel = new Set();
      if (d.entries) d.entries.forEach((e, i) => { if (d.type !== 'spotify' || e.match) S.sel.add(i); });
      store.sset('zt-download-probe', d);
      goto(2);
    } catch (e) {
      setErr(e.data && e.data.error === 'lan' ? '其他網站只有在內網才能用。這裡可以貼 YouTube 和 Spotify 的連結。' : e.message);
    } finally { S.busy = false; renderStep1(); }
  }

  // ---------- step 2: what to save ----------
  const radios = (name) => $$(`input[name=${name}]`);
  const val = (name) => ($(`input[name=${name}]:checked`) || {}).value;
  const prefKey = (n) => (n === 'afmt' && S.probe && S.probe.type === 'spotify' ? 'spAfmt' : n);
  for (const n of ['mode', 'hdr', 'compat', 'afmt']) for (const r of radios(n)) r.addEventListener('change', () => { prefs[prefKey(n)] = val(n); store.set('zt-download', prefs); renderStep2(); });
  $('#q').addEventListener('change', () => { prefs.q = $('#q').value; store.set('zt-download', prefs); renderStep2(); });
  const set = (name, v) => { const r = $(`input[name=${name}][value="${v}"]`); if (r) r.checked = true; };
  const planSet = $('#planSet');   // (under the video, or with the choices for a list)
  const GENERIC = [['best', '最高畫質'], ['2160', '4K（2160p）'], ['1440', '2K（1440p）'], ['1080', 'Full HD（1080p）'], ['720', 'HD（720p）'], ['480', '480p'], ['360', '360p']];

  function opts() {
    const p = S.probe, mode = p.type === 'spotify' ? 'audio' : val('mode');
    let q = $('#q').value || 'best';
    if (p.type === 'video' && mode === 'video' && val('compat') === 'best' && val('hdr') === '1') {
      const v = p.video.find((x) => x.key === q);
      if (v && v.hdr) q += 'h';
    }
    return { mode, q, compat: val('compat'), afmt: val('afmt') };
  }
  // the chosen picture: its fps, codec, size (a single video)
  function chosen() {
    const p = S.probe, o = opts();
    if (p.type !== 'video') return null;
    if (o.mode === 'audio') return p.audio ? { size: (p.audio[o.afmt] || p.audio.best).size } : null;
    const apple = o.compat === 'apple' && p.apple.length, list = apple ? p.apple : p.video;
    const h = o.q.replace(/h$/, ''), c = list.find((x) => x.key === h) || list[0];
    if (!c) return null;
    const v = (!apple && /h$/.test(o.q) && c.hdr) || c.sdr || c.hdr;
    return { ...v, height: c.height, hdr: !apple && /h$/.test(o.q) && !!c.hdr };
  }
  const qLabel = (h, fps) => (h ? `${sizeName(h) ? `${sizeName(h)}・` : ''}${h}p${fps > 30 ? fps : ''}` : '原始畫質');

  function renderStep2() {
    const p = S.probe;
    if (!p) return;
    const spotify = p.type === 'spotify', list = p.type !== 'video', cap = S.info ? S.info.cap : 2e9;
    $('#h2t').textContent = spotify ? '要存成什麼格式？' : '要下載成什麼？';
    $('#h2p').textContent = spotify ? '歌從 YouTube Music 找到同一首，歌名、歌手、封面照 Spotify 寫進檔案' : list ? '設定會套用到勾選的每一個' : '畫質和格式';
    renderWhat();
    $('.step2-body').classList.toggle('is-list', list);
    (p.type === 'video' ? $('#what') : $('.settings')).append(planSet);
    // what: a video or its sound (Spotify: the sound)
    const hasVideo = !spotify && (list || p.video.length > 0), hasAudio = spotify || list || !!p.audio;
    $('#modeSet').hidden = spotify || !hasVideo || !hasAudio;
    set('mode', !hasVideo ? 'audio' : !hasAudio ? 'video' : prefs.mode);
    const mode = spotify ? 'audio' : val('mode');
    const video = mode === 'video';
    $('#qSet').hidden = !video; $('#compatSet').hidden = !video; $('#afmtSet').hidden = video;
    // sizes: this video's own (each with its size; too big ones can't be picked), or the usual ones for a list
    set('compat', prefs.compat);
    const apple = val('compat') === 'apple';
    const sel = $('#q');
    if (video) {
      let options;
      if (p.type === 'video') {
        const src = apple && p.apple.length ? p.apple : p.video, hdr = !apple && val('hdr') === '1';
        options = src.map((c) => {
          const v = (hdr && c.hdr) || c.sdr || c.hdr, big = v.size > cap;
          return { value: c.key, text: `${qLabel(c.height, v.fps)}${hdr && c.hdr ? ' HDR' : ''}　約 ${fmtBytes(v.size)}${big ? '（太大）' : ''}`, disabled: big };
        });
      } else options = GENERIC.map(([value, text]) => ({ value, text }));
      const want = sel.value || prefs.q;
      sel.replaceChildren(...options.map((o) => el('option', { value: o.value, disabled: o.disabled ? '' : null, text: o.text })));
      // the asked-for size if it's there, else the biggest that fits, else the nearest one below
      const ok = options.filter((o) => !o.disabled), h = parseInt(want, 10) || 1e9;
      const pickO = (want === 'best' ? ok[0] : ok.find((o) => o.value === want)) || ok.find((o) => (parseInt(o.value, 10) || 0) <= h) || ok[0] || options[options.length - 1];
      if (pickO) sel.value = pickO.value;
      // HDR: only when this size has it
      const c = p.type === 'video' && p.video.find((x) => x.key === sel.value);
      $('#hdrSet').hidden = !(c && c.hdr && c.sdr) || apple;
      set('hdr', c && c.hdr && !c.sdr ? '1' : prefs.hdr);
    } else $('#hdrSet').hidden = true;
    $('#compatHelp').textContent = apple
      ? 'H.264 和 AAC 的 MP4，iPhone、Mac 的相簿和 QuickTime 都能直接開；YouTube 最高只到 1080p'
      : '4K、HDR 都保留（多半是 AV1 或 VP9）；舊的 iPhone 和 QuickTime 可能打不開，用 VLC、IINA 或瀏覽器播';
    // the sound's format
    set('afmt', spotify ? prefs.spAfmt : prefs.afmt);
    const a = p.type === 'video' ? p.audio : null, af = val('afmt');
    $('#afmtHelp').textContent = af === 'best'
      ? (spotify ? 'YouTube Music 原本的 Opus，不重新壓縮，音質最好；iPhone 的音樂 App 不能匯入，要的話選 M4A'
        : `${a && a.best.codec ? `${a.best.codec}${a.best.kbps ? ` ${a.best.kbps} kbps` : ''}，` : ''}來源原本的聲音，不重新壓縮，音質最好${a && a.best.ext === 'opus' ? '；iPhone 的音樂 App 不能匯入 Opus，要的話選 M4A' : ''}`)
      : af === 'm4a' ? (a && !a.m4a.copy ? '來源沒有 AAC，會轉成 AAC 256 kbps；iPhone、Mac、Windows 都能直接播' : 'AAC 原始音軌，不重新壓縮；iPhone、Mac、Windows 都能直接播')
        : 'MP3 320 kbps，任何播放器都能放；是再壓一次，音質不會比原始的好';
    renderPlan();
    // (the first choice shown has no line above it)
    const sets = $$('.settings > .set');
    sets.forEach((n) => n.classList.toggle('first', n === sets.find((x) => !x.hidden)));
  }
  function renderWhat() {
    const p = S.probe, box = $('#what');
    if (p.type === 'video') {
      box.replaceChildren(el('div', { class: 'one' },
        p.thumb ? el('img', { class: 'one-th', src: p.thumb, alt: '', referrerpolicy: 'no-referrer', onerror: (e) => { e.target.style.visibility = 'hidden'; } }) : el('span', { class: 'one-th' }),
        el('div', { class: 'one-text' },
          el('p', { class: 'one-title', text: p.title }),
          el('p', { class: 'one-meta' }, p.uploader ? el('span', { text: p.uploader }) : null, p.duration ? el('span', { text: fmtDur(p.duration) }) : null, p.site && !/^(Youtube|Generic)$/i.test(p.site) ? el('span', { text: p.site }) : null))));
      return;
    }
    const spotify = p.type === 'spotify', n = p.entries.length;
    const all = el('button', { type: 'button', class: 'link-btn', text: S.sel.size === p.entries.filter((e) => !spotify || e.match).length ? '全部取消' : '全部勾選' });
    all.addEventListener('click', () => {
      const can = p.entries.map((e, i) => (!spotify || e.match ? i : -1)).filter((i) => i >= 0);
      if (S.sel.size === can.length) S.sel.clear(); else can.forEach((i) => S.sel.add(i));
      renderStep2();
    });
    const missing = spotify ? p.entries.filter((e) => !e.match).length : 0;
    const head = el('div', { class: 'lhead' },
      p.cover || (p.entries[0] && p.entries[0].thumb) ? el('img', { class: 'lhead-th', src: p.cover || p.entries[0].thumb, alt: '', referrerpolicy: 'no-referrer' }) : el('span'),
      el('span', { class: 'lhead-text' }, el('b', { text: p.title }), el('span', { text: [spotify ? { track: '歌曲', album: '專輯', playlist: '歌單' }[p.what] : '清單', p.uploader, `${n} ${spotify ? '首' : '個'}`, missing ? `${missing} 首找不到` : null, p.count > n ? `只列前 ${n} 個` : null].filter(Boolean).join('・') })),
      n > 1 ? all : el('span'));
    const items = p.entries.map((e, i) => {
      const off = spotify && !e.match;
      const same = (x, y) => x.normalize('NFKC').toLowerCase().replace(/\s+/g, '') === y.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
      // (a song found under its own name says nothing more; another name, or a few seconds' difference, is shown)
      const diff = e.match && Math.abs(e.match.off) >= 3 ? `（${e.match.off > 0 ? '長' : '短'} ${Math.abs(e.match.off)} 秒）` : '';
      const sub = spotify ? (e.match && (!same(e.match.title, e.title) || diff) ? `YouTube Music：${e.match.title}${diff}` : null) : e.uploader;
      const box = el('input', { type: 'checkbox', checked: S.sel.has(i) ? '' : null, disabled: off ? '' : null, 'aria-label': e.title });
      box.addEventListener('change', () => { if (box.checked) S.sel.add(i); else S.sel.delete(i); renderStep2(); });
      return el('li', {}, el('label', { class: `ent${off ? ' off' : ''}` }, box,
        e.thumb ? el('img', { class: `ent-th${spotify ? ' sq' : ''}`, src: e.thumb, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (ev) => { ev.target.style.visibility = 'hidden'; } }) : el('span', { class: `ent-th${spotify ? ' sq' : ''}` }),
        el('span', { class: 'ent-text' }, el('b', { text: spotify ? `${e.title}` : e.title }),
          off ? el('span', { class: 'bad', text: 'YouTube Music 上找不到一樣的，會跳過' }) : el('span', { text: spotify ? [e.uploader, sub].filter(Boolean).join('・') : sub || '' })),
        el('span', { class: 'ent-dur', text: e.duration ? fmtDur(e.duration) : '' })));
    });
    box.replaceChildren(head, el('ol', { class: 'entries', 'aria-label': spotify ? '歌' : '影片' }, ...items));
  }
  function renderPlan() {
    const p = S.probe, o = opts(), c = chosen(), lines = [];
    const n = p.type === 'video' ? 1 : S.sel.size;
    const AF = { best: '原始音軌', m4a: ' M4A（AAC）', mp3: ' MP3 320 kbps' };
    if (o.mode === 'video') {
      if (c) lines.push([`下載 ${qLabel(c.height, c.fps)}${c.hdr ? ' HDR' : ''}${c.codec ? `（${c.codec}）` : ''}的畫面和聲音，合成一個 ${o.compat === 'apple' ? 'MP4' : 'MP4 或 MKV'}`]);
      else lines.push([`下載${n > 1 ? `這 ${n} 部` : ''}${$('#q').selectedOptions[0] ? $('#q').selectedOptions[0].text.replace(/　.*/, '') : ''}的畫面和聲音（沒有這麼高就用最高的）`]);
      if (o.compat === 'best' && c && /AV1|VP9/.test(c.codec || '')) lines.push([`${c.codec} 在舊的 iPhone、QuickTime 可能打不開，要的話選「Apple 能直接播」`, 'warn']);
      if (c && c.hdr) lines.push(['保留 HDR：在 HDR 螢幕上看最好']);
    } else if (p.type === 'spotify') {
      lines.push([`從 YouTube Music 下載這 ${n} 首的聲音，存成${AF[o.afmt]}`]);
      lines.push(['歌名、歌手、專輯和封面照 Spotify 寫進檔案']);
      lines.push(['音質是 YouTube Music 的（約 128–160 kbps），不是 Spotify 的音檔', 'warn']);
    } else lines.push([`只下載${n > 1 ? `這 ${n} 個的` : ''}聲音，存成${AF[o.afmt]}${o.afmt === 'best' ? '（不重新壓縮）' : ''}`]);
    if (c && c.size) lines.push([`約 ${fmtBytes(c.size)}`]);
    if (n > 1) lines.push(['一個一個下載，好了的可以先存，全部好了可以一次下載成 ZIP']);
    lines.push(['檔案在伺服器上放一小時就刪掉']);
    planSet.querySelector('#plan').replaceChildren(...lines.map(([t, cls]) => el('li', { class: cls || null, text: t })));
    const tooBig = c && S.info && c.size > S.info.cap;
    $('#next2').disabled = n === 0 || tooBig;
    setText($('#note2'), n === 0 ? '還沒有勾選' : tooBig ? '檔案太大，換小一點的畫質' : p.type === 'video' ? (c && c.size ? `約 ${fmtBytes(c.size)}` : '') : `選了 ${n} ${p.type === 'spotify' ? '首' : '個'}`);
  }
  $('#next2').addEventListener('click', startAll);

  // ---------- step 3: the server downloads, then each file comes here ----------
  async function startAll() {
    const p = S.probe, o = opts(), idx = p.type === 'video' ? [null] : [...S.sel].sort((a, b) => a - b);
    if (!idx.length) return;
    $('#next2').disabled = true;
    const batch = { title: p.title, items: [] };
    let firstErr = null;
    for (const i of idx) {
      const e = i == null ? p : p.entries[i];
      try {
        const { id } = await api('/start', { probe: p.probe, index: i, ...o });
        batch.items.push({ id, title: i == null ? p.title : (p.type === 'spotify' ? `${e.title}` : e.title), sub: p.type === 'spotify' ? e.uploader : null, thumb: e.thumb || null, sq: p.type === 'spotify', idx: i, opts: o, state: 'queued' });
      } catch (err) {
        if (err.status === 410) { toast(err.message); S.probe = null; goto(1); return; }
        firstErr = firstErr || err.message;
        batch.items.push({ id: null, title: i == null ? p.title : e.title, thumb: e.thumb || null, sq: p.type === 'spotify', idx: i, opts: o, state: 'error', err: err.message });
      }
    }
    if (firstErr && batch.items.every((x) => !x.id)) { toast(firstErr); renderStep2(); return; }
    S.jobs = batch.items; S.batchTitle = batch.title; S.autoSaved = false;
    remember();
    goto(3);
    poll();
  }
  function remember() { store.sset('zt-download-jobs', { title: S.batchTitle, jobs: S.jobs.map(({ id, title, sub, thumb, sq, idx, opts: o, state, err, name, size }) => ({ id, title, sub, thumb, sq, idx, opts: o, state, err, name, size })) }); }
  let pollT = 0;
  async function poll() {
    clearTimeout(pollT);
    const live = S.jobs.filter((j) => j.id && /queued|running/.test(j.state));
    if (!live.length) return;
    try {
      const got = await api(`/jobs?ids=${live.map((j) => j.id).join(',')}`);
      for (const g of got) {
        const j = S.jobs.find((x) => x.id === g.id);
        if (!j) continue;
        if (g.state === 'gone') { j.state = 'error'; j.err = '伺服器上找不到這個下載了，請重新開始'; continue; }
        Object.assign(j, { state: g.state, pct: g.pct, phase: g.phase, speed: g.speed, eta: g.eta, bytes: g.bytes, total: g.total, name: g.name, size: g.size, err: g.err, ahead: g.ahead });
      }
      remember();
    } catch {}
    if (S.step === 3) renderStep3();
    // one file: it comes by itself when it's ready (more than one: a ZIP button, or each on its own)
    if (S.jobs.length === 1 && S.jobs[0].state === 'done' && !S.autoSaved) { S.autoSaved = true; save(S.jobs[0]); }
    pollT = setTimeout(poll, document.hidden ? 3000 : 1000);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  function save(j) {
    if (!j.id || j.state !== 'done') return;
    S.saved.add(j.id);
    const a = el('a', { href: `${API}/file/${j.id}`, download: '' });   // (the name comes from the server, UTF-8 and all)
    document.body.append(a); a.click(); a.remove();
    renderStep3();
  }
  async function cancelJob(j) {
    try { await api(`/cancel/${j.id}`, {}); } catch {}
    j.state = 'canceled'; remember(); renderStep3();
  }
  async function retry(j) {
    try {
      const { id } = await api('/start', { probe: S.probe && S.probe.probe, index: j.idx, ...j.opts });
      Object.assign(j, { id, state: 'queued', err: null, pct: 0 });
      S.autoSaved = S.jobs.length !== 1 ? S.autoSaved : false;
      remember(); renderStep3(); poll();
    } catch (e) { toast(e.status === 410 ? '查詢過期了，請重新貼一次網址' : e.message); }
  }
  function status(j) {
    if (j.state === 'queued') return [j.ahead ? `排隊中，前面還有 ${j.ahead} 個` : '排隊中', 'st'];
    if (j.state === 'running') {
      if (j.phase === '下載中' && j.pct) return [`下載中 ${Math.floor(j.pct * 100)}%${j.total ? `・${fmtBytes(j.bytes)}／${fmtBytes(j.total)}` : ''}${j.speed ? `・${fmtBytes(j.speed)}/s` : ''}${j.eta ? `・剩 ${fmtEta(j.eta)}` : ''}`, 'st'];
      return [`${j.phase || '準備中'}…`, 'st'];
    }
    if (j.state === 'done') return [`${S.saved.has(j.id) ? '已存到你的裝置' : '好了'}・${fmtBytes(j.size)}・${(j.name || '').split('.').pop().toUpperCase()}`, 'ok'];
    if (j.state === 'canceled') return ['已取消', 'st'];
    return [j.err || '下載失敗', 'bad'];
  }
  function renderStep3() {
    const done = S.jobs.filter((j) => j.state === 'done'), live = S.jobs.filter((j) => /queued|running/.test(j.state)), bad = S.jobs.filter((j) => j.state === 'error');
    $('#sum').replaceChildren(...[
      el('span', {}, el('b', { text: String(done.length) }), ` / ${S.jobs.length} 個好了`),
      live.length ? el('span', { text: `${live.length} 個${live.some((j) => j.state === 'running') ? '下載中' : '排隊中'}` }) : null,
      bad.length ? el('span', { text: `${bad.length} 個失敗` }) : null].filter(Boolean));
    $('#h3p').textContent = live.length ? '伺服器下載好，就會存到你的裝置；可以先去做別的事' : done.length ? '下載好了，檔案在伺服器上放一小時就刪掉' : '';
    const list = $('#results');
    const rows = S.jobs.map((j, i) => {
      const [txt, cls] = status(j);
      const acts = [];
      if (j.state === 'done') acts.push(el('button', { type: 'button', class: `btn${S.saved.has(j.id) ? '' : ' primary'}`, text: S.saved.has(j.id) ? '再存一次' : '存檔', onclick: () => save(j) }));
      if (/queued|running/.test(j.state)) acts.push(el('button', { type: 'button', class: 'btn', text: '取消', onclick: () => cancelJob(j) }));
      if (/error|canceled/.test(j.state) && S.probe) acts.push(el('button', { type: 'button', class: 'btn', text: '重試', onclick: () => retry(j) }));
      const row = el('li', { class: `row ${j.state}${j.state === 'queued' || (j.state === 'running' && !j.pct) ? ' wait' : ''}`, 'data-i': String(i) },
        el('div', { class: 'row-main' },
          j.thumb ? el('img', { class: `th${j.sq ? ' sq' : ''}`, src: j.thumb, alt: '', referrerpolicy: 'no-referrer', onerror: (ev) => { ev.target.style.visibility = 'hidden'; } }) : el('span', { class: `th none${j.sq ? ' sq' : ''}`, text: '▶' }),
          el('span', { class: 'who' }, el('b', { text: j.title }), el('span', { class: cls, text: txt }), el('span', { class: 'bar', style: `--p:${j.pct || 0}` }, el('i'))),
          el('span', { class: 'row-acts' }, ...acts)));
      return row;
    });
    // (rows kept when nothing but the numbers changed, so a click isn't lost to a re-render)
    const key = S.jobs.map((j) => `${j.id}:${j.state}:${S.saved.has(j.id)}`).join('|');
    if (list.dataset.key === key && list.children.length === rows.length) {
      rows.forEach((r, i) => {
        const old = list.children[i];
        old.className = r.className;
        const ow = old.querySelector('.who'), nw = r.querySelector('.who');
        setText(ow.children[1], nw.children[1].textContent); ow.children[1].className = nw.children[1].className;
        ow.querySelector('.bar').style.cssText = nw.querySelector('.bar').style.cssText;
      });
    } else { list.replaceChildren(...rows); list.dataset.key = key; }
    // the bottom button: all of them in a ZIP (two or more ready)
    const all = $('#saveAll');
    all.hidden = done.length < 2;
    if (done.length >= 2) {
      all.href = `${API}/zip?ids=${done.map((j) => j.id).join(',')}&name=${encodeURIComponent(S.batchTitle || '影音下載')}`;
      all.textContent = live.length ? `先下載好的 ${done.length} 個（ZIP）` : `全部下載（ZIP，${fmtBytes(done.reduce((n, j) => n + (j.size || 0), 0))}）`;
    }
    setText($('#note3'), live.length ? '關掉這頁也會繼續下載，一小時內回來都拿得到' : '');
  }
  $('#saveAll').addEventListener('click', () => { for (const j of S.jobs) if (j.state === 'done') S.saved.add(j.id); setTimeout(renderStep3, 0); });
  $('#restart').addEventListener('click', () => {
    clearTimeout(pollT);
    S.jobs = []; S.probe = null; S.found = null; urlIn.value = '';
    store.sset('zt-download-jobs', null); store.sset('zt-download-probe', null);
    goto(1);
  });

  // ---------- coming in ----------
  // ?u=<link> (the home page, a share) or the bookmark's ?u=[[link, kind]…]&ref=&t=; or this tab's jobs after a reload
  const qs = new URLSearchParams(location.search);
  const came = qs.get('u');
  if (came || qs.get('ref')) history.replaceState(null, '', location.pathname);
  const back = !came && store.sget('zt-download-jobs');
  loadInfo().then(() => {
    if (came) {
      let list = null;
      try { const j = JSON.parse(came); if (Array.isArray(j)) list = j.filter((x) => Array.isArray(x) && typeof x[0] === 'string').map(([url, kind]) => ({ url, kind: KIND[kind] ? kind : 'file' })); } catch {}
      if (list && list.length) {
        urlIn.value = qs.get('ref') || '';
        showFound({ title: qs.get('t') || null, referer: qs.get('ref') || null, list });
        if (!(S.info && S.info.lan)) setErr('其他網站只有在內網才能用。');
      } else {
        urlIn.value = came; renderStep1();
        if (S.info && S.info.ready && /^(https?:\/\/)?([\w-]+\.)*(youtube\.com|youtu\.be|spotify\.com|spotify\.link)(\/|$)|^spotify:/i.test(came.trim())) lookUp();
      }
    } else if (back && back.jobs && back.jobs.length) {
      S.probe = store.sget('zt-download-probe'); S.jobs = back.jobs; S.batchTitle = back.title; S.autoSaved = true;
      for (const j of S.jobs) if (j.state === 'done') S.saved.add(j.id);
      goto(3); poll();
    }
  });
  render();
})();
