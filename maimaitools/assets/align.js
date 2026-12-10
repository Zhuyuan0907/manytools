/* maimai 剪輯's song aligner: where a clean recording of a song (its game-size audio from YouTube) sits in the
   phone's noisy recording of the same play, to the millisecond, so it can be laid under the picture. Pure JS core
   (MaiAlign, also for Node tests) and, as a Worker, the decoding around it.
     MaiAlign.align(rec, ref) → { offset, drift, mid, conf, cover, span: [a, b], peak, n } | null
       rec, ref: mono Float32Array at 16 kHz. The lag (rec time − ref time) is offset + drift·(t − mid) at rec time t
       (seconds; drift is the two clocks' difference, ~1e-4); span: the part of rec the two agree over; conf: the share
       of 6 s windows across the overlap whose own best lag is this one; cover: the agreeing windows' length over the
       shorter of the two (the same song ≳ 0.4, another song ≲ 0.1).
     MaiAlign.refTimeOf(r, t), recTimeOf(r, τ): one clock in the other's terms.
     MaiAlign.locate(rec, ref, lo, hi) → { at, snr } | null: where a short sound (the game's result music, a jingle)
       starts in a short stretch of the recording — a whitened cross-correlation; see there. lo, hi (seconds into rec):
       only a start between them counts (the noise it's measured against is still every lag's).
   How: the onset strength of each (the positive change of a 40-band log-mel spectrum every 10 ms, minus its own
   1 s moving mean) cross-correlated over every lag (FFT); the four strongest lags, each judged by how many 6 s
   windows agree with it within 20 ms (the arcade's noise, the taps and the crowd make single windows unreliable;
   the song's whole pattern doesn't); the winner refined on a 2 ms onset strength over the agreeing span. Waveforms
   aren't compared: the phone hears the speakers through a room, which smears their phase.
   As a Worker: page → { id, file, start, end, ref } (ref: the song's audio as a Blob/File; file: the recording, its
   sound decoded from start to end seconds) → { id, type: 'done', result, peaks } · { id, type: 'error', message }
   peaks: both sounds' waveforms for the song card's timeline — { bin (s), t0 (the recording's first bin, its own
   time), rec, ref (Uint8Array: the loudest |x| of each bin, 255 = loud), start (where the clean audio's sound starts,
   its first sample over −54 dBFS: the library's copies begin with a silent bar or more) }
   page → { id, kind: 'lock', file, from, to, len, refs, keys } (refs: sounds as Blobs, keys: a name for each, so
   each is decoded once) → { id, type: 'done', result: { at (recording time), snr, k (which ref), other (the next
   one's snr) } | null }: the one of them heard best in the recording's [from, to], by its first len seconds */
