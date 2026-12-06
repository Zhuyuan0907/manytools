/* ZhuyuanTools home: every tool in groups by the file a visitor has, behind one switch — 全部 (/) and 拍攝 (/photo,
   the photo groups); three bands sweep across from the bottom left to the top right as it changes —, the cards fitted
   to the screen, the live numbers, and dropping files: anywhere on the page they go to the right tool (photos and
   videos ask which one), on a tool they go straight to it; while they're held over the page, the tools that can't
   open them fade.
   Every tool's facts come from /shared/tools.js (window.ZT); the cards themselves are in the page.
   Files never leave this browser: they're handed to the tool page through ManyHandoff (/shared/handoff.js) — as
   file handles where the browser has them (Chrome, Edge: nothing is copied, a folder stays a folder), else as files.
   The numbers are totals from the server (see server/server.js). Opened as a local file, links point at the sibling
   folders and there's no /photo address. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const root = document.documentElement;
  const ZT = window.ZT;
  const onServer = /^https?:$/.test(location.protocol);
  if (!onServer) {
    for (const a of $$('a[data-local]')) a.href = a.dataset.local;
    // the tools' icons from their folders next to this one
    for (const t of ZT.TOOLS) for (const img of $$(`img[src^="${t.path}/assets/"]`)) img.src = t.local.replace(/index\.html$/, '') + img.getAttribute('src').slice(t.path.length + 1);
  }
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const num = (n) => n.toLocaleString('zh-TW');

  let toastTimer;
  function say(text, ms = 3800) {
    const t = $('#toast');
    t.textContent = text; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }

  // ---------- a phone: no desk tools (html[data-phone], set before the first paint; a turned or resized screen too) ----------
  const PHONE = matchMedia(ZT.PHONE);
  const phone = () => root.hasAttribute('data-phone');
  PHONE.addEventListener('change', () => { root.toggleAttribute('data-phone', PHONE.matches); fit(); });

  // ---------- big screens: the same page, larger ----------
  // Laid out for about 1420 × 770 (ultra-wide: 1900 × 640); a bigger screen at 100 % gets it scaled up (CSS zoom), as
  // far as its height allows. Not across two screens: the hinge's position (env()) isn't zoomed.
  // Ctrl/⌘ + and − change the device pixel ratio and the window's size in CSS px together: that's the visitor zooming,
  // and z is fitted to the size before it (k), so their zoom isn't undone.
  let dpr = devicePixelRatio, cssW = innerWidth, k = 1;
  function fitZoom() {
    const W = innerWidth * k, H = innerHeight * k;
    const ultra = matchMedia('(min-aspect-ratio: 21/10) and (min-width: 1900px)').matches;
    const z = matchMedia('(horizontal-viewport-segments: 2)').matches ? 1
      : ultra ? Math.max(1, Math.min(W / 1900, H / 640, 2.6)) : Math.max(1, Math.min(W / 1420, H / 770, 2.6));
    root.style.setProperty('--z', z.toFixed(3));
  }
  fitZoom();

  // ---------- the cards, fitted to the screen ----------
  // A computer or a tablet: the page is one screen tall (CSS) and the shelf gets what's left under the top. Tried in
  // turn, the first that fits wins: picture cards, their pictures sharing out the spare height (one height for all, so
  // the seams line up; the wordmark too if the pictures stay ≥ 100 px); icon cards; icon cards under the compact top;
  // past that the shelf scrolls inside itself. Every run starts from the same state, so it depends only on the screen
  // and the fonts. Phones (a list) and phones on their side (icon tiles, the page scrolls) don't need it.
  const shelf = $('#shelf'), inner = $('.shelf-in');
  const LIST = matchMedia('(max-width: 640px), (horizontal-viewport-segments: 2)');
  const TILES = matchMedia('(orientation: landscape) and (max-height: 500px) and (max-width: 1000px)');
  const FIXED = matchMedia('(min-width: 641px) and (min-height: 501px), (min-width: 1001px)');
  const ART_MIN = 56, ART_MAX = 150, WORD_ART = 100, WORD_CARD = 160;
  const STEPS = [['art', ''], ['icon', ''], ['icon', 'compact']];
  const shown = (el) => el.offsetParent !== null;
  // a group wider than a whole row: its cards in balanced rows (4 in a 3-wide row → 2 × 2), never narrower than --cw
  function wrapGroups() {
    const W = inner.clientWidth;
    for (const g of $$('.group', inner)) {
      const n = +g.style.getPropertyValue('--n') || 1, cw = parseFloat(getComputedStyle(g).getPropertyValue('--cw')) || 146;
      const max = Math.max(1, Math.floor((W + 14) / (cw + 14)));
      if (n > max) g.style.setProperty('--cols', Math.ceil(n / Math.ceil(n / max))); else g.style.removeProperty('--cols');
    }
  }
  function fit() {
    // --n: how many cards a group shows on this device (a group with none left goes)
    for (const g of $$('.group', inner)) {
      const n = $$('.tool', g).filter((t) => !(phone() && t.classList.contains('desk-tool'))).length;
      g.hidden = !n;
      g.style.setProperty('--n', n || 1);
      g.style.removeProperty('--cols');
    }
    shelf.classList.remove('scrolls');
    root.classList.remove('words', 'loose');
    delete root.dataset.lead;
    shelf.style.removeProperty('--art');
    if (LIST.matches) { delete shelf.dataset.density; return; }
    if (TILES.matches || !FIXED.matches) { shelf.dataset.density = TILES.matches ? 'icon' : 'art'; wrapGroups(); return; }
    const room = () => shelf.getBoundingClientRect().height, need = () => inner.getBoundingClientRect().height;
    for (const [density, lead] of STEPS) {
      shelf.dataset.density = density;
      if (lead) root.dataset.lead = lead; else delete root.dataset.lead;
      wrapGroups();
      if (density === 'icon') {
        if (need() > room() + 1) continue;
        root.classList.toggle('loose', room() - need() > 48 * (room() / shelf.offsetHeight || 1));   // room to spare: everything in the middle
        return;
      }
      shelf.style.setProperty('--art', `${ART_MIN}px`);
      const arts = $$('.tool .art', inner).filter(shown);
      if (!arts.length) return;
      const z = arts[0].getBoundingClientRect().height / ART_MIN;   // screen px per CSS px, at any zoom
      const narrowest = Math.min(...arts.map((a) => a.getBoundingClientRect().width)) / z;
      const groups = $$('.group', inner).filter(shown);
      const bands = new Set(groups.map((g) => Math.round(g.getBoundingClientRect().top))).size;
      const spare = (room() - need()) / z;
      if (spare < 0) continue;
      let h = ART_MIN + spare / bands;
      if (narrowest >= WORD_CARD) {   // the wordmark (every card wide enough for it), if it still leaves the pictures ≥ 100 px
        root.classList.add('words');
        const h2 = ART_MIN + (room() - need()) / z / bands;
        if (h2 >= WORD_ART) h = h2; else root.classList.remove('words');
      }
      shelf.style.setProperty('--art', `${Math.floor(Math.min(ART_MAX, h))}px`);
      root.classList.toggle('loose', h > ART_MAX + 24);   // room to spare even so: everything in the middle
      return;
    }
    shelf.classList.add('scrolls');   // still too tall: the shelf scrolls, never the page
  }
  let fitting = 0;
  const refit = () => { cancelAnimationFrame(fitting); fitting = requestAnimationFrame(fit); };
  fit();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(refit);
  for (const q of [LIST, TILES, FIXED]) q.addEventListener('change', refit);
  addEventListener('resize', () => {
    if (devicePixelRatio !== dpr && innerWidth !== cssW) k *= devicePixelRatio / dpr;
    dpr = devicePixelRatio; cssW = innerWidth;
    fitZoom();
    refit();
  });

  // ---------- 「新」: a tool's first three weeks, on its icon ----------
  {
    const now = new Date(), today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    for (const t of ZT.TOOLS) {
      if (!t.added) continue;
      const [y, m, d] = t.added.split('-').map(Number);
      if ((today - Date.UTC(y, m - 1, d)) / 864e5 >= ZT.NEW_DAYS) continue;
      for (const card of $$(`a.tool[data-tool="${t.id}"]`)) {
        $('.ico', card).append(Object.assign(document.createElement('span'), { className: 'new', textContent: '新' }));
        $('.tool-name', card).append(Object.assign(document.createElement('span'), { className: 'vh', textContent: '（新工具）' }));
        $('.new', card).setAttribute('aria-hidden', 'true');
      }
    }
  }

  // ---------- the two views ----------
  const SIDES = { all: { path: '/', title: 'ZhuyuanTools・小小ㄉ工具箱' }, photo: { path: '/photo', title: 'ZhuyuanTools・拍攝' } };
  let side = root.dataset.world === 'photo' ? 'photo' : 'all', gotStats = false;
  function tabs(to) {
    for (const b of $$('.switch [role="tab"]')) {
      const on = b.dataset.world === to;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    }
  }
  function paint() {
    tabs(side);
    document.title = SIDES[side].title;
    $('#tools').setAttribute('aria-labelledby', side === 'photo' ? 'tabPhoto' : 'tabAll');
    $('#drop').setAttribute('aria-label', side === 'photo' ? '選擇照片，再選要做什麼' : '選擇影片、PDF 或照片，會帶你到對的工具');
    showNums();
  }
  paint();

  let moving = false, popped = false, settle = 0;
  // how: 'push' (a new address), 'pop' (Back/Forward already moved it)
  async function turn(to, how = 'push') {
    if (moving || to === side) return;
    moving = true;
    $('#switch').dataset.to = to;   // the switch moves at once, above the sweep
    tabs(to);
    if (onServer && how === 'push') history.pushState({ side: to }, '', SIDES[to].path);   // the address at once too
    const swap = () => {
      side = to;
      root.dataset.world = to;
      delete $('#switch').dataset.to;
      paint();
      fit();
      if (scrollY) scrollTo(0, 0);   // the other view opens at its top (hidden under the band)
      const sec = $('#tools');
      sec.classList.remove('enter', 'fade');
      sec.classList.add(calm() ? 'fade' : 'enter');
      clearTimeout(settle);
      settle = setTimeout(() => sec.classList.remove('enter', 'fade'), 900);
    };
    if (calm()) swap(); else await sweep(to, swap);
    moving = false;
    // Back or Forward pressed during the sweep: follow the address now
    if (popped) {
      popped = false;
      const at = location.pathname === '/photo' ? 'photo' : 'all';
      if (onServer && at !== side) turn(at, 'pop');
    }
  }
  for (const b of $$('.switch [role="tab"]')) b.addEventListener('click', () => turn(b.dataset.world));
  // the arrow keys move between the two (a tab list)
  $('#switch').addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    if (moving) return;   // like clicks, keys wait for the sweep (focus stays on the tab being selected)
    const to = e.key === 'Home' ? 'all' : e.key === 'End' ? 'photo' : side === 'all' ? 'photo' : 'all';
    turn(to);
    $(`.switch [data-world="${to}"]`).focus();
  });
  addEventListener('popstate', () => {
    if (moving) { popped = true; return; }
    turn(location.pathname === '/photo' ? 'photo' : 'all', 'pop');
  });

  // ---------- the sweep ----------
  // Three bands cross the screen from the bottom left to the top right, under the header and footer (which stay): two
  // in the colours of the view you're going to, then a pale one that covers everything — it stops there until the new
  // view has been drawn (two frames), and only then moves on and uncovers it. Each band is a long strip turned 45°,
  // moved by its transform only (smooth on a phone too).
  const sweepBox = $('#sweep');
  const SWEEP = { photo: ['#e8630a', '#ffd6b3', '#fff8f2'], all: ['#2468e0', '#cddcfa', '#f5f8fe'] };
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  async function sweep(to, atCovered) {
    const W = innerWidth, H = innerHeight;
    const across = (W + H) / Math.SQRT2;          // the screen measured along the sweep
    const thick = across * 1.25, long = Math.hypot(W, H) * 2;
    const far = (thick + across) / 2 + 8;
    const at = (d) => `translate(${(d * Math.SQRT1_2).toFixed(1)}px, ${(-d * Math.SQRT1_2).toFixed(1)}px) rotate(45deg)`;
    const DUR = 420, STEP = 45;
    const bands = $$('i', sweepBox);
    bands.forEach((band, i) => Object.assign(band.style, { width: `${long}px`, height: `${thick}px`, marginLeft: `${-long / 2}px`, marginTop: `${-thick / 2}px`, background: SWEEP[to][i] }));
    sweepBox.hidden = false;
    const runs = bands.slice(0, 2).map((band, i) => band.animate([{ transform: at(-far) }, { transform: at(far) }], { duration: DUR, delay: i * STEP, easing: 'cubic-bezier(.45, 0, .2, 1)', fill: 'both' }));
    const last = bands[2];
    const inn = last.animate([{ transform: at(-far) }, { transform: at(0) }], { duration: DUR * 0.55, delay: 2 * STEP, easing: 'cubic-bezier(.45, 0, 1, 1)', fill: 'both' });
    try { await inn.finished; } catch {}
    atCovered();
    await frame(); await frame();   // the new view is on screen under the band
    const out = last.animate([{ transform: at(0) }, { transform: at(far) }], { duration: DUR * 0.6, easing: 'cubic-bezier(0, 0, .2, 1)', fill: 'forwards' });
    inn.cancel();
    try { await out.finished; } catch {}
    sweepBox.hidden = true;
    for (const r of [...runs, out]) r.cancel();
  }

  // ---------- live numbers (in the footer) ----------
  // (拍攝 shows only 張照片: the line stays hidden when the view has nothing to show)
  function showNums() {
    const nums = $('.nums');
    if (gotStats) nums.hidden = !$$('.n-c:not([hidden])', nums).some((n) => side === 'all' || n.classList.contains('n-photo'));
  }
  function countUp(node, to) {
    // (its final width kept from the start: the footer — and the cards fitted above it — don't move as it counts)
    node.textContent = num(to);
    node.style.minWidth = `${node.offsetWidth}px`;
    if (calm() || to < 2) return;
    const t0 = performance.now(), dur = 900;
    const step = (t) => {
      const e = 1 - (1 - Math.min(1, (t - t0) / dur)) ** 3;
      node.textContent = num(Math.round(to * e));
      if (t - t0 < dur) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  if (onServer) {
    fetch('/api/stats', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((st) => {
        // each number: the tools that count towards it (ZT.TOOLS[].count) added up; a count of 0 isn't shown
        // (「0 部影片」 says nothing), a line with nothing left stays hidden
        const sum = {};
        for (const t of ZT.TOOLS) if (t.count) sum[t.count] = (sum[t.count] || 0) + (((st && st[t.id]) || {}).files || 0);
        const nodes = $$('[data-stat]');
        for (const node of nodes) node.closest('.n-c').hidden = !sum[node.dataset.stat];
        gotStats = true;
        showNums();   // (shown first: each number's final width is kept from the start of its count)
        for (const node of nodes) if (sum[node.dataset.stat]) countUp(node, sum[node.dataset.stat]);
        refit();   // (the footer may have taken a second line)
      })
      .catch(() => {});
  }

  // ---------- files in ----------
  const extOf = (name) => (/\.([^.]+)$/.exec(name) || [])[1];
  const has = (kind, name) => ZT.EXT[kind].includes((extOf(name) || '').toLowerCase());
  const ZIP_TYPE = /^application\/(x-)?zip(-compressed)?$/i;
  const kindOf = (name, type) => (has('zip', name) || ZIP_TYPE.test(type || '') ? 'zip'
    : has('raw', name) ? 'raw'
    : /pdf$/i.test(type || '') || has('pdf', name) ? 'pdf'
    : /^video\//.test(type || '') || has('video', name) ? 'video'
    : /^image\//.test(type || '') || has('image', name) ? 'image' : 'other');
  const tool = (id) => ZT.byId[id];
  const PHOTO_TOOLS = ['pick', 'rename', 'format', 'image', 'exif', 'crop'];   // the photo chooser's, in its order
  const HIDDEN = (n) => n.startsWith('.') || /^(__MACOSX|thumbs\.db|desktop\.ini)$/i.test(n);

  // A drop: everything asked for now (the items are gone once the event is over), folders walked after.
  // → { tops: [{ name, handle?, dir? }], files: [{ file, path, kind }] }
  function grab(dt) {
    const items = [...dt.items].filter((i) => i.kind === 'file');
    return items.map((i) => ({
      entry: typeof i.webkitGetAsEntry === 'function' ? i.webkitGetAsEntry() : null,
      file: i.getAsFile(),
      handle: typeof i.getAsFileSystemHandle === 'function' ? i.getAsFileSystemHandle().catch(() => null) : null,
    }));
  }
  function walk(entry, out) {
    return new Promise((done) => {
      if (HIDDEN(entry.name)) { done(); return; }
      if (entry.isFile) { entry.file((f) => { out.push({ file: f, path: entry.fullPath.replace(/^\//, ''), kind: kindOf(f.name, f.type) }); done(); }, () => done()); return; }
      const rd = entry.createReader(), kids = [];
      const more = () => rd.readEntries(async (got) => {
        if (got.length) { kids.push(...got); more(); return; }
        for (let i = 0; i < kids.length; i += 64) await Promise.all(kids.slice(i, i + 64).map((c) => walk(c, out)));
        done();
      }, () => done());
      more();
    });
  }
  const finish = (set) => {
    set.kinds = new Set(set.files.map((f) => f.kind));
    set.bytes = set.files.reduce((a, f) => a + f.file.size, 0);
    set.count = (kinds) => set.files.filter((f) => kinds.includes(f.kind)).length;
    return set;
  };
  async function open(grabbed) {
    const set = { tops: [], files: [] };
    for (const g of grabbed) {
      const handle = g.handle ? await g.handle : null;
      if (g.entry && g.entry.isDirectory) {
        set.tops.push({ name: g.entry.name, dir: handle && handle.kind === 'directory' ? handle : null, folder: true });
        await walk(g.entry, set.files);
      } else if (g.file && !HIDDEN(g.file.name)) {
        set.tops.push({ name: g.file.name, handle: handle && handle.kind === 'file' ? handle : null });
        set.files.push({ file: g.file, path: g.file.name, kind: kindOf(g.file.name, g.file.type) });
      }
    }
    set.folders = set.tops.some((t) => t.folder);
    return finish(set);
  }
  const fromPicker = (files) => finish({ tops: files.map((f) => ({ name: f.name })), files: files.map((f) => ({ file: f, path: f.name, kind: kindOf(f.name, f.type) })), folders: false });

  // Handing over. Handles copy nothing (a whole Drive download, a big video); without them the files themselves are
  // stored for the tool page, which copies them, so that's kept to a sensible size.
  const COPY_LIMIT = 2e9;
  async function hand(id, set) {
    const takes = tool(id).takes;
    const useful = set.files.filter((f) => takes.includes(f.kind));
    const handles = set.tops.length && set.tops.every((t) => t.handle || t.dir);
    let entries;
    if ((id === 'pick' || id === 'rename') && handles) {
      entries = set.tops.map((t) => (t.dir ? { name: t.name, dir: t.dir } : { name: t.name, handle: t.handle }));
    } else if (!set.folders && handles && (set.bytes > 300e6 || tool(id).group === 'video')) {
      entries = set.tops.filter((t, i) => takes.includes(set.files[i].kind)).map((t) => ({ name: t.name, handle: t.handle }));
    } else if (useful.reduce((a, f) => a + f.file.size, 0) <= COPY_LIMIT) {
      entries = useful.map((f) => ({ name: f.file.name, file: f.file, path: f.path }));
    } else {
      entries = useful.map((f) => ({ name: f.file.name }));   // too much to copy: the tool asks for them again
    }
    try { if (window.ManyHandoff && window.indexedDB) await ManyHandoff.send(id, entries); } catch {}
    say(`帶你到「${tool(id).name}」…`, 8000);
    location.href = onServer ? tool(id).path : tool(id).local;
  }

  // where a set of files goes, from the drop bar (or anywhere on the page) or a tool
  async function route(set, target) {
    if (!set.files.length) { say('沒有找到檔案'); return; }
    const k = set.kinds;
    if (target) {
      if (!set.files.some((f) => tool(target).takes.includes(f.kind))) { say(`「${tool(target).name}」不能開這種檔案`); return; }
      hand(target, set);
      return;
    }
    const photos = set.count(['image', 'raw', 'zip']);
    if (k.has('video') && k.size === 1) { askVideo(set); return; }
    if (k.has('pdf') && k.size === 1) { hand('pdf', set); return; }
    if (photos && (photos === set.files.length - set.count(['other']) || set.folders)) { ask(set); return; }
    say(k.has('other') && k.size === 1 ? '這種檔案還沒有工具可以處理' : '影片、PDF 和照片要分開放，請一次放同一種');
  }

  // ---------- photos or videos in: which tool ----------
  const dlg = $('#ask');
  let asking = null;
  // the choices a phone shows, numbered from 1 (a phone hides the desk tools' and has no keys anyway)
  function number(box) {
    let i = 0;
    for (const b of $$('.opt', box)) if (!(phone() && b.classList.contains('desk-tool'))) $('kbd', b).textContent = String(++i);
  }
  function ask(set) {
    const n = set.count(['image', 'raw']), zips = set.count(['zip']), raw = set.count(['raw']), onPhone = phone();
    // a ZIP (a Drive download): only 照片挑選 reads it as it is
    if (zips && !n) { if (onPhone) say('ZIP 要用電腦開「照片挑選」，手機請選照片'); else hand('pick', set); return; }
    asking = set;
    $('#askOptsV').hidden = true; $('#askOpts').hidden = false;
    number($('#askOpts'));
    const heic = set.files.filter((f) => /\.(heic|heif|hif)$/i.test(f.file.name)).length;
    // the special cases; any other tool's button is open when it takes what was dropped
    const can = { pick: !onPhone && (n - raw > 0 || zips > 0), rename: true, format: n - raw > 0, image: n - raw > 0, exif: n > 0, crop: n - raw > 0 };
    let best = !onPhone && (n >= 20 || zips) ? 'pick' : raw === n ? 'exif' : heic === n ? 'format' : n <= 3 ? 'exif' : 'image';
    if (!can[best]) best = PHOTO_TOOLS.find((t) => can[t]);
    // a phone with photos and a ZIP: the photos go on, the ZIP can't (said below, not counted up here)
    const what = [n ? `${num(n)} 張照片` : '', zips && !onPhone ? `${num(zips)} 個 ZIP` : '', set.folders ? `來自 ${set.tops.filter((t) => t.folder).length} 個資料夾` : ''].filter(Boolean).join('・');
    $('#askN').textContent = what;
    for (const b of $$('#askOpts .opt')) {
      const id = b.dataset.tool;
      b.disabled = !(id in can ? can[id] : tool(id).takes.some((kd) => set.kinds.has(kd)));
      b.classList.toggle('best', b.dataset.tool === best);
    }
    $('#askWhy').textContent = onPhone && zips ? `ZIP 要用電腦開「照片挑選」，這次只會用到這 ${num(n)} 張照片`
      : best === 'pick' ? (zips ? 'ZIP 只有照片挑選可以直接讀' : '這麼多張，通常先挑出要的')
      : raw === n ? '只有 RAW 檔：可以看參數或改名稱，不能壓縮'
      : best === 'format' ? 'HEIC 很多地方打不開，通常是要轉成 JPG'
      : n <= 3 ? '幾張照片：看看參數，或壓到上限內' : '';
    dlg.showModal();
    $('#askOpts .opt.best').focus();
  }
  // videos in: cut them, make them smaller or change their format (a phone has the last two: 影片剪輯 is for a computer
  // or a tablet); a camcorder's files (MTS, MXF) are usually the ones to make smaller, an MKV or a WebM one to convert
  function askVideo(set) {
    asking = set;
    $('#askOpts').hidden = true; $('#askOptsV').hidden = false;
    number($('#askOptsV'));
    const name = (re) => set.files.some((f) => re.test(f.file.name));
    const cam = name(/\.(mts|m2ts|mxf)$/i), odd = name(/\.(mkv|webm)$/i);
    const best = cam ? 'video' : odd ? 'convert' : phone() ? 'video' : 'cut';
    $('#askN').textContent = `${num(set.count(['video']))} 部影片`;
    for (const b of $$('#askOptsV .opt')) b.classList.toggle('best', b.dataset.tool === best);
    $('#askWhy').textContent = cam ? 'MTS、MXF 是業務機錄的檔案，通常是要壓縮' : odd ? 'MKV、WebM 很多地方不能播，通常是要轉成 MP4' : '';
    dlg.showModal();
    $('#askOptsV .opt.best').focus();
  }
  const outside = (e) => { const r = dlg.getBoundingClientRect(); return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom; };
  let downOut = false;
  dlg.addEventListener('pointerdown', (e) => { downOut = e.target === dlg && outside(e); });
  dlg.addEventListener('click', (e) => {
    const b = e.target.closest('.opt');
    if (b && !b.disabled && asking) { const set = asking; asking = null; dlg.close(); hand(b.dataset.tool, set); return; }
    // the backdrop (the card's own padding is the dialog element too; a drag that ends outside isn't a click outside)
    if (e.target === dlg && downOut && outside(e)) dlg.close();
  });
  dlg.addEventListener('keydown', (e) => {
    const b = $$('.ask-opts:not([hidden]) .opt', dlg).find((x) => x.offsetParent && x.querySelector('kbd').textContent === e.key);
    if (b && !b.disabled) b.click();
  });
  dlg.addEventListener('close', () => { asking = null; });

  // ---------- dropping ----------
  // While files are held over the page, the tools that can't open them fade (from the types the browser tells before
  // the drop; when it doesn't tell — Safari, a RAW, a folder — nothing fades and the drop decides). Over a tool: it
  // lights up and says what letting go does; anywhere else: the drop bar.
  let dragDepth = 0, lit = null;
  const zone = $('#drop');
  function dragKinds(dt) {
    const kinds = new Set();
    for (const it of dt.items || []) {
      if (it.kind !== 'file') continue;
      const t = it.type || '';
      const kind = /^video\//.test(t) ? 'video' : /pdf$/.test(t) ? 'pdf' : ZIP_TYPE.test(t) ? 'zip'
        : /^image\/(jpeg|png|webp|gif|avif|bmp|heic|heif)$/.test(t) ? 'image' : null;
      if (!kind) return null;   // a type it can't tell (a camera's RAW is image/x-…): no fading
      kinds.add(kind);
    }
    return kinds.size ? kinds : null;
  }
  function fade(kinds) {
    shelf.classList.toggle('dragging', !!kinds);
    for (const card of $$('a.tool', inner)) card.classList.toggle('cant', !!kinds && !tool(card.dataset.tool).takes.some((x) => kinds.has(x)));
  }
  function light(el) {
    if (lit === el) return;
    if (lit) { lit.classList.remove('target'); const tag = $('.drop-tag', lit); if (tag) tag.remove(); }
    lit = el;
    if (el) { el.classList.add('target'); el.append(Object.assign(document.createElement('span'), { className: 'drop-tag', textContent: el.classList.contains('cant') ? '不能開這種檔案' : '放開就用這個' })); }
  }
  function clearDrag() {
    dragDepth = 0;
    light(null);
    fade(null);
    zone.classList.remove('over', 'pdf', 'video', 'image');
  }
  addEventListener('dragenter', (e) => {
    if (!e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return;
    if (dragDepth++ === 0) fade(dragKinds(e.dataTransfer));
  });
  addEventListener('dragleave', () => { if (--dragDepth <= 0) clearDrag(); });
  addEventListener('dragover', (e) => {
    e.preventDefault();
    const card = e.target.closest && e.target.closest('a[data-tool]');
    light(card);
    zone.classList.toggle('over', !card);
    const kinds = dragKinds(e.dataTransfer || {}), one = kinds && kinds.size === 1 ? [...kinds][0] : '';
    for (const c of ['pdf', 'video', 'image']) zone.classList.toggle(c, !card && one === c);
  });
  addEventListener('drop', async (e) => {
    e.preventDefault();
    const card = e.target.closest && e.target.closest('a[data-tool]');
    const target = card ? card.dataset.tool : null;
    clearDrag();
    if (!e.dataTransfer || moving) return;
    const grabbed = grab(e.dataTransfer);
    const z = card || zone;
    z.classList.add('busy');
    try { route(await open(grabbed), target); } finally { z.classList.remove('busy'); }
  });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && dragDepth) clearDrag(); });

  // a click or a tap: the file picker (one first filter with every kind 全部 takes, so the Windows dialog doesn't
  // open on videos only)
  const pick = $('#pick');
  const exts = (...kinds) => kinds.flatMap((kd) => ZT.EXT[kd]).map((x) => `.${x}`);
  const PHOTO_EXTS = exts('image', 'raw');
  async function choose() {
    if (typeof window.showOpenFilePicker === 'function') {
      let handles;
      try {
        handles = await window.showOpenFilePicker({ multiple: true, id: `zt-${side}`, types: side === 'photo'
          ? [{ description: '照片', accept: { 'image/*': PHOTO_EXTS } }, { description: 'ZIP', accept: { 'application/zip': exts('zip') } }]
          : [{ description: '影片、PDF、照片', accept: { 'video/*': exts('video'), 'application/pdf': exts('pdf'), 'image/*': PHOTO_EXTS } },
            { description: '影片', accept: { 'video/*': exts('video') } }, { description: 'PDF', accept: { 'application/pdf': exts('pdf') } },
            { description: '照片', accept: { 'image/*': PHOTO_EXTS } }, { description: 'ZIP', accept: { 'application/zip': exts('zip') } }] });
      } catch (e) { if (e && e.name === 'AbortError') return; handles = null; }
      if (handles) {
        const files = await Promise.all(handles.map((h) => h.getFile()));
        const set = fromPicker(files);
        set.tops = handles.map((h, i) => ({ name: files[i].name, handle: h }));
        route(set, null);
        return;
      }
    }
    pick.accept = side === 'photo' ? ['image/*', ...PHOTO_EXTS, ...exts('zip'), 'application/zip'].join(',')
      : ['video/*', ...exts('video'), 'application/pdf', ...exts('pdf'), 'image/*', ...PHOTO_EXTS, ...exts('zip'), 'application/zip'].join(',');
    pick.click();
  }
  zone.addEventListener('click', choose);
  zone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } });
  pick.addEventListener('change', () => { const fs = [...pick.files]; pick.value = ''; if (fs.length) route(fromPicker(fs), null); });

  // Back brings this page back as it was left
  addEventListener('pageshow', (e) => {
    for (const z of $$('.busy')) z.classList.remove('busy');
    $('#toast').hidden = true;
    if (e.persisted) { clearDrag(); refit(); }
  });
})();
