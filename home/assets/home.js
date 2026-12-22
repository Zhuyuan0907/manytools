/* ZhuyuanTools home: three wheel cakes (車輪餅), one for each kind of file a visitor has, and in each one's filling the
   tools for it. This file: the two views — 全部 (/) and 拍攝 (/photo), three bands sweep across from the bottom left to the
   top right as they change — and files. While files are held over the page, the filling runs only to the tools that can take
   them and the other cakes close; dropped on a tool they go straight to it, dropped anywhere else or picked with the button
   the page asks what to do with them, and the next tool clicked gets them. They wait until then: Escape, 「先不用」 or a
   click on the view one is in puts them down.
   The filling is drawn by filling.js, the layout is home.css; every tool's facts come from /shared/tools.js (window.ZT).
   Files never leave this browser: they're handed to the tool page through ManyHandoff (/shared/handoff.js) — as
   file handles where the browser has them (Chrome, Edge: nothing is copied, a folder stays a folder), else as files.
   Opened as a local file, links point at the sibling folders and there's no /photo address. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const root = document.documentElement;
  const ZT = window.ZT, filling = window.filling;
  const onServer = /^https?:$/.test(location.protocol);
  if (!onServer) for (const a of $$('a[data-local]')) a.href = a.dataset.local;
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const num = (n) => n.toLocaleString('zh-TW');
  const nameOf = (a) => a.getAttribute('aria-label').split(/[，（]/)[0];
  const links = $$('a.tool'), cakes = $$('.kind');
  const tool = (id) => ZT.byId[id];
  const groupOf = (kind) => ZT.GROUPS.find((g) => g.kinds.includes(kind));

  // what a screen reader is told: one line that is always there (a line that appears together with its words is often missed)
  const tell = (text) => { $('#live').textContent = text; };
  let toastTimer;
  function say(text, ms = 3800) {
    const t = $('#toast');
    t.textContent = text; t.hidden = false; tell(text);
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }

  // ---------- a phone: no desk tools (html[data-phone], set before the first paint; a turned or resized screen too) ----------
  const PHONE = matchMedia(ZT.PHONE);
  const phone = () => root.hasAttribute('data-phone');
  PHONE.addEventListener('change', () => { root.toggleAttribute('data-phone', PHONE.matches); draw(); });
  document.addEventListener('touchstart', () => {}, { passive: true });   // (Safari shows :active only on a page that listens)

  // ---------- the visitor's own zoom ----------
  // The page is sized by the window (home.css: --u), so Ctrl/⌘ + would only undo itself: --k carries it. It's the visitor
  // zooming when the pixel ratio changes and the window still has as many real pixels; a window moved to another screen
  // hasn't. It lifts what the height allows, never the width: larger words, then a page that scrolls down. Never under 1:
  // a page opened zoomed in and set back to 100 % is just its normal size.
  let dpr = devicePixelRatio, cssW = innerWidth, k = 1;
  addEventListener('resize', () => {
    if (devicePixelRatio !== dpr && Math.abs((innerWidth * devicePixelRatio) / (cssW * dpr) - 1) < .03) root.style.setProperty('--k', Math.max(1, k *= devicePixelRatio / dpr).toFixed(3));
    dpr = devicePixelRatio; cssW = innerWidth;
  });

  // ---------- what the page shows ----------
  // state: '' (nothing in hand), 'hold' (files over the page), 'ask' (they're here: what to do with them?), 'sorry' (no).
  // kinds: a Set of kinds of file, 'any' (the browser doesn't say before the drop), or null.
  const says = $('#ask'), sorry = $('#sorry');
  let asking = null;   // the files that wait for a tool
  let aside = null;    // a film or a PDF that waits while the visitor looks at 拍攝, which has no tool for it
  let reading = 0;     // counts the files brought in: only the latest go on
  let busy = null;     // { link } while a dropped folder is read: a tool clicked meanwhile gets the files
  let going = null;    // files are being stored for a tool: a second click must not leave before that's done
  const fresh = () => { $('#toast').hidden = true; busy = going = aside = null; return ++reading; };
  // the tools that stand on filling: they take the file and lie under its own cake (a photo can go into a film in 影片剪輯
  // and a film's name can be changed too: dropped there they're taken, but they aren't what anyone looks for)
  const suits = (t, kinds) => (kinds === 'any' ? t.takes.length > 0 : [...kinds].some((kd) => t.takes.includes(kd) && groupOf(kd) && groupOf(kd).id === t.group));
  function show(state, kinds) {
    const cakesOpen = !kinds ? null : kinds === 'any' ? ZT.GROUPS.map((g) => g.id) : [...new Set([...kinds].map((kd) => (groupOf(kd) || {}).id).filter(Boolean))];
    if (state) root.dataset.state = state; else delete root.dataset.state;
    if (kinds) root.dataset.hold = kinds !== 'any' && cakesOpen.length === 1 ? cakesOpen[0] : 'any'; else delete root.dataset.hold;
    for (const a of links) {
      const no = !!kinds && !suits(tool(a.dataset.tool), kinds);
      a.classList.toggle('no', no); a.classList.remove('over', 'best');
      // (改檔名 is no film's usual tool, but it takes one)
      if (no && (kinds === 'any' || ![...kinds].some((kd) => tool(a.dataset.tool).takes.includes(kd)))) a.setAttribute('aria-description', '不收這個檔案'); else a.removeAttribute('aria-description');
    }
    for (const c of cakes) { c.classList.toggle('mine', !!kinds && cakesOpen.includes(c.dataset.kind)); const near = $('.asked', c); if (near) near.remove(); }
    says.textContent = sorry.textContent = ''; tell('');
  }
  // draw: the filling as the page stands. pour: it runs out of the cakes that were closed before.
  let flowing = [];
  const draw = () => { filling.draw(); flowing = cakes.filter((c) => $('.cut', c).getBoundingClientRect().width); };
  function pour() {
    const before = flowing; draw();
    if (!calm()) for (const c of flowing) if (!before.includes(c)) $('.filling', c).animate([{ clipPath: 'inset(-5% -5% 80% -5%)' }, { clipPath: 'inset(-5% -5% -25% -5%)' }], { duration: 280, easing: 'cubic-bezier(.25,.6,.3,1)' });
  }
  const toShell = () => $('#choose').focus({ focusVisible: byKey, preventScroll: true });
  function rest() {   // nothing in hand any more; who was on the question or on the marked tool goes on at the shell
    const waited = !!asking, at = document.activeElement, there = at && at.closest && at.closest('.t-down, .ask, .asked, a.tool'), near = $('.asked'), up = near && near.offsetHeight;
    asking = null; fresh(); show(); pour();
    if (!waited) return;
    tell('檔案放下了');
    if (there) toShell();
    if (up && scrollY) scrollTo({ top: 0, behavior: slide() });   // (an upright phone: the shell is at the top)
  }
  const back = () => { if (asking) ask(asking); else { show(); pour(); } };   // what was there before a file came over the page (a folder being read is read on)
  const el = (tag, cls, ...kids) => { const n = document.createElement(tag); if (cls) n.className = cls; n.append(...kids); return n; };
  const lines = (...parts) => { const s = el('strong'); parts.forEach((p, i) => { if (i) s.append(el('br')); s.append(p); }); return s; };
  const slide = () => (calm() ? 'auto' : 'smooth');
  function refuse(what, ...then) {   // no tool for it: said where the button is (then: in pieces that stay whole)
    if (asking) { ask(asking); say(`${what}：${then.join('')}`); return; }   // (the files before it still wait)
    show('sorry');
    sorry.append(lines(what), ...then.map((t) => el('span', 'whole', t)));
    tell(`${what}。${then.join('')}`);
    pour();
    if (document.activeElement && document.activeElement.closest('a.tool')) toShell();
    $('.put').scrollIntoView({ block: 'nearest', behavior: slide() });
    if (!calm()) $('#choose').animate([0, -7, 6, -4, 2, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 300 });
  }

  // ---------- the two views ----------
  const SIDES = { all: { path: '/', title: 'ZhuyuanTools・小小ㄉ工具箱' }, photo: { path: '/photo', title: 'ZhuyuanTools・拍攝ㄉ工具箱' } };
  let side = root.dataset.view === 'photo' ? 'photo' : 'all';
  if (matchMedia('(pointer: coarse)').matches) for (const a of links) a.setAttribute('aria-label', a.getAttribute('aria-label').replace('鍵盤', '手指'));   // (as home.css shows it)
  const here = () => (location.pathname === '/photo' ? 'photo' : 'all');
  function mark(to) {
    document.title = SIDES[to].title;
    for (const a of $$('.view a')) if (a.dataset.to === to) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    // 拍攝 starts with 挑照片: the order of the Tab key and of a screen reader too
    const [l0, l1] = [$('.k-photo .l0'), $('.k-photo .l1')]; if (to === 'photo') l0.before(l1); else l0.after(l1);
  }
  mark(side);

  // how: 'push' (a new address), 'pop' (Back/Forward already moved it). During a sweep the last view asked for is remembered.
  let moving = null, next = null;
  function turn(to, how = 'push') {
    if (moving) { next = { to, how }; return moving; }
    if (to === side) { if (onServer && how === 'push' && here() !== to) history.pushState({ side: to }, '', SIDES[to].path); return Promise.resolve(); }   // (Back came in between)
    moving = go(to, how).then(() => { moving = null; const n = next; next = null; if (n) return turn(n.how === 'pop' ? here() : n.to, n.how); });
    return moving;
  }
  async function go(to, how) {
    if (onServer && how === 'push') history.pushState({ side: to }, '', SIDES[to].path);
    const swap = () => {
      side = to; held = null;
      root.dataset.view = to; mark(to);
      if (scrollY) scrollTo(0, 0);   // the other view opens at its top (hidden under the band)
      const set = asking || aside;   // files that wait go along; a film waits until 全部 is back
      aside = null;
      if (set && !(to === 'photo' && !set.count('image', 'raw', 'zip'))) { ask(set, 'auto'); return; }
      asking = null; aside = set; show(); draw();
    };
    if (calm()) swap(); else await sweep(to, swap);
  }
  const plain = (e) => !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button);
  for (const a of $$('.view a')) a.addEventListener('click', (e) => { if (!plain(e)) return; e.preventDefault(); if (a.dataset.to === side && !moving) { if (root.dataset.state) rest(); } else turn(a.dataset.to); });
  addEventListener('popstate', () => turn(here(), 'pop'));

  // ---------- the sweep ----------
  // Three bands cross the screen from the bottom left to the top right: two in the colours of what you're going to, then
  // one in the page's own colour that covers everything — it stops there until the new view has been drawn (two frames),
  // and only then moves on and uncovers it. Each band is a long strip turned 45°, moved by its transform only.
  const sweepBox = $('#sweep');
  const SWEEP = { photo: ['#e39c43', '#ffd45c', '#b5e4cf'], all: ['#87343f', '#f4c275', '#b5e4cf'] };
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

  // ---------- files in ----------
  const extOf = (name) => (/\.([^.]+)$/.exec(name) || [])[1];
  const has = (kind, name) => ZT.EXT[kind].includes((extOf(name) || '').toLowerCase());
  const ZIP_TYPE = /^application\/(x-)?zip(-compressed)?$/i;
  const kindOf = (name, type) => (has('zip', name) || ZIP_TYPE.test(type || '') ? 'zip'
    : has('raw', name) ? 'raw'
    : /pdf$/i.test(type || '') || has('pdf', name) ? 'pdf'
    : /^audio\//.test(type || '') || has('audio', name) ? 'audio'
    : /^video\//.test(type || '') || has('video', name) ? 'video'
    : /^image\//.test(type || '') || has('image', name) ? 'image' : 'other');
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
  let breath = 0;   // the page gets a turn every 40 ms while a folder is read
  const air = async () => { if (performance.now() - breath > 40) { await new Promise((r) => setTimeout(r)); breath = performance.now(); } };
  function walk(entry, out) {
    return new Promise((done) => {
      if (HIDDEN(entry.name)) { done(); return; }
      if (entry.isFile) { entry.file((f) => { out.push({ file: f, path: entry.fullPath.replace(/^\//, ''), kind: kindOf(f.name, f.type) }); done(); }, () => done()); return; }
      const rd = entry.createReader(), kids = [];
      const more = () => rd.readEntries(async (got) => {
        if (got.length) { kids.push(...got); more(); return; }
        for (let i = 0; i < kids.length; i += 32) {
          await air();
          const some = kids.slice(i, i + 32);
          await Promise.all(some.filter((c) => c.isFile).map((c) => walk(c, out)));
          for (const c of some) if (!c.isFile) await walk(c, out);
        }
        done();
      }, () => done());
      more();
    });
  }
  const finish = (set) => {
    set.kinds = new Set(set.files.map((f) => f.kind));
    set.bytes = set.files.reduce((a, f) => a + f.file.size, 0);
    set.count = (...kinds) => set.files.filter((f) => kinds.includes(f.kind)).length;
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

  // Handing over, to a tool or to one of the names that lead to it. Handles copy nothing (a whole Drive download, a big
  // video); without them the files themselves are stored for the tool page, which copies them, so that's kept to a sensible size.
  const COPY_LIMIT = 2e9;
  const takes = (id, set) => tool(id).takes.some((kd) => set.kinds.has(kd)) && !(tool(id).own && phone());
  async function hand(id, set, link) {
    const me = going = {}, my = reading;
    const t = tool(id);
    const useful = set.files.filter((f) => t.takes.includes(f.kind));
    const handles = set.tops.length && set.tops.every((x) => x.handle || x.dir);
    let entries;
    if ((id === 'pick' || id === 'rename') && handles) {
      entries = set.tops.map((x) => (x.dir ? { name: x.name, dir: x.dir } : { name: x.name, handle: x.handle }));
    } else if (!set.folders && handles && (set.bytes > 300e6 || t.takes.includes('video'))) {
      entries = set.tops.filter((x, i) => t.takes.includes(set.files[i].kind)).map((x) => ({ name: x.name, handle: x.handle }));
    } else if (useful.reduce((a, f) => a + f.file.size, 0) <= COPY_LIMIT) {
      entries = useful.map((f) => ({ name: f.file.name, file: f.file, path: f.path }));
    } else {
      entries = useful.map((f) => ({ name: f.file.name }));   // too much to copy: the tool asks for them again
    }
    say(`帶你到「${link ? nameOf(link) : t.name}」…`, 60000);
    if (window.ManyHandoff && window.indexedDB) {
      try { await ManyHandoff.send(id, entries); } catch {
        // Safari's private windows can't store files. Their bytes they can, so small ones go like that; of others only the
        // names go, and the tool asks for them again.
        const small = entries.every((x) => x.file) && entries.reduce((a, x) => a + x.file.size, 0) <= (phone() ? 50e6 : 100e6);
        try { await ManyHandoff.send(id, small ? await Promise.all(entries.map(async (x) => ({ name: x.name, path: x.path, type: x.file.type, buf: await x.file.arrayBuffer() }))) : entries.map((x) => ({ name: x.name }))); } catch {
          say('這個瀏覽器不能帶檔案過去，到了請再選一次', 60000); await new Promise((r) => setTimeout(r, 1800));
        }
      }
    }
    if (my !== reading) { if (!going) ManyHandoff.send('', []).catch(() => {}); return; }   // (Escape, or other files, while it was stored)
    if (going === me) going = null;   // (stored: a second click may open the tool now)
    location.href = link ? link.href : onServer ? t.path : t.local;
  }

  // where a set of files goes: on the tool it was dropped on, else the page asks
  async function route(set, link) {
    if (!set.files.length) { refuse('沒有找到檔案', '換一個試試看'); return; }
    if (link && takes(link.dataset.tool, set)) { hand(link.dataset.tool, set, link); return; }
    const groups = new Set([...set.kinds].map((kd) => (groupOf(kd) || {}).id).filter(Boolean)), photos = set.count('image', 'raw');
    if (!groups.size) { refuse('這種餡還不會包', '影片、照片、', 'PDF、聲音都可以'); return; }
    // a camera's card has films between its photos: the photos are asked about
    if (groups.size > 1 && !(photos && (set.folders || !groups.has('pdf')))) { refuse('一次包一種餡就好', '影片、照片、', 'PDF 要分開放'); return; }
    // a ZIP (a Drive download): only 照片挑選 reads it as it is
    if (set.count('zip') && !photos) { if (phone()) refuse('ZIP 要用電腦開', '手機請直接選照片'); else hand('pick', set, links.find((a) => a.dataset.tool === 'pick')); return; }
    asking = set;
    if (side === 'photo' && !groups.has('photo')) turn('all');   // (拍攝 has only the photo tools; the question comes with 全部)
    else ask(set);
  }

  // ---------- the files are here: what to do with them? ----------
  // Asked where the page's own words stand (an upright phone: beside the open cake), with what is usually done with such
  // files; that tool gets the focus, so Enter takes it.
  let byKey = false;
  addEventListener('keydown', () => { byKey = true; }, true);
  addEventListener('pointerdown', () => { byKey = false; }, true);
  // [the tool, why; and whether that tool is also marked]
  function advice(set) {
    const photos = set.count('image', 'raw'), raw = set.count('raw'), films = set.count('video'), names = set.files.map((f) => f.file.name);
    const ext = (re) => { const n = names.find((x) => re.test(x)); return n ? extOf(n).toUpperCase() : ''; };
    if (photos && films) return ['', `${num(films)} 支影片可以一起改檔名`];
    if (films) {
      const cam = ext(/\.(mts|m2ts)$/i), odd = ext(/\.(mkv|webm)$/i);
      return cam ? ['video', `${cam} 通常要壓縮`, true] : odd ? ['convert', `${odd} 通常要轉成 MP4`, true] : [];
    }
    if (!photos) return [];
    if (set.count('zip')) return phone() ? ['', 'ZIP 要用電腦開'] : ['pick', 'ZIP 只有「挑照片」能開', true];
    if (raw === photos) return ['exif', 'RAW 能看參數、改檔名'];
    if (names.filter((n) => /\.(heic|heif|hif)$/i.test(n)).length === photos) return ['format', 'HEIC 通常要轉成 JPG', true];
    if (names.filter((n) => /\.(webp|avif)$/i.test(n)).length === photos) return ['format', `${ext(/\.avif$/i) || 'WebP'} 通常要轉成 JPG`, true];
    if (photos >= 100 && !phone()) return ['pick', '這麼多張，可以先挑過', true];
    if (raw) return ['', 'RAW 只能看參數、改檔名'];
    return [];
  }
  function what(set) {
    const [n, one, many] = set.count('image', 'raw') ? [set.count('image', 'raw'), set.count('raw') || /\.(heic|heif|hif|jpe?g)$/i.test(set.files[0].file.name) ? '這張照片' : '這張圖', '張照片']
      : set.count('pdf') ? [set.count('pdf'), '這份 PDF', '份 PDF'] : set.count('video') ? [set.count('video'), '這支影片', '支影片'] : [set.count('audio'), '這個聲音檔', '個聲音檔'];
    return n === 1 && set.files.length === 1 ? one : `${num(n)} ${many}`;
  }
  const press = (words, does) => { const b = el('button', '', words); b.type = 'button'; b.addEventListener('click', does); return b; };
  function ask(set, how = slide()) {
    const mixed = set.count('image', 'raw') && set.count('video', 'audio', 'pdf');
    const kinds = new Set([...set.kinds].filter((kd) => kd !== 'other' && (!mixed || groupOf(kd).id === 'photo'))), [best, why, sure] = advice(set), n = what(set);
    asking = set; show('ask', kinds);
    says.append(lines(`${n}，`, '要做什麼？'), why ? el('span', 'why', why) : '', press('先不用', rest));
    const near = el('p', 'asked', lines(`${n}，要做什麼？`), why ? el('span', 'why', why) : press('換一個', choose), press('先不用', rest));
    near.style.setProperty('--len', n.length);
    $('.mine').append(near);
    tell(`${n}，要做什麼？${why || ''}`);
    pour();
    const open = $$('.mine .tool:not(.no)').filter((a) => a.offsetParent), first = open.find((a) => a.dataset.tool === best) || open[0];
    if (first && sure) first.classList.add('best');
    if (first) first.focus({ focusVisible: byKey, preventScroll: true });
    bring(how);
  }
  // an upright phone asks beside the cake: that has to be on the screen, also after the phone was turned
  function bring(behavior) {
    const near = $('.asked'), up = near && near.offsetHeight, r = up && near.closest('.kind').getBoundingClientRect();
    if (up && r.top >= 0 && r.bottom <= innerHeight) return;
    const y = up ? Math.max(0, r.top + scrollY - 12) : 0;
    if (Math.abs(scrollY - y) > 1) scrollTo({ top: y, behavior });
  }
  let wide = innerWidth;
  addEventListener('resize', () => { if (innerWidth === wide) return; wide = innerWidth; if (asking) requestAnimationFrame(() => bring('auto')); else if (root.dataset.state === 'sorry') requestAnimationFrame(() => requestAnimationFrame(() => $('.put').scrollIntoView({ block: 'nearest' }))); });
  $('#drop').addEventListener('click', rest);
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a.tool');
    if (!a || !plain(e)) return;
    if (going) { e.preventDefault(); return; }
    if (busy && tool(a.dataset.tool).takes.length) { e.preventDefault(); busy.link = a; say(`讀完就去「${nameOf(a)}」`, 120000); return; }
    if (asking && takes(a.dataset.tool, asking)) { e.preventDefault(); const set = asking; asking = null; hand(a.dataset.tool, set, a); }
  });

  // ---------- dropping ----------
  // What is held over the page is known from the types the browser tells before the drop. When it doesn't tell — Safari,
  // a RAW, a folder — every tool that takes a file stays open and the drop decides.
  let on = null, held = null;   // the element files are over now, and what they are
  function heldKinds(dt) {
    const kinds = new Set();
    for (const it of dt.items || []) {
      if (it.kind !== 'file') continue;
      const t = it.type || '';
      const kind = /^video\//.test(t) ? 'video' : /^audio\//.test(t) ? 'audio' : /pdf$/.test(t) ? 'pdf' : ZIP_TYPE.test(t) ? 'zip'
        : /^image\/(jpeg|png|webp|gif|avif|bmp|heic|heif)$/.test(t) ? 'image' : null;
      if (!kind) return 'any';   // (a camera's RAW is image/x-…)
      kinds.add(kind);
    }
    return kinds.size ? kinds : 'any';
  }
  const under = (e) => {
    const a = e.target.closest && e.target.closest('a.tool'); if (!a) return null;
    const t = tool(a.dataset.tool); return held === 'any' ? (t.takes.length ? a : null) : held && [...held].some((kd) => t.takes.includes(kd)) ? a : null;
  };
  const isFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  function hold(dt) {
    held = heldKinds(dt);
    show('hold', held);
    if (links.some((a) => a.offsetParent && !a.classList.contains('no'))) says.append(lines('放到哪個字上，', '就做哪件事'), el('span', 'why', '放開再選也行'));
    else says.append(lines('放開，', '到「全部」選'));   // (a film over 拍攝)
    pour();
  }
  const letGo = () => { on = held = null; };
  // The next element is entered before the last one is left, so the files are gone when the one entered last is left. (What
  // the page swaps while they're held takes no pointer, see home.css: an element that is gone is never left.)
  addEventListener('dragenter', (e) => { if (!isFiles(e)) return; e.preventDefault(); on = e.target; if (!held && !moving) hold(e.dataTransfer); });
  addEventListener('dragover', (e) => {
    if (!isFiles(e)) return;
    e.preventDefault();
    if (!held && !moving) hold(e.dataTransfer);
    const o = under(e); for (const a of links) a.classList.toggle('over', a === o);
  });
  addEventListener('dragleave', (e) => { if (isFiles(e) && e.target === on) { letGo(); back(); } });
  addEventListener('pointermove', () => { if (held) { letGo(); back(); } });   // (no pointer moves while files are held: they went without a word)
  addEventListener('drop', async (e) => {
    if (!isFiles(e)) return;
    e.preventDefault();
    const link = under(e) || (e.target.closest && e.target.closest('a.tool')), my = fresh();
    letGo(); byKey = false;
    const grabbed = grab(e.dataTransfer), job = busy = { link };
    // a folder on 挑照片 or 改檔名: those read it themselves, so nothing is read here
    if (link && ['pick', 'rename'].includes(link.dataset.tool) && grabbed.some((g) => g.entry && g.entry.isDirectory) && grabbed.every((g) => g.handle)) {
      const got = await Promise.all(grabbed.map((g) => g.handle));
      if (got.every(Boolean)) { hand(link.dataset.tool, { files: [], bytes: 0, folders: true, tops: got.map((h) => (h.kind === 'directory' ? { name: h.name, dir: h, folder: true } : { name: h.name, handle: h })) }, link); return; }
    }
    // (a folder of thousands takes a few seconds to read)
    let set;
    const slow = setTimeout(() => { if (my !== reading || job.link !== link) return; says.replaceChildren(lines('讀取檔案中…')); say('讀取檔案中…', 120000); }, 300);
    try { set = await open(grabbed); } finally { clearTimeout(slow); if (my === reading) { $('#toast').hidden = true; busy = null; } }
    await moving;
    if (my === reading) route(set, job.link);
  });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && (root.dataset.state || busy || going)) { letGo(); rest(); } });

  // ---------- the button: the file picker ----------
  // (one first filter with every kind 全部 takes, so the Windows dialog doesn't open on videos only)
  const pick = $('#pick');
  const exts = (...kinds) => kinds.flatMap((kd) => ZT.EXT[kd]).map((x) => `.${x}`);
  const PHOTO_EXTS = exts('image', 'raw');
  let picking = false;   // (a double click must not open two windows)
  async function choose() {
    if (picking) return;
    picking = true;
    try { await openPicker(); } finally { setTimeout(() => { picking = false; }, 400); }
  }
  async function openPicker() {
    if (typeof window.showOpenFilePicker === 'function') {
      let handles;
      try {
        handles = await window.showOpenFilePicker({ multiple: true, id: `zt-${side}`, types: side === 'photo'
          ? [{ description: '照片', accept: { 'image/*': PHOTO_EXTS } }, { description: 'ZIP', accept: { 'application/zip': exts('zip') } }]
          : [{ description: '影片、照片、PDF、聲音', accept: { 'video/*': exts('video'), 'image/*': PHOTO_EXTS, 'application/pdf': exts('pdf'), 'audio/*': exts('audio') } },
            { description: '影片', accept: { 'video/*': exts('video') } }, { description: '照片', accept: { 'image/*': PHOTO_EXTS } }, { description: 'PDF', accept: { 'application/pdf': exts('pdf') } },
            { description: '聲音', accept: { 'audio/*': exts('audio') } }, { description: 'ZIP', accept: { 'application/zip': exts('zip') } }] });
      } catch (e) { if (e && e.name === 'AbortError') return; handles = null; }
      if (handles) {
        fresh();
        let files;
        try { files = await Promise.all(handles.map((h) => h.getFile())); } catch { refuse('讀不到這個檔案', '換一個試試看'); return; }
        const set = fromPicker(files);
        set.tops = handles.map((h, i) => ({ name: files[i].name, handle: h }));
        route(set, null);
        return;
      }
    }
    pick.accept = side === 'photo' ? ['image/*', ...PHOTO_EXTS, ...exts('zip'), 'application/zip'].join(',')
      : ['video/*', ...exts('video'), 'image/*', ...PHOTO_EXTS, 'application/pdf', ...exts('pdf'), 'audio/*', ...exts('audio'), ...exts('zip'), 'application/zip'].join(',');
    pick.click();
  }
  $('#choose').addEventListener('click', choose);
  pick.addEventListener('change', () => { const fs = [...pick.files]; pick.value = ''; if (fs.length) { fresh(); route(fromPicker(fs), null); } });

  // ---------- the filling, now and whenever the page's sizes change ----------
  draw();
  {
    const boxes = [$('.page'), ...$$('.lists'), ...$$('.lists ul')], sizes = () => boxes.map((b) => { const r = b.getBoundingClientRect(); return `${r.width.toFixed(1)} ${r.height.toFixed(1)}`; }).join();
    let last = sizes(), waiting = false;
    const look = new ResizeObserver(() => { if (!waiting) { waiting = true; requestAnimationFrame(() => { waiting = false; const now = sizes(); if (now !== last) { last = now; draw(); } }); } });
    for (const b of boxes) look.observe(b);
  }
  document.fonts.ready.then(draw);

  // Back brings this page back with nothing in hand
  addEventListener('pageshow', (e) => {
    $('#toast').hidden = true;
    if (e.persisted) { letGo(); asking = null; fresh(); show(); draw(); }
  });
})();
