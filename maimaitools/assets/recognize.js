/* maimai 剪輯's song reader, a dedicated Worker: for each song detect.js found, a few of the recording's own key
   frames around it, read by MaiScreen (screen.js) — which song (its jacket, against every jacket the server knows),
   which difficulty and chart type, and the achievement on the result screen. Nothing leaves the browser: the jackets
   are matched here, against 16×16 descriptors the page fetched once.
   page → { file, songs: [{ id, cut, T0, end, R0, R1 }], db: { n, data (ArrayBuffer, Int8 16×16×3 each) }, screen (its
          URL) } · { cancel }
   → page { type: 'song', id, info } · { type: 'progress', p } · { type: 'done' } · { type: 'error', message }
   info: { jk: [{ k, r, track, result }] (best first; k = the jacket's index), diff, type ('dx' | 'std' | null),
           ach: { value, text, conf, votes } | null, crop: ImageBitmap (the number as the screen showed it) | null,
           screen: whether the screen was found at all }
   Which frames: the screen's ring is read from the quiet moments at the start of the play (no notes yet) and at its
   end (after the last note); the track start screen just before the first, the result screen just after the second.
   The frames at those times, decoded from the key frame before each. */
importScripts('/video/lib/mediabunny.min.js');
(() => {
  'use strict';
  const MB = self.Mediabunny;
  let S = null, stop = false;
  self.onmessage = (e) => {
    const d = e.data || {};
    if (d.cancel) { stop = true; return; }
    // (screen.js at the version the page was given)
    if (!S) { importScripts(d.screen || 'screen.js'); S = self.MaiScreen; }
    if (d.file) run(d).catch((err) => self.postMessage({ type: 'error', message: String((err && err.message) || err) }));
  };

  // the frames at the asked times as pictures (RGBA at full size, upright): each decoded from the key frame before it
  // (a phone writes one about every second; a stream, every few seconds — the frames between are decoded too)
  async function frames(track, times, W, H) {
    const cv = new OffscreenCanvas(W, H), cx = cv.getContext('2d', { willReadFrequently: true });
    const want = times.map((t, i) => [Math.max(0, t), i]).sort((x, y) => x[0] - y[0]), out = new Array(times.length).fill(null);
    if (!want.length) return out;
    let k = 0;
    try {
      for await (const smp of new MB.VideoSampleSink(track).samplesAtTimestamps(want.map((x) => x[0]))) {
        const i = want[k++][1];
        if (stop) { if (smp) smp.close(); break; }
        if (!smp) continue;
        try {
          cx.clearRect(0, 0, W, H);
          smp.draw(cx, 0, 0, W, H);
          out[i] = { data: cx.getImageData(0, 0, W, H).data, width: W, height: H, t: smp.timestamp };
        } catch {} finally { smp.close(); }
      }
    } catch {}
    return out;
  }
  // the best screen among some play frames (the most of the ring seen, its dots found)
  function screenOf(imgs) {
    let best = null;
    for (const img of imgs) {
      if (!img) continue;
      const g = S.ring(img);
      if (g && g.dots.length >= 5 && (!best || g.dots.length * 1000 + g.inliers > best.dots.length * 1000 + best.inliers)) best = g;
    }
    return best;
  }
  const vote = (xs) => { const m = new Map(); for (const x of xs) if (x != null) m.set(x, (m.get(x) || 0) + 1); let b = null; for (const [k, n] of m) if (!b || n > b[1]) b = [k, n]; return b ? b[0] : null; };

  async function run({ file, songs, db }) {
    const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track || !(await track.canDecode().catch(() => false))) throw new Error('這個瀏覽器解不開這支影片的畫面');
      const W = await track.getDisplayWidth(), H = await track.getDisplayHeight();
      const jdb = db && db.n ? { n: db.n, D: 16, data: new Int8Array(db.data) } : null;
      let k = 0;
      for (const s of songs) {
        if (stop) break;
        const info = { jk: [], diff: null, type: null, ach: null, crop: null, screen: false };
        const has = (x) => x != null && isFinite(x);
        // the play's start and end (the screen's cut into play, its end), the track start screen, the result
        const cut = has(s.cut) ? s.cut : null, end = has(s.end) ? s.end : null;
        const startTs = cut != null ? [cut + 0.5, cut + 1.4, cut + 2.3] : [];
        const endTs = end != null ? [end - 0.4, end - 1.3, end - 2.2, end - 3.1] : [];
        // (the track start screen shows for ~3 s, ending ~2.5 s before the play — a wipe between — so it's looked at
        // from the play's start back; T0 too, when the screen's change was found)
        const trackTs = cut != null ? [cut - 4.9, cut - 4.1, cut - 3.3] : has(s.T0) ? [s.T0 + 0.9, s.T0 + 1.8] : [];
        if (cut != null && has(s.T0) && Math.abs(s.T0 + 1.3 - (cut - 4.1)) > 1.2) trackTs.push(s.T0 + 1.3);
        const R0 = has(s.R0) ? s.R0 : end != null ? end + 2.5 : null, R1 = has(s.R1) ? s.R1 : R0 != null ? R0 + 12 : null;
        const resTs = [];
        if (R0 != null) for (let t = R0 + 1.6; t <= Math.min(R1 - 0.3, R0 + 7.5) && resTs.length < 6; t += 0.8) resTs.push(t);
        const gStart = screenOf(await frames(track, startTs, W, H));
        const gEnd = screenOf(await frames(track, endTs, W, H));
        const gT = gStart || gEnd, gR = gEnd || gStart;
        info.screen = !!(gT || gR);
        const scores = new Map(), diffs = [], types = [], reads = [];
        const addScores = (list, where) => { for (const x of list) { const c = scores.get(x.k) || { k: x.k, track: 0, result: 0 }; c[where] = Math.max(c[where], x.r); scores.set(x.k, c); } };
        // (each screen found again by its round edge first: a phone in the hand moves between the play and these)
        if (gT && trackTs.length) {
          for (const img of await frames(track, trackTs, W, H)) {
            if (!img) continue;
            const Ht = S.follow(img, gT.H);
            if (jdb) addScores(S.matchJacket(img, Ht, 'track', jdb, 12), 'track');
            const df = S.difficulty(img, Ht, 'track'); if (df && df.conf > 0.3) diffs.push(df.diff);
            types.push(S.chartType(img, Ht, 'track'));
          }
        }
        if (gR && resTs.length) {
          let cropImg = null, cropH = null, Hr = gR.H;
          for (const img of await frames(track, resTs, W, H)) {
            if (!img) continue;
            Hr = S.follow(img, Hr);   // (from the frame before: a camera moving on is followed step by step)
            const d = S.digits(img, Hr);
            if (d) { reads.push(d); cropImg = img; cropH = Hr; }
            if (jdb) addScores(S.matchJacket(img, Hr, 'result', jdb, 12), 'result');
            const df = S.difficulty(img, Hr, 'result'); if (df && df.conf > 0.3) diffs.push(df.diff);
            types.push(S.chartType(img, Hr, 'result'));
          }
          // the achievement: the reading most frames agree on, from the later ones (the number counts up first)
          if (reads.length) {
            const late = reads.slice(Math.floor(reads.length / 3));
            const text = vote(late.map((r) => r.text)), same = late.filter((r) => r.text === text);
            info.ach = { value: +text, text, conf: Math.max(...same.map((r) => r.conf)), votes: same.length, of: late.length };
            if (cropImg) {
              const pic = S.warp(cropImg, cropH, [-1.06, -0.48, 0.24, -0.19], 300);
              try { info.crop = await createImageBitmap(new ImageData(pic.data, pic.width, pic.height)); } catch {}
            }
          }
        }
        // a jacket seen on both screens counts both; one seen once, its one score
        info.jk = [...scores.values()].map((c) => ({ ...c, r: c.track && c.result ? (c.track + c.result) / 2 + 0.05 : Math.max(c.track, c.result) }))
          .sort((a, b) => b.r - a.r).slice(0, 8);
        info.diff = vote(diffs);
        info.type = vote(types);
        self.postMessage({ type: 'song', id: s.id, info }, info.crop ? [info.crop] : []);
        self.postMessage({ type: 'progress', p: ++k / songs.length });
      }
      self.postMessage({ type: 'done' });
    } finally {
      try { input.dispose(); } catch {}
    }
  }
})();