const MaiAlign = (() => {
  'use strict';
  const SR = 16000;

  function fft(re, im, inv) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = ((2 * Math.PI) / len) * (inv ? 1 : -1), wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let j = 0; j < half; j++) {
          const a = i + j, b = a + half, tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
          const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
        }
      }
    }
    if (inv) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }

  // onset strength every hop samples: the positive change of nb log-mel bands (150–7000 Hz), nfft-point Hann frames
  function onsets(x, hop, nfft, nb) {
    const n = Math.max(0, Math.floor((x.length - nfft) / hop) + 1);
    const mel = (f) => 2595 * Math.log10(1 + f / 700), unmel = (m) => 700 * (10 ** (m / 2595) - 1);
    const pts = [];
    for (let i = 0; i < nb + 2; i++) pts.push(unmel(mel(150) + ((mel(7000) - mel(150)) * i) / (nb + 1)));
    const bands = [];
    for (let b = 0; b < nb; b++) {
      const ks = [], ws = [];
      for (let k = 1; k < nfft / 2; k++) {
        const f = (k * SR) / nfft, lo = pts[b], c = pts[b + 1], hi = pts[b + 2];
        const w = f <= lo || f >= hi ? 0 : f <= c ? (f - lo) / (c - lo) : (hi - f) / (hi - c);
        if (w > 0) { ks.push(k); ws.push(w); }
      }
      if (!ks.length) { ks.push(Math.max(1, Math.round((pts[b + 1] * nfft) / SR))); ws.push(1); }
      bands.push([Int32Array.from(ks), Float64Array.from(ws)]);
    }
    const win = new Float64Array(nfft);
    for (let i = 0; i < nfft; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / nfft);
    const re = new Float64Array(nfft), im = new Float64Array(nfft), prev = new Float64Array(nb), out = new Float32Array(n);
    for (let t = 0; t < n; t++) {
      const o = t * hop;
      for (let i = 0; i < nfft; i++) { re[i] = x[o + i] * win[i]; im[i] = 0; }
      fft(re, im, false);
      let f = 0;
      for (let b = 0; b < nb; b++) {
        const [ks, ws] = bands[b];
        let e = 0;
        for (let j = 0; j < ks.length; j++) { const k = ks[j]; e += ws[j] * (re[k] * re[k] + im[k] * im[k]); }
        const l = Math.log(e + 1e-9);
        if (t) { const d = l - prev[b]; if (d > 0) f += d; }
        prev[b] = l;
      }
      out[t] = f;
    }
    return out;
  }
  // minus its moving mean over ±h, over its sd
  function highpass(a, h) {
    const n = a.length, out = new Float32Array(n), c = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) c[i + 1] = c[i] + a[i];
    let s2 = 0;
    for (let i = 0; i < n; i++) { const lo = Math.max(0, i - h), hi = Math.min(n, i + h + 1); out[i] = a[i] - (c[hi] - c[lo]) / (hi - lo); s2 += out[i] * out[i]; }
    const sd = Math.sqrt(s2 / Math.max(1, n)) || 1;
    for (let i = 0; i < n; i++) out[i] /= sd;
    return out;
  }
  // r(lag) = Σ a[i] b[i − lag] for every lag, by FFT
  function xcorr(a, b) {
    let N = 1;
    while (N < a.length + b.length) N <<= 1;
    const ar = new Float64Array(N), ai = new Float64Array(N), br = new Float64Array(N), bi = new Float64Array(N);
    ar.set(a); br.set(b);
    fft(ar, ai, false); fft(br, bi, false);
    for (let k = 0; k < N; k++) { const r = ar[k] * br[k] + ai[k] * bi[k], i = ai[k] * br[k] - ar[k] * bi[k]; ar[k] = r; ai[k] = i; }
    fft(ar, ai, true);
    return (lag) => ar[(lag + N) % N];
  }
  // normalised correlation of a[i] with b[i − lag] over i in [i0, i1)
  function corrAt(a, b, lag, i0, i1) {
    let s = 0, na = 0, nb = 0;
    for (let i = Math.max(i0, lag, 0); i < Math.min(i1, b.length + lag, a.length); i++) { const x = a[i], y = b[i - lag]; s += x * y; na += x * x; nb += y * y; }
    return na && nb ? s / Math.sqrt(na * nb) : 0;
  }
  const parabola = (y0, y1, y2) => { const d = y0 - 2 * y1 + y2; return d < 0 ? (y0 - y2) / (2 * d) : 0; };

  function align(rec, ref) {
    if (rec.length < SR * 20 || ref.length < SR * 20) return null;
    // ---- coarse: 10 ms ----
    const fa = highpass(onsets(rec, 160, 1024, 40), 50), fb = highpass(onsets(ref, 160, 1024, 40), 50);
    const X = xcorr(fa, fb), cands = [];
    const minOv = 1500; // (15 s of overlap at least)
    for (let lag = -fb.length + minOv; lag < fa.length - minOv; lag++) {
      const ov = Math.min(fa.length, lag + fb.length) - Math.max(0, lag);
      cands.push([lag, X(lag) / Math.sqrt(ov)]);
    }
    if (!cands.length) return null;
    cands.sort((x, y) => y[1] - x[1]);
    const peaks = [];
    for (const c of cands) { if (peaks.length >= 4) break; if (peaks.every((p) => Math.abs(p[0] - c[0]) > 50)) peaks.push(c); }
    // each peak judged: 6 s windows (3 s apart) across the overlap, each one's best lag within ±20 frames
    const judge = (L) => {
      const lo = Math.max(0, L), hi = Math.min(fa.length, L + fb.length), agree = [];
      let tot = 0;
      for (let w0 = lo; w0 + 600 <= hi; w0 += 300) {
        let bl = 0, bc = -1;
        for (let d = -20; d <= 20; d++) { const c = corrAt(fa, fb, L + d, w0, w0 + 600); if (c > bc) { bc = c; bl = d; } }
        tot++;
        if (Math.abs(bl) <= 2 && bc > 0.15) agree.push(w0);
      }
      return { L, agree, tot };
    };
    const judged = peaks.map((p) => ({ ...judge(p[0]), score: p[1] }));
    judged.sort((x, y) => y.agree.length - x.agree.length || y.score - x.score);
    const best = judged[0];
    if (!best.tot || best.agree.length < 2) return { offset: best.L / 100, conf: 0, span: null, peak: best.score, n: best.tot };
    // the span the agreeing windows cover (the longest run with gaps of at most 4 windows)
    const ag = best.agree;
    let runA = ag[0], runB = ag[0], bestRun = [ag[0], ag[0]];
    for (let k = 1; k < ag.length; k++) {
      if (ag[k] - runB <= 300 * 5) runB = ag[k]; else { runA = runB = ag[k]; }
      if (runB - runA > bestRun[1] - bestRun[0]) bestRun = [runA, runB];
    }
    const spanA = bestRun[0], spanB = bestRun[1] + 600;
    // ---- fine: 2 ms over the span ----
    const H2 = 32, s0 = Math.max(0, spanA * 160 - SR), s1 = Math.min(rec.length, spanB * 160 + SR);
    const ga = highpass(onsets(rec.subarray(s0, s1), H2, 512, 32), 250);
    const r0 = Math.max(0, s0 - best.L * 160 - SR * 2), r1 = Math.min(ref.length, s1 - best.L * 160 + SR * 2);
    const gb = highpass(onsets(ref.subarray(r0, r1), H2, 512, 32), 250);
    // (in 2 ms frames: rec frame i ↔ ref frame i − lf, where lf comes from the coarse lag and the two cut-outs)
    const lf = Math.round((best.L * 160 + r0 - s0) / H2);
    const curve = [];
    for (let d = -15; d <= 15; d++) curve.push(corrAt(ga, gb, lf + d, 0, ga.length));
    let k = 0;
    for (let i = 1; i < curve.length; i++) if (curve[i] > curve[k]) k = i;
    const frac = k > 0 && k < curve.length - 1 ? parabola(curve[k - 1], curve[k], curve[k + 1]) : 0;
    let lagSamples = (lf + k - 15 + frac) * H2 + s0 - r0;
    // ---- finest: the waveforms themselves, ±150 ms around that (the onsets are off by up to ~50 ms: a room smears them) ----
    // Pre-emphasised (each sample minus 0.95 of the one before: the room's boom and the phone's low end count for
    // little), correlated on 8 s windows across all the two share (up to 12): the speakers' sound through the room
    // still lines up with the clean one to a fraction of a millisecond. In a loud arcade each window's own peak is
    // low (r ≈ 0.03), so what counts is the windows agreeing: kept when a third of them (3 at least) find the same lag
    // within 1.5 ms — by chance that's under 1 %. (The game's own audio does that; an upload mastered differently
    // seldom does, and keeps the onsets' lag.)
    const wave = (() => {
      const W = 8 * SR, R = Math.round(0.15 * SR), L0 = Math.round(lagSamples);
      const A0 = Math.max(SR, L0 + R + SR), A1 = Math.min(rec.length - SR, L0 + ref.length - R - SR);
      if (A1 - A0 < W * 3) return null;
      const n = Math.max(3, Math.min(12, Math.floor((A1 - A0) / W)));
      const pe = (x, i0, i1) => { const o = new Float32Array(Math.max(0, i1 - i0)); for (let i = Math.max(1, i0); i < i1; i++) o[i - i0] = x[i] - 0.95 * x[i - 1]; return o; };
      const per = [];
      for (let w = 0; w < n; w++) {
        const w0 = Math.round(A0 + ((A1 - A0 - W) * w) / (n - 1)), a = pe(rec, w0, w0 + W), b = pe(ref, w0 - L0 - R, w0 + W - L0 + R);
        if (b.length < W + 2 * R) continue;
        // (lag d ↔ a[i] against b[i + R − d]; every 4th lag over every 4th sample first, then each lag near the best
        // over every other sample)
        const at = (d, st) => { let s = 0, na = 0, nb = 0; for (let i = 0; i < W; i += st) { const x = a[i], y = b[i + R - d]; s += x * y; na += x * x; nb += y * y; } return na && nb ? s / Math.sqrt(na * nb) : 0; };
        let bd = 0, br = -1;
        for (let d = -R; d <= R; d += 4) { const r = at(d, 4); if (r > br) { br = r; bd = d; } }
        br = at(bd, 2);
        for (let d = bd - 6; d <= bd + 6; d++) { if (d === bd || Math.abs(d) > R) continue; const r = at(d, 2); if (r > br) { br = r; bd = d; } }
        const f = Math.abs(bd) < R ? parabola(at(bd - 1, 2), br, at(bd + 1, 2)) : 0;
        per.push({ d: bd + f, r: br });
      }
      // the biggest group within 1.5 ms of one of them (ties: the stronger)
      let g = [];
      for (const p of per) {
        const h = per.filter((x) => Math.abs(x.d - p.d) <= 0.0015 * SR);
        if (h.length > g.length || (h.length === g.length && h.reduce((s, x) => s + x.r, 0) > g.reduce((s, x) => s + x.r, 0))) g = h;
      }
      if (g.length < Math.max(3, Math.ceil(per.length / 3))) return null;
      const ds = g.map((x) => x.d).sort((x, y) => x - y), rs = g.map((x) => x.r).sort((x, y) => x - y);
      return { d: ds[ds.length >> 1], r: rs[rs.length >> 1], n: g.length, of: per.length };
    })();
    if (wave) lagSamples = Math.round(lagSamples) + wave.d;
    // (the clocks drift apart a little — ~0.01 % — but measured over 20 s windows the lag wanders ±10 ms without a
    // trend: a drift can't be told from that, so the whole span's mean lag is used)
    const drift = 0;
    // what's known: the lag at the span's middle, and how it changes through it
    const mid = (spanA + spanB) / 200;
    return {
      offset: lagSamples / SR, drift, mid, conf: best.agree.length / best.tot, cover: (best.agree.length * 3) / Math.min(rec.length, ref.length) * SR,
      span: [spanA / 100, spanB / 100], peak: best.score, n: best.tot, fine: curve[k], wave: wave ? wave.r : 0, waveN: wave ? `${wave.n}/${wave.of}` : '',
    };
  }
  // where ref's time τ is in rec (seconds), given align()'s result: rec = τ + lag(rec), lag(t) = offset + drift·(t − mid)
  const recTimeOf = (r, tau) => (tau + r.offset - r.drift * r.mid) / (1 - r.drift);
  const refTimeOf = (r, t) => t - (r.offset + r.drift * (t - r.mid));

  // where a short sound starts in a short stretch of the recording (both mono 16 kHz) → { at (s from rec's start),
  // snr } | null. The cross-correlation with the spectrum whitened, 150–6000 Hz (GCC-PHAT): every frequency counts
  // alike, so the arcade's bass doesn't drown the sound's own pattern. snr: the peak over the median |correlation| —
  // the cabinet's own copy of a 10 s sound gave 12–25 on the user's recordings, a stretch without it never over 8.
  function locate(rec, ref, lo, hi) {
    const L = rec.length - ref.length + 1;
    if (L < 2 || ref.length < SR) return null;
    let n = 1;
    while (n < rec.length + ref.length) n <<= 1;
    const ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
    ar.set(rec); br.set(ref);
    fft(ar, ai); fft(br, bi);
    const k0 = Math.floor((150 / SR) * n), k1 = Math.ceil((6000 / SR) * n);
    for (let k = 0; k < n; k++) {
      const f = Math.min(k, n - k);
      let xr = ar[k] * br[k] + ai[k] * bi[k], xi = ai[k] * br[k] - ar[k] * bi[k];
      if (f < k0 || f > k1) xr = xi = 0;
      else { const m = Math.hypot(xr, xi) + 1e-12; xr /= m; xi /= m; }
      ar[k] = xr; ai[k] = xi;
    }
    fft(ar, ai, true);
    const i0 = lo == null ? 0 : Math.max(0, Math.min(L - 1, Math.round(lo * SR))), i1 = hi == null ? L - 1 : Math.max(i0, Math.min(L - 1, Math.round(hi * SR)));
    let best = i0;
    const mag = new Float32Array(L);
    for (let i = 0; i < L; i++) { mag[i] = Math.abs(ar[i]); if (i >= i0 && i <= i1 && ar[i] > ar[best]) best = i; }
    const med = mag.sort()[L >> 1] || 1e-12;
    // (between samples: a parabola through the peak and its neighbours)
    let d = 0;
    if (best > 0 && best < L - 1) { const a = ar[best - 1], b = ar[best], c = ar[best + 1], q = a - 2 * b + c; if (q < 0) d = Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / q)); }
    return { at: (best + d) / SR, snr: ar[best] / med };
  }

  return { SR, align, locate, recTimeOf, refTimeOf, onsets, highpass, xcorr, fft };
})();
if (typeof module === 'object' && module.exports) module.exports = MaiAlign; else self.MaiAlign = MaiAlign;

