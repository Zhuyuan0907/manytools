/* maimai 剪輯: a YouTube link's video, fetched by this site's server and passed straight through, written into the
   browser's private files (OPFS, folder 'maimai-in') as it arrives — a stream an hour long is over a gigabyte, more
   than a tab should hold in memory. A Worker for the synchronous file handle (Safari has no other way to write there).
   page → { url, name } · { cancel: true }
   → page { type: 'progress', bytes, total } · { type: 'done', name, size } · { type: 'error', message } */
(() => {
  'use strict';
  const DIR = 'maimai-in';
  let ctl = null;
  self.onmessage = async (e) => {
    const d = e.data || {};
    if (d.cancel) { if (ctl) ctl.abort(); return; }
    if (!d.url || !d.name) return;
    let dir = null, h = null;
    try {
      dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(DIR, { create: true });
      const fh = await dir.getFileHandle(d.name, { create: true });
      h = await fh.createSyncAccessHandle();
      await h.truncate(0);
      ctl = new AbortController();
      const r = await fetch(d.url, { signal: ctl.signal });
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || `下載失敗（${r.status}）`); }
      const total = +r.headers.get('content-length') || +r.headers.get('x-size') || 0;
      const reader = r.body.getReader();
      let at = 0, shown = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const n = await h.write(value, { at });
        if (n !== undefined && n !== value.byteLength) throw new Error('瀏覽器的空間不夠了');
        at += value.byteLength;
        const now = Date.now();
        if (now - shown > 200) { shown = now; self.postMessage({ type: 'progress', bytes: at, total }); }
      }
      await h.flush(); await h.close(); h = null;
      self.postMessage({ type: 'done', name: d.name, size: at });
    } catch (err) {
      try { if (h) await h.close(); } catch {}
      try { if (dir) await dir.removeEntry(d.name); } catch {}
      self.postMessage({ type: 'error', message: err && err.name === 'AbortError' ? '已取消' : String((err && err.message) || err) });
    }
  };
})();
