/* maimai 剪輯's song reader, a dedicated Worker: for each song detect.js found, a few of the recording's own key
   frames around it, read by MaiScreen (screen.js) — which song (its jacket, against every jacket the server knows),
   which difficulty and chart type, and the achievement on the result screen. Nothing leaves the browser: the jackets
   are matched here, against 16×16 descriptors the page fetched once.
   page → { file, songs: [{ id, cut, T0, end, R0, R1 }], db: { n, data (ArrayBuffer, Int8 16×16×3 each) }, screen (its
          URL), refs: [{ t }] (analyze.js's ringRefs: where a clear ring was seen), duo (two players' screens side by
          side), me (0 | 1: which of them is the user's, left or right), light (fewer result frames: a phone short of
          memory) } · { cancel }
   → page { type: 'song', id, info } · { type: 'progress', p } · { type: 'done' } · { type: 'error', message }
   info: { jk: [{ k, r, track, result }] (best first; k = the jacket's index), diff, type ('dx' | 'std' | null),
           ach: { value, text, conf, votes, of, rival (the next reading's weight over this one's, every screen tried) } | null,
           crop: ImageBitmap (the number as the screen showed it) | null,
           res: { counts: { cp, p, great, good, miss } | null, total (the chart's notes), combo (the MAX COMBO), dx,
                  dxMax (the でらっくスコア and its maximum), best (MY BEST), delta (null: not read yet), newRecord,
                  track (1…), clear (true | null: never false), checks: { sum, dx, best, record }, sure } | null
                  (the result screen's other numbers, several frames' put together — MaiScreen.resultOf; each null
                  where unread. checks: the screen's own sums — the counts add up to the notes, they make the
                  でらっくスコア, NEW RECORD goes with a MY BEST below the achievement — true, false, or null when a
                  part wasn't read; sure: the counts are checked, sum and dx. The combo and MY BEST aren't part of it),
           screen: whether the screen was found at all, bright: found only by a bright screen's edge (no ring: a guess),
           sides: [left, right] (two players: each one's { diff, type, ach, res, crop, screen }; the fields above are
                  `me`'s) }
   Which frames: the screen's ring is read from the quiet moments at the start of the play (no notes yet) and at its
   end (after the last note); the track start screen just before the first, the result screen just after the second.
   The frames at those times, decoded from the key frame before each. Every screen found is tried — the play's start,
   middle and end, and the three nearest clear rings the recording showed anywhere (refs: its attract demo, a moment
   a ring that isn't white passed for one) — the track start and result screens are bright, their round edge finds
   the screen again from each; the one they agree with best is kept. */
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
  // two players' screens among some play frames: each frame's clearest ring and the next beside it, by side (left,
  // right of the picture's middle), the best of each side kept → [left | null, right | null]
  function screensOf(imgs, W) {
    const best = [null, null], better = (g, b) => !b || g.dots.length * 1000 + g.inliers > b.dots.length * 1000 + b.inliers;
    for (const img of imgs) {
      if (!img) continue;
      const g1 = S.ring(img), g2 = g1 ? S.ring(img, { not: g1.e }) : null;
      for (const g of [g1, g2]) {
        if (!g || g.dots.length < 5) continue;
        const i = g.e.cx < W / 2 ? 0 : 1;
        if (better(g, best[i])) best[i] = g;
      }
    }
    return best;
  }
  const vote = (xs) => { const m = new Map(); for (const x of xs) if (x != null) m.set(x, (m.get(x) || 0) + 1); let b = null; for (const [k, n] of m) if (!b || n > b[1]) b = [k, n]; return b ? b[0] : null; };

  async function run({ file, songs, db, refs, duo, me, light }) {
    const duoMe = me === 1 ? 1 : 0;
    const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track || !(await track.canDecode().catch(() => false))) throw new Error('這個瀏覽器解不開這支影片的畫面');
      const W = await track.getDisplayWidth(), H = await track.getDisplayHeight();
      const jdb = db && db.n ? { n: db.n, D: 16, data: new Int8Array(db.data) } : null;
      // the recording's clear rings, read once each when a play needs them: the three nearest in time
      const refAt = new Map(), refList = (refs || []).filter((r) => r && isFinite(r.t)).map((r) => r.t);
      const nearRefs = async (t) => {
        const out = [];
        for (const rt of refList.slice().sort((a, b) => Math.abs(a - t) - Math.abs(b - t)).slice(0, 3)) {
          if (!refAt.has(rt)) { const [img] = await frames(track, [rt], W, H); refAt.set(rt, img ? screenOf([img]) : null); }
          if (refAt.get(rt)) out.push(refAt.get(rt));
        }
        return out;
      };
      // one player's screens (the candidates found) read: the track start screen by the one whose best jacket matches
      // best, the result by the one whose reading the most later frames agree on
      const readWith = async (cands, trackImgs, resImgs, refsUsed) => {
        const scores = new Map(), diffs = [], types = [], out = { scores, diff: null, type: null, ach: null, res: null, crop: null, byRef: false, screen: cands.length > 0 };
        const addScores = (list, where) => { for (const x of list) { const c = scores.get(x.k) || { k: x.k, track: 0, result: 0 }; c[where] = Math.max(c[where], x.r); scores.set(x.k, c); } };
        // (each screen found again by its round edge first: a phone in the hand moves between the play and these)
        let bestT = null;
        for (const g of cands) {
          const got = [], hs = [];
          let top = 0;
          for (const img of trackImgs) {
            const Ht = S.follow(img, g.H);
            hs.push([img, Ht]);
            if (jdb) for (const x of S.matchJacket(img, Ht, 'track', jdb, 12)) { got.push(x); top = Math.max(top, x.r); }
          }
          if (!bestT || top > bestT.top) bestT = { g, top, got, hs };
        }
        if (bestT) {
          addScores(bestT.got, 'track');
          for (const [img, Ht] of bestT.hs) { const df = S.difficulty(img, Ht, 'track'); if (df && df.conf > 0.3) diffs.push(df.diff); types.push(S.chartType(img, Ht, 'track')); }
        }
        const rs = [];
        for (const g of cands) {
          let Hr = g.H;
          const reads = [], hs = [];
          for (const img of resImgs) {
            Hr = S.follow(img, Hr);   // (from the frame before: a camera moving on is followed step by step)
            hs.push([img, Hr]);
            const d = S.digits(img, Hr, !!g.mirrored);
            if (d) reads.push({ ...d, img, H: Hr });
          }
          // (the later frames: the number counts up first)
          rs.push({ g, hs, late: reads.slice(Math.floor(reads.length / 3)) });
        }
        // the achievement: what the screens tried read most in those frames, each reading counted by how well its row
        // fits — a screen placed a little wrong misreads a digit as surely as it reads the others (IMG_3963's 97.0247
        // read 37.0247 by one of five in a browser's HLG frames, ahead on each screen's own count): the right place
        // is found from several starts, the wrong ones scatter (36.0247, 37.0247, 97.0297; 33.0281). Then, of the
        // screens that read it, the one with most frames of it, its row fitting best; rival: the next number's share
        const by = new Map();
        for (const c of rs) for (const r of c.late) by.set(r.text, (by.get(r.text) || 0) + r.fit);
        const ranked = [...by].sort((a, b) => b[1] - a[1]), won = ranked.length ? ranked[0][0] : null, rival = ranked.length > 1 ? ranked[1][1] / ranked[0][1] : 0;
        let bestR = null;
        for (const c of rs) {
          const same = c.late.filter((r) => r.text === won), score = same.length ? same.length + same.reduce((a, r) => a + r.fit, 0) / same.length : 0;
          if (!bestR || score > bestR.score) bestR = { ...c, score, text: won, same };
        }
        if (bestR) {
          for (const [img, Hr] of bestR.hs) {
            if (jdb) addScores(S.matchJacket(img, Hr, 'result', jdb, 12), 'result');
            const df = S.difficulty(img, Hr, 'result'); if (df && df.conf > 0.3) diffs.push(df.diff);
            types.push(S.chartType(img, Hr, 'result'));
          }
          if (bestR.same.length) {
            const { text, same, late } = bestR, last = same[same.length - 1];
            out.ach = { value: +text, text, conf: Math.max(...same.map((r) => r.conf)), votes: same.length, of: late.length, rival: +rival.toFixed(3) };
            const pic = S.warp(last.img, last.H, [-1.06, -0.48, 0.24, -0.19], 300);
            try { out.crop = await createImageBitmap(new ImageData(pic.data, pic.width, pic.height)); } catch {}
            // the screen's other numbers — the judgment counts, the combo, the でらっくスコア, MY BEST: each frame's
            // read (the table comes in a moment after the achievement, its score still counting up), then put
            // together and checked by the screen's own sums
            try { out.res = S.resultOf(bestR.hs.map(([img, Hr]) => S.resultStats(img, Hr, !!bestR.g.mirrored)), text); } catch {}
          }
        }
        out.byRef = (bestT && refsUsed.includes(bestT.g)) || (bestR && bestR.score > 0 && refsUsed.includes(bestR.g)) || false;
        out.diff = vote(diffs);
        out.type = vote(types);
        return out;
      };
      // a jacket seen on both screens counts both; one seen once, its one score
      const jacketsOf = (scores) => [...scores.values()].map((c) => ({ ...c, r: c.track && c.result ? (c.track + c.result) / 2 + 0.05 : Math.max(c.track, c.result) }))
        .sort((a, b) => b.r - a.r).slice(0, 8);
      let k = 0;
      for (const s of songs) {
        if (stop) break;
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
        // (up to 12 s in: some streams hold the play's own end — the live number, the title written large — a while
        // before the result itself comes)
        // (light: a phone whose tab was closed for memory the last time — six frames of the result, not nine)
        if (R0 != null) for (let t = R0 + 1.6; t <= Math.min(R1 - 0.3, R0 + 12) && resTs.length < (light ? 6 : 9); t += 1.2) resTs.push(t);
        const midTs = cut != null && end != null && end - cut > 20 ? [(cut + end) / 2, (cut + end) / 2 + 0.9] : [];
        const trackImgs = trackTs.length ? (await frames(track, trackTs, W, H)).filter(Boolean) : [];
        const resImgs = resTs.length ? (await frames(track, resTs, W, H)).filter(Boolean) : [];
        let info;
        if (duo) {
          // two players: each screen found on its own side (the play's start, middle and end), each read by itself;
          // the song is the same on both, so their jackets count together
          const sides = [[], []];
          for (const ts of [startTs, midTs, endTs]) { const g = screensOf(await frames(track, ts, W, H), W); for (const i of [0, 1]) if (g[i]) sides[i].push(g[i]); }
          // (a side none of the play's frames showed: the recording's nearest clear rings on that side)
          if (!sides[0].length || !sides[1].length) {
            for (const g of refList.length ? await nearRefs(cut != null ? cut : has(s.T0) ? s.T0 : 0) : []) { const i = g.e && g.e.cx < W / 2 ? 0 : 1; if (!sides[i].length) sides[i].push(g); }
          }
          // (a side whose ring isn't seen — a coloured ring over the movie — found as the other's mirror image on the
          // bright screens, the track start and the result; read less exactly)
          for (const i of [0, 1]) {
            if (sides[i].length || !sides[1 - i].length) continue;
            const src = sides[1 - i][0];
            for (const img of [trackImgs[0], resImgs[Math.min(2, resImgs.length - 1)]]) {
              if (!img) continue;
              const Hm = S.mirrorScreen(img, S.follow(img, src.H));
              if (Hm) sides[i].push({ H: Hm, mirrored: true });
            }
          }
          const read = [await readWith(sides[0], trackImgs, resImgs, []), await readWith(sides[1], trackImgs, resImgs, [])];
          const all = new Map();
          for (const r of read) for (const c of r.scores.values()) { const x = all.get(c.k) || { k: c.k, track: 0, result: 0 }; x.track = Math.max(x.track, c.track); x.result = Math.max(x.result, c.result); all.set(c.k, x); }
          const me = read[duoMe] || read[0];
          info = { jk: jacketsOf(all), diff: me.diff, type: me.type, ach: me.ach, res: me.res, crop: me.crop, screen: read.some((r) => r.screen), byRef: false,
            sides: read.map((r) => ({ diff: r.diff, type: r.type, ach: r.ach, res: r.res, crop: r.crop, screen: r.screen })) };
        } else {
          const gStart = screenOf(await frames(track, startTs, W, H));
          const gEnd = screenOf(await frames(track, endTs, W, H));
          // (the middle of the play too: the end's clear animation can bend the ring; and the recording's nearest clear
          // ring — a ring that isn't white passes now and then for one, with the wrong shape)
          const gMid = midTs.length ? screenOf(await frames(track, midTs, W, H)) : null;
          const gRefs = refList.length ? await nearRefs(cut != null ? cut : has(s.T0) ? s.T0 : 0) : [];
          // every screen found is tried, and the one the screens agree with best is kept
          let cands = [gStart, gMid, gEnd, ...gRefs].filter(Boolean), bright = false;
          // (no ring anywhere — a player who keeps the movie on: the bright screens' own round edge, a guess)
          if (!cands.length) { cands = [...trackImgs, ...resImgs.slice(0, 2)].map((img) => S.brightScreen(img)).filter(Boolean); bright = cands.length > 0; }
          const r = await readWith(cands, trackImgs, resImgs, gRefs);
          info = { jk: jacketsOf(r.scores), diff: r.diff, type: r.type, ach: r.ach, res: r.res, crop: r.crop, screen: r.screen, byRef: r.byRef, bright };
        }
        const crops = [info.crop, ...(info.sides || []).map((x) => x.crop)].filter((c, i, l) => c && l.indexOf(c) === i);
        self.postMessage({ type: 'song', id: s.id, info }, crops);
        self.postMessage({ type: 'progress', p: ++k / songs.length });
      }
      self.postMessage({ type: 'done' });
    } finally {
      try { input.dispose(); } catch {}
    }
  }
})();
