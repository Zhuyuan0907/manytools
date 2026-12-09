/* maimai 剪輯's analyser, a dedicated Worker: one recording read once, and what detect.js needs to find its songs —
   the picture measured about once a second (how much it changed, how bright, colourful and white it is, a coarse
   colour layout) and the sound 25 times a second (loudness, onsets, a 24-band log-mel spectrum) — plus the
   filmstrip's thumbnails. With Mediabunny (reading the file) and WebCodecs (decoding); nothing leaves the browser.
   page → { file } · { cancel: true }
   → page { type: 'info', duration, video, audio } · { type: 'progress', p } (0..1, ≤ 10 a second)
          · { type: 'thumbs', from, n, w, h, data } (RGBA, ~30 a batch, transferred) · { type: 'done', f }
          · { type: 'error', message, canceled? }
   The picture. Phones put a key frame about every second, and a key frame decodes on its own: when the key frames are
   that close (median gap ≤ 2.5 s) the samples ARE key frames (thinned to ≥ 0.9 s apart), fed back to back to our own
   VideoDecoder. Measured on 1080p H.264 here: 15 ms a sample in Chromium, 17 in Firefox, 12 in WebKit, against 63–72 ms
   through Mediabunny's canvasesAtTimestamps (it flushes the decoder after every key frame) and 40–50 ms a frame for
   decoding every frame. Files with sparse key frames (re-encoded by LINE, Google Photos…), or whose container calls
   frames key frames that aren't, are sampled every 1.0 s through a CanvasSink instead, which decodes EVERY frame: many
   times slower. Each sample is drawn 160 px on its long side (display shape, rotation applied), its pixels measured,
   shrunk to a thumbnail (96 px on the long side) and let go.
     chg: a 64×36 (36×64) block-mean luma grid over its own mean; for shifts of ±3 cells the mean of the smallest 70 %
     of |grid − previous grid| over the overlap; the smallest of those. desc: 16×9 (9×16) cells' mean Y, Cb, Cr (4×4
     blocks of that grid), each channel z-scored across the cells (sd floored at 0.01), ×32, clamped to ±127.
   The sound, in a worker of its own when workers can start workers (so it runs beside the picture), decoded in up to 4
   parts side by side: the decodable audio track mixed to mono, resampled to 16 kHz (windowed sinc), a 512-point Hann
   FFT of the middle 32 ms of every 40 ms (frame m covers [m/25, (m+1)/25) s), 24 triangular mel bands 80–7600 Hz.
   And on each sample drawn about 640 px across, whether the play screen's ring is in it (MaiScreen.ringScore, screen.js:
     ring 0…1; NaN when not looked at) — the plain sign of play whatever the camera does.
   ringIn: how bright the screen is inside that ring (screen.js's innerLuma; NaN without one), ringRefs: the clearest
   ring of every 5 minutes { t, score, dots, e (its ellipse in a w × h picture), w, h } — where the screen is.
   ring2: a second ring beside a clear first one that leaves room for it (two players' cabinets side by side; 0…1,
   NaN when not looked for).
   Features f (see the spec): { duration, times, video: { chg, luma, sat, white, dw, dh, desc, ring, ringIn, ring2, ringRefs } | null,
   audio: { hz, n, rms, flux, hf, mel } | null, keyTimes, bytes }. mel is quantised as q = 2·(dB + 100) (0.5 dB steps,
   −100..+27.5 dB; a full-scale sine peaks near +19 dB), rms in dB (−100 = silence), flux and hf in dB summed over bands.
   20 minutes of 1080p30 take ~25 s in Chromium here (picture and sound side by side), 50 s in Firefox, 22 s in WebKit. */