// ======================================== as a Worker ========================================
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  importScripts('/video/lib/mediabunny.min.js');
  const MB = self.Mediabunny, SR = MaiAlign.SR;
  // a track's sound from t0 to t1 (seconds), mixed to mono and resampled to 16 kHz (linear interpolation is enough
  // for an onset envelope); from 30 ms at the earliest — an iPhone's first AAC packets are stamped before 0, and
  // WebKit's decoder, given one of those first, never answers. clean: low-passed at 7 kHz first (thin()), for the
  // short stretches locate() compares
  async function mono16k(blob, t0, t1, floor = 0.03, clean = false) {
    const input = new MB.Input({ source: new MB.BlobSource(blob), formats: MB.ALL_FORMATS });
    try {
      const tracks = await input.getAudioTracks();
      let track = null;
      for (const t of tracks) if (await t.canDecode().catch(() => false)) { track = t; break; }
      if (!track) throw new Error('這個瀏覽器解不開這段聲音');
      const dur = await input.computeDuration().catch(() => 0);
      t0 = Math.max(floor, t0 || 0); t1 = Math.min(t1 == null ? Infinity : t1, dur || Infinity);
      if (!(t1 > t0)) throw new Error('沒有聲音');
      const out = new Float32Array(Math.ceil((t1 - t0) * SR) + 16);
      let tmp = new Float32Array(0), acc = new Float32Array(0), src = null, srcRate = 0;
      for await (const s of new MB.AudioSampleSink(track).samples(t0, t1)) {
        const n = s.numberOfFrames, ch = s.numberOfChannels, rate = s.sampleRate;
        if (!n) { s.close(); continue; }
        if (acc.length < n) { acc = new Float32Array(n); tmp = new Float32Array(n); }
        s.copyTo(acc, { planeIndex: 0, format: 'f32-planar' });
        for (let c = 1; c < ch; c++) { s.copyTo(tmp, { planeIndex: c, format: 'f32-planar' }); for (let i = 0; i < n; i++) acc[i] += tmp[i]; }
        const st = s.timestamp;
        s.close();
        // (clean: kept at its own rate, thinned at the end)
        if (clean) {
          if (!src) { srcRate = rate; src = new Float32Array(Math.ceil((t1 - t0) * rate) + 16); }
          const a = Math.round((st - t0) * srcRate);
          for (let i = 0; i < n; i++) { const j = a + i; if (j >= 0 && j < src.length) src[j] = acc[i] / ch; }
          continue;
        }
        // each output sample this one covers
        const a = Math.max(0, Math.ceil((st - t0) * SR)), b = Math.min(out.length, Math.floor((st + n / rate - t0) * SR));
        for (let j = a; j < b; j++) {
          const x = (t0 + j / SR - st) * rate, i = Math.floor(x), f = x - i;
          if (i < 0 || i + 1 >= n) continue;
          out[j] = ((acc[i] * (1 - f) + acc[i + 1] * f) / ch);
        }
      }
      return clean && src ? thin(src, srcRate, out.length) : out;
    } finally { try { input.dispose(); } catch {} }
  }
  // a sound at its own rate → n samples at 16 kHz, low-passed at 7 kHz first (a 63-tap Blackman-windowed sinc): what's
  // above 8 kHz — the arcade's hiss — would otherwise fold back into the band locate() compares. The cabinet's own
  // result music stood out half again as clearly so (8 → 12 on the user's recordings); the alignment keeps the plain
  // way it was tuned on.
  function thin(x, rate, n) {
    const taps = 63, M = (taps - 1) / 2, fc = Math.min(7000, 0.45 * rate) / rate, h = new Float64Array(taps);
    let sum = 0;
    for (let i = 0; i < taps; i++) {
      const k = i - M, s = k === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * k) / (Math.PI * k);
      h[i] = s * (0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (taps - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (taps - 1)));
      sum += h[i];
    }
    for (let i = 0; i < taps; i++) h[i] /= sum;
    const out = new Float32Array(n), step = rate / SR;
    for (let j = 0; j < n; j++) {
      const c = j * step, i0 = Math.floor(c), f = c - i0;
      let a = 0, b = 0;
      for (let k = 0; k < taps; k++) { const q = i0 + k - M; if (q >= 0 && q + 1 < x.length) { a += h[k] * x[q]; b += h[k] * x[q + 1]; } }
      out[j] = a * (1 - f) + b * f;
    }
    return out;
  }
  // a waveform to draw: the loudest |x| of every bin (0.5 ms), 255 at the sound's own 99.9th percentile
  function peaks(x) {
    const B = Math.round(SR * 0.0005), n = Math.ceil(x.length / B), m = new Float32Array(n);
    for (let i = 0; i < n; i++) { let v = 0; for (let j = i * B, e = Math.min(x.length, j + B); j < e; j++) { const a = Math.abs(x[j]); if (a > v) v = a; } m[i] = v; }
    const top = Float32Array.from(m).sort()[Math.floor(n * 0.999)] || 1, out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = Math.min(255, Math.round((m[i] / top) * 255));
    return out;
  }
  // the game's sounds searched for (the page's own copies, the same few over and over): decoded once
  const refsDone = new Map();
  self.onmessage = async (e) => {
    const d = e.data || {};
    try {
      if (d.kind === 'lock') {
        // which of the sounds starts in [from, to − len] of the recording, and where (by its first len seconds) — the
        // best of them, and each one's own (all); near: where each is expected (± tol s), and only looked for there
        const rec = await mono16k(d.file, d.from, d.to, 0.03, true), t0 = Math.max(0.03, d.from || 0);
        let best = null, other = 0;
        const all = [], tol = d.tol || 0.12;
        for (let k = 0; k < d.refs.length; k++) {
          const key = `${d.keys[k]}|${d.len}`;
          if (!refsDone.has(key)) refsDone.set(key, await mono16k(d.refs[k], 0, d.len, 0, true));
          const want = d.near && d.near[k] != null ? d.near[k] - t0 : null;
          const r = want == null ? MaiAlign.locate(rec, refsDone.get(key)) : MaiAlign.locate(rec, refsDone.get(key), want - tol, want + tol);
          all.push(r ? { at: t0 + r.at, snr: r.snr } : null);
          if (!r) continue;
          if (!best || r.snr > best.snr) { if (best) other = best.snr; best = { at: t0 + r.at, snr: r.snr, k }; } else other = Math.max(other, r.snr);
        }
        if (best) best.other = other;
        self.postMessage({ id: d.id, type: 'done', result: best, all });
        return;
      }
      // (the clean audio from its very start: its time 0 is what the offset is about)
      const [rec, ref] = await Promise.all([mono16k(d.file, d.start, d.end), mono16k(d.ref, 0, null, 0)]);
      const r = MaiAlign.align(rec, ref);
      // (back to the recording's own time)
      const t0 = Math.max(0.03, d.start || 0);
      if (r) { r.offset += t0; if (r.mid != null) r.mid += t0; if (r.span) r.span = r.span.map((x) => x + t0); }
      let first = 0;
      while (first < ref.length && Math.abs(ref[first]) <= 0.002) first++;
      const pk = { bin: 0.0005, t0, rec: peaks(rec), ref: peaks(ref), refDur: ref.length / SR, start: first < ref.length ? first / SR : 0 };
      if (r) r.refDur = pk.refDur;
      self.postMessage({ id: d.id, type: 'done', result: r, peaks: pk }, [pk.rec.buffer, pk.ref.buffer]);
    } catch (err) {
      self.postMessage({ id: d.id, type: 'error', message: String((err && err.message) || err) });
    }
  };
}
