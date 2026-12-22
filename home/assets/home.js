/* ZhuyuanTools home: the tools, by the kind of file they are for. The page has two looks (the page's first script says which:
   box, a toolbox, or duck, three things on a table); they differ in home/assets/box.css and duck.css and in one thing here:
   with the duck a kind of file opens when it's clicked. This file: the two views — 全部 (/) and 拍攝 (/photo), three bands
   sweep across from the bottom left to the top right as they change — and files. While files are held over the page only the
   tools that take them are left; dropped on a tool they go straight to it, dropped anywhere else or picked with the button
   the page asks what to do with them, and the next tool clicked gets them. They wait until then: Escape, 「先不用」 or a
   click on the view one is in puts them down.
   Every tool's facts come from /shared/tools.js (window.ZT). Files never leave this browser: they're handed to the tool page
   through ManyHandoff (/shared/handoff.js) — as file handles where the browser has them (Chrome, Edge: nothing is copied, a
   folder stays a folder), else as files. Opened as a local file, links point at the sibling folders and there's no /photo. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const root = document.documentElement;
  const ZT = window.ZT, DUCK = root.dataset.look === 'duck';
  const onServer = /^https?:$/.test(location.protocol);
  if (!onServer) for (const a of $$('a[data-local]')) a.href = a.dataset.local;
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const num = (n) => n.toLocaleString('zh-TW');
  const nameOf = (a) => a.getAttribute('aria-label').split(/[，（]/)[0];
  const links = $$('a.tool'), kinds = $$('.kind'), trays = $('#trays');
  const tool = (id) => ZT.byId[id];
  const groupOf = (kind) => ZT.GROUPS.find((g) => g.kinds.includes(kind));

  // what a screen reader is told: one line that is always there (a line that appears together with its words is often missed)
  const tell = (text) => { $('#live').textContent = text; };
  const el = (tag, cls, ...kids) => { const n = document.createElement(tag); if (cls) n.className = cls; n.append(...kids); return n; };
  let toastTimer;
  function say(text, ms = 3800) {
    const t = $('#toast');
    t.textContent = text; t.hidden = false; tell(text);
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }

  // ---------- a phone: no desk tools (html[data-phone], set before the first paint; a turned or resized screen too) ----------
  const PHONE = matchMedia(ZT.PHONE);
  const phone = () => root.hasAttribute('data-phone');
  PHONE.addEventListener('change', () => { root.toggleAttribute('data-phone', PHONE.matches); });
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
  // the tools a file is for: they take it and stand under its own kind (a photo can go into a film in 影片剪輯 and a film's
  // name can be changed too: dropped there they're taken, but they aren't what anyone looks for)
  const suits = (t, kds) => (kds === 'any' ? t.takes.length > 0 : [...kds].some((kd) => t.takes.includes(kd) && groupOf(kd) && groupOf(kd).id === t.group));
  // fill: what the page says about it, written while nothing has moved yet
  const show = (state, kds, fill) => flow(() => {
    const ids = !kds ? [] : kds === 'any' ? ZT.GROUPS.map((g) => g.id) : [...new Set([...kds].map((kd) => (groupOf(kd) || {}).id).filter(Boolean))];
    if (state) root.dataset.state = state; else delete root.dataset.state;
    if (kds) root.dataset.hold = kds !== 'any' && ids.length === 1 ? ids[0] : 'any'; else delete root.dataset.hold;
    for (const a of links) {
      const no = !!kds && !suits(tool(a.dataset.tool), kds);
      a.classList.toggle('no', no); a.classList.remove('over', 'best');
      // (改檔名 is no film's usual tool, but it takes one)
      if (no && (kds === 'any' || ![...kds].some((kd) => tool(a.dataset.tool).takes.includes(kd)))) a.setAttribute('aria-description', '不收這個檔案'); else a.removeAttribute('aria-description');
    }
    says.textContent = sorry.textContent = ''; tell('');
    if (fill) fill();
    settle();
  });
  // what the page says about the files: a question or an order, below it which files, and a hint
  const speak = (words, which, why, k, any) => {   // any: a name with any characters in it, more than the page's own font has
    const box = el('div', 'words', el('strong', '', words));
    if (which) box.append(el('span', any ? 'what any' : 'what', which));
    if (why) box.append(el('span', 'why', why));
    says.replaceChildren(...(k ? [picture(k)] : []), box);
  };
  const picture = (k) => { const s = $(`.k-${k} .obj`).cloneNode(true); s.style.setProperty('--w', getComputedStyle($(`.k-${k}`)).getPropertyValue('--w')); return s; };

  // ---------- the duck's table: one of the three open, or none ----------
  let opened = (DUCK && history.state && history.state.open) || null;   // the one the visitor opened (Back brings it back)
  function settle() {
    if (!DUCK) return;
    const h = root.dataset.hold, k = h && h !== 'any' ? h : side === 'photo' ? 'photo' : root.dataset.state === 'hold' ? null : opened;
    if (k) root.dataset.open = k; else delete root.dataset.open;
    for (const s of kinds) { s.classList.toggle('open', s.dataset.kind === k); const f = $('.face', s); f.setAttribute('aria-expanded', s.dataset.kind === k); f.disabled = side === 'photo' || root.dataset.state === 'ask'; }   // (not seen then, and nothing to open)
  }
  // everything goes from where it was to where it belongs; a tool that wasn't there comes out of its thing
  let gliding = [];
  function flow(change) {
    if (!DUCK || moving || calm() || !root.animate) { change(); return; }
    const parts = () => $$('.label, .obj, .n, .pic', trays).filter((n) => n.getClientRects().length), was = new Map(parts().map((n) => [n, n.getBoundingClientRect()]));
    gliding.forEach((a) => a.cancel()); gliding = [];
    peek(); change();
    const how = { duration: 220, easing: 'cubic-bezier(.2, .85, .25, 1)' };
    for (const n of parts()) {
      const b = n.getBoundingClientRect(), a = was.get(n) || (n.matches('.pic') && was.get($('.obj', n.closest('.kind'))));
      if (!b.width) continue;
      const s = a ? a.height / b.height : .6, x = a ? a.left - b.left : 0, y = a ? a.top - b.top : b.height * .4;
      if (Math.abs(x) + Math.abs(y) > 1 || Math.abs(s - 1) > .01) gliding.push(n.animate([{ transform: `translate(${x}px, ${y}px) scale(${s})`, transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }], how));
    }
  }
  // what now lies under the finger or the pointer wasn't aimed at: it takes no click for a moment, or until the pointer moves
  let from = null, wait = 0;
  function guard(e) {
    clearTimeout(wait); from = null; trays.classList.remove('settling');
    if (!e.detail) return;
    from = [e.clientX, e.clientY]; trays.classList.add('settling'); wait = setTimeout(() => trays.classList.remove('settling'), 450);
  }
  // at rest, a tool's name shows on the big thing what the tool does
  let peeked = null;
  function peek(a) {
    if (peeked) { const u = $('use', peeked); u.setAttribute('href', `#o-${peeked.closest('.kind').dataset.kind}`); for (const n of ['x', 'y', 'width', 'height']) u.removeAttribute(n); peeked = null; }
    if (!a || root.dataset.open) return;
    peeked = $('.obj', a.closest('.kind'));
    const u = $('use', peeked), W = peeked.clientWidth, H = peeked.clientHeight, S = H * (W < H * .7 ? .82 : .96);   // (on the same ground line, as large as there is room)
    u.setAttribute('href', `#t-${a.dataset.pic}`); u.setAttribute('width', S); u.setAttribute('height', S); u.setAttribute('y', H - S);
    const over = peeked.getBoundingClientRect().left + S - (innerWidth - 40);
    if (over > 0) u.setAttribute('x', -over);
  }
  if (DUCK) {
    for (const s of kinds) {   // (a button only where it does something)
      const f = $('.face', s), b = el('button', 'face'); b.type = 'button'; b.setAttribute('aria-controls', `l-${s.dataset.kind}`); b.append(...f.childNodes); f.replaceWith(b);
    }
    trays.addEventListener('pointermove', (e) => { if (from && Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 8) { from = null; trays.classList.remove('settling'); } });
    trays.addEventListener('pointerover', (e) => { if (e.pointerType === 'mouse') peek(e.target.closest('a.tool')); });
    trays.addEventListener('pointerleave', () => peek());
    document.addEventListener('click', (e) => {
      const f = e.target.closest('.face'), k = f && f.closest('.kind').dataset.kind;
      if (root.dataset.state === 'ask' || side === 'photo' || moving || going || trays.classList.contains('settling')) return;
      if (f && k !== opened) {
        if (root.dataset.state === 'sorry') rest();   // (never while a dropped folder is read: its files would be gone)
        if (onServer) history[history.state && history.state.open ? 'replaceState' : 'pushState']({ side, open: k }, '');
        opened = k; flow(settle); guard(e);
        if (phone()) scrollTo({ top: 0, behavior: slide() });
        if (!e.detail) { const a = $$('a.tool', f.closest('.kind')).find((x) => x.offsetParent); if (a) a.focus(); }   // (Enter: on to its first tool)
      } else if (opened && (f || !e.target.closest('a, button, input'))) { shut(); guard(e); }   // (input: the file picker's own click)
    });
    // Enter held down opens a kind and goes on to its first tool: the same key must not open that too
    trays.addEventListener('keydown', (e) => { if (e.repeat && e.key === 'Enter' && e.target.closest('a.tool')) e.preventDefault(); });
  }
  function shut() {
    const at = document.activeElement, f = opened && $(`.k-${opened} .face`), inside = f && f.closest('.kind').contains(at);
    opened = null; flow(settle);
    if (inside && byKey) f.focus({ preventScroll: true });
    if (onServer && history.state && history.state.open) history.back();   // (its entry in the history goes too)
  }
  const toShell = () => $('#choose').focus({ focusVisible: byKey, preventScroll: true });
  function rest() {   // nothing in hand any more; who was on the question or on the marked tool goes on at the button
    const waited = !!asking, at = document.activeElement, there = at && at.closest && at.closest('.t-down, a.tool');
    asking = null; fresh(); show();
    if (!waited) return;
    tell('檔案放下了');
    if (there) toShell();
  }
  const back = () => { if (asking) ask(asking); else show(); };   // what was there before a file came over the page (a folder being read is read on)
  const slide = () => (calm() ? 'auto' : 'smooth');
  function refuse(what, then) {   // no tool for it: said by the button
    if (asking) { ask(asking); say(`${what}：${then}`); return; }   // (the files before it still wait)
    show('sorry', null, () => { sorry.append(el('strong', '', el('span', '', what)), el('span', '', then)); tell(`${what}。${then}`); });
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
    // 拍攝 has its own order, the one the work goes in: for the Tab key and a screen reader too
    const ul = $('.k-photo .tools'), li = new Map($$('li', ul).map((x) => [$('a', x).dataset.tool, x]));
    ul.append(...(to === 'photo' ? ['pick', 'rename', 'exif', 'image', 'format', 'crop', 'avatar'] : ZT.TOOLS.filter((t) => t.group === 'photo').map((t) => t.id)).map((id) => li.get(id)).filter(Boolean));
  }
  mark(side);

  // how: 'push' (a new address), 'pop' (Back/Forward already moved it). During a sweep the last view asked for is remembered.
  let moving = null, next = null;
  function turn(to, how = 'push') {
    if (moving) { next = { to, how }; return moving; }
    if (to === side) {
      if (onServer && how === 'push' && here() !== to) history.pushState({ side: to }, '', SIDES[to].path);   // (Back came in between)
      const k = (DUCK && history.state && history.state.open) || null;
      if (how === 'pop' && k !== opened) { opened = k; flow(settle); }
      return Promise.resolve();
    }
    moving = go(to, how).then(() => { moving = null; const n = next; next = null; if (n) return turn(n.how === 'pop' ? here() : n.to, n.how); });
    return moving;
  }
  async function go(to, how) {
    if (onServer && how === 'push') history.pushState({ side: to }, '', SIDES[to].path);
    const swap = () => {
      side = to; held = null;
      root.dataset.view = to; mark(to); opened = (DUCK && history.state && history.state.open) || null;
      if (scrollY) scrollTo(0, 0);   // the other view opens at its top (hidden under the band)
      const set = asking || aside;   // files that wait go along; a film waits until 全部 is back
      aside = null;
      if (set && !(to === 'photo' && !set.count('image', 'raw', 'zip'))) { ask(set); return; }
      asking = null; aside = set; show();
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
  const SWEEP = DUCK ? { photo: ['#58b4ea', '#ffffff', '#ffd84a'], all: ['#e33d28', '#ffffff', '#ffd84a'] } : { photo: ['#6cc3f2', '#ffc928', '#ffffff'], all: ['#dd3826', '#ffc928', '#ffffff'] };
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
    went(true);
    location.href = link ? link.href : onServer ? t.path : t.local;
  }

  // where a set of files goes: on the tool it was dropped on, else the page asks
  async function route(set, link) {
    if (!set.files.length) { refuse('沒有找到檔案', '換一個試試看'); return; }
    if (link && takes(link.dataset.tool, set)) { hand(link.dataset.tool, set, link); return; }
    const groups = new Set([...set.kinds].map((kd) => (groupOf(kd) || {}).id).filter(Boolean)), photos = set.count('image', 'raw');
    if (!groups.size) { refuse('這種檔案打不開', '影片、照片、PDF 都可以'); return; }
    // a camera's card has films between its photos: the photos are asked about
    if (groups.size > 1 && !(photos && (set.folders || !groups.has('pdf')))) { refuse('一次放一種就好', '影片、照片、PDF 分開放'); return; }
    // a ZIP (a Drive download): only 照片挑選 reads it as it is
    if (set.count('zip') && !photos) { if (phone()) refuse('ZIP 要用電腦開', '手機請直接選照片'); else hand('pick', set, links.find((a) => a.dataset.tool === 'pick')); return; }
    asking = set;
    if (side === 'photo' && !groups.has('photo')) turn('all');   // (拍攝 has only the photo tools; the question comes with 全部)
    else ask(set);
  }

  // ---------- the files are here: what to do with them? ----------
  // Asked in the title's place (box) or beside the tools (duck), with what is usually done with such files; that tool gets
  // the focus, so Enter takes it.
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
  // the file's name, or how many of what
  function what(set) {
    if (set.files.length === 1) return set.files[0].file.name;
    const [n, many] = set.count('image', 'raw') ? [set.count('image', 'raw'), '張照片'] : set.count('pdf') ? [set.count('pdf'), '份 PDF'] : set.count('video') ? [set.count('video'), '支影片'] : [set.count('audio'), '個聲音檔'];
    return `${num(n)} ${many}`;
  }
  function ask(set) {
    const mixed = set.count('image', 'raw') && set.count('video', 'audio', 'pdf');
    const kds = new Set([...set.kinds].filter((kd) => kd !== 'other' && (!mixed || groupOf(kd).id === 'photo'))), [best, why, sure] = advice(set), n = what(set);
    asking = set;
    show('ask', kds, () => { speak('要做什麼？', n, why, groupOf([...kds][0]).id, set.files.length === 1 && /[^ -~]/.test(n)); tell(`${n}，要做什麼？${why || ''}`); });
    const fit = links.filter((a) => !a.classList.contains('no') && a.offsetParent), first = fit.find((a) => a.dataset.tool === best) || fit[0];
    if (first && sure) first.classList.add('best');
    if (first) first.focus({ focusVisible: byKey, preventScroll: true });
    if (scrollY) scrollTo({ top: 0, behavior: moving ? 'auto' : slide() });   // (the question is at the top)
  }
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
    const any = links.some((a) => (a.offsetParent || DUCK) && suits(tool(a.dataset.tool), held) && !(side === 'photo' && !tool(a.dataset.tool).photo));
    const one = held !== 'any' && [...new Set([...held].map((kd) => (groupOf(kd) || {}).id))];
    show('hold', held, () => speak('放開就好', any ? '放到工具上，直接就去' : '到「全部」選', '', one && one.length === 1 ? one[0] : ''));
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
    const slow = setTimeout(() => { if (my !== reading || job.link !== link) return; back(); say('讀取檔案中…', 120000); }, 300);
    try { set = await open(grabbed); } finally { clearTimeout(slow); if (my === reading) { $('#toast').hidden = true; busy = null; } }
    await moving;
    if (my === reading) route(set, job.link);
  });
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (root.dataset.state || busy || going) { letGo(); rest(); } else if (opened && side === 'all') shut();
  });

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

  settle();
  if (root.dataset.extra) history.back();   // (F5 while one was open: its entry in the history goes, see the page's first script)
  // F5 changes the look this page shows, whatever another tab has made of it meanwhile
  addEventListener('pagehide', () => { try { localStorage.setItem('zt-look', root.dataset.look); } catch {} });
  if (DUCK && history.state && history.state.open && phone()) scrollTo(0, 0);

  // ---------- which look gets people further ----------
  // Counted on this site's own server, as numbers only (server/server.js: /api/look): how often each look was opened and how
  // often a tool was opened from it, soon (10 s) or later, with a file or without. how: a first visit (the look came by
  // chance), F5 (the visitor changed it), or a later one. Told when somebody moves: a program that only loads the page doesn't.
  const how = root.dataset.how, told = {};
  function count(which, more) {
    if (told[which] || !onServer || !['first', 'flip', 'back'].includes(how)) return;
    told[which] = true;
    try { navigator.sendBeacon('/api/look', JSON.stringify({ look: root.dataset.look, how, what: which, ...more })); } catch {}
  }
  // (a browser sends a pointermove of its own when a page appears under the pointer: it takes two, at two places)
  let was = '';
  for (const type of ['pointermove', 'pointerdown', 'keydown', 'touchstart', 'dragenter']) addEventListener(type, (e) => {
    const at = `${e.clientX},${e.clientY}`, first = !was; was = was || at;
    if (type !== 'pointermove' || (!first && at !== was)) count('open');
  }, { passive: true, capture: true });
  function went(file) { count('open'); count('go', { quick: performance.now() < 10000, file }); }
  document.addEventListener('click', (e) => { if (e.isTrusted && e.target.closest('a.tool') && !e.defaultPrevented) went(false); });

  // Back brings this page back with nothing in hand
  addEventListener('pageshow', (e) => {
    $('#toast').hidden = true;
    if (e.persisted) { letGo(); asking = null; fresh(); show(); }
  });
})();