importScripts('/video/lib/mediabunny.min.js');
(() => {
  'use strict';
  const MB = self.Mediabunny;
  const LONG = 160, THUMB = 96, BATCH = 30;
  const HELPER = 'maimai-sound'; // (the name of the worker this one starts for the sound)
  let busy = false, stop = false, helper = null;
  class Canceled extends Error { constructor() { super('canceled'); this.canceled = true; } }
  const check = () => { if (stop) throw new Canceled(); };
  const msg = (err) => String((err && err.message) || err);

  self.onmessage = (e) => {
    const d = e.data || {};
    if (self.name === HELPER) { if (d.sound) soundHere(d); return; }
    if (d.cancel) { stop = true; if (helper) helper.cancel(); return; }
    if (!d.file || busy) return;
    busy = true;
    // (screen.js at the version the page was given; without it, no ring)
    if (d.screen && !self.MaiScreen) { try { importScripts(d.screen); } catch {} }
    run(d.file).catch((err) => {
      const canceled = !!(err && err.canceled);
      self.postMessage({ type: 'error', message: canceled ? 'canceled' : msg(err), canceled });
    });
  };

  // a frame rate as the encoder should be told it (phones film at a variable rate a little off the nominal one)
  function snapFps(f) {
    if (!f || !isFinite(f)) return 0;
    let best = 0;
    for (const n of [23.976, 24, 25, 29.97, 30, 50, 59.94, 60]) if (!best || Math.abs(f - n) < Math.abs(f - best)) best = n;
    return Math.abs(f - best) / best < 0.02 ? best : Math.round(f * 100) / 100;
  }
  const median = (a) => { const s = Float64Array.from(a).sort(); return s.length ? s[s.length >> 1] : 0; };

  // progress: the metadata pass is the first 3 %, then the slower of picture and sound
  let lastPost = 0, lastP = 0;
  function progress(p, force) {
    p = Math.max(lastP, Math.min(1, p));
    const now = Date.now();
    if (!force && (now - lastPost < 100 || p - lastP < 0.001)) return;
    lastPost = now; lastP = p;
    self.postMessage({ type: 'progress', p });
  }

  async function run(file) {
    const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
    try {
      let vt = null, prim = null, ats = [];
      try { vt = await input.getPrimaryVideoTrack(); } catch {}
      try { prim = await input.getPrimaryAudioTrack(); } catch {}
      try { ats = await input.getAudioTracks(); } catch {}
      if (!vt && !prim && !ats.length) throw new Error('這個檔案讀不到影片或聲音');
      // the sound: the primary track when it decodes, else another that does (newer iPhones may add a second one)
      let at = null, aOk = false;
      for (const t of prim ? [prim, ...ats.filter((x) => x !== prim)] : ats) {
        if (await t.canDecode().catch(() => false)) { at = t; aOk = true; break; }
      }
      if (!at) at = prim || ats[0] || null;
      let duration = 0;
      try { duration = await input.computeDuration(); } catch {}
      if (!isFinite(duration) || duration < 0) duration = 0;

      let vInfo = null, vOk = false, rot = 0, flip = false, W = 0, H = 0;
      if (vt) {
        let st = null;
        try { st = await vt.computePacketStats(150); } catch {}
        vOk = await vt.canDecode().catch(() => false);
        rot = (await vt.getRotation().catch(() => 0)) || 0;
        flip = !!(await vt.getFlip().catch(() => false));
        W = await vt.getDisplayWidth(); H = await vt.getDisplayHeight();
        vInfo = {
          width: W, height: H, rotation: rot, fps: snapFps(st && st.averagePacketRate), codec: await vt.getCodec(),
          canDecode: vOk, hdr: !!(await vt.hasHighDynamicRange().catch(() => false)),
        };
      }
      const aInfo = at ? {
        codec: await at.getCodec(), sampleRate: await at.getSampleRate(), channels: await at.getNumberOfChannels(),
        canDecode: aOk,
      } : null;
      self.postMessage({ type: 'info', duration, video: vInfo, audio: aInfo });

      // ---------- metadata: every key frame, and how many bytes the picture takes each second ----------
      const keys = [], bytes = new Float32Array(Math.max(1, Math.ceil(duration)));
      if (vt) {
        let k = 0, last = 0;
        for await (const p of new MB.EncodedPacketSink(vt).packets(undefined, undefined, { metadataOnly: true })) {
          if (p.type === 'key') keys.push(p.timestamp);
          bytes[Math.min(bytes.length - 1, Math.max(0, Math.floor(p.timestamp)))] += p.byteLength;
          if (p.timestamp > last) last = p.timestamp;
          if ((++k & 1023) === 0) { check(); if (duration) progress(0.03 * Math.min(1, last / duration)); }
        }
        keys.sort((a, b) => a - b);
      }
      check();
      progress(0.03);

      // ---------- picture and sound, side by side (the file reads overlap) ----------
      let pv = vt && vOk ? 0 : 1, pa = at && aOk ? 0 : 1;
      const tick = () => progress(0.03 + 0.97 * Math.min(pv, pa));
      // (one failing leaves the other: songs can be found from the sound alone, or the picture alone)
      let fail = null;
      const soft = (e) => { if (e && e.canceled) throw e; fail = fail || e; return null; };
      const [video, audio] = await Promise.all([
        vt && vOk ? pictures(vt, { W, H, rot, flip, keys, duration }, (p) => { pv = p; tick(); }).catch(soft) : null,
        at && aOk ? soundAside(file, at, duration, (p) => { pa = p; tick(); }).catch(soft) : null,
      ]);
      check();
      if (!video && !audio) throw fail || new Error('這個瀏覽器解不開這支影片的畫面和聲音');
      progress(1, true);
      const times = video ? video.times : new Float64Array(0);
      const f = { duration, times, video: video ? video.v : null, audio, keyTimes: Float64Array.from(keys), bytes };
      const tr = [times.buffer, f.keyTimes.buffer, bytes.buffer];
      if (f.video) for (const k of ['chg', 'luma', 'sat', 'white', 'desc', 'ring', 'ringIn', 'ring2']) if (f.video[k]) tr.push(f.video[k].buffer);
      if (audio) for (const k of ['rms', 'flux', 'hf', 'mel']) tr.push(audio[k].buffer);
      self.postMessage({ type: 'done', f }, tr);
    } finally {
      try { input.dispose(); } catch {}
    }
  }

  // ======================================== the picture ========================================

  // area weights from S source pixels onto T cells (S ≥ T): pixel i gives w0 to cell j0 and w1 to j0 + 1, and every
  // cell's weights add up to 1, so a weighted sum is the cell's mean
  function areaMap(S, T) {
    const j0 = new Int16Array(S), w0 = new Float32Array(S), w1 = new Float32Array(S);
    for (let i = 0; i < S; i++) {
      const a = (i * T) / S, b = ((i + 1) * T) / S, j = Math.min(T - 1, Math.floor(a));
      j0[i] = j;
      if (b <= j + 1 + 1e-9 || j + 1 >= T) w0[i] = b - a;
      else { w0[i] = j + 1 - a; w1[i] = b - j - 1; }
    }
    return { j0, w0, w1 };
  }

  // k smallest of a[0..n) moved to the front (quickselect), their mean returned
  function lowMean(a, n, k) {
    let lo = 0, hi = n - 1;
    while (hi > lo) {
      const a0 = a[lo], a1 = a[(lo + hi) >> 1], a2 = a[hi]; // (the pivot: the median of three)
      const x = a0 < a1 ? (a1 < a2 ? a1 : a0 < a2 ? a2 : a0) : a0 < a2 ? a0 : a1 < a2 ? a2 : a1;
      let i = lo, j = hi;
      while (i <= j) {
        while (a[i] < x) i++;
        while (a[j] > x) j--;
        if (i <= j) { const t = a[i]; a[i] = a[j]; a[j] = t; i++; j--; }
      }
      if (k - 1 <= j) hi = j; else if (k - 1 >= i) lo = i; else break;
    }
    let s = 0;
    for (let i = 0; i < k; i++) s += a[i];
    return s / k;
  }

  async function pictures(track, { W, H, rot, flip, keys, duration }, onP) {
    const land = W >= H;
    const CW = land ? LONG : Math.max(2, Math.round((LONG * W) / H));
    const CH = land ? Math.max(2, Math.round((LONG * H) / W)) : LONG;
    const TW = land ? THUMB : 2 * Math.max(1, Math.round((THUMB * W) / H / 2));
    const TH = land ? 2 * Math.max(1, Math.round((THUMB * H) / W / 2)) : THUMB;
    const GW = land ? 64 : 36, GH = land ? 36 : 64, DW = GW / 4, DH = GH / 4, DN = DW * DH;

    // the plan: key frames when they're about a second apart, else every second (decoding everything)
    const gaps = [];
    for (let i = 1; i < keys.length; i++) gaps.push(keys[i] - keys[i - 1]);
    const atKeys = keys.length >= 2 && median(gaps) <= 2.5;
    const plan = [];
    if (atKeys) { for (const t of keys) if (!plan.length || t - plan[plan.length - 1] >= 0.9) plan.push(t); }
    else {
      const t0 = keys.length ? keys[0] : await track.getFirstTimestamp().catch(() => 0);
      for (let t = t0; t < Math.max(duration, t0 + 0.01); t += 1) plan.push(t);
    }
    const NP = plan.length, CAP = Math.max(NP, Math.ceil(duration) + 2);

    // what's kept per sample (at most one per planned time; a change of plan may add a few)
    const times = new Float64Array(CAP), chg = new Float32Array(CAP), luma = new Float32Array(CAP);
    const sat = new Float32Array(CAP), white = new Float32Array(CAP), desc = new Int8Array(CAP * DN * 3), ring = new Float32Array(CAP).fill(NaN);
    // (and how bright the screen is inside the ring; the clearest ring of every 5 minutes, where the screen is in the
    // picture — for a recording whose plays don't show a white ring, its attract demo may)
    const ringIn = new Float32Array(CAP).fill(NaN), ringRefs = [];
    // (a second screen beside the first: two players)
    const ring2 = new Float32Array(CAP).fill(NaN);
    let n = 0;
    const mx = areaMap(CW, GW), my = areaMap(CH, GH), tx = areaMap(CW, TW), ty = areaMap(CH, TH);
    const rowY = new Float32Array(GW), rowB = new Float32Array(GW), rowR = new Float32Array(GW);
    const gY = new Float32Array(GW * GH), gB = new Float32Array(GW * GH), gR = new Float32Array(GW * GH);
    let g = new Float32Array(GW * GH), prev = new Float32Array(GW * GH);
    const diff = new Float32Array(GW * GH), cell = new Float32Array(DN);
    const tRow = new Float32Array(TW * 3), tAcc = new Float32Array(TW * TH * 3);
    let batch = null, bFrom = 0, bN = 0;
    const flushThumbs = () => {
      if (!bN) return;
      const data = bN === BATCH ? batch : batch.slice(0, bN * TW * TH * 4);
      self.postMessage({ type: 'thumbs', from: bFrom, n: bN, w: TW, h: TH, data }, [data]);
      batch = null; bN = 0;
    };

    // one sample's pixels (RGBA, CW×CH) at time t, in time order; big: the same frame about 640 px across, for the ring
    function take(px, t, big) {
      if ((n && t <= times[n - 1] + 1e-6) || n >= CAP) return; // the same frame again
      if (big && self.MaiScreen) {
        try {
          const rs = self.MaiScreen.ringScore(big), blk = Math.floor(t / 300);
          ring[n] = rs.score; ringIn[n] = rs.inner != null ? rs.inner : NaN;
          const ref = ringRefs.find((x) => x.blk === blk);
          if (rs.score >= 0.5 && rs.e && (!ref || rs.score + rs.dots / 100 > ref.score + ref.dots / 100)) {
            const r = { blk, t, score: rs.score, dots: rs.dots, e: rs.e, w: big.width, h: big.height };
            if (ref) Object.assign(ref, r); else ringRefs.push(r);
          }
          // another beside it, when the first is clear and leaves room for one as big (half its width a side)
          if (rs.score >= 0.5 && rs.e) {
            const e = rs.e, hx = Math.hypot(e.a * Math.cos(e.th), e.b * Math.sin(e.th));
            if (e.cx - hx > 0.3 * big.width || e.cx + hx < 0.7 * big.width) ring2[n] = self.MaiScreen.ringScore(big, { not: e }).score;
          }
        } catch { ring[n] = NaN; }
      }
      gY.fill(0); gB.fill(0); gR.fill(0); tAcc.fill(0);
      let sy = 0, ss = 0, sw = 0;
      for (let y = 0; y < CH; y++) {
        rowY.fill(0); rowB.fill(0); rowR.fill(0); tRow.fill(0);
        for (let x = 0, o = y * CW * 4; x < CW; x++, o += 4) {
          const r = px[o], gg = px[o + 1], b = px[o + 2];
          const Y = (0.2126 * r + 0.7152 * gg + 0.0722 * b) / 255, cb = (b / 255 - Y) / 1.8556, cr = (r / 255 - Y) / 1.5748;
          const c = Math.sqrt(cb * cb + cr * cr);
          sy += Y; ss += c;
          if (Y > 0.75 && c < 0.08) sw++;
          const j = mx.j0[x], a0 = mx.w0[x], a1 = mx.w1[x];
          rowY[j] += a0 * Y; rowB[j] += a0 * cb; rowR[j] += a0 * cr;
          if (a1) { rowY[j + 1] += a1 * Y; rowB[j + 1] += a1 * cb; rowR[j + 1] += a1 * cr; }
          const k = tx.j0[x] * 3, b0 = tx.w0[x], b1 = tx.w1[x];
          tRow[k] += b0 * r; tRow[k + 1] += b0 * gg; tRow[k + 2] += b0 * b;
          if (b1) { tRow[k + 3] += b1 * r; tRow[k + 4] += b1 * gg; tRow[k + 5] += b1 * b; }
        }
        const gy = my.j0[y], a0 = my.w0[y], a1 = my.w1[y];
        for (let j = 0, o = gy * GW; j < GW; j++) {
          gY[o + j] += a0 * rowY[j]; gB[o + j] += a0 * rowB[j]; gR[o + j] += a0 * rowR[j];
          if (a1) { gY[o + GW + j] += a1 * rowY[j]; gB[o + GW + j] += a1 * rowB[j]; gR[o + GW + j] += a1 * rowR[j]; }
        }
        const ry = ty.j0[y], b0 = ty.w0[y], b1 = ty.w1[y];
        for (let j = 0, o = ry * TW * 3; j < TW * 3; j++) {
          tAcc[o + j] += b0 * tRow[j];
          if (b1) tAcc[o + TW * 3 + j] += b1 * tRow[j];
        }
      }
      const np = CW * CH;
      luma[n] = sy / np; sat[n] = ss / np; white[n] = sw / np;

      // change: the luma grid over its own mean (exposure drops out), the best of the shifts ±3 cells (handheld shake),
      // the mean of the smallest 70 % of the cell differences (the body moving through part of it doesn't count)
      let m = 0;
      for (let i = 0; i < GW * GH; i++) m += gY[i];
      m = Math.max(0.02, m / (GW * GH));
      for (let i = 0; i < GW * GH; i++) g[i] = gY[i] / m;
      if (n) {
        let best = Infinity;
        for (let dy = -3; dy <= 3; dy++) {
          for (let dx = -3; dx <= 3; dx++) {
            let c = 0;
            const y0 = Math.max(0, -dy), y1 = Math.min(GH, GH - dy), x0 = Math.max(0, -dx), x1 = Math.min(GW, GW - dx);
            for (let y = y0; y < y1; y++) {
              const a = (y + dy) * GW + dx, b = y * GW;
              for (let x = x0; x < x1; x++) { const d = g[a + x] - prev[b + x]; diff[c++] = d < 0 ? -d : d; }
            }
            const v = lowMean(diff, c, Math.max(1, Math.floor(c * 0.7)));
            if (v < best) best = v;
          }
        }
        chg[n] = best;
      }
      const sw2 = prev; prev = g; g = sw2;

      // the layout: 4×4 blocks of the grid → DW×DH cells of Y, Cb, Cr, each channel z-scored across the cells
      [gY, gB, gR].forEach((src, ch) => {
        let s = 0, s2 = 0;
        for (let cy = 0; cy < DH; cy++) {
          for (let cx = 0; cx < DW; cx++) {
            let v = 0;
            for (let y = cy * 4; y < cy * 4 + 4; y++) for (let x = cx * 4; x < cx * 4 + 4; x++) v += src[y * GW + x];
            v /= 16; cell[cy * DW + cx] = v; s += v; s2 += v * v;
          }
        }
        const mean = s / DN, sd = Math.max(0.01, Math.sqrt(Math.max(0, s2 / DN - mean * mean)));
        for (let i = 0, o = n * DN * 3 + ch; i < DN; i++, o += 3) {
          const z = Math.round(((cell[i] - mean) / sd) * 32);
          desc[o] = z > 127 ? 127 : z < -127 ? -127 : z;
        }
      });

      // the thumbnail
      if (!batch) { batch = new ArrayBuffer(BATCH * TW * TH * 4); bFrom = n; }
      const out = new Uint8ClampedArray(batch, bN * TW * TH * 4, TW * TH * 4);
      for (let i = 0, o = 0; i < TW * TH; i++, o += 4) {
        out[o] = tAcc[i * 3]; out[o + 1] = tAcc[i * 3 + 1]; out[o + 2] = tAcc[i * 3 + 2]; out[o + 3] = 255;
      }
      times[n] = t;
      n++;
      if (++bN === BATCH) flushThumbs();
      onP(Math.min(1, n / NP));
    }

    // the planned times not reached yet (after a failure or a change of plan)
    const rest = () => plan.filter((t) => !n || t > times[n - 1] + 1e-6);
    let todo = plan;
    if (atKeys) {
      try { todo = await viaKeys(track, rot, flip, plan, CW, CH, take); }
      catch (e) { if (e && e.canceled) throw e; todo = rest(); }
    }
    try {
      if (todo.length) await viaSink(track, todo, CW, CH, take);
    } catch (e) {
      if ((e && e.canceled) || !n) throw e; // (what was measured before a failure is kept)
    }
    flushThumbs();
    return {
      times: times.slice(0, n),
      v: {
        chg: chg.slice(0, n), luma: luma.slice(0, n), sat: sat.slice(0, n), white: white.slice(0, n),
        dw: DW, dh: DH, desc: desc.slice(0, n * DN * 3), ring: ring.slice(0, n), ringIn: ringIn.slice(0, n), ring2: ring2.slice(0, n), ringRefs,
      },
    };
  }

  // the key frames at the planned times through our own decoder, back to back: each decodes alone, so no flush is
  // needed between them and the decoder keeps working while the next one is read. Frames come back in time order
  // (reordered here if a decoder doesn't). → the planned times left over (none, or all after a decoder failure or
  // when the file's key frames turn out not to be real ones — then every second instead)
  async function viaKeys(track, rot, flip, plan, CW, CH, take) {
    const cfg = await track.getDecoderConfig();
    if (!cfg || typeof VideoDecoder === 'undefined') return plan;
    const sink = new MB.EncodedPacketSink(track);
    const cv = new OffscreenCanvas(CW, CH), cx = cv.getContext('2d');
    // (the ring's rendition: 640 px across, the frame's shape)
    const BW = self.MaiScreen ? (CW >= CH ? 640 : Math.round((640 * CW) / CH)) : 0, BH = self.MaiScreen ? (CW >= CH ? Math.round((640 * CH) / CW) : 640) : 0;
    const bv = BW ? new OffscreenCanvas(BW, BH) : null, bx = bv ? bv.getContext('2d', { willReadFrequently: true }) : null;
    const fed = new Map(), pending = new Map();
    let order = 0, nextOut = 0, failed = null, last = -Infinity;
    const drain = (all) => {
      while (pending.size) {
        if (!pending.has(nextOut)) {
          if (!all && pending.size < 8) break;
          nextOut = Math.min(...pending.keys()); // (one that never came back is skipped)
        }
        const s = pending.get(nextOut);
        pending.delete(nextOut++);
        take(s.px, s.t, s.big);
      }
    };
    const dec = new VideoDecoder({
      output: (frame) => {
        const us = frame.timestamp, k = fed.get(us);
        try {
          if (k == null || stop) return;
          fed.delete(us);
          const s = new MB.VideoSample(frame, { rotation: rot, flip });
          cx.clearRect(0, 0, CW, CH);
          s.draw(cx, 0, 0, CW, CH);
          let big = null;
          if (bx) { bx.clearRect(0, 0, BW, BH); s.draw(bx, 0, 0, BW, BH); big = { data: bx.getImageData(0, 0, BW, BH).data, width: BW, height: BH }; }
          s.close();
          pending.set(k.i, { px: cx.getImageData(0, 0, CW, CH).data, t: k.t, big });
          drain(false);
        } catch (e) { failed = failed || e; } finally { try { frame.close(); } catch {} }
      },
      error: (e) => { failed = failed || e; },
    });
    try {
      dec.configure(cfg);
      let seen = -1, dupes = 0, tries = 0;
      for (let i = 0; i < plan.length; i++) {
        check();
        if (failed) throw failed;
        const p = await sink.getKeyPacket(plan[i], { verifyKeyPackets: true });
        tries++;
        if (!p || p.sequenceNumber <= seen || p.timestamp <= last) {
          // the container calls it a key frame but it isn't one: if that's common, sample every second instead
          if (++dupes > 3 && dupes > 0.3 * tries) {
            await dec.flush(); drain(true);
            const from = last > -Infinity ? last + 1 : plan[0], out = [];
            for (let t = from; t < plan[plan.length - 1] + 1; t += 1) out.push(t);
            return out;
          }
          continue;
        }
        seen = p.sequenceNumber; last = p.timestamp;
        while (dec.decodeQueueSize > 4) {
          await new Promise((r) => { dec.addEventListener('dequeue', r, { once: true }); setTimeout(r, 20); });
        }
        if (failed) throw failed;
        const chunk = p.toEncodedVideoChunk();
        fed.set(chunk.timestamp, { i: order++, t: p.timestamp });
        dec.decode(chunk);
      }
      await dec.flush();
      if (failed) throw failed;
      drain(true);
      return [];
    } finally {
      try { dec.close(); } catch {}
    }
  }

  // frames at the given times through Mediabunny's CanvasSink (the frame showing at each time; decodes every frame
  // from the key frame before it — the slow way, for files whose key frames are far apart)
  async function viaSink(track, times, CW, CH, take) {
    // (with the ring looked for: drawn 640 px across, and that made small for the rest)
    const big = !!self.MaiScreen, BW = big ? (CW >= CH ? 640 : Math.round((640 * CW) / CH)) : CW, BH = big ? (CW >= CH ? Math.round((640 * CH) / CW) : 640) : CH;
    const sink = new MB.CanvasSink(track, { width: BW, height: BH, fit: 'fill', poolSize: 1 });
    const sm = big ? new OffscreenCanvas(CW, CH) : null, sx = sm ? sm.getContext('2d') : null;
    for await (const w of sink.canvasesAtTimestamps(times)) {
      check();
      if (!w) continue;
      const g = w.canvas.getContext('2d');
      if (!big) { take(g.getImageData(0, 0, CW, CH).data, w.timestamp); continue; }
      sx.drawImage(w.canvas, 0, 0, CW, CH);
      take(sx.getImageData(0, 0, CW, CH).data, w.timestamp, { data: g.getImageData(0, 0, BW, BH).data, width: BW, height: BH });
    }
  }

  // ======================================== the sound ========================================
  const SR = 16000, HOP = 640, NFFT = 512, NB = 24;

  // FFT tables: a 512-point real FFT done as a 256-point complex one
  const HN = NFFT / 2, rev = new Uint16Array(HN), twr = new Float64Array(HN / 2), twi = new Float64Array(HN / 2);
  const wr = new Float64Array(HN + 1), wi = new Float64Array(HN + 1), hann = new Float32Array(NFFT);
  for (let i = 0; i < HN; i++) {
    let r = 0;
    for (let b = 1, x = i; b < HN; b <<= 1, x >>= 1) r = (r << 1) | (x & 1);
    rev[i] = r;
  }
  for (let k = 0; k < HN / 2; k++) { twr[k] = Math.cos((2 * Math.PI * k) / HN); twi[k] = -Math.sin((2 * Math.PI * k) / HN); }
  for (let k = 0; k <= HN; k++) { wr[k] = Math.cos((2 * Math.PI * k) / NFFT); wi[k] = -Math.sin((2 * Math.PI * k) / NFFT); }
  let hannE = 0;
  for (let i = 0; i < NFFT; i++) { hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / NFFT); hannE += hann[i] * hann[i]; }
  const re = new Float64Array(HN), im = new Float64Array(HN);
  // x (512 windowed samples) → pw[k] = |X_k|² / Σw², k = 0..256
  function rfftPower(x, pw) {
    for (let i = 0; i < HN; i++) { re[rev[i]] = x[2 * i]; im[rev[i]] = x[2 * i + 1]; }
    for (let size = 2; size <= HN; size <<= 1) {
      const half = size >> 1, step = HN / size;
      for (let s = 0; s < HN; s += size) {
        for (let j = 0; j < half; j++) {
          const a = s + j, b = a + half, cr = twr[j * step], ci = twi[j * step];
          const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        }
      }
    }
    for (let k = 0; k <= HN; k++) {
      const p = k % HN, q = (HN - k) % HN;
      const zr = re[p], zi = im[p], cr = re[q], ci = -im[q];
      const er = (zr + cr) / 2, ei = (zi + ci) / 2, or = (zi - ci) / 2, oi = -(zr - cr) / 2;
      const xr = er + wr[k] * or - wi[k] * oi, xi = ei + wr[k] * oi + wi[k] * or;
      pw[k] = (xr * xr + xi * xi) / hannE;
    }
  }
  // the mel bands (HTK mel scale): triangles over the FFT bins; hfFrom = the first band centred at 3 kHz or above
  const mel = (f) => 2595 * Math.log10(1 + f / 700), unmel = (m) => 700 * (10 ** (m / 2595) - 1);
  const bands = [];
  let hfFrom = NB;
  {
    const pts = [];
    for (let i = 0; i < NB + 2; i++) pts.push(unmel(mel(80) + ((mel(7600) - mel(80)) * i) / (NB + 1)));
    for (let b = 0; b < NB; b++) {
      const lo = pts[b], c = pts[b + 1], hi = pts[b + 2], ks = [], ws = [];
      for (let k = 1; k < HN; k++) {
        const f = (k * SR) / NFFT, w = f <= lo || f >= hi ? 0 : f <= c ? (f - lo) / (c - lo) : (hi - f) / (hi - c);
        if (w > 0) { ks.push(k); ws.push(w); }
      }
      bands.push({ ks, ws });
      if (c >= 3000 && hfFrom === NB) hfFrom = b;
    }
  }

  // a streaming windowed-sinc resampler (Hann window, cut-off 0.45 × the lower rate, polyphase table) → push(x, n)
  function resampler(inRate, push) {
    if (inRate === SR) return { feed: push, end() {} };
    const gcd = (a, b) => (b ? gcd(b, a % b) : a), G = gcd(inRate, SR), L = SR / G, M = inRate / G;
    const ratio = inRate / SR, fc = 0.45 * Math.min(1, 1 / ratio), hw = Math.ceil(8 * Math.max(1, ratio)), T = 2 * hw;
    const P = Math.min(L, 512), tab = new Float32Array(P * T);
    for (let ph = 0; ph < P; ph++) {
      const frac = ph / P;
      let s = 0;
      for (let t = 0; t < T; t++) {
        const d = t - hw + 1 - frac, x = 2 * fc * d;
        const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
        const v = sinc * (Math.abs(d) < hw ? 0.5 + 0.5 * Math.cos((Math.PI * d) / hw) : 0); // (Hann window)
        tab[ph * T + t] = v; s += v;
      }
      for (let t = 0; t < T; t++) tab[ph * T + t] /= s;
    }
    let buf = new Float32Array(1 << 16), len = hw - 1, base = -(hw - 1), oi = 0, ph = 0;
    const out = new Float32Array(4096);
    const run = () => {
      let no = 0;
      while (oi + hw <= base + len - 1) {
        const row = (P === L ? ph : Math.floor((ph * P) / L)) * T, o = oi - hw + 1 - base;
        let s = 0;
        for (let t = 0; t < T; t++) s += buf[o + t] * tab[row + t];
        out[no++] = s;
        if (no === out.length) { push(out, no); no = 0; }
        ph += M; oi += Math.floor(ph / L); ph %= L;
      }
      if (no) push(out, no);
      const drop = Math.max(0, Math.min(len, oi - hw + 1 - base));
      if (drop) { buf.copyWithin(0, drop, len); len -= drop; base += drop; }
    };
    const feed = (x, n) => {
      for (let i = 0; i < n;) {
        if (len === buf.length) { const b2 = new Float32Array(buf.length * 2); b2.set(buf); buf = b2; }
        const k = Math.min(n - i, buf.length - len);
        buf.set(x.subarray(i, i + k), len); len += k; i += k;
        run();
      }
    };
    return { feed, end: () => feed(new Float32Array(hw + 1), hw + 1) };
  }

  // the sound in a worker of its own when workers can start workers (it then runs beside the picture instead of taking
  // turns with it on this thread: 20 minutes of 1080p took 47 s here instead of 30 s), else here
  function soundAside(file, track, duration, onP) {
    let w = null;
    try { w = new Worker(self.location.href, { name: HELPER }); } catch {}
    if (!w) return sound(track, duration, onP);
    return new Promise((ok, no) => {
      let heard = false, over = false;
      const end = (fn) => { if (over) return; over = true; helper = null; w.terminate(); fn(); };
      helper = { cancel: () => end(() => no(new Canceled())) };
      w.onmessage = (e) => {
        const d = e.data;
        heard = true;
        if (d.type === 'sp') { if (!over) onP(d.p); }
        else if (d.type === 'sdone') end(() => ok(d.audio));
        else if (d.type === 'serr') end(() => no(new Error(d.message)));
      };
      // (one that can't even start: the sound here after all)
      w.onerror = (e) => {
        e.preventDefault();
        end(() => (heard ? no(new Error(e.message)) : sound(track, duration, onP).then(ok, no)));
      };
      w.postMessage({ sound: true, file, id: track.id, duration });
    });
  }
  // in that worker: { sound, file, id (the track), duration } → { type: 'sp', p } · { type: 'sdone', audio } · 'serr'
  async function soundHere({ file, id, duration }) {
    self.postMessage({ type: 'sp', p: 0 });
    const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
    try {
      const track = (await input.getAudioTracks()).find((t) => t.id === id);
      if (!track) throw new Error('no audio track ' + id);
      let last = 0;
      const audio = await sound(track, duration, (p) => {
        const now = Date.now();
        if (now - last > 80) { last = now; self.postMessage({ type: 'sp', p }); }
      });
      self.postMessage({ type: 'sdone', audio }, [audio.rms.buffer, audio.flux.buffer, audio.hf.buffer, audio.mel.buffer]);
    } catch (err) {
      self.postMessage({ type: 'serr', message: msg(err) });
    } finally {
      try { input.dispose(); } catch {}
    }
  }

  // the sound features, decoded in up to 4 parts side by side, each by its own decoder (Firefox decodes AAC about 4×
  // faster that way, Chromium 1.7×): each part starts 2 frames early to know the change into its first one
  async function sound(track, duration, onP) {
    const inRate = await track.getSampleRate();
    const NF = Math.max(1, Math.ceil(duration * 25));
    const out = {
      hz: 25, n: NF, rms: new Float32Array(NF).fill(-100), flux: new Float32Array(NF), hf: new Float32Array(NF),
      mel: new Uint8Array(NF * NB),
    };
    const K = Math.max(1, Math.min(4, Math.ceil(duration / 60)));
    let made = 0;
    const parts = [];
    for (let k = 0; k < K; k++) {
      const m0 = Math.round((NF * k) / K), m1 = Math.round((NF * (k + 1)) / K);
      parts.push(soundPart(track, inRate, out, m0, m1, () => onP(++made / NF)));
    }
    await Promise.all(parts);
    onP(1);
    return out;
  }

  // frames [m0, m1) of the sound into out; made() after each
  async function soundPart(track, inRate, out, m0, m1, made) {
    const { rms, flux, hf, mel: melQ } = out;
    const slot = new Float32Array(HOP), win = new Float32Array(NFFT), pw = new Float64Array(HN + 1);
    const L = new Float32Array(NB), prevL = new Float32Array(NB);
    let m = Math.max(0, m0 - 2), fill = 0, hasPrev = false;
    const origin = m * HOP, originIn = Math.round((origin * inRate) / SR); // (where this part's timeline starts)
    const frame = () => {
      if (m >= m1) return;
      const keep = m >= m0;
      if (keep) {
        let s2 = 0;
        for (let i = 0; i < HOP; i++) s2 += slot[i] * slot[i];
        const r = Math.sqrt(s2 / HOP);
        rms[m] = r > 1e-5 ? 20 * Math.log10(r) : -100;
      }
      const off = (HOP - NFFT) >> 1;
      for (let i = 0; i < NFFT; i++) win[i] = slot[off + i] * hann[i];
      rfftPower(win, pw);
      let fx = 0, fh = 0;
      for (let b = 0; b < NB; b++) {
        const { ks, ws } = bands[b];
        let e = 0;
        for (let j = 0; j < ks.length; j++) e += ws[j] * pw[ks[j]];
        const db = Math.max(-100, 10 * Math.log10(e + 1e-10));
        L[b] = db;
        if (hasPrev) { const d = db - prevL[b]; if (d > 0) { fx += d; if (b >= hfFrom) fh += d; } }
        if (keep) { const q = Math.round((db + 100) * 2); melQ[m * NB + b] = q > 255 ? 255 : q < 0 ? 0 : q; }
      }
      if (keep) { flux[m] = fx; hf[m] = fh; made(); }
      prevL.set(L); hasPrev = true;
      m++;
    };
    const push = (x, n) => {
      for (let i = 0; i < n && m < m1;) {
        const k = Math.min(HOP - fill, n - i);
        slot.set(x.subarray(i, i + k), fill); fill += k; i += k;
        if (fill === HOP) { frame(); fill = 0; }
      }
    };
    const rs = resampler(inRate, push);
    const zeros = (count) => {
      const z = new Float32Array(4096);
      for (let k = count; k > 0; k -= 4096) rs.feed(z, Math.min(4096, k));
    };

    const sink = new MB.AudioSampleSink(track);
    let mono = new Float32Array(0), tmp = new Float32Array(0), next = 0, first = true; // next: input samples placed
    // (from 30 ms at the earliest: an iPhone's first AAC packets are stamped before 0 — the encoder's lead-in — and
    // WebKit's decoder, given one of those first, never answers; what's lost is silence)
    for await (const s of sink.samples(Math.max(0.03, origin / SR - 0.1), (m1 * HOP) / SR + 0.1)) {
      if (stop) { s.close(); throw new Canceled(); }
      const n = s.numberOfFrames, ch = s.numberOfChannels, rate = s.sampleRate;
      const at = Math.round(s.timestamp * inRate) - originIn;
      // (empty samples happen; a change of rate would need a new resampler; what's before this part isn't needed)
      if (!n || rate !== inRate || (first && at + n <= 0)) { s.close(); continue; }
      if (mono.length < n) { mono = new Float32Array(n); tmp = new Float32Array(n); }
      s.copyTo(mono, { planeIndex: 0, format: 'f32-planar' });
      for (let c = 1; c < ch; c++) {
        s.copyTo(tmp, { planeIndex: c, format: 'f32-planar' });
        for (let i = 0; i < n; i++) mono[i] += tmp[i];
      }
      if (ch > 1) for (let i = 0; i < n; i++) mono[i] /= ch;
      s.close();
      // on the timeline: silence before the first sample and over a gap, an overlap skipped (decoded samples are taken
      // as continuous until their timestamps are 40 ms off: some files' are jittery)
      let from = 0;
      if (first) { first = false; if (at > 0) { zeros(at); next = at; } else from = -at; }
      else if (at > next + inRate * 0.04) { zeros(at - next); next = at; }
      else if (at < next - inRate * 0.04) from = Math.min(n, next - at);
      if (from < n) { rs.feed(from ? mono.subarray(from, n) : mono, n - from); next += n - from; }
      if (m >= m1) break;
    }
    rs.end();
    if (fill && m < m1) { slot.fill(0, fill); frame(); }
  }
})();
