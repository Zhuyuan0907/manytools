/* "其他工具" under each tool's headline (step 1, screens wider than a phone): the other tools one click away, the
   ones in the same group on the home page (影片, PDF, 頭貼, 圖片, 攝影) first and outlined, so nobody goes back to the
   home page to find them. The tools come from tools.js (window.ZT). Its lines are balanced (no tool left alone on the
   last one). Works off the markup alone — .hero-text — and the page's own palette variables; data-tool names the page
   itself.
   <script src="/shared/tools.js"></script><script src="/shared/tools-nav.js" data-tool="image"></script> (phones have
   the home page's list instead). */
(() => {
  'use strict';
  const me = document.currentScript, here = me && me.dataset.tool;
  const host = document.querySelector('.hero-text');
  if (!host || !here) return;
  const onServer = /^https?:$/.test(location.protocol);
  // the tools, from tools.js (the page loads it first, versioned; if it didn't, it's loaded here from next to this
  // file), in the home page's order; the ones in this tool's group there first
  const run = () => {
    const ZT = window.ZT, mine = ZT && ZT.byId[here];
    if (!mine) return;
    const kin = (t) => t.group === mine.group, phone = matchMedia(ZT.PHONE).matches;   // (a phone: no desk tools)
    const others = ZT.TOOLS.filter((t) => t !== mine && !(phone && t.desk)).sort((a, b) => kin(b) - kin(a));
    draw(others, kin);
  };
  if (window.ZT) run();
  else {
    const s = document.createElement('script');
    s.src = new URL('tools.js', me.src).href;
    s.onload = run;
    document.head.append(s);
  }

  function draw(others, kin) {
    const css = document.createElement('style');
    css.textContent = `
      .also { margin-top: -2px; color: var(--muted, #778193); font-size: .82rem; line-height: 1.5; text-wrap: balance; }
      .also > span { display: inline-block; margin-right: 6px; }
      .also a { display: inline-block; margin: 1px 2px 1px 0; color: var(--accent-strong, inherit); text-decoration: none; font-weight: 600; padding: 1px 7px; border-radius: 6px; white-space: nowrap; }
      .also a:hover { background: var(--accent-soft, rgba(0, 0, 0, .05)); }
      .also a.kin { box-shadow: inset 0 0 0 1px var(--line-strong, #ddd); }
      .has-files .also { display: none; }
      @media (max-width: 640px) { .also { display: none; } }`;
    document.head.append(css);

    const p = document.createElement('p');
    p.className = 'also';
    const label = document.createElement('span');
    label.textContent = '其他工具';
    p.append(label);
    for (const t of others) {
      const a = document.createElement('a');
      a.href = onServer ? t.path : t.local;
      a.textContent = t.name;
      if (kin(t)) a.className = 'kin';
      p.append(a);
    }
    host.append(p);
  }
})();
